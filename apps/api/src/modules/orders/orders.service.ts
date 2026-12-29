import type { TicketData } from '../bus/bus.routes.js';
import type { EventData } from '../events/events.routes.js';
import type { AppointmentData } from '../health/health.routes.js';
import type { LessonData } from '../lessons/lessons.routes.js';
import type { RentalData } from '../rentals/rentals.routes.js';
import type { StayData } from '../stays/stays.routes.js';
import type { LaundryData } from '../laundry/laundry.routes.js';
import {
  releaseEscrow,
  splitRefund,
  transitionOrder,
  type OrderEffect,
  type OrderEvent,
  type OrderSnapshot,
  type OrderStatus,
} from '@zandu/domain';
import type { Actor, AppContext } from '../../context.js';
import type { Db, Tx } from '../../db/pool.js';
import { hmac, randomDigits } from '../../lib/crypto.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { audit } from '../admin/audit.js';
import { postJournal } from '../ledger/ledger.repository.js';
import { rewardCompletedOrder, restorePoints } from '../loyalty/loyalty.service.js';
import { publish } from '../notifications/outbox.js';
import { createRefund } from '../payments/refunds.service.js';
import { schedulePayout } from '../payouts/payouts.service.js';
import { acceptanceRules, payoutSettings } from '../settings/settings.js';

export interface OrderRow {
  id: string;
  public_ref: string;
  checkout_id: string;
  buyer_id: string;
  seller_id: string;
  status: OrderStatus;
  items_subtotal: number;
  delivery_fee: number;
  courier_share: number;
  commission_total: number;
  total: number;
  refunded_amount: number;
  currency: string;
  delivery_mode: 'home' | 'pickup_point';
  delivery_zone_id: string;
  pickup_point_id: string | null;
  shipping_address: Record<string, unknown>;
  seller_accept_deadline: Date | null;
  dispute_window_ends_at: Date | null;
  ready_promised_at: Date | null;
  paid_at: Date | null;
  delivered_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
  cancel_reason: string | null;
  version: number;
  created_at: Date;
  kind:
    | 'shop'
    | 'parcel'
    | 'ride'
    | 'errand'
    | 'service'
    | 'booking'
    | 'ticket'
    | 'laundry'
    | 'event'
    | 'stay'
    | 'rental'
    | 'lesson'
    | 'appointment';
  pickup_zone_id: string | null;
  pickup_address: Record<string, unknown> | null;
  parcel: { size: string; description: string } | null;
  points_used: number;
  trip: { distanceMeters: number; etaMinutes: number } | null;
  errand: ErrandData | null;
  service: import('../services/services.routes.js').ServiceData | null;
  booking: { requestId: string; slotAt: string; description: string; landmark?: string } | null;
  ticket: TicketData | null;
  laundry: LaundryData | null;
  event: EventData | null;
  stay: StayData | null;
  rental: RentalData | null;
  lesson: LessonData | null;
  appointment: AppointmentData | null;
}

/** Course au marché : liste, budget, montant dépensé, ticket (clé privée), marché. */
export interface ErrandData {
  lines: string[];
  budget: number;
  market: string;
  note: string | null;
  spent: number | null;
  receiptKey: string | null;
  purchasedAt: string | null;
}

export async function lockOrder(tx: Tx, orderId: string): Promise<OrderRow> {
  const { rows } = await tx.query<OrderRow>('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [
    orderId,
  ]);
  if (!rows[0]) throw notFound('Commande');
  return rows[0];
}

export function toSnapshot(row: OrderRow): OrderSnapshot {
  return {
    status: row.status,
    itemsSubtotal: row.items_subtotal,
    deliveryFee: row.delivery_fee,
    total: row.total,
    refundedAmount: row.refunded_amount,
    deliveryMode: row.delivery_mode,
    sellerAcceptDeadline: row.seller_accept_deadline,
    disputeWindowEndsAt: row.dispute_window_ends_at,
  };
}

const PATCH_COLUMNS = {
  paidAt: 'paid_at',
  deliveredAt: 'delivered_at',
  completedAt: 'completed_at',
  cancelledAt: 'cancelled_at',
  cancelReason: 'cancel_reason',
  sellerAcceptDeadline: 'seller_accept_deadline',
  disputeWindowEndsAt: 'dispute_window_ends_at',
  refundedAmount: 'refunded_amount',
} as const;

/**
 * Point d'entrée UNIQUE pour faire évoluer une commande : verrouille la ligne, demande au
 * domaine si la transition est permise, enregistre le nouveau statut, l'historique et
 * l'audit, puis exécute les effets (argent, stock, livraison, notifications) dans la même
 * transaction. Soit tout est fait, soit rien.
 */
export async function applyOrderEvent(
  ctx: AppContext,
  tx: Tx,
  orderId: string,
  event: OrderEvent,
  actor: Actor,
): Promise<OrderRow> {
  const current = await lockOrder(tx, orderId);
  const now = ctx.clock.now();
  // Seul le paiement fixe un délai réglable (acceptation du vendeur) : lu dans la base alors.
  const rules =
    event.type === 'payment_succeeded'
      ? await acceptanceRules(ctx, tx, current.seller_id)
      : { policy: ctx.config.orderPolicy, sellerHours: null };
  // L'assureur partenaire n'agit jamais sur une commande.
  if (actor.role === 'insurer')
    throw new HttpError(403, 'forbidden', 'Action réservée à un autre profil');
  const result = transitionOrder(toSnapshot(current), event, {
    actor: actor.role,
    now,
    ...rules,
  });

  const params: unknown[] = [orderId, result.to];
  const sets = ['status = $2', 'version = version + 1'];
  for (const [key, column] of Object.entries(PATCH_COLUMNS)) {
    const value = result.patch[key as keyof typeof PATCH_COLUMNS];
    if (value !== undefined) {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    }
  }
  const { rows } = await tx.query<OrderRow>(
    `UPDATE orders SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
    params,
  );
  const updated = rows[0]!;

  const note =
    'reason' in event
      ? event.reason
      : 'resolution' in event
        ? JSON.stringify(event.resolution)
        : null;
  await tx.query(
    `INSERT INTO order_status_history (order_id, from_status, to_status, event, actor_id, actor_role, note, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [orderId, result.from, result.to, event.type, actor.userId, actor.role, note, now],
  );
  if (actor.userId) {
    await audit(
      tx,
      actor,
      `order.${event.type}`,
      { type: 'order', id: orderId },
      { from: result.from, to: result.to, note },
    );
  }

  await runEffects(ctx, tx, updated, result.effects, actor);
  return updated;
}

async function runEffects(
  ctx: AppContext,
  tx: Tx,
  order: OrderRow,
  effects: OrderEffect[],
  actor: Actor,
): Promise<void> {
  const now = ctx.clock.now();
  let sellerNet: number | null = null;

  for (const effect of effects) {
    switch (effect.type) {
      case 'restock':
        await tx.query(
          `UPDATE products p SET stock = p.stock + agg.quantity
           FROM (SELECT product_id, sum(quantity)::int AS quantity FROM order_items
                 WHERE order_id = $1 GROUP BY product_id) agg
           WHERE p.id = agg.product_id`,
          [order.id],
        );
        break;

      case 'create_delivery': {
        // Recharge ou facture : rien à livrer.
        // Billet de bus : le contrôleur lit le code de chaque passager, pas de livraison.
        // Événement : le contrôleur lit le QR code de chaque billet, pas de livraison.
        // Cours : le professeur marque la séance faite, pas de code à donner.
        if (
          order.kind === 'service' ||
          order.kind === 'ticket' ||
          order.kind === 'event' ||
          order.kind === 'lesson' ||
          order.kind === 'appointment'
        )
          break;
        const code = randomDigits(6);
        await tx.query('INSERT INTO deliveries (order_id, handover_code_hash) VALUES ($1, $2)', [
          order.id,
          handoverHash(ctx, order.id, code),
        ]);
        // Le code en clair ne vit que le temps de l'envoi (outbox purgée après traitement).
        await publish(tx, 'order.handover_code', { type: 'order', id: order.id }, { code }, now);
        break;
      }

      case 'refund_buyer': {
        // Payée en partie avec des points : l'argent repart d'abord, les points sont recrédités.
        const split = splitRefund({
          total: order.total,
          pointsUsed: Number(order.points_used),
          refundedBefore: order.refunded_amount - effect.amount,
          amount: effect.amount,
        });
        if (split.cash > 0) {
          const paymentId = await effectivePaymentId(tx, order.checkout_id);
          await createRefund(ctx, tx, {
            paymentId,
            orderId: order.id,
            amount: split.cash,
            reason: effect.reason,
            decidedBy: actor.userId,
          });
        }
        if (split.points > 0)
          await restorePoints(ctx, tx, order, split.points, `${order.id}:${order.refunded_amount}`);
        break;
      }

      case 'release_escrow': {
        const { rows } = await tx.query<{ courier_partner_id: string | null }>(
          'SELECT courier_partner_id FROM deliveries WHERE order_id = $1',
          [order.id],
        );
        const release = releaseEscrow({
          orderId: order.id,
          sellerId: order.seller_id,
          courierPartnerId: rows[0]?.courier_partner_id ?? null,
          itemsSubtotal: order.items_subtotal,
          deliveryFee: order.delivery_fee,
          courierShare: order.courier_share,
          commissionTotal: order.commission_total,
          refundedAmount: order.refunded_amount,
          // Courses au marché : les achats remboursent le livreur, qui a avancé l'argent.
          itemsPayee:
            order.kind === 'errand' ? 'courier' : order.kind === 'service' ? 'supplier' : 'seller',
        });
        await postJournal(tx, release.journal, ctx.clock.now());
        sellerNet = release.sellerNet;
        await rewardCompletedOrder(ctx, tx, { ...order, points_used: Number(order.points_used) });
        // F8 : reversement automatique après réception, dans la limite de la politique vendeur.
        // En « retrait à la demande » (Paramètres), l'argent reste disponible pour le vendeur.
        if (
          (order.kind === 'shop' ||
            order.kind === 'booking' ||
            order.kind === 'ticket' ||
            order.kind === 'laundry' ||
            order.kind === 'event' ||
            order.kind === 'stay' ||
            order.kind === 'rental' ||
            order.kind === 'lesson' ||
            order.kind === 'appointment') &&
          release.sellerNet > 0 &&
          (await payoutSettings(tx)).mode === 'automatic'
        ) {
          await schedulePayout(ctx, tx, order.seller_id, {
            orderId: order.id,
            maxAmount: release.sellerNet,
          });
        }
        break;
      }

      case 'notify':
        await publish(
          tx,
          effect.topic,
          { type: 'order', id: order.id },
          sellerNet === null ? {} : { sellerNet },
          now,
        );
        break;
    }
  }
}

export function handoverHash(ctx: AppContext, orderId: string, code: string): string {
  return hmac(ctx.config.appSecret, `handover:${orderId}:${code}`);
}

async function effectivePaymentId(db: Db, checkoutId: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM payments WHERE checkout_id = $1 AND status = 'succeeded' AND NOT late_success`,
    [checkoutId],
  );
  if (!rows[0]) throw new Error(`Aucun paiement effectif pour le checkout ${checkoutId}`);
  return rows[0].id;
}

// ---------------------------------------------------------------------------
// Lecture
// ---------------------------------------------------------------------------

export interface OrderView {
  id: string;
  publicRef: string;
  checkoutId: string;
  status: OrderStatus;
  seller: { id: string; shopName: string };
  items: Array<{
    itemId: string;
    productId: string;
    title: string;
    reviewed: boolean;
    unitPrice: number;
    quantity: number;
    lineTotal: number;
    options: Array<{ group: string; choice: string; extra: number }> | null;
  }>;
  itemsSubtotal: number;
  deliveryFee: number;
  total: number;
  refundedAmount: number;
  currency: string;
  deliveryMode: 'home' | 'pickup_point';
  shippingAddress: Record<string, unknown>;
  sellerAcceptDeadline: Date | null;
  disputeWindowEndsAt: Date | null;
  createdAt: Date;
  paidAt: Date | null;
  deliveredAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  discountTotal: number;
  couponCode: string | null;
  /** « shop » : achat dans une boutique ; « parcel » : envoi de colis entre particuliers. */
  kind:
    | 'shop'
    | 'parcel'
    | 'ride'
    | 'errand'
    | 'service'
    | 'booking'
    | 'ticket'
    | 'laundry'
    | 'event'
    | 'stay'
    | 'rental'
    | 'lesson'
    | 'appointment';
  /** Envoi de colis : où le livreur enlève le colis, et ce qu'il contient. */
  pickupAddress: Record<string, unknown> | null;
  parcel: { size: string; description: string } | null;
  /** Points fidélité utilisés pour cette commande (déjà déduits du montant payé). */
  pointsUsed: number;
  /** Moto-taxi : distance et temps estimés. */
  trip: { distanceMeters: number; etaMinutes: number } | null;
  /** Course au marché : liste, budget, dépensé (le ticket se lit par /v1/errands/{id}/receipt). */
  errand: {
    lines: string[];
    budget: number;
    market: string;
    note: string | null;
    spent: number | null;
    hasReceipt: boolean;
    purchasedAt: string | null;
  } | null;
  /** Artisan à domicile : créneau et description du travail. */
  booking: { requestId: string; slotAt: string; description: string; landmark?: string } | null;
  ticket: TicketData | null;
  /** Pressing : créneau de collecte, repères, nombre de pièces, collecté, prêt et en route. */
  laundry: LaundryData | null;
  event: EventData | null;
  stay: StayData | null;
  rental: RentalData | null;
  lesson: LessonData | null;
  appointment: AppointmentData | null;
  /** Recharge ou facture : demande et réponse du fournisseur (code du compteur, référence). */
  service: {
    type: 'airtime' | 'data' | 'bill' | 'insurance';
    label: string;
    operator: 'mtn' | 'airtel' | null;
    phone: string | null;
    reference: string | null;
    customerName: string | null;
    amount: number;
    providerRef: string | null;
    token: string | null;
    failure: string | null;
  } | null;
}

type OrderViewRow = OrderRow & {
  shop_name: string;
  items: OrderView['items'];
  zone_name: string;
  zone_city: string;
  pickup_point: { name: string; landmark: string } | null;
  discount_total: number;
  coupon_code: string | null;
  pickup_zone_name: string | null;
};

async function queryOrders(db: Db, where: string, params: unknown[]): Promise<OrderViewRow[]> {
  const { rows } = await db.query<OrderViewRow>(
    `SELECT o.*, s.shop_name, z.name AS zone_name, z.city AS zone_city,
            (SELECT c.code FROM shop_coupons c WHERE c.id = o.coupon_id) AS coupon_code,
            (SELECT pz.name FROM delivery_zones pz WHERE pz.id = o.pickup_zone_id) AS pickup_zone_name,
            (SELECT json_build_object('name', pp.name, 'landmark', pp.landmark)
             FROM pickup_points pp WHERE pp.id = o.pickup_point_id) AS pickup_point,
            (SELECT json_agg(json_build_object(
                'itemId', oi.id, 'productId', oi.product_id, 'title', oi.title_snapshot,
                'unitPrice', oi.unit_price, 'quantity', oi.quantity, 'lineTotal', oi.line_total,
                'options', oi.options,
                'reviewed', EXISTS (SELECT 1 FROM reviews r WHERE r.order_item_id = oi.id))
                ORDER BY oi.title_snapshot)
             FROM order_items oi WHERE oi.order_id = o.id) AS items
     FROM orders o JOIN seller_profiles s ON s.id = o.seller_id
     JOIN delivery_zones z ON z.id = o.delivery_zone_id
     WHERE ${where}
     ORDER BY o.created_at DESC, o.id
     LIMIT 100`,
    params,
  );
  return rows;
}

function toOrderView(r: OrderViewRow): OrderView {
  return {
    id: r.id,
    publicRef: r.public_ref,
    checkoutId: r.checkout_id,
    status: r.status,
    seller: { id: r.seller_id, shopName: r.shop_name },
    items: r.items ?? [],
    itemsSubtotal: r.items_subtotal,
    deliveryFee: r.delivery_fee,
    total: r.total,
    refundedAmount: r.refunded_amount,
    currency: r.currency,
    deliveryMode: r.delivery_mode,
    shippingAddress: r.shipping_address,
    sellerAcceptDeadline: r.seller_accept_deadline,
    disputeWindowEndsAt: r.dispute_window_ends_at,
    createdAt: r.created_at,
    paidAt: r.paid_at,
    deliveredAt: r.delivered_at,
    completedAt: r.completed_at,
    cancelledAt: r.cancelled_at,
    cancelReason: r.cancel_reason,
    discountTotal: Number(r.discount_total),
    couponCode: r.coupon_code,
    kind: r.kind,
    pickupAddress: r.pickup_address ? { ...r.pickup_address, zone: r.pickup_zone_name } : null,
    parcel: r.parcel,
    pointsUsed: Number(r.points_used),
    trip: r.trip ?? null,
    errand: r.errand
      ? {
          lines: r.errand.lines,
          budget: r.errand.budget,
          market: r.errand.market,
          note: r.errand.note,
          spent: r.errand.spent,
          hasReceipt: !!r.errand.receiptKey,
          purchasedAt: r.errand.purchasedAt,
        }
      : null,
    booking: r.booking ?? null,
    ticket: r.ticket ?? null,
    laundry: r.laundry ?? null,
    event: r.event ?? null,
    stay: r.stay ?? null,
    rental: r.rental ?? null,
    lesson: r.lesson ?? null,
    appointment: r.appointment ?? null,
    service: r.service
      ? {
          type: r.service.type,
          label: r.service.label,
          operator: r.service.operator,
          phone: r.service.phone,
          reference: r.service.reference,
          customerName: r.service.customerName,
          amount: r.service.amount,
          providerRef: r.service.providerRef,
          token: r.service.token,
          failure: r.service.failure,
        }
      : null,
  };
}

/** Vue acheteur (et support) : adresse et téléphone du destinataire compris. */
export async function orderViews(db: Db, where: string, params: unknown[]): Promise<OrderView[]> {
  return (await queryOrders(db, where, params)).map(toOrderView);
}

export interface SellerOrderView extends Omit<OrderView, 'shippingAddress'> {
  commission: number;
  /** Ce que le vendeur recevra : articles − commission (la livraison revient au livreur). */
  sellerNet: number;
  destination: { city: string; zone: string; pickupPoint: string | null };
  /** Heure promise à l'acceptation (« Prêt dans 30 min »). */
  readyPromisedAt: Date | null;
}

/**
 * Vue vendeur : SANS le téléphone ni le repère de l'acheteur. Le livreur s'en charge ; le
 * vendeur n'a pas de raison de contacter l'acheteur hors de la plateforme (paiement hors
 * séquestre, loi 29-2019 : minimisation des données).
 */
export async function sellerOrderViews(
  db: Db,
  where: string,
  params: unknown[],
): Promise<SellerOrderView[]> {
  return (await queryOrders(db, where, params)).map((r) => {
    const { shippingAddress: _private, ...view } = toOrderView(r);
    return {
      ...view,
      commission: r.commission_total,
      sellerNet: r.items_subtotal - r.commission_total,
      readyPromisedAt: r.ready_promised_at,
      destination: {
        city: r.zone_city,
        zone: r.zone_name,
        pickupPoint: r.pickup_point?.name ?? null,
      },
    };
  });
}

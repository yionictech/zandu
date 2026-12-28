import {
  airtimeAmount,
  BILLERS,
  billerById,
  billPrice,
  billReference,
  bundleById,
  DATA_BUNDLES,
  DIGITAL,
  DomainError,
  parseCongoMobile,
  topupPrice,
  type ServicePrice,
} from '@zandu/domain';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { SYSTEM, type AppContext } from '../../context.js';
import { withTx, type Tx } from '../../db/pool.js';
import { addMinutes } from '../../lib/clock.js';
import { publicOrderRef } from '../../lib/crypto.js';
import { HttpError } from '../../lib/errors.js';
import { claimIdempotency, completeIdempotency } from '../../lib/idempotency.js';
import { currentUser, requireAuth } from '../auth/guards.js';
import { applyOrderEvent, lockOrder, orderViews } from '../orders/orders.service.js';
import { platformShop } from '../parcels/parcels.routes.js';
import { applyPremium } from '../insurance/insurance.routes.js';
import { defaultDigitalServices, type DigitalServicesProvider } from './provider.js';

/** Ce qu'une commande de service garde : demande, et réponse du fournisseur une fois exécutée. */
export interface ServiceData {
  type: 'airtime' | 'data' | 'bill' | 'insurance';
  label: string;
  operator: 'mtn' | 'airtel' | null;
  phone: string | null;
  bundleId: string | null;
  billerId: string | null;
  reference: string | null;
  customerName: string | null;
  amount: number;
  providerRef: string | null;
  token: string | null;
  failure: string | null;
  /** Assurance : contrat et nombre de mois payés. */
  policyId?: string;
  months?: number;
}

/**
 * Crée la commande de service à payer (une par paiement) et renvoie son panier. Pas de
 * livraison : le premier quartier sert de référence aux contraintes du schéma.
 */
export async function insertServiceOrder(
  tx: Tx,
  ctx: AppContext,
  user: { id: string; phone: string },
  price: ServicePrice,
  data: ServiceData,
): Promise<string> {
  const t = ctx.clock.now();
  const { rows: zones } = await tx.query<{ id: string }>(
    'SELECT id FROM delivery_zones WHERE active ORDER BY city, name LIMIT 1',
  );
  if (!zones[0]) throw new HttpError(503, 'not_configured', 'Service indisponible');
  const shopId = await platformShop(tx, zones[0].id);
  const { rows: checkouts } = await tx.query<{ id: string }>(
    `INSERT INTO checkouts (buyer_id, items_total, delivery_total, grand_total, expires_at, created_at)
     VALUES ($1, $2, 0, $2, $3, $4) RETURNING id`,
    [user.id, price.total, addMinutes(t, ctx.config.payments.ttlMinutes), t],
  );
  const id = checkouts[0]!.id;
  const { rows: orders } = await tx.query<{ id: string }>(
    `INSERT INTO orders (public_ref, checkout_id, buyer_id, seller_id, kind, items_subtotal, delivery_fee,
                         courier_share, commission_total, total, delivery_mode, delivery_zone_id,
                         shipping_address, service, created_at)
     VALUES ($1, $2, $3, $4, 'service', $5, 0, 0, $6, $5, 'home', $7, $8, $9, $10)
     RETURNING id`,
    [
      publicOrderRef(),
      id,
      user.id,
      shopId,
      price.total,
      price.margin,
      zones[0].id,
      {
        recipientName: data.customerName ?? 'Client Zandu',
        phone: data.phone ?? user.phone,
        landmark: data.label,
      },
      data,
      t,
    ],
  );
  await tx.query(
    `INSERT INTO order_status_history (order_id, from_status, to_status, event, actor_id, actor_role, created_at)
     VALUES ($1, NULL, 'pending_payment', 'service_created', $2, 'buyer', $3)`,
    [orders[0]!.id, user.id, t],
  );
  return id;
}

const provider = (ctx: AppContext): DigitalServicesProvider =>
  ctx.digital ?? defaultDigitalServices;

const domain = <T>(run: () => T): T => {
  try {
    return run();
  } catch (error) {
    if (error instanceof DomainError) throw new HttpError(422, error.code, error.message);
    throw error;
  }
};

const ServiceBody = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('airtime'),
    operator: z.enum(['mtn', 'airtel']),
    phone: z.string().trim().min(6).max(20),
    amount: z.int(),
  }),
  z.object({
    type: z.literal('data'),
    phone: z.string().trim().min(6).max(20),
    bundleId: z.string().max(40),
  }),
  z.object({
    type: z.literal('bill'),
    billerId: z.string().max(40),
    reference: z.string().trim().min(4).max(30),
    amount: z.int().optional(),
  }),
]);

/**
 * Recharges et factures : crédit et forfaits internet Airtel / MTN, factures (électricité
 * prépayée, eau, télévision). Payé par Mobile Money comme un achat ; exécuté par le fournisseur
 * juste après le paiement, ou remboursé s'il refuse.
 */
export function serviceRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    /** Catalogue : montants de crédit, forfaits, facturiers, frais. */
    app.get('/v1/services/catalog', async () => ({
      airtimeAmounts: [...DIGITAL.airtimeAmounts],
      minAirtime: DIGITAL.minAirtime,
      maxAirtime: DIGITAL.maxAirtime,
      bundles: DATA_BUNDLES.map((b) => ({ ...b })),
      billers: BILLERS.map((b) => ({
        id: b.id,
        name: b.name,
        referenceLabel: b.referenceLabel,
        token: b.token,
        freeAmount: b.freeAmount,
      })),
      billFee: DIGITAL.billFee,
    }));

    app.register(async (auth) => {
      auth.addHook('preHandler', requireAuth(ctx));

      /** Facture : nom du client et montant dû, avant de payer. */
      auth.get('/v1/services/bills/lookup', async (request) => {
        const q = z
          .object({ billerId: z.string().max(40), reference: z.string().trim().min(4).max(30) })
          .parse(request.query);
        const biller = domain(() => billerById(q.billerId));
        const reference = domain(() => billReference(biller, q.reference));
        const found = await provider(ctx).lookupBill(biller.id, reference);
        if (!found)
          throw new HttpError(422, 'reference_unknown', `${biller.referenceLabel} inconnu(e)`);
        return { billerId: biller.id, reference, ...found };
      });

      auth.post('/v1/services', async (request, reply) => {
        const body = ServiceBody.parse(request.body);
        const user = currentUser(request);
        const idempotencyKey = request.headers['idempotency-key'] as string | undefined;
        let price: ServicePrice;
        let data: ServiceData;
        if (body.type === 'airtime') {
          const amount = domain(() => airtimeAmount(body.amount));
          const phone = parseCongoMobile(body.phone).e164;
          price = topupPrice(amount);
          data = {
            type: 'airtime',
            label: `Crédit ${body.operator === 'mtn' ? 'MTN' : 'Airtel'} ${amount} FCFA`,
            operator: body.operator,
            phone,
            bundleId: null,
            billerId: null,
            reference: null,
            customerName: null,
            amount,
            providerRef: null,
            token: null,
            failure: null,
          };
        } else if (body.type === 'data') {
          const bundle = domain(() => bundleById(body.bundleId));
          const phone = parseCongoMobile(body.phone).e164;
          price = topupPrice(bundle.price);
          data = {
            type: 'data',
            label: `Internet ${bundle.operator === 'mtn' ? 'MTN' : 'Airtel'} ${bundle.label}`,
            operator: bundle.operator,
            phone,
            bundleId: bundle.id,
            billerId: null,
            reference: null,
            customerName: null,
            amount: bundle.price,
            providerRef: null,
            token: null,
            failure: null,
          };
        } else {
          const biller = domain(() => billerById(body.billerId));
          const reference = domain(() => billReference(biller, body.reference));
          const found = await provider(ctx).lookupBill(biller.id, reference);
          if (!found)
            throw new HttpError(422, 'reference_unknown', `${biller.referenceLabel} inconnu(e)`);
          const amount = found.amountDue ?? body.amount;
          if (amount === undefined)
            throw new HttpError(422, 'amount_required', 'Indiquez le montant à payer');
          price = domain(() => billPrice(amount));
          data = {
            type: 'bill',
            label: biller.name,
            operator: null,
            phone: null,
            bundleId: null,
            billerId: biller.id,
            reference,
            customerName: found.customerName,
            amount,
            providerRef: null,
            token: null,
            failure: null,
          };
        }
        const checkoutId = await withTx(ctx.pool, async (tx) => {
          const previous = await claimIdempotency(tx, {
            userId: user.id,
            key: idempotencyKey,
            method: 'POST',
            path: '/v1/services',
            body,
          });
          if (previous) return previous;
          const id = await insertServiceOrder(tx, ctx, user, price, data);
          await completeIdempotency(tx, user.id, idempotencyKey!, id);
          return id;
        });
        const [order] = await orderViews(ctx.pool, 'o.checkout_id = $1', [checkoutId]);
        return reply.status(201).send({ checkoutId, orderId: order!.id, total: order!.total });
      });

      auth.get('/v1/services', async (request) => {
        const items = await orderViews(ctx.pool, `o.buyer_id = $1 AND o.kind = 'service'`, [
          currentUser(request).id,
        ]);
        return { items };
      });
    });
  };
}

/**
 * Tâche de fond : exécute les recharges et factures payées. La demande part au fournisseur hors
 * transaction (elle est idempotente : même commande, même résultat) ; la réponse termine la
 * commande (séquestre au fournisseur et à Zandu) ou l'annule et rembourse le client.
 */
export async function runServices(ctx: AppContext): Promise<number> {
  const { rows } = await ctx.pool.query<{ id: string; service: ServiceData }>(
    `SELECT id, service FROM orders WHERE kind = 'service' AND status = 'paid'
     ORDER BY paid_at LIMIT 50`,
  );
  for (const order of rows) {
    const s = order.service;
    const result = await provider(ctx).fulfil({
      orderId: order.id,
      type: s.type,
      ...(s.operator ? { operator: s.operator } : {}),
      ...(s.phone ? { phone: s.phone } : {}),
      ...(s.bundleId ? { bundleId: s.bundleId } : {}),
      ...(s.billerId ? { billerId: s.billerId } : {}),
      ...(s.reference ? { reference: s.reference } : {}),
      amount: s.amount,
    });
    await withTx(ctx.pool, async (tx) => {
      const current = await lockOrder(tx, order.id);
      if (current.status !== 'paid') return; // déjà traité par une autre instance
      if (result.status === 'succeeded') {
        await tx.query('UPDATE orders SET service = service || $2::jsonb WHERE id = $1', [
          order.id,
          JSON.stringify({ providerRef: result.providerRef, token: result.token }),
        ]);
        // Mensualité d'assurance : le contrat est prolongé (et activé au premier paiement).
        if (s.type === 'insurance' && s.policyId)
          await applyPremium(tx, ctx, s.policyId, s.months ?? 1);
        await applyOrderEvent(ctx, tx, order.id, { type: 'service_delivered' }, SYSTEM);
      } else {
        await tx.query('UPDATE orders SET service = service || $2::jsonb WHERE id = $1', [
          order.id,
          JSON.stringify({ failure: result.reason }),
        ]);
        await applyOrderEvent(
          ctx,
          tx,
          order.id,
          { type: 'service_failed', reason: result.reason },
          SYSTEM,
        );
      }
    });
  }
  return rows.length;
}

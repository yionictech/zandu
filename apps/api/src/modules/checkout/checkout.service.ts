import { PHARMACY } from '@zandu/domain';
import {
  allocatePoints,
  DomainError,
  isInCongo,
  redeemablePoints,
  resolveDishOptions,
  titleWithOptions,
  type ChosenOption,
  type DishOptionGroup,
  lineCommission,
  parseCongoMobile,
  prorate,
  resolveCommissionRate,
  sum,
  type CommissionRule,
} from '@zandu/domain';
import type { AppContext } from '../../context.js';
import { withTx, type Db } from '../../db/pool.js';
import { addMinutes } from '../../lib/clock.js';
import { publicOrderRef } from '../../lib/crypto.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { claimIdempotency, completeIdempotency } from '../../lib/idempotency.js';
import { lockPoints } from '../loyalty/loyalty.service.js';
import { orderViews } from '../orders/orders.service.js';

export interface CheckoutInput {
  /** options : une proposition par choix du plat (restaurants), dans l'ordre des choix. */
  items: Array<{ productId: string; quantity: number; options?: string[] | undefined }>;
  couponCode?: string | undefined;
  /** Points fidélité à utiliser (500 au moins, la moitié des articles au plus). */
  usePoints?: number | undefined;
  delivery: {
    mode: 'home' | 'pickup_point';
    zoneId: string;
    pickupPointId?: string | undefined;
    recipientName: string;
    phone: string;
    /** Adresse par repères : « Quartier Tié-Tié, derrière l'école Saint-Pierre, portail bleu ». */
    landmark: string;
    /** Repère posé sur la carte par le client, pour le livreur et le temps d'arrivée. */
    location?: { lat: number; lng: number; accuracy?: number | undefined } | undefined;
  };
}

interface ProductRow {
  id: string;
  title: string;
  price: number;
  stock: number;
  status: string;
  category_id: string;
  seller_id: string;
  seller_user_id: string;
  seller_status: string;
  seller_open: boolean;
  pickup_zone_id: string;
  options: DishOptionGroup[] | null;
  shop_type: string;
  min_quantity: number;
}

/** Une ligne du panier : un produit avec ses choix (deux tailles = deux lignes). */
interface CartLineDraft {
  product: ProductRow;
  quantity: number;
  unitPrice: number;
  title: string;
  options: ChosenOption[];
}

/**
 * Transforme un panier en commandes : un checkout (un seul paiement) découpé en une
 * commande par vendeur, chacune avec sa livraison, son séquestre, son litige, son
 * reversement. Le stock est réservé immédiatement et libéré si le paiement n'aboutit pas.
 */
export async function createCheckout(
  ctx: AppContext,
  buyerId: string,
  input: CheckoutInput,
  idempotencyKey: string | undefined,
): Promise<string> {
  const now = ctx.clock.now();
  const recipientPhone = parseCongoMobile(input.delivery.phone);
  // Le repère sur la carte ne sert qu'à domicile ; hors du Congo, c'est un téléphone mal réglé.
  const pinned = input.delivery.mode === 'home' ? input.delivery.location : undefined;
  if (pinned && !isInCongo(pinned))
    throw new HttpError(422, 'location_out_of_area', 'Le repère sur la carte est hors du Congo');
  const location = pinned
    ? {
        lat: Math.round(pinned.lat * 1e6) / 1e6,
        lng: Math.round(pinned.lng * 1e6) / 1e6,
        ...(pinned.accuracy !== undefined ? { accuracy: Math.round(pinned.accuracy) } : {}),
      }
    : null;

  return withTx(ctx.pool, async (tx) => {
    const previous = await claimIdempotency(tx, {
      userId: buyerId,
      key: idempotencyKey,
      method: 'POST',
      path: '/v1/checkouts',
      body: input,
    });
    if (previous) return previous;

    // Quantités regroupées par produit, produits verrouillés dans un ordre stable (pas d'interblocage).
    const quantities = new Map<string, number>();
    for (const item of input.items)
      quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.quantity);
    const { rows: products } = await tx.query<ProductRow>(
      `SELECT p.id, p.title, p.price, p.stock, p.status, p.category_id, p.seller_id,
              s.user_id AS seller_user_id, s.verification_status AS seller_status, s.pickup_zone_id,
              s.is_open AS seller_open, p.options, s.shop_type, p.min_quantity
       FROM products p JOIN seller_profiles s ON s.id = p.seller_id
       WHERE p.id = ANY($1::uuid[]) ORDER BY p.id FOR UPDATE OF p`,
      [[...quantities.keys()]],
    );
    const byId = new Map(products.map((p) => [p.id, p]));
    for (const [productId, quantity] of quantities) {
      const p = byId.get(productId);
      if (!p || p.status !== 'published' || p.seller_status === 'suspended') {
        throw new HttpError(
          409,
          'product_unavailable',
          "Un produit du panier n'est plus disponible",
          { productId },
        );
      }
      if (p.shop_type === 'pharmacy' && quantity > PHARMACY.maxQuantityPerLine) {
        throw new HttpError(
          422,
          'pharmacy_quantity_limit',
          `Pharmacie : ${PHARMACY.maxQuantityPerLine} boîtes au plus par produit`,
          { productId, max: PHARMACY.maxQuantityPerLine },
        );
      }
      if (quantity < p.min_quantity) {
        throw new HttpError(
          422,
          'below_minimum',
          `Minimum ${p.min_quantity} cartons pour « ${p.title} »`,
          { productId, minQuantity: p.min_quantity },
        );
      }
      if (p.shop_type === 'artisan') {
        throw new HttpError(409, 'quote_required', 'Une prestation se réserve sur devis', {
          productId,
        });
      }
      if (!p.seller_open) {
        throw new HttpError(409, 'shop_closed', 'Cette boutique est en congé', { productId });
      }
      if (p.seller_user_id === buyerId) {
        throw new HttpError(409, 'own_product', 'Vous ne pouvez pas acheter vos propres produits', {
          productId,
        });
      }
      if (p.stock < quantity) {
        throw new HttpError(409, 'out_of_stock', 'Stock insuffisant', {
          productId,
          available: p.stock,
        });
      }
    }

    // Lignes du panier : même produit et mêmes choix regroupés, prix avec les suppléments.
    const cartLines = new Map<string, CartLineDraft>();
    for (const item of input.items) {
      const product = byId.get(item.productId)!;
      let chosen;
      try {
        chosen = resolveDishOptions(product.options, item.options);
      } catch (error) {
        if (error instanceof DomainError)
          throw new HttpError(422, error.code, error.message, { productId: product.id });
        throw error;
      }
      const key = `${product.id}|${chosen.options.map((o) => o.choice).join('|')}`;
      const existing = cartLines.get(key);
      if (existing) existing.quantity += item.quantity;
      else
        cartLines.set(key, {
          product,
          quantity: item.quantity,
          unitPrice: product.price + chosen.extra,
          title: titleWithOptions(product.title, chosen.options),
          options: chosen.options,
        });
    }
    for (const line of cartLines.values())
      if (line.quantity > 100)
        throw new HttpError(422, 'validation_error', 'Quantité trop grande', {
          productId: line.product.id,
        });

    const zone = await tx.query('SELECT 1 FROM delivery_zones WHERE id = $1 AND active', [
      input.delivery.zoneId,
    ]);
    if (!zone.rowCount)
      throw new HttpError(422, 'delivery_unavailable', 'Zone de livraison non desservie');
    if (input.delivery.mode === 'pickup_point') {
      const point = await tx.query(
        'SELECT 1 FROM pickup_points WHERE id = $1 AND zone_id = $2 AND active',
        [input.delivery.pickupPointId ?? null, input.delivery.zoneId],
      );
      if (!point.rowCount)
        throw new HttpError(
          422,
          'pickup_point_unavailable',
          'Point relais indisponible dans cette zone',
        );
    }

    const coupon = input.couponCode ? await usableCoupon(tx, input.couponCode, buyerId, now) : null;
    if (coupon && !products.some((p) => p.seller_id === coupon.seller_id))
      throw new HttpError(
        422,
        'coupon_not_applicable',
        'Ce code promo ne concerne aucune boutique de votre panier',
      );

    const rules = await loadCommissionRules(tx);
    const categoryPaths = await loadCategoryPaths(tx);

    // Une commande par vendeur.
    const bySeller = new Map<string, CartLineDraft[]>();
    for (const line of cartLines.values())
      bySeller.set(line.product.seller_id, [...(bySeller.get(line.product.seller_id) ?? []), line]);

    const drafts = [];
    for (const [sellerId, sellerLines] of bySeller) {
      const rate = await tx.query<{ price: number; courier_share: number }>(
        `SELECT price, courier_share FROM delivery_rates
         WHERE from_zone_id = $1 AND to_zone_id = $2 AND mode = $3 AND active`,
        [sellerLines[0]!.product.pickup_zone_id, input.delivery.zoneId, input.delivery.mode],
      );
      if (!rate.rows[0]) {
        throw new HttpError(
          422,
          'delivery_unavailable',
          'Ce vendeur ne livre pas encore dans votre zone',
          { sellerId },
        );
      }
      const gross = sellerLines.map((l) => l.unitPrice * l.quantity);
      const grossSubtotal = sum(gross);
      // Code promo de cette boutique : remise répartie sur les lignes au prorata (le reste sur la
      // dernière), payée par le vendeur. La commission porte sur le montant après remise.
      const applies = coupon?.seller_id === sellerId;
      if (applies && grossSubtotal < coupon!.min_subtotal)
        throw new HttpError(
          422,
          'coupon_min_subtotal',
          `Ce code promo demande au moins ${coupon!.min_subtotal} FCFA d'achats dans cette boutique`,
          { minSubtotal: coupon!.min_subtotal },
        );
      const discountTotal = applies ? Math.floor((grossSubtotal * coupon!.percent) / 100) : 0;
      let left = discountTotal;
      const lines = sellerLines.map((cartLine, index) => {
        const p = cartLine.product;
        const quantity = cartLine.quantity;
        const lineGross = gross[index]!;
        const discount =
          index === sellerLines.length - 1
            ? left
            : prorate(discountTotal, lineGross, grossSubtotal);
        left -= discount;
        const lineTotal = lineGross - discount;
        const rateBps = resolveCommissionRate(
          rules,
          { sellerId, categoryPath: categoryPaths.get(p.category_id) ?? [] },
          now,
        );
        return {
          product: p,
          cartLine,
          quantity,
          discount,
          lineTotal,
          rateBps,
          commission: lineCommission(lineTotal, rateBps),
        };
      });
      drafts.push({
        sellerId,
        couponId: applies ? coupon!.id : null,
        discountTotal,
        lines,
        itemsSubtotal: sum(lines.map((l) => l.lineTotal)),
        commissionTotal: sum(lines.map((l) => l.commission)),
        deliveryFee: rate.rows[0].price,
        courierShare: rate.rows[0].courier_share,
      });
    }

    const itemsTotal = sum(drafts.map((d) => d.itemsSubtotal));
    const deliveryTotal = sum(drafts.map((d) => d.deliveryFee));
    // Points fidélité : mis de côté tout de suite (rendus si le panier expire sans paiement).
    let pointsUsed = 0;
    if (input.usePoints) {
      const balance = await lockPoints(tx, buyerId);
      try {
        pointsUsed = redeemablePoints(input.usePoints, balance, itemsTotal);
      } catch (error) {
        if (error instanceof DomainError)
          throw new HttpError(422, error.code, error.message, error.details);
        throw error;
      }
    }
    const pointShares = allocatePoints(
      pointsUsed,
      drafts.map((d) => d.itemsSubtotal),
    );
    const { rows: checkoutRows } = await tx.query<{ id: string }>(
      `INSERT INTO checkouts (buyer_id, items_total, delivery_total, grand_total, expires_at, created_at, points_used)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        buyerId,
        itemsTotal,
        deliveryTotal,
        itemsTotal + deliveryTotal,
        addMinutes(now, ctx.config.payments.ttlMinutes),
        now,
        pointsUsed,
      ],
    );
    const checkoutId = checkoutRows[0]!.id;
    if (pointsUsed > 0)
      await tx.query(
        `INSERT INTO loyalty_entries (user_id, points, kind, checkout_id, created_at)
         VALUES ($1, $2, 'redeemed', $3, $4)`,
        [buyerId, -pointsUsed, checkoutId, now],
      );
    const address = {
      recipientName: input.delivery.recipientName,
      phone: recipientPhone.e164,
      landmark: input.delivery.landmark,
      ...(location ? { location } : {}),
    };

    for (const [index, d] of drafts.entries()) {
      const { rows: orderRows } = await tx.query<{ id: string }>(
        `INSERT INTO orders (public_ref, checkout_id, buyer_id, seller_id, items_subtotal, delivery_fee, courier_share,
                             commission_total, total, delivery_mode, delivery_zone_id, pickup_point_id, shipping_address, created_at,
                             coupon_id, discount_total, points_used)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING id`,
        [
          publicOrderRef(),
          checkoutId,
          buyerId,
          d.sellerId,
          d.itemsSubtotal,
          d.deliveryFee,
          d.courierShare,
          d.commissionTotal,
          d.itemsSubtotal + d.deliveryFee,
          input.delivery.mode,
          input.delivery.zoneId,
          input.delivery.pickupPointId ?? null,
          address,
          now,
          d.couponId,
          d.discountTotal,
          pointShares[index]!,
        ],
      );
      const orderId = orderRows[0]!.id;
      for (const l of d.lines) {
        await tx.query(
          `INSERT INTO order_items (order_id, product_id, title_snapshot, unit_price, quantity, line_total,
                                    commission_rate_bps, commission_amount, discount, options)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            orderId,
            l.product.id,
            l.cartLine.title,
            l.cartLine.unitPrice,
            l.quantity,
            l.lineTotal,
            l.rateBps,
            l.commission,
            l.discount,
            l.cartLine.options.length ? JSON.stringify(l.cartLine.options) : null,
          ],
        );
        await tx.query('UPDATE products SET stock = stock - $2 WHERE id = $1', [
          l.product.id,
          l.quantity,
        ]);
      }
      await tx.query(
        `INSERT INTO order_status_history (order_id, from_status, to_status, event, actor_id, actor_role, created_at)
         VALUES ($1, NULL, 'pending_payment', 'checkout_created', $2, 'buyer', $3)`,
        [orderId, buyerId, now],
      );
    }

    await completeIdempotency(tx, buyerId, idempotencyKey!, checkoutId);
    return checkoutId;
  });
}

export async function loadCommissionRules(db: Db): Promise<CommissionRule[]> {
  const { rows } = await db.query<{
    scope: CommissionRule['scope'];
    rate_bps: number;
    category_id: string | null;
    seller_id: string | null;
    valid_from: Date;
    valid_to: Date | null;
  }>('SELECT scope, rate_bps, category_id, seller_id, valid_from, valid_to FROM commission_rules');
  return rows.map((r) => ({
    scope: r.scope,
    rateBps: r.rate_bps,
    categoryId: r.category_id,
    sellerId: r.seller_id,
    validFrom: r.valid_from,
    validTo: r.valid_to,
  }));
}

/** Chemin de chaque catégorie vers la racine : [smartphones, electronique]. */
export async function loadCategoryPaths(db: Db): Promise<Map<string, string[]>> {
  const { rows } = await db.query<{ id: string; parent_id: string | null }>(
    'SELECT id, parent_id FROM categories',
  );
  const parent = new Map(rows.map((r) => [r.id, r.parent_id]));
  const paths = new Map<string, string[]>();
  for (const { id } of rows) {
    const path: string[] = [];
    for (let cur: string | null | undefined = id; cur && path.length < 10; cur = parent.get(cur))
      path.push(cur);
    paths.set(id, path);
  }
  return paths;
}

export async function checkoutView(db: Db, checkoutId: string, buyerId: string) {
  const { rows } = await db.query<{
    id: string;
    status: string;
    items_total: number;
    delivery_total: number;
    grand_total: number;
    currency: string;
    expires_at: Date;
    paid_at: Date | null;
    points_used: number;
  }>('SELECT * FROM checkouts WHERE id = $1 AND buyer_id = $2', [checkoutId, buyerId]);
  const c = rows[0];
  if (!c) throw notFound('Panier');
  return {
    id: c.id,
    status: c.status,
    itemsTotal: c.items_total,
    deliveryTotal: c.delivery_total,
    grandTotal: c.grand_total,
    pointsUsed: Number(c.points_used),
    amountToPay: c.grand_total - Number(c.points_used),
    currency: c.currency,
    expiresAt: c.expires_at,
    paidAt: c.paid_at,
    orders: await orderViews(db, 'o.checkout_id = $1', [checkoutId]),
  };
}

export interface CouponRow {
  id: string;
  seller_id: string;
  code: string;
  percent: number;
  min_subtotal: number;
  shop_name: string;
  ends_at: Date | null;
}

/**
 * Code promo utilisable : actif, pas expiré, boutique ouverte, pas épuisé, et pas déjà utilisé
 * par cet acheteur (une commande payée ou en attente de paiement compte comme une utilisation).
 */
export async function usableCoupon(
  db: Db,
  code: string,
  buyerId: string | null,
  now: Date,
): Promise<CouponRow> {
  const { rows } = await db.query<
    CouponRow & { max_uses: number | null; uses: number; mine: number }
  >(
    `SELECT c.id, c.seller_id, c.code, c.percent, c.min_subtotal::int AS min_subtotal, c.ends_at,
            c.max_uses, s.shop_name,
            (SELECT count(*)::int FROM orders o WHERE o.coupon_id = c.id
               AND (o.paid_at IS NOT NULL OR o.status = 'pending_payment')) AS uses,
            (SELECT count(*)::int FROM orders o WHERE o.coupon_id = c.id AND o.buyer_id = $2
               AND (o.paid_at IS NOT NULL OR o.status = 'pending_payment')) AS mine
     FROM shop_coupons c JOIN seller_profiles s ON s.id = c.seller_id
     WHERE c.code = $1 AND c.active AND s.is_open AND (c.ends_at IS NULL OR c.ends_at > $3)`,
    [code.toUpperCase(), buyerId, now],
  );
  const coupon = rows[0];
  if (!coupon) throw new HttpError(422, 'coupon_invalid', 'Code promo inconnu ou expiré');
  if (coupon.max_uses !== null && coupon.uses >= coupon.max_uses)
    throw new HttpError(422, 'coupon_exhausted', 'Ce code promo a déjà été entièrement utilisé');
  if (coupon.mine > 0)
    throw new HttpError(422, 'coupon_already_used', 'Vous avez déjà utilisé ce code promo');
  return coupon;
}

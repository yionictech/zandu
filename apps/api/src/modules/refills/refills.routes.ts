import {
  DomainError,
  nextRefillAt,
  REFILL,
  resolveDishOptions,
  validFirstRefill,
  type DishOptionGroup,
} from '@zandu/domain';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { withTx } from '../../db/pool.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { currentUser, requireAuth } from '../auth/guards.js';
import { checkoutView, createCheckout } from '../checkout/checkout.service.js';
import { COVER_KEY_SQL } from '../media/media.service.js';
import { publish } from '../notifications/outbox.js';

const GAS_WATER_ROOT = '10000000-0000-4000-8000-000000000012';

const Delivery = z.object({
  zoneId: z.uuid(),
  recipientName: z.string().trim().min(2).max(80),
  phone: z.string().min(8).max(20),
  landmark: z.string().trim().min(5).max(300),
  location: z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      accuracy: z.number().min(0).max(10_000).optional(),
    })
    .optional(),
});
type Delivery = z.infer<typeof Delivery>;

interface SubscriptionRow {
  id: string;
  product_id: string;
  title: string;
  price: number;
  cover: string | null;
  shop_name: string;
  options: string[] | null;
  quantity: number;
  every_days: number;
  delivery: Delivery;
  next_at: Date;
  last_order_at: Date | null;
  active: boolean;
}

const SELECT_SUBSCRIPTION = `
  SELECT r.id, r.product_id, p.title, p.price::int AS price, ${COVER_KEY_SQL} AS cover,
         s.shop_name, r.options, r.quantity, r.every_days, r.delivery, r.next_at,
         r.last_order_at, r.active
  FROM refill_subscriptions r JOIN products p ON p.id = r.product_id
  JOIN seller_profiles s ON s.id = p.seller_id`;

/** Abonnements « gaz et eau » échus : un rappel par échéance (notification, puis SMS). */
export async function runRefillReminders(ctx: AppContext): Promise<number> {
  const now = ctx.clock.now();
  return withTx(ctx.pool, async (tx) => {
    const { rows } = await tx.query<{ id: string; buyer_id: string; next_at: Date }>(
      `SELECT id, buyer_id, next_at FROM refill_subscriptions
       WHERE active AND next_at <= $1 AND (reminded_at IS NULL OR reminded_at < next_at)
       ORDER BY next_at LIMIT 100 FOR UPDATE SKIP LOCKED`,
      [now],
    );
    for (const r of rows) {
      await tx.query('UPDATE refill_subscriptions SET reminded_at = next_at WHERE id = $1', [r.id]);
      await publish(
        tx,
        'refill.due',
        { type: 'refill_subscription', id: r.id },
        { buyerId: r.buyer_id },
        now,
      );
    }
    return rows.length;
  });
}

/**
 * Gaz et eau : abonnements de recharge (le catalogue des dépôts est le rayon « Gaz et eau »
 * de /v1/products). Le client recommande en un geste à chaque rappel, et paie lui-même.
 */
export function refillRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    app.addHook('preHandler', requireAuth(ctx));

    const view = (r: SubscriptionRow, now: Date) => ({
      id: r.id,
      productId: r.product_id,
      title: r.title,
      shopName: r.shop_name,
      unitPrice: r.price,
      coverImage: r.cover ? ctx.storage.publicUrl(r.cover) : null,
      options: r.options ?? [],
      quantity: r.quantity,
      everyDays: r.every_days,
      landmark: r.delivery.landmark,
      nextAt: r.next_at.toISOString(),
      lastOrderAt: r.last_order_at?.toISOString() ?? null,
      due: r.active && r.next_at <= now,
      active: r.active,
    });

    app.get('/v1/refills/subscriptions', async (request) => {
      const { rows } = await ctx.pool.query<SubscriptionRow>(
        `${SELECT_SUBSCRIPTION} WHERE r.buyer_id = $1 AND r.active ORDER BY r.next_at`,
        [currentUser(request).id],
      );
      const now = ctx.clock.now();
      return { items: rows.map((r) => view(r, now)) };
    });

    app.post('/v1/refills/subscriptions', async (request, reply) => {
      const body = z
        .object({
          productId: z.uuid(),
          options: z.array(z.string().trim().min(1).max(40)).max(3).optional(),
          quantity: z.int().min(1).max(REFILL.maxQuantity),
          everyDays: z.union(REFILL.everyDays.map((d) => z.literal(d))),
          firstAt: z.iso.datetime(),
          delivery: Delivery,
        })
        .parse(request.body);
      const buyer = currentUser(request);
      const now = ctx.clock.now();
      const firstAt = new Date(body.firstAt);
      if (!validFirstRefill(firstAt, now))
        throw new HttpError(
          422,
          'refill_first_date',
          `Première recharge dans les ${REFILL.firstWithinDays} jours`,
        );
      const { rows: products } = await ctx.pool.query<{ options: DishOptionGroup[] | null }>(
        `SELECT p.options FROM products p
         WHERE p.id = $1 AND p.status = 'published'
           AND p.category_id IN (SELECT id FROM categories WHERE id = $2 OR parent_id = $2)`,
        [body.productId, GAS_WATER_ROOT],
      );
      const product = products[0];
      if (!product)
        throw new HttpError(
          422,
          'not_a_refill',
          'Abonnement possible pour le gaz et l’eau seulement',
        );
      try {
        resolveDishOptions(product.options, body.options);
      } catch (error) {
        if (error instanceof DomainError) throw new HttpError(422, error.code, error.message);
        throw error;
      }
      const { rows: active } = await ctx.pool.query(
        'SELECT 1 FROM refill_subscriptions WHERE buyer_id = $1 AND active',
        [buyer.id],
      );
      if (active.length >= 5) throw new HttpError(422, 'refill_limit', 'Cinq abonnements au plus');
      const { rows } = await ctx.pool.query<{ id: string }>(
        `INSERT INTO refill_subscriptions
           (buyer_id, product_id, options, quantity, every_days, delivery, next_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          buyer.id,
          body.productId,
          body.options?.length ? JSON.stringify(body.options) : null,
          body.quantity,
          body.everyDays,
          JSON.stringify(body.delivery),
          firstAt,
          now,
        ],
      );
      const { rows: created } = await ctx.pool.query<SubscriptionRow>(
        `${SELECT_SUBSCRIPTION} WHERE r.id = $1`,
        [rows[0]!.id],
      );
      return reply.status(201).send(view(created[0]!, now));
    });

    /** Arrêter un abonnement (les commandes déjà payées suivent leur cours). */
    app.delete('/v1/refills/subscriptions/:id', async (request) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const { rowCount } = await ctx.pool.query(
        'UPDATE refill_subscriptions SET active = false WHERE id = $1 AND buyer_id = $2 AND active',
        [id, currentUser(request).id],
      );
      if (!rowCount) throw notFound('Abonnement introuvable');
      return { id, active: false };
    });

    /**
     * Recommander : crée le panier payable (même produit, mêmes choix, même adresse) ; la
     * prochaine échéance part d'aujourd'hui.
     */
    app.post('/v1/refills/subscriptions/:id/order', async (request, reply) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const buyer = currentUser(request);
      const { rows } = await ctx.pool.query<SubscriptionRow>(
        `${SELECT_SUBSCRIPTION} WHERE r.id = $1 AND r.buyer_id = $2 AND r.active`,
        [id, buyer.id],
      );
      const sub = rows[0];
      if (!sub) throw notFound('Abonnement introuvable');
      const key = request.headers['idempotency-key'];
      const checkoutId = await createCheckout(
        ctx,
        buyer.id,
        {
          items: [
            {
              productId: sub.product_id,
              quantity: sub.quantity,
              ...(sub.options?.length ? { options: sub.options } : {}),
            },
          ],
          delivery: { mode: 'home', ...sub.delivery },
        },
        typeof key === 'string' ? key : undefined,
      );
      const now = ctx.clock.now();
      await ctx.pool.query(
        'UPDATE refill_subscriptions SET next_at = $2, last_order_at = $3 WHERE id = $1',
        [id, nextRefillAt(now, sub.every_days), now],
      );
      return reply.status(201).send(await checkoutView(ctx.pool, checkoutId, buyer.id));
    });
  };
}

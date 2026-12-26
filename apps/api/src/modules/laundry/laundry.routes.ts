import {
  collectOverdue,
  DomainError,
  isInCongo,
  isOpenAt,
  LAUNDRY,
  lineCommission,
  resolveCommissionRate,
  sum,
  validCollectSlot,
  type WeeklyHours,
} from '@zandu/domain';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { SYSTEM, type AppContext } from '../../context.js';
import { withTx } from '../../db/pool.js';
import { addMinutes } from '../../lib/clock.js';
import { publicOrderRef } from '../../lib/crypto.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { actor, currentUser, requireAuth, requireRole } from '../auth/guards.js';
import { loadCategoryPaths, loadCommissionRules } from '../checkout/checkout.service.js';
import { COVER_KEY_SQL } from '../media/media.service.js';
import { publish } from '../notifications/outbox.js';
import { applyOrderEvent, lockOrder } from '../orders/orders.service.js';
import { shopOf } from '../seller/seller.routes.js';

export const PRESSING_CATEGORY = '10000000-0000-4000-8000-000000000015';

/** Créneau, repères et étapes du linge, figés dans la commande. */
export interface LaundryData {
  collectAt: string;
  landmark: string;
  note: string | null;
  pieces: number;
  collectedAt: string | null;
  readyAt: string | null;
}

const IdParam = z.object({ id: z.uuid() });

/** Pressings : linge pas collecté 24 h après le créneau → annulé et remboursé. */
export async function runLaundryDeadlines(ctx: AppContext): Promise<number> {
  const now = ctx.clock.now();
  const { rows } = await ctx.pool.query<{ id: string; laundry: LaundryData }>(
    `SELECT id, laundry FROM orders
     WHERE kind = 'laundry' AND status = 'preparing' AND laundry->>'collectedAt' IS NULL
       AND (laundry->>'collectAt')::timestamptz < $1
     ORDER BY id LIMIT 100`,
    [new Date(now.getTime() - LAUNDRY.collectGraceHours * 3_600_000)],
  );
  let done = 0;
  for (const r of rows) {
    if (!collectOverdue(new Date(r.laundry.collectAt), null, now)) continue;
    await withTx(ctx.pool, (tx) =>
      applyOrderEvent(ctx, tx, r.id, { type: 'laundry_not_collected' }, SYSTEM),
    ).catch((error: unknown) => {
      if (!(error instanceof DomainError)) throw error;
    });
    done += 1;
  }
  return done;
}

/**
 * Pressing à domicile : annuaire, commande (pièces + créneau de collecte, payée d'avance),
 * étapes déclarées par le pressing (collecté, prêt et en route). Le retour se valide avec le
 * code du client (POST /v1/seller/orders/{id}/job-done), comme chez un artisan.
 */
export function laundryRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    const now = () => ctx.clock.now();

    app.get('/v1/pressings', async (request) => {
      const { city } = z.object({ city: z.string().max(60).optional() }).parse(request.query);
      const { rows } = await ctx.pool.query<{
        id: string;
        shopName: string;
        slug: string;
        city: string;
        zone: string;
        verified: boolean;
        ratingAvg: number | null;
        ratingCount: number;
        openingHours: string | null;
        weeklyHours: WeeklyHours | null;
        priceFrom: number | null;
        coverImage: string | null;
      }>(
        `SELECT s.id, s.shop_name AS "shopName", s.slug, s.city, z.name AS zone,
                s.verification_status = 'verified' AS verified,
                s.rating_avg::float AS "ratingAvg", s.rating_count AS "ratingCount",
                s.opening_hours AS "openingHours", s.weekly_hours AS "weeklyHours",
                (SELECT min(p.price)::int FROM products p
                  WHERE p.seller_id = s.id AND p.status = 'published') AS "priceFrom",
                (SELECT ${COVER_KEY_SQL} FROM products p
                  WHERE p.seller_id = s.id AND p.status = 'published'
                  ORDER BY p.published_at DESC LIMIT 1) AS "coverImage"
         FROM seller_profiles s JOIN delivery_zones z ON z.id = s.pickup_zone_id
         WHERE s.shop_type = 'pressing' AND s.is_open AND s.verification_status <> 'suspended'
           AND ($1::text IS NULL OR s.city = $1)
         ORDER BY s.rating_avg DESC NULLS LAST, s.shop_name LIMIT 100`,
        [city ?? null],
      );
      const at = now();
      return {
        items: rows
          .filter((r) => r.priceFrom !== null)
          .map(({ weeklyHours, coverImage, priceFrom, ...r }) => ({
            ...r,
            priceFrom: priceFrom!,
            openNow: isOpenAt(weeklyHours, at),
            minOrder: LAUNDRY.minOrder,
            turnaroundHours: LAUNDRY.turnaroundHours,
            coverImage: coverImage ? ctx.storage.publicUrl(coverImage) : null,
          })),
      };
    });

    app.register(async (auth) => {
      auth.addHook('preHandler', requireAuth(ctx));

      /** Commander : pièces du même pressing, créneau de collecte, repères. */
      auth.post('/v1/laundry/orders', async (request, reply) => {
        const body = z
          .object({
            sellerId: z.uuid(),
            items: z
              .array(
                z.object({
                  productId: z.uuid(),
                  quantity: z.int().min(1).max(LAUNDRY.maxPiecesPerLine),
                }),
              )
              .min(1)
              .max(20),
            collectAt: z.iso.datetime(),
            zoneId: z.uuid(),
            landmark: z.string().trim().min(5).max(300),
            location: z
              .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
              .optional(),
            note: z.string().trim().max(300).optional(),
          })
          .parse(request.body);
        const user = currentUser(request);
        const t = now();
        const collectAt = new Date(body.collectAt);
        if (!validCollectSlot(collectAt, t))
          throw new HttpError(
            422,
            'laundry_slot',
            'Collecte entre 7 h et 19 h, dans les 7 prochains jours',
          );
        if (body.location && !isInCongo(body.location))
          throw new HttpError(
            422,
            'location_out_of_area',
            'Le repère sur la carte est hors du Congo',
          );
        if (new Set(body.items.map((i) => i.productId)).size !== body.items.length)
          throw new HttpError(400, 'validation_error', 'Une ligne par pièce');

        const result = await withTx(ctx.pool, async (tx) => {
          const { rows: shops } = await tx.query<{ is_open: boolean }>(
            `SELECT is_open FROM seller_profiles
             WHERE id = $1 AND shop_type = 'pressing' AND verification_status <> 'suspended'`,
            [body.sellerId],
          );
          if (!shops[0]) throw notFound('Pressing');
          if (!shops[0].is_open)
            throw new HttpError(409, 'shop_closed', 'Ce pressing ne prend pas de commande');
          const { rows: products } = await tx.query<{
            id: string;
            title: string;
            price: number;
            category_id: string;
          }>(
            `SELECT id, title, price::int AS price, category_id FROM products
             WHERE id = ANY($1::uuid[]) AND seller_id = $2 AND status = 'published'
               AND category_id = $3`,
            [body.items.map((i) => i.productId), body.sellerId, PRESSING_CATEGORY],
          );
          if (products.length !== body.items.length)
            throw new HttpError(422, 'product_unavailable', 'Une pièce n’est plus proposée');
          const rules = await loadCommissionRules(tx);
          const paths = await loadCategoryPaths(tx);
          const lines = body.items.map((i) => {
            const p = products.find((x) => x.id === i.productId)!;
            const rateBps = resolveCommissionRate(
              rules,
              { sellerId: body.sellerId, categoryPath: paths.get(p.category_id) ?? [] },
              t,
            );
            const lineTotal = p.price * i.quantity;
            return {
              p,
              quantity: i.quantity,
              lineTotal,
              rateBps,
              commission: lineCommission(lineTotal, rateBps),
            };
          });
          const total = sum(lines.map((l) => l.lineTotal));
          if (total < LAUNDRY.minOrder)
            throw new HttpError(
              422,
              'laundry_min_order',
              `Commande minimale : ${LAUNDRY.minOrder.toLocaleString('fr-FR')} FCFA`,
            );
          const commission = sum(lines.map((l) => l.commission));
          const { rows: checkouts } = await tx.query<{ id: string }>(
            `INSERT INTO checkouts (buyer_id, items_total, delivery_total, grand_total, expires_at, created_at)
             VALUES ($1, $2, 0, $2, $3, $4) RETURNING id`,
            [user.id, total, addMinutes(t, ctx.config.payments.ttlMinutes), t],
          );
          const checkoutId = checkouts[0]!.id;
          const laundry: LaundryData = {
            collectAt: collectAt.toISOString(),
            landmark: body.landmark,
            note: body.note || null,
            pieces: sum(lines.map((l) => l.quantity)),
            collectedAt: null,
            readyAt: null,
          };
          const { rows: orders } = await tx.query<{ id: string }>(
            `INSERT INTO orders (public_ref, checkout_id, buyer_id, seller_id, kind, items_subtotal, delivery_fee,
                                 courier_share, commission_total, total, delivery_mode, delivery_zone_id,
                                 shipping_address, laundry, created_at)
             VALUES ($1, $2, $3, $4, 'laundry', $5, 0, 0, $6, $5, 'home', $7, $8, $9, $10) RETURNING id`,
            [
              publicOrderRef(),
              checkoutId,
              user.id,
              body.sellerId,
              total,
              commission,
              body.zoneId,
              {
                landmark: body.landmark,
                ...(body.location ? { location: body.location } : {}),
              },
              laundry,
              t,
            ],
          );
          const orderId = orders[0]!.id;
          for (const l of lines)
            await tx.query(
              `INSERT INTO order_items (order_id, product_id, title_snapshot, unit_price, quantity, line_total,
                                        commission_rate_bps, commission_amount)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
              [
                orderId,
                l.p.id,
                l.p.title,
                l.p.price,
                l.quantity,
                l.lineTotal,
                l.rateBps,
                l.commission,
              ],
            );
          await tx.query(
            `INSERT INTO order_status_history (order_id, from_status, to_status, event, actor_id, actor_role, created_at)
             VALUES ($1, NULL, 'pending_payment', 'laundry_ordered', $2, 'buyer', $3)`,
            [orderId, user.id, t],
          );
          return { checkoutId, orderId, total };
        });
        return reply.status(201).send(result);
      });
    });

    // ---------------- Pressing ----------------
    app.register(async (seller) => {
      seller.addHook('preHandler', requireAuth(ctx));
      seller.addHook('preHandler', requireRole('seller'));

      const step = (field: 'collectedAt' | 'readyAt') => async (request: FastifyRequest) => {
        const { id } = IdParam.parse(request.params);
        const a = actor(request, 'seller');
        return withTx(ctx.pool, async (tx) => {
          const shop = await shopOf(tx, a.userId);
          const order = await lockOrder(tx, id);
          if (order.seller_id !== shop.id || order.kind !== 'laundry') throw notFound('Commande');
          if (order.status !== 'preparing')
            throw new HttpError(409, 'not_in_progress', 'Commande pas en cours');
          const l = order.laundry!;
          if (field === 'collectedAt' && l.collectedAt)
            throw new HttpError(409, 'already_collected', 'Linge déjà collecté');
          if (field === 'readyAt' && (!l.collectedAt || l.readyAt))
            throw new HttpError(409, 'not_collected', 'Linge pas encore collecté');
          const at = now();
          const next = { ...l, [field]: at.toISOString() };
          await tx.query('UPDATE orders SET laundry = $2 WHERE id = $1', [id, next]);
          await publish(
            tx,
            field === 'collectedAt' ? 'order.laundry_collected' : 'order.laundry_ready',
            { type: 'order', id },
            {},
            at,
          );
          return { id, status: order.status, laundry: next };
        });
      };

      /** Le coursier a collecté le linge chez le client. */
      seller.post('/v1/seller/laundry/:id/collected', step('collectedAt'));
      /** Linge lavé et repassé : en route vers le client (qui prépare son code). */
      seller.post('/v1/seller/laundry/:id/ready', step('readyAt'));
    });
  };
}

import { assertBudget, DomainError, ERRAND, isInCongo, parseCongoMobile } from '@zandu/domain';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { withTx, type Db } from '../../db/pool.js';
import { addMinutes } from '../../lib/clock.js';
import { publicOrderRef } from '../../lib/crypto.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { claimIdempotency, completeIdempotency } from '../../lib/idempotency.js';
import { currentUser, requireAuth } from '../auth/guards.js';
import { orderViews, type ErrandData } from '../orders/orders.service.js';
import { errandActions, platformShop } from '../parcels/parcels.routes.js';

const Point = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000).optional(),
});
const ErrandBody = z.object({
  market: z.object({
    zoneId: z.uuid(),
    /** « Grand marché de Pointe-Noire », « Marché Tié-Tié »… */
    name: z.string().trim().min(3).max(80),
  }),
  lines: z.array(z.string().trim().min(2).max(120)).min(1).max(ERRAND.maxLines),
  budget: z.int(),
  note: z.string().trim().max(300).optional(),
  delivery: z.object({
    zoneId: z.uuid(),
    landmark: z.string().trim().min(5).max(300),
    location: Point.optional(),
    recipientName: z.string().trim().min(2).max(80).optional(),
    phone: z.string().trim().min(6).max(20).optional(),
  }),
});

/** Prix de la course : livraison du marché à chez le client + frais de courses. */
export async function errandFee(db: Db, marketZoneId: string, toZoneId: string) {
  const { rows } = await db.query<{ price: number; courier_share: number }>(
    `SELECT price::int AS price, courier_share::int AS courier_share FROM delivery_rates
     WHERE from_zone_id = $1 AND to_zone_id = $2 AND mode = 'home' AND active`,
    [marketZoneId, toZoneId],
  );
  if (!rows[0])
    throw new HttpError(422, 'delivery_unavailable', 'Zandu ne livre pas encore depuis ce marché');
  return {
    fee: rows[0].price + ERRAND.serviceFee,
    courierShare: rows[0].courier_share + ERRAND.courierExtra,
  };
}

const budgetOk = (budget: number) => {
  try {
    assertBudget(budget);
  } catch (error) {
    if (error instanceof DomainError) throw new HttpError(422, error.code, error.message);
    throw error;
  }
};

/**
 * Courses au marché : le client écrit sa liste et fixe un budget ; il paie le budget et la
 * course. Un livreur accepte, achète, saisit le montant du ticket avec sa photo : le reste du
 * budget est remboursé aussitôt. À la remise (code reçu par SMS), le livreur est remboursé de
 * ses achats et payé pour la course.
 */
export function errandRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    app.addHook('preHandler', requireAuth(ctx));
    const now = () => ctx.clock.now();

    app.get('/v1/errands/quote', async (request) => {
      const q = z
        .object({ marketZoneId: z.uuid(), toZoneId: z.uuid(), budget: z.coerce.number().int() })
        .parse(request.query);
      budgetOk(q.budget);
      const { fee } = await errandFee(ctx.pool, q.marketZoneId, q.toZoneId);
      return { fee, budget: q.budget, total: q.budget + fee, currency: 'XAF' };
    });

    app.post('/v1/errands', async (request, reply) => {
      const body = ErrandBody.parse(request.body);
      budgetOk(body.budget);
      const user = currentUser(request);
      const idempotencyKey = request.headers['idempotency-key'] as string | undefined;
      const phone = parseCongoMobile(body.delivery.phone ?? user.phone).e164;
      const location = body.delivery.location;
      if (location && !isInCongo(location))
        throw new HttpError(
          422,
          'location_out_of_area',
          'Le repère sur la carte est hors du Congo',
        );
      const checkoutId = await withTx(ctx.pool, async (tx) => {
        const previous = await claimIdempotency(tx, {
          userId: user.id,
          key: idempotencyKey,
          method: 'POST',
          path: '/v1/errands',
          body,
        });
        if (previous) return previous;
        const t = now();
        const price = await errandFee(tx, body.market.zoneId, body.delivery.zoneId);
        const { rows: names } = await tx.query<{ full_name: string | null }>(
          'SELECT full_name FROM users WHERE id = $1',
          [user.id],
        );
        const name = body.delivery.recipientName ?? names[0]?.full_name?.trim() ?? 'Client Zandu';
        const shopId = await platformShop(tx, body.market.zoneId);
        const total = body.budget + price.fee;
        const { rows: checkouts } = await tx.query<{ id: string }>(
          `INSERT INTO checkouts (buyer_id, items_total, delivery_total, grand_total, expires_at, created_at)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [
            user.id,
            body.budget,
            price.fee,
            total,
            addMinutes(t, ctx.config.payments.ttlMinutes),
            t,
          ],
        );
        const id = checkouts[0]!.id;
        const errand: ErrandData = {
          lines: body.lines,
          budget: body.budget,
          market: body.market.name,
          note: body.note || null,
          spent: null,
          receiptKey: null,
          purchasedAt: null,
        };
        const { rows: orders } = await tx.query<{ id: string }>(
          `INSERT INTO orders (public_ref, checkout_id, buyer_id, seller_id, kind, items_subtotal, delivery_fee,
                               courier_share, commission_total, total, delivery_mode, delivery_zone_id,
                               shipping_address, pickup_zone_id, pickup_address, errand, created_at)
           VALUES ($1, $2, $3, $4, 'errand', $5, $6, $7, 0, $8, 'home', $9, $10, $11, $12, $13, $14)
           RETURNING id`,
          [
            publicOrderRef(),
            id,
            user.id,
            shopId,
            body.budget,
            price.fee,
            price.courierShare,
            total,
            body.delivery.zoneId,
            {
              recipientName: name,
              phone,
              landmark: body.delivery.landmark,
              ...(location
                ? {
                    location: {
                      lat: Math.round(location.lat * 1e6) / 1e6,
                      lng: Math.round(location.lng * 1e6) / 1e6,
                    },
                  }
                : {}),
            },
            body.market.zoneId,
            { name: body.market.name, phone, landmark: body.market.name },
            errand,
            t,
          ],
        );
        await tx.query(
          `INSERT INTO order_status_history (order_id, from_status, to_status, event, actor_id, actor_role, created_at)
           VALUES ($1, NULL, 'pending_payment', 'errand_created', $2, 'buyer', $3)`,
          [orders[0]!.id, user.id, t],
        );
        await completeIdempotency(tx, user.id, idempotencyKey!, id);
        return id;
      });
      const [order] = await orderViews(ctx.pool, 'o.checkout_id = $1', [checkoutId]);
      return reply.status(201).send({ checkoutId, orderId: order!.id, total: order!.total });
    });

    app.get('/v1/errands', async (request) => {
      const items = await orderViews(ctx.pool, `o.buyer_id = $1 AND o.kind = 'errand'`, [
        currentUser(request).id,
      ]);
      return { items };
    });

    /** Photo du ticket de caisse (lien privé de 10 minutes), pour le client et le livreur. */
    app.get('/v1/errands/:id/receipt', async (request) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const user = currentUser(request);
      const { rows } = await ctx.pool.query<{ key: string | null }>(
        `SELECT o.errand->>'receiptKey' AS key FROM orders o
         LEFT JOIN deliveries d ON d.order_id = o.id
         LEFT JOIN riders r ON r.id = d.rider_id
         WHERE o.id = $1 AND o.kind = 'errand' AND (o.buyer_id = $2 OR r.user_id = $2)`,
        [id, user.id],
      );
      if (!rows[0]?.key) throw notFound('Ticket');
      const url = await ctx.storage.presignDownload({
        bucket: 'private',
        key: rows[0].key,
        expiresInSeconds: 600,
      });
      return { url };
    });

    // Le client n'a pas de code de retrait à saisir : le livreur achète, puis part.
    app.register(errandActions(ctx, '/v1/errands', 'errand'));
  };
}

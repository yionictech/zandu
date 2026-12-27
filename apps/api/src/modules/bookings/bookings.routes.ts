import {
  arrivalOpen,
  pickupOpen,
  isInCongo,
  lineCommission,
  parseCongoMobile,
  resolveCommissionRate,
} from '@zandu/domain';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { withTx, type Db } from '../../db/pool.js';
import { addMinutes } from '../../lib/clock.js';
import { publicOrderRef, safeEqualHex } from '../../lib/crypto.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { actor, currentUser, requireAuth, requireRole } from '../auth/guards.js';
import { loadCategoryPaths, loadCommissionRules } from '../checkout/checkout.service.js';
import { COVER_KEY_SQL } from '../media/media.service.js';
import { publish } from '../notifications/outbox.js';
import { applyOrderEvent, handoverHash, lockOrder } from '../orders/orders.service.js';
import { shopOf } from '../seller/seller.routes.js';
import type { RentalData } from '../rentals/rentals.routes.js';
import type { StayData } from '../stays/stays.routes.js';

const IdParam = z.object({ id: z.uuid() });

const BookingBody = z.object({
  productId: z.uuid(),
  description: z.string().trim().min(5).max(1000),
  zoneId: z.uuid(),
  landmark: z.string().trim().min(5).max(300),
  location: z
    .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
    .optional(),
  wantedAt: z.iso.datetime(),
  phone: z.string().trim().min(6).max(20).optional(),
});

/** Demande de devis vue par le client ou l'artisan (le téléphone du client reste privé). */
async function bookingViews(db: Db, where: string, params: unknown[], forSeller: boolean) {
  const { rows } = await db.query(
    `SELECT b.id, b.status, b.description, b.wanted_at AS "wantedAt", b.created_at AS "createdAt",
            b.quote_amount::int AS "quoteAmount", b.quote_note AS "quoteNote", b.slot_at AS "slotAt",
            b.quoted_at AS "quotedAt", b.decline_reason AS "declineReason", b.order_id AS "orderId",
            json_build_object('id', p.id, 'title', p.title, 'price', p.price::int) AS product,
            json_build_object('id', s.id, 'shopName', s.shop_name) AS artisan,
            z.name AS zone, z.city,
            ${forSeller ? `b.address->>'landmark'` : `b.address->>'landmark'`} AS landmark,
            ${forSeller ? `split_part(coalesce(u.full_name, 'Client'), ' ', 1)` : `NULL`} AS "clientName",
            (SELECT o.status FROM orders o WHERE o.id = b.order_id) AS "orderStatus"
     FROM booking_requests b
     JOIN products p ON p.id = b.product_id
     JOIN seller_profiles s ON s.id = b.seller_id
     JOIN delivery_zones z ON z.id = b.zone_id
     JOIN users u ON u.id = b.buyer_id
     WHERE ${where}
     ORDER BY b.created_at DESC LIMIT 100`,
    params,
  );
  return rows;
}

/**
 * Artisans à domicile. Le client demande un devis pour une prestation ; l'artisan répond par
 * un prix et un créneau (ou refuse) ; le client accepte et paie (séquestre). Le jour venu,
 * travail fini, le client donne à l'artisan le code reçu par SMS : l'artisan le saisit et le
 * paiement est libéré comme pour un achat.
 */
export function bookingRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    const now = () => ctx.clock.now();

    /** Annuaire : artisans de la ville, avec leurs prestations, note et quartier. */
    app.get('/v1/artisans', async (request) => {
      const { city } = z.object({ city: z.string().max(60).optional() }).parse(request.query);
      const { rows } = await ctx.pool.query<{ coverImage: string | null }>(
        `SELECT s.id, s.shop_name AS "shopName", s.slug, s.city, z.name AS zone,
                s.verification_status = 'verified' AS verified,
                s.rating_avg::float AS "ratingAvg", s.rating_count AS "ratingCount",
                s.opening_hours AS "openingHours",
                (SELECT coalesce(json_agg(p.title ORDER BY p.published_at DESC), '[]')
                   FROM products p WHERE p.seller_id = s.id AND p.status = 'published') AS prestations,
                (SELECT ${COVER_KEY_SQL} FROM products p
                  WHERE p.seller_id = s.id AND p.status = 'published'
                  ORDER BY p.published_at DESC LIMIT 1) AS "coverImage"
         FROM seller_profiles s JOIN delivery_zones z ON z.id = s.pickup_zone_id
         WHERE s.shop_type = 'artisan' AND s.is_open AND s.verification_status <> 'suspended'
           AND ($1::text IS NULL OR s.city = $1)
         ORDER BY s.rating_avg DESC NULLS LAST, s.shop_name LIMIT 100`,
        [city ?? null],
      );
      return {
        items: rows
          .filter((r) => (r as unknown as { prestations: string[] }).prestations.length > 0)
          .map((r) => ({
            ...r,
            coverImage: r.coverImage ? ctx.storage.publicUrl(r.coverImage) : null,
          })),
      };
    });

    app.register(async (auth) => {
      auth.addHook('preHandler', requireAuth(ctx));

      auth.post('/v1/bookings', async (request, reply) => {
        const body = BookingBody.parse(request.body);
        const user = currentUser(request);
        const wantedAt = new Date(body.wantedAt);
        if (wantedAt.getTime() < now().getTime() - 60 * 60_000)
          throw new HttpError(422, 'date_in_past', 'Choisissez une date à venir');
        if (body.location && !isInCongo(body.location))
          throw new HttpError(422, 'location_out_of_area', 'Le repère est hors du Congo');
        const phone = parseCongoMobile(body.phone ?? user.phone).e164;
        const { rows: products } = await ctx.pool.query<{
          seller_id: string;
          seller_user_id: string;
          shop_type: string;
        }>(
          `SELECT p.seller_id, s.user_id AS seller_user_id, s.shop_type
           FROM products p JOIN seller_profiles s ON s.id = p.seller_id
           WHERE p.id = $1 AND p.status = 'published' AND s.is_open`,
          [body.productId],
        );
        const product = products[0];
        if (!product || product.shop_type !== 'artisan')
          throw new HttpError(409, 'product_unavailable', 'Prestation indisponible');
        if (product.seller_user_id === user.id)
          throw new HttpError(409, 'own_product', 'Vous ne pouvez pas vous réserver vous-même');
        const { rows: names } = await ctx.pool.query<{ full_name: string | null }>(
          'SELECT full_name FROM users WHERE id = $1',
          [user.id],
        );
        const { rows } = await ctx.pool.query<{ id: string }>(
          `INSERT INTO booking_requests (buyer_id, seller_id, product_id, description, zone_id, address,
                                         wanted_at, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [
            user.id,
            product.seller_id,
            body.productId,
            body.description,
            body.zoneId,
            {
              recipientName: names[0]?.full_name?.trim() || 'Client Zandu',
              phone,
              landmark: body.landmark,
              ...(body.location ? { location: body.location } : {}),
            },
            wantedAt,
            now(),
          ],
        );
        await withTx(ctx.pool, (tx) =>
          publish(tx, 'booking.requested', { type: 'booking', id: rows[0]!.id }, {}, now()),
        );
        const [view] = await bookingViews(ctx.pool, 'b.id = $1', [rows[0]!.id], false);
        return reply.status(201).send(view);
      });

      auth.get('/v1/bookings', async (request) => ({
        items: await bookingViews(ctx.pool, 'b.buyer_id = $1', [currentUser(request).id], false),
      }));

      auth.post('/v1/bookings/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { rowCount } = await ctx.pool.query(
          `UPDATE booking_requests SET status = 'cancelled'
           WHERE id = $1 AND buyer_id = $2 AND status IN ('requested', 'quoted')`,
          [id, currentUser(request).id],
        );
        if (!rowCount) throw new HttpError(409, 'not_cancellable', 'Demande déjà traitée');
        return { id, status: 'cancelled' };
      });

      /**
       * Accepter le devis : crée la commande (une ligne : la prestation au prix du devis) et le
       * panier à payer par Mobile Money.
       */
      auth.post('/v1/bookings/:id/accept', async (request, reply) => {
        const { id } = IdParam.parse(request.params);
        const user = currentUser(request);
        const t = now();
        const result = await withTx(ctx.pool, async (tx) => {
          const { rows } = await tx.query<{
            id: string;
            status: string;
            seller_id: string;
            product_id: string;
            title: string;
            category_id: string;
            quote_amount: number;
            slot_at: Date;
            description: string;
            zone_id: string;
            address: Record<string, unknown>;
            wanted_at: Date;
          }>(
            `SELECT b.*, b.quote_amount::int AS quote_amount, p.title, p.category_id
             FROM booking_requests b JOIN products p ON p.id = b.product_id
             WHERE b.id = $1 AND b.buyer_id = $2 FOR UPDATE OF b`,
            [id, user.id],
          );
          const b = rows[0];
          if (!b) throw notFound('Demande');
          if (b.status !== 'quoted')
            throw new HttpError(409, 'no_quote', "L'artisan n'a pas encore envoyé de devis");
          const rateBps = resolveCommissionRate(
            await loadCommissionRules(tx),
            {
              sellerId: b.seller_id,
              categoryPath: (await loadCategoryPaths(tx)).get(b.category_id) ?? [],
            },
            t,
          );
          const commission = lineCommission(b.quote_amount, rateBps);
          const { rows: checkouts } = await tx.query<{ id: string }>(
            `INSERT INTO checkouts (buyer_id, items_total, delivery_total, grand_total, expires_at, created_at)
             VALUES ($1, $2, 0, $2, $3, $4) RETURNING id`,
            [user.id, b.quote_amount, addMinutes(t, ctx.config.payments.ttlMinutes), t],
          );
          const checkoutId = checkouts[0]!.id;
          const { rows: orders } = await tx.query<{ id: string }>(
            `INSERT INTO orders (public_ref, checkout_id, buyer_id, seller_id, kind, items_subtotal, delivery_fee,
                                 courier_share, commission_total, total, delivery_mode, delivery_zone_id,
                                 shipping_address, booking, created_at)
             VALUES ($1, $2, $3, $4, 'booking', $5, 0, 0, $6, $5, 'home', $7, $8, $9, $10) RETURNING id`,
            [
              publicOrderRef(),
              checkoutId,
              user.id,
              b.seller_id,
              b.quote_amount,
              commission,
              b.zone_id,
              b.address,
              {
                requestId: b.id,
                slotAt: b.slot_at,
                description: b.description,
                landmark: b.address.landmark,
              },
              t,
            ],
          );
          const orderId = orders[0]!.id;
          await tx.query(
            `INSERT INTO order_items (order_id, product_id, title_snapshot, unit_price, quantity, line_total,
                                      commission_rate_bps, commission_amount)
             VALUES ($1, $2, $3, $4, 1, $4, $5, $6)`,
            [orderId, b.product_id, b.title, b.quote_amount, rateBps, commission],
          );
          await tx.query(
            `INSERT INTO order_status_history (order_id, from_status, to_status, event, actor_id, actor_role, created_at)
             VALUES ($1, NULL, 'pending_payment', 'booking_accepted', $2, 'buyer', $3)`,
            [orderId, user.id, t],
          );
          await tx.query(
            `UPDATE booking_requests SET status = 'accepted', order_id = $2 WHERE id = $1`,
            [id, orderId],
          );
          return { checkoutId, orderId, total: b.quote_amount };
        });
        return reply.status(201).send(result);
      });
    });

    // ---------------- Artisan ----------------
    app.register(async (seller) => {
      seller.addHook('preHandler', requireAuth(ctx));
      seller.addHook('preHandler', requireRole('seller'));

      seller.get('/v1/seller/bookings', async (request) => {
        const shop = await shopOf(ctx.pool, actor(request, 'seller').userId);
        return { items: await bookingViews(ctx.pool, 'b.seller_id = $1', [shop.id], true) };
      });

      seller.post('/v1/seller/bookings/:id/quote', async (request) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({
            amount: z.int().positive().max(10_000_000),
            slotAt: z.iso.datetime(),
            note: z.string().trim().max(500).optional(),
          })
          .parse(request.body);
        const shop = await shopOf(ctx.pool, actor(request, 'seller').userId);
        const { rowCount } = await ctx.pool.query(
          `UPDATE booking_requests SET status = 'quoted', quote_amount = $3, slot_at = $4,
                  quote_note = $5, quoted_at = $6
           WHERE id = $1 AND seller_id = $2 AND status IN ('requested', 'quoted')`,
          [id, shop.id, body.amount, new Date(body.slotAt), body.note || null, now()],
        );
        if (!rowCount) throw new HttpError(409, 'not_quotable', 'Demande déjà traitée');
        await withTx(ctx.pool, (tx) =>
          publish(tx, 'booking.quoted', { type: 'booking', id }, {}, now()),
        );
        const [view] = await bookingViews(ctx.pool, 'b.id = $1', [id], true);
        return view;
      });

      seller.post('/v1/seller/bookings/:id/decline', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { reason } = z
          .object({ reason: z.string().trim().min(3).max(300) })
          .parse(request.body);
        const shop = await shopOf(ctx.pool, actor(request, 'seller').userId);
        const { rowCount } = await ctx.pool.query(
          `UPDATE booking_requests SET status = 'declined', decline_reason = $3
           WHERE id = $1 AND seller_id = $2 AND status IN ('requested', 'quoted')`,
          [id, shop.id, reason],
        );
        if (!rowCount) throw new HttpError(409, 'not_declinable', 'Demande déjà traitée');
        await withTx(ctx.pool, (tx) =>
          publish(tx, 'booking.declined', { type: 'booking', id }, {}, now()),
        );
        return { id, status: 'declined' };
      });

      /** Travail terminé : l'artisan saisit le code que le client lui donne. */
      seller.post('/v1/seller/orders/:id/job-done', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { code } = z.object({ code: z.string().regex(/^\d{6}$/) }).parse(request.body);
        const a = actor(request, 'seller');
        const result = await withTx(ctx.pool, async (tx) => {
          const shop = await shopOf(tx, a.userId);
          const order = await lockOrder(tx, id);
          if (
            order.seller_id !== shop.id ||
            (order.kind !== 'booking' &&
              order.kind !== 'laundry' &&
              order.kind !== 'stay' &&
              order.kind !== 'rental')
          )
            throw notFound('Commande');
          // Hôtel : la clé contre le code, à partir du jour d'arrivée seulement.
          if (
            order.kind === 'stay' &&
            order.status === 'preparing' &&
            !arrivalOpen((order.stay as StayData).checkIn, now())
          )
            return { error: 'arrival_closed' as const };
          // Location : les clés contre le code, le jour du retrait ; le retour se confirme ensuite.
          const rental = order.kind === 'rental' ? (order.rental as RentalData) : null;
          if (rental && (rental.pickedUpAt || order.status !== 'preparing'))
            throw new HttpError(409, 'already_picked_up', 'Le véhicule a déjà été retiré');
          if (rental && !pickupOpen(rental.start, now()))
            return { error: 'arrival_closed' as const };
          const { rows } = await tx.query<{
            id: string;
            handover_code_hash: string;
            handover_attempts: number;
          }>(
            'SELECT id, handover_code_hash, handover_attempts FROM deliveries WHERE order_id = $1 FOR UPDATE',
            [id],
          );
          const d = rows[0];
          if (!d) throw new HttpError(409, 'not_paid', 'Rendez-vous pas encore payé');
          if (d.handover_attempts >= ctx.config.handoverMaxAttempts)
            return { error: 'handover_locked' as const };
          if (!safeEqualHex(d.handover_code_hash, handoverHash(ctx, id, code))) {
            await tx.query(
              'UPDATE deliveries SET handover_attempts = handover_attempts + 1 WHERE id = $1',
              [d.id],
            );
            return { error: 'invalid_handover_code' as const };
          }
          await tx.query(
            `UPDATE deliveries SET status = 'delivered', delivered_at = $2 WHERE id = $1`,
            [d.id, now()],
          );
          if (rental) {
            await tx.query(
              `UPDATE orders SET rental = jsonb_set(rental, '{pickedUpAt}', to_jsonb($2::text))
               WHERE id = $1`,
              [id, now().toISOString()],
            );
            await publish(tx, 'order.picked_up', { type: 'order', id }, {}, now());
            return { id, status: order.status };
          }
          return applyOrderEvent(ctx, tx, id, { type: 'job_done' }, a);
        });
        if ('error' in result && result.error === 'arrival_closed')
          throw new HttpError(
            409,
            'arrival_closed',
            'La remise des clés se confirme le jour prévu (arrivée ou retrait)',
          );
        if ('error' in result)
          throw result.error === 'handover_locked'
            ? new HttpError(423, 'handover_locked', 'Trop de codes erronés : contactez le support')
            : new HttpError(422, 'invalid_handover_code', 'Code du client incorrect');
        return { id: result.id, status: result.status };
      });
    });
  };
}

import {
  DomainError,
  lineCommission,
  resolveCommissionRate,
  stayCancellable,
  stayDatesError,
  stayNights,
  stayNoShow,
  STAYS,
} from '@zandu/domain';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { SYSTEM, type AppContext } from '../../context.js';
import { withTx, type Db } from '../../db/pool.js';
import { addMinutes } from '../../lib/clock.js';
import { publicOrderRef } from '../../lib/crypto.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { actor, currentUser, requireAuth, requireRole } from '../auth/guards.js';
import { loadCommissionRules } from '../checkout/checkout.service.js';
import { applyOrderEvent, lockOrder } from '../orders/orders.service.js';
import { shopOf } from '../seller/seller.routes.js';
import { consumeUpload } from '../uploads/uploads.service.js';

export const HOTELS_CATEGORY = '10000000-0000-4000-8000-000000000017';
const IdParam = z.object({ id: z.uuid() });
const City = z.enum(['Brazzaville', 'Pointe-Noire']);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Amenity = z.enum(STAYS.amenities);
const Kind = z.enum(['hotel', 'guesthouse']);

/** Séjour figé dans la commande. */
export interface StayData {
  hotelId: string;
  hotel: string;
  hotelKind: 'hotel' | 'guesthouse';
  address: string;
  city: string;
  roomId: string;
  room: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  rooms: number;
  guests: number;
  pricePerNight: number;
  note: string | null;
}

interface HotelRow {
  id: string;
  name: string;
  slug: string;
  city: string;
  zone: string;
  verified: boolean;
  rating_avg: number | null;
  rating_count: number;
  kind: 'hotel' | 'guesthouse';
  address: string;
  landmark: string;
  description: string;
  amenities: string[];
}
interface RoomRow {
  id: string;
  seller_id: string;
  name: string;
  description: string;
  guests: number;
  price: number;
  quantity: number;
  photo_key: string | null;
  active: boolean;
  left: number;
}

const HOTEL_SELECT = `SELECT s.id, s.shop_name AS name, s.slug, s.city, z.name AS zone,
       s.verification_status = 'verified' AS verified, s.rating_avg::float AS rating_avg,
       s.rating_count, h.kind, h.address, h.landmark, h.description, h.amenities
  FROM seller_profiles s JOIN hotel_profiles h ON h.seller_id = s.id
  JOIN delivery_zones z ON z.id = s.pickup_zone_id`;

/**
 * Types de chambres et chambres libres sur toutes les nuits [arrivée, départ) : la nuit la plus
 * remplie compte. Les réservations en attente de paiement tiennent la chambre 15 min.
 */
async function roomsOf(
  db: Db,
  sellerIds: string[],
  dates: { checkIn: string; checkOut: string } | null,
  onlyActive = true,
): Promise<RoomRow[]> {
  if (!sellerIds.length) return [];
  const { rows } = await db.query<RoomRow>(
    `SELECT r.id, r.seller_id, r.name, r.description, r.guests, r.price::int AS price, r.quantity,
            r.photo_key, r.active,
            r.quantity - CASE WHEN $2::date IS NULL THEN 0 ELSE coalesce((
              SELECT max(used) FROM (
                SELECT sum(b.rooms)::int AS used
                FROM generate_series($2::date, $3::date - 1, interval '1 day') AS night
                JOIN room_bookings b ON b.room_id = r.id
                  AND b.check_in <= night::date AND b.check_out > night::date
                JOIN orders o ON o.id = b.order_id AND o.status NOT IN ('cancelled', 'refunded')
                GROUP BY night) n), 0) END AS left
     FROM hotel_rooms r
     WHERE r.seller_id = ANY($1) AND (r.active OR NOT $4)
     ORDER BY r.position, r.price`,
    [sellerIds, dates?.checkIn ?? null, dates?.checkOut ?? null, onlyActive],
  );
  return rows.map((r) => ({ ...r, left: Math.max(0, r.left) }));
}

function roomView(ctx: AppContext, r: RoomRow) {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    guests: r.guests,
    price: r.price,
    quantity: r.quantity,
    left: r.left,
    active: r.active,
    photo: r.photo_key ? ctx.storage.publicUrl(r.photo_key) : null,
  };
}

function hotelView(ctx: AppContext, h: HotelRow, rooms: RoomRow[]) {
  const own = rooms.filter((r) => r.seller_id === h.id);
  const photo = own.find((r) => r.photo_key)?.photo_key ?? null;
  return {
    id: h.id,
    name: h.name,
    slug: h.slug,
    kind: h.kind,
    city: h.city,
    zone: h.zone,
    address: h.address,
    landmark: h.landmark,
    description: h.description,
    amenities: h.amenities as Array<(typeof STAYS.amenities)[number]>,
    verified: h.verified,
    ratingAvg: h.rating_avg,
    ratingCount: h.rating_count,
    priceFrom: own.length ? Math.min(...own.map((r) => r.price)) : 0,
    available: own.some((r) => r.left > 0),
    photo: photo ? ctx.storage.publicUrl(photo) : null,
    rooms: own.map((r) => roomView(ctx, r)),
  };
}

const datesError = (checkIn: string, checkOut: string, now: Date) => {
  const error = stayDatesError(checkIn, checkOut, now);
  if (!error) return;
  const messages = {
    bad_dates: 'Le départ doit suivre l’arrivée',
    in_past: 'Choisissez une arrivée à partir d’aujourd’hui',
    too_long: `${STAYS.maxNights} nuits au plus`,
    too_far: `Réservation jusqu’à ${STAYS.maxAdvanceDays} jours à l’avance`,
  } as const;
  throw new HttpError(422, error, messages[error]);
};

/**
 * Hôtels et maisons d'hôtes : établissements de la ville, chambres libres aux dates choisies,
 * réservation payée d'avance, annulation jusqu'à 48 h avant ; côté hôte, sa fiche, ses
 * chambres, ses réservations, et l'arrivée confirmée avec le code du client
 * (POST /v1/seller/orders/{id}/job-done, comme chez un artisan).
 */
export function staysRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    const now = () => ctx.clock.now();
    const DatesQuery = z
      .object({ checkIn: Day.optional(), checkOut: Day.optional() })
      .refine((q) => !q.checkIn === !q.checkOut, 'checkIn et checkOut vont ensemble');

    app.get('/v1/hotels', async (request) => {
      const q = z
        .object({
          city: City.optional(),
          checkIn: Day.optional(),
          checkOut: Day.optional(),
          guests: z.coerce.number().int().min(1).max(STAYS.maxGuests).optional(),
        })
        .refine((x) => !x.checkIn === !x.checkOut, 'checkIn et checkOut vont ensemble')
        .parse(request.query);
      const dates = q.checkIn ? { checkIn: q.checkIn, checkOut: q.checkOut! } : null;
      if (dates) datesError(dates.checkIn, dates.checkOut, now());
      const { rows } = await ctx.pool.query<HotelRow>(
        `${HOTEL_SELECT}
         WHERE s.shop_type = 'hotel' AND s.is_open AND s.verification_status <> 'suspended'
           AND ($1::text IS NULL OR s.city = $1)
         ORDER BY s.rating_avg DESC NULLS LAST, s.shop_name LIMIT 100`,
        [q.city ?? null],
      );
      const rooms = (
        await roomsOf(
          ctx.pool,
          rows.map((r) => r.id),
          dates,
        )
      ).filter((r) => !q.guests || r.guests >= q.guests);
      return {
        items: rows
          .map((h) => hotelView(ctx, h, rooms))
          .filter((h) => h.rooms.length > 0)
          .map(({ rooms: _rooms, ...h }) => h),
      };
    });

    app.get('/v1/hotels/:id', async (request) => {
      const { id } = IdParam.parse(request.params);
      const q = DatesQuery.parse(request.query);
      const dates = q.checkIn ? { checkIn: q.checkIn, checkOut: q.checkOut! } : null;
      if (dates) datesError(dates.checkIn, dates.checkOut, now());
      const { rows } = await ctx.pool.query<HotelRow>(
        `${HOTEL_SELECT} WHERE s.id = $1 AND s.shop_type = 'hotel'`,
        [id],
      );
      if (!rows[0]) throw notFound('Établissement');
      return hotelView(ctx, rows[0], await roomsOf(ctx.pool, [id], dates));
    });

    app.register(async (auth) => {
      auth.addHook('preHandler', requireAuth(ctx));

      /** Réserver : une commande à payer ; le code d'arrivée part par SMS après le paiement. */
      auth.post('/v1/hotels/:id/bookings', async (request, reply) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({
            roomId: z.uuid(),
            checkIn: Day,
            checkOut: Day,
            rooms: z.int().min(1).max(STAYS.maxRooms).default(1),
            guests: z
              .int()
              .min(1)
              .max(STAYS.maxGuests * STAYS.maxRooms),
            guestName: z.string().trim().min(2).max(80).optional(),
            note: z.string().trim().max(300).optional(),
          })
          .parse(request.body);
        const user = currentUser(request);
        const t = now();
        datesError(body.checkIn, body.checkOut, t);
        const result = await withTx(ctx.pool, async (tx) => {
          // Verrou du type de chambre : deux clients ne réservent jamais la même dernière chambre.
          const { rows: locked } = await tx.query<{
            id: string;
            seller_id: string;
          }>('SELECT id, seller_id FROM hotel_rooms WHERE id = $1 AND active FOR UPDATE', [
            body.roomId,
          ]);
          if (!locked[0] || locked[0].seller_id !== id) throw notFound('Chambre');
          const { rows: hotels } = await tx.query<
            HotelRow & { user_id: string; zone_id: string; is_open: boolean; status: string }
          >(
            `${HOTEL_SELECT.replace(
              'h.amenities',
              'h.amenities, s.user_id, s.pickup_zone_id AS zone_id, s.is_open, s.verification_status AS status',
            )} WHERE s.id = $1`,
            [id],
          );
          const hotel = hotels[0];
          if (!hotel || !hotel.is_open || hotel.status === 'suspended')
            throw new HttpError(
              409,
              'hotel_unavailable',
              'Cet établissement ne prend pas de réservation',
            );
          if (hotel.user_id === user.id)
            throw new HttpError(409, 'own_hotel', 'Vous ne pouvez pas réserver chez vous');
          const room = (await roomsOf(tx, [id], body)).filter((r) => r.id === body.roomId).at(0)!;
          if (body.guests > room.guests * body.rooms)
            throw new HttpError(
              422,
              'too_many_guests',
              `${room.guests} personne${room.guests > 1 ? 's' : ''} par chambre au plus`,
            );
          if (room.left < body.rooms)
            throw new HttpError(409, 'no_vacancy', 'Plus assez de chambres libres à ces dates', {
              left: room.left,
            });
          const nights = stayNights(body.checkIn, body.checkOut);
          const subtotal = room.price * nights * body.rooms;
          const rateBps = resolveCommissionRate(
            await loadCommissionRules(tx),
            { sellerId: id, categoryPath: [HOTELS_CATEGORY] },
            t,
          );
          const commission = lineCommission(subtotal, rateBps);
          const { rows: checkouts } = await tx.query<{ id: string }>(
            `INSERT INTO checkouts (buyer_id, items_total, delivery_total, grand_total, expires_at, created_at)
             VALUES ($1, $2, 0, $2, $3, $4) RETURNING id`,
            [user.id, subtotal, addMinutes(t, ctx.config.payments.ttlMinutes), t],
          );
          const data: StayData = {
            hotelId: id,
            hotel: hotel.name,
            hotelKind: hotel.kind,
            address: hotel.address,
            city: hotel.city,
            roomId: room.id,
            room: room.name,
            checkIn: body.checkIn,
            checkOut: body.checkOut,
            nights,
            rooms: body.rooms,
            guests: body.guests,
            pricePerNight: room.price,
            note: body.note ?? null,
          };
          const { rows: orders } = await tx.query<{ id: string }>(
            `INSERT INTO orders (public_ref, checkout_id, buyer_id, seller_id, kind, items_subtotal, delivery_fee,
                                 courier_share, commission_total, total, delivery_mode, delivery_zone_id,
                                 shipping_address, stay, created_at)
             VALUES ($1, $2, $3, $4, 'stay', $5, 0, 0, $6, $5, 'home', $7, $8, $9, $10) RETURNING id`,
            [
              publicOrderRef(),
              checkouts[0]!.id,
              user.id,
              id,
              subtotal,
              commission,
              hotel.zone_id,
              {
                recipientName: body.guestName ?? user.fullName ?? 'Client Zandu',
                phone: user.phone,
                landmark: hotel.address,
              },
              data,
              t,
            ],
          );
          const orderId = orders[0]!.id;
          await tx.query(
            `INSERT INTO room_bookings (order_id, room_id, check_in, check_out, rooms)
             VALUES ($1, $2, $3, $4, $5)`,
            [orderId, room.id, body.checkIn, body.checkOut, body.rooms],
          );
          await tx.query(
            `INSERT INTO order_status_history (order_id, from_status, to_status, event, actor_id, actor_role, created_at)
             VALUES ($1, NULL, 'pending_payment', 'stay_booked', $2, 'buyer', $3)`,
            [orderId, user.id, t],
          );
          return { checkoutId: checkouts[0]!.id, orderId, total: subtotal, nights };
        });
        return reply.status(201).send(result);
      });

      /** Annuler jusqu'à 48 h avant l'arrivée : remboursé en entier. */
      auth.post('/v1/stays/orders/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const a = actor(request, 'buyer');
        const o = await withTx(ctx.pool, async (tx) => {
          const order = await lockOrder(tx, id);
          if (order.buyer_id !== a.userId || order.kind !== 'stay') throw notFound('Commande');
          if (!stayCancellable((order.stay as StayData).checkIn, now()))
            throw new HttpError(
              409,
              'too_late_to_cancel',
              `Annulation possible jusqu'à ${STAYS.cancelUntilHours} h avant l'arrivée`,
            );
          return applyOrderEvent(ctx, tx, id, { type: 'stay_cancelled', reason: 'client' }, a);
        });
        return { id: o.id, status: o.status };
      });
    });

    // ---------------- Hôte ----------------
    app.register(async (seller) => {
      seller.addHook('preHandler', requireAuth(ctx));
      seller.addHook('preHandler', requireRole('seller'));

      const hostOf = async (db: Db, userId: string | null) => {
        const shop = await shopOf(db, userId);
        const { rows } = await db.query<{ shop_type: string }>(
          'SELECT shop_type FROM seller_profiles WHERE id = $1',
          [shop.id],
        );
        if (rows[0]?.shop_type !== 'hotel')
          throw new HttpError(403, 'not_a_hotel', 'Réservé aux hôtels et maisons d’hôtes');
        return shop;
      };
      const hostView = async (sellerId: string) => {
        const { rows } = await ctx.pool.query<HotelRow>(`${HOTEL_SELECT} WHERE s.id = $1`, [
          sellerId,
        ]);
        const rooms = await roomsOf(ctx.pool, [sellerId], null, false);
        return {
          profile: rows[0]
            ? {
                kind: rows[0].kind,
                address: rows[0].address,
                landmark: rows[0].landmark,
                description: rows[0].description,
                amenities: rows[0].amenities as Array<(typeof STAYS.amenities)[number]>,
              }
            : null,
          rooms: rooms.map((r) => roomView(ctx, r)),
        };
      };

      seller.get('/v1/seller/hotel', async (request) => {
        const shop = await hostOf(ctx.pool, actor(request, 'seller').userId);
        return hostView(shop.id);
      });

      seller.put('/v1/seller/hotel', async (request) => {
        const body = z
          .object({
            kind: Kind,
            address: z.string().trim().min(3).max(200),
            landmark: z.string().trim().max(200).default(''),
            description: z.string().trim().max(2000).default(''),
            amenities: z.array(Amenity).max(STAYS.amenities.length).default([]),
          })
          .parse(request.body);
        const shop = await hostOf(ctx.pool, actor(request, 'seller').userId);
        await ctx.pool.query(
          `INSERT INTO hotel_profiles (seller_id, kind, address, landmark, description, amenities, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (seller_id) DO UPDATE SET kind = $2, address = $3, landmark = $4,
             description = $5, amenities = $6, updated_at = $7`,
          [
            shop.id,
            body.kind,
            body.address,
            body.landmark,
            body.description,
            [...new Set(body.amenities)],
            now(),
          ],
        );
        return hostView(shop.id);
      });

      seller.post('/v1/seller/hotel/rooms', async (request, reply) => {
        const body = z
          .object({
            name: z.string().trim().min(2).max(80),
            description: z.string().trim().max(1000).default(''),
            guests: z.int().min(1).max(STAYS.maxGuests),
            price: z.int().min(STAYS.minPrice).max(STAYS.maxPrice),
            quantity: z.int().min(1).max(STAYS.maxQuantity),
            photoUploadId: z.uuid().optional(),
          })
          .parse(request.body);
        const a = actor(request, 'seller');
        const shop = await hostOf(ctx.pool, a.userId);
        await withTx(ctx.pool, async (tx) => {
          const { rows: profile } = await tx.query(
            'SELECT 1 FROM hotel_profiles WHERE seller_id = $1',
            [shop.id],
          );
          if (!profile.length)
            throw new HttpError(409, 'hotel_profile_missing', 'Renseignez d’abord l’adresse');
          const photo = body.photoUploadId
            ? (
                await consumeUpload(ctx, tx, {
                  uploadId: body.photoUploadId,
                  userId: a.userId!,
                  purpose: 'product_photo',
                })
              ).storageKey
            : null;
          await tx.query(
            `INSERT INTO hotel_rooms (seller_id, name, description, guests, price, quantity, photo_key, position, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7,
                     (SELECT count(*) FROM hotel_rooms WHERE seller_id = $1), $8)`,
            [
              shop.id,
              body.name,
              body.description,
              body.guests,
              body.price,
              body.quantity,
              photo,
              now(),
            ],
          );
        });
        return reply.status(201).send(await hostView(shop.id));
      });

      seller.patch('/v1/seller/hotel/rooms/:id', async (request) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({
            price: z.int().min(STAYS.minPrice).max(STAYS.maxPrice).optional(),
            quantity: z.int().min(1).max(STAYS.maxQuantity).optional(),
            active: z.boolean().optional(),
          })
          .parse(request.body);
        const shop = await hostOf(ctx.pool, actor(request, 'seller').userId);
        // Le prix change pour les réservations à venir ; les commandes déjà passées gardent le leur.
        const { rowCount } = await ctx.pool.query(
          `UPDATE hotel_rooms SET price = coalesce($3, price), quantity = coalesce($4, quantity),
                  active = coalesce($5, active)
           WHERE id = $1 AND seller_id = $2`,
          [id, shop.id, body.price ?? null, body.quantity ?? null, body.active ?? null],
        );
        if (!rowCount) throw notFound('Chambre');
        return hostView(shop.id);
      });

      /** Réservations à venir et en cours (payées), arrivées du jour en tête. */
      seller.get('/v1/seller/stays', async (request) => {
        const shop = await hostOf(ctx.pool, actor(request, 'seller').userId);
        const { rows } = await ctx.pool.query<{
          id: string;
          public_ref: string;
          status: string;
          stay: StayData;
          shipping_address: { recipientName: string; phone: string };
          total: string;
          delivered_at: Date | null;
        }>(
          `SELECT o.id, o.public_ref, o.status, o.stay, o.shipping_address,
                  o.items_subtotal AS total, o.delivered_at
           FROM orders o
           WHERE o.seller_id = $1 AND o.kind = 'stay'
             AND o.status IN ('preparing', 'delivered', 'completed', 'disputed')
             AND (o.stay->>'checkOut')::date >= ($2::date - 7)
           ORDER BY (o.stay->>'checkIn')::date, o.created_at LIMIT 200`,
          [shop.id, now()],
        );
        return {
          items: rows.map((r) => ({
            orderId: r.id,
            ref: r.public_ref,
            status: r.status,
            guest: r.shipping_address.recipientName,
            phone: r.shipping_address.phone,
            note: r.stay.note,
            room: r.stay.room,
            rooms: r.stay.rooms,
            guests: r.stay.guests,
            checkIn: r.stay.checkIn,
            checkOut: r.stay.checkOut,
            nights: r.stay.nights,
            amount: Number(r.total),
            arrivedAt: r.delivered_at?.toISOString() ?? null,
          })),
        };
      });

      /** L'hôte annule avant l'arrivée (chambre indisponible, travaux…) : client remboursé. */
      seller.post('/v1/seller/stays/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { reason } = z
          .object({ reason: z.string().trim().min(3).max(300) })
          .parse(request.body);
        const a = actor(request, 'seller');
        const shop = await hostOf(ctx.pool, a.userId);
        const o = await withTx(ctx.pool, async (tx) => {
          const order = await lockOrder(tx, id);
          if (order.seller_id !== shop.id || order.kind !== 'stay') throw notFound('Commande');
          return applyOrderEvent(
            ctx,
            tx,
            id,
            { type: 'stay_cancelled', reason: `hôte : ${reason}` },
            a,
          );
        });
        return { id: o.id, status: o.status };
      });
    });
  };
}

/** Tâche de fond : client jamais arrivé 24 h après l'heure d'arrivée → annulé, remboursé. */
export async function runStayNoShows(ctx: AppContext): Promise<number> {
  const t = ctx.clock.now();
  const { rows } = await ctx.pool.query<{ id: string; stay: StayData }>(
    `SELECT id, stay FROM orders
     WHERE kind = 'stay' AND status = 'preparing' AND (stay->>'checkIn')::date <= $1::date
     ORDER BY id LIMIT 100`,
    [t],
  );
  let done = 0;
  for (const r of rows) {
    if (!stayNoShow(r.stay.checkIn, t)) continue;
    await withTx(ctx.pool, (tx) =>
      applyOrderEvent(ctx, tx, r.id, { type: 'stay_cancelled', reason: 'no_show' }, SYSTEM),
    ).catch((error: unknown) => {
      if (!(error instanceof DomainError)) throw error;
    });
    done++;
  }
  return done;
}

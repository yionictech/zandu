import { randomInt } from 'node:crypto';
import {
  BUS,
  CARPOOL,
  DomainError,
  freeSeats,
  lineCommission,
  parseCongoMobile,
  resolveCommissionRate,
  ticketCode,
  TRAIN,
  trainSeat,
  tripLimits,
  type TravelClass,
  type TripMode,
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

const TRANSPORT_CATEGORY = '10000000-0000-4000-8000-000000000010';
const IdParam = z.object({ id: z.uuid() });
const City = z.enum(BUS.cities);

/** Trajet figé dans la commande. */
export interface TicketData {
  tripId: string;
  company: string;
  fromCity: string;
  toCity: string;
  departsAt: string;
  durationMinutes: number;
  departurePoint: string;
  busLabel: string | null;
  /** Train : classe du billet (1re, 2e). */
  travelClass?: TravelClass | null;
}

/** Place d'un billet : numéro, et pour le train la voiture et la place dans la voiture. */
export const seatView = (seat: number, travelClass: TravelClass | null | undefined) =>
  travelClass ? { seat, ...trainSeat(seat, travelClass) } : { seat, coach: null, place: null };

interface TripRow {
  id: string;
  seller_id: string;
  company: string;
  from_city: string;
  to_city: string;
  departs_at: Date;
  duration_minutes: number;
  fare: number;
  seats: number;
  bus_label: string | null;
  departure_point: string;
  status: string;
  mode: TripMode;
  travel_class: TravelClass | null;
  verified: boolean;
  cancel_reason: string | null;
  sold: number;
  boarded: number;
  rating_avg: number | null;
  rating_count: number;
}

const TRIPS = `SELECT t.id, t.seller_id, s.shop_name AS company, t.from_city, t.to_city, t.departs_at,
       t.duration_minutes, t.fare::int AS fare, t.seats, t.bus_label, t.departure_point, t.status,
       t.mode, t.travel_class, s.verification_status = 'verified' AS verified, t.cancel_reason, s.rating_avg::float AS rating_avg, s.rating_count,
       (SELECT count(*)::int FROM bus_tickets bt JOIN orders o ON o.id = bt.order_id
         WHERE bt.trip_id = t.id AND o.status NOT IN ('cancelled', 'refunded')) AS sold,
       (SELECT count(*)::int FROM bus_tickets bt WHERE bt.trip_id = t.id AND bt.boarded_at IS NOT NULL) AS boarded
  FROM bus_trips t JOIN seller_profiles s ON s.id = t.seller_id`;

const tripView = (r: TripRow) => ({
  id: r.id,
  company: {
    id: r.seller_id,
    name: r.company,
    verified: r.verified,
    ratingAvg: r.rating_avg,
    ratingCount: r.rating_count,
  },
  fromCity: r.from_city,
  toCity: r.to_city,
  departsAt: r.departs_at.toISOString(),
  arrivesAt: addMinutes(r.departs_at, r.duration_minutes).toISOString(),
  durationMinutes: r.duration_minutes,
  fare: r.fare,
  seats: r.seats,
  seatsLeft: Math.max(0, r.seats - r.sold),
  busLabel: r.bus_label,
  departurePoint: r.departure_point,
  status: r.status as 'scheduled' | 'departed' | 'cancelled',
  mode: r.mode,
  travelClass: r.travel_class,
});

/** Places prises (commandes en attente de paiement comprises : la place est tenue 15 min). */
async function takenSeats(db: Db, tripId: string): Promise<number[]> {
  const { rows } = await db.query<{ seat: number }>(
    `SELECT bt.seat FROM bus_tickets bt JOIN orders o ON o.id = bt.order_id
     WHERE bt.trip_id = $1 AND o.status NOT IN ('cancelled', 'refunded')`,
    [tripId],
  );
  return rows.map((r) => r.seat);
}

/**
 * Billets de bus interurbains : recherche des départs, achat des places (un code par
 * passager), annulation jusqu'à 2 h avant ; côté compagnie, ses départs, la liste des
 * passagers, l'embarquement au code et l'annulation d'un départ (tout le monde remboursé).
 */
export function busRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    const now = () => ctx.clock.now();

    app.get('/v1/bus/cities', async () => ({ items: BUS.cities }));

    app.get('/v1/bus/trips', async (request) => {
      const q = z
        .object({
          from: City,
          to: City,
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          mode: z.enum(['bus', 'carpool', 'train']).default('bus'),
        })
        .parse(request.query);
      // Journée de Brazzaville (UTC+1) : de 00 h à 24 h locales.
      const start = new Date(`${q.date}T00:00:00+01:00`);
      const end = new Date(start.getTime() + 86_400_000);
      const { rows } = await ctx.pool.query<TripRow>(
        `${TRIPS}
         WHERE t.from_city = $1 AND t.to_city = $2 AND t.status = 'scheduled' AND t.mode = $6
           AND t.departs_at >= greatest($3::timestamptz, $5::timestamptz) AND t.departs_at < $4
           AND s.is_open AND s.verification_status <> 'suspended'
         ORDER BY t.departs_at LIMIT 50`,
        [q.from, q.to, start, end, now(), q.mode],
      );
      return { items: rows.map(tripView) };
    });

    app.get('/v1/bus/trips/:id', async (request) => {
      const { id } = IdParam.parse(request.params);
      const { rows } = await ctx.pool.query<TripRow>(`${TRIPS} WHERE t.id = $1`, [id]);
      if (!rows[0]) throw notFound('Départ');
      return tripView(rows[0]);
    });

    app.register(async (auth) => {
      auth.addHook('preHandler', requireAuth(ctx));

      /** Acheter des places : crée la commande (une par réservation) à payer. */
      auth.post('/v1/bus/bookings', async (request, reply) => {
        const body = z
          .object({
            tripId: z.uuid(),
            passengers: z
              .array(
                z.object({
                  name: z.string().trim().min(2).max(80),
                  phone: z.string().trim().min(6).max(20),
                }),
              )
              .min(1)
              .max(BUS.maxSeatsPerBooking),
          })
          .parse(request.body);
        const user = currentUser(request);
        const passengers = body.passengers.map((p) => ({
          name: p.name,
          phone: parseCongoMobile(p.phone).e164,
        }));
        const t = now();
        const result = await withTx(ctx.pool, async (tx) => {
          // Verrou du départ : deux voyageurs ne reçoivent jamais la même place.
          const { rows: locked } = await tx.query<{ id: string }>(
            'SELECT id FROM bus_trips WHERE id = $1 FOR UPDATE',
            [body.tripId],
          );
          if (!locked[0]) throw notFound('Départ');
          const { rows } = await tx.query<TripRow & { seller_user_id: string; zone_id: string }>(
            `${TRIPS.replace(
              'FROM bus_trips t',
              ', s.user_id AS seller_user_id, s.pickup_zone_id AS zone_id FROM bus_trips t',
            )} WHERE t.id = $1`,
            [body.tripId],
          );
          const trip = rows[0]!;
          if (trip.status !== 'scheduled' || trip.departs_at.getTime() <= t.getTime())
            throw new HttpError(409, 'trip_unavailable', 'Ce départ n’est plus en vente');
          if (trip.seller_user_id === user.id)
            throw new HttpError(409, 'own_trip', 'Vous ne pouvez pas acheter vos propres billets');
          const seats = freeSeats(trip.seats, await takenSeats(tx, trip.id), passengers.length);
          if (seats.length < passengers.length)
            throw new HttpError(409, 'not_enough_seats', 'Plus assez de places', {
              seatsLeft: seats.length,
            });
          const subtotal = trip.fare * passengers.length;
          const rateBps = resolveCommissionRate(
            await loadCommissionRules(tx),
            { sellerId: trip.seller_id, categoryPath: [TRANSPORT_CATEGORY] },
            t,
          );
          const commission = lineCommission(subtotal, rateBps);
          const { rows: checkouts } = await tx.query<{ id: string }>(
            `INSERT INTO checkouts (buyer_id, items_total, delivery_total, grand_total, expires_at, created_at)
             VALUES ($1, $2, 0, $2, $3, $4) RETURNING id`,
            [user.id, subtotal, addMinutes(t, ctx.config.payments.ttlMinutes), t],
          );
          const ticket: TicketData = {
            tripId: trip.id,
            company: trip.company,
            fromCity: trip.from_city,
            toCity: trip.to_city,
            departsAt: trip.departs_at.toISOString(),
            durationMinutes: trip.duration_minutes,
            departurePoint: trip.departure_point,
            busLabel: trip.bus_label,
            travelClass: trip.travel_class,
          };
          const { rows: orders } = await tx.query<{ id: string }>(
            `INSERT INTO orders (public_ref, checkout_id, buyer_id, seller_id, kind, items_subtotal, delivery_fee,
                                 courier_share, commission_total, total, delivery_mode, delivery_zone_id,
                                 shipping_address, ticket, created_at)
             VALUES ($1, $2, $3, $4, 'ticket', $5, 0, 0, $6, $5, 'home', $7, $8, $9, $10) RETURNING id`,
            [
              publicOrderRef(),
              checkouts[0]!.id,
              user.id,
              trip.seller_id,
              subtotal,
              commission,
              trip.zone_id,
              {
                recipientName: passengers[0]!.name,
                phone: passengers[0]!.phone,
                landmark: trip.departure_point,
              },
              ticket,
              t,
            ],
          );
          const orderId = orders[0]!.id;
          for (const [i, p] of passengers.entries()) {
            // Code unique sur le départ (la contrainte refuse un doublon : on retire au sort).
            for (let attempt = 0; ; attempt++) {
              const code = ticketCode((n) => randomInt(0, n));
              const { rowCount } = await tx.query(
                `INSERT INTO bus_tickets (order_id, trip_id, seat, passenger_name, passenger_phone, code)
                 VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (trip_id, code) DO NOTHING`,
                [orderId, trip.id, seats[i], p.name, p.phone, code],
              );
              if (rowCount || attempt > 5) break;
            }
          }
          await tx.query(
            `INSERT INTO order_status_history (order_id, from_status, to_status, event, actor_id, actor_role, created_at)
             VALUES ($1, NULL, 'pending_payment', 'ticket_booked', $2, 'buyer', $3)`,
            [orderId, user.id, t],
          );
          return { checkoutId: checkouts[0]!.id, orderId, total: subtotal, seats };
        });
        return reply.status(201).send(result);
      });

      /** Mes billets d'une commande : place, passager, code à montrer au contrôleur. */
      auth.get('/v1/bus/orders/:id/tickets', async (request) => {
        const { id } = IdParam.parse(request.params);
        const user = currentUser(request);
        const { rows } = await ctx.pool.query<{
          seat: number;
          name: string;
          code: string;
          boardedAt: Date | null;
          travel_class: TravelClass | null;
        }>(
          `SELECT bt.seat, bt.passenger_name AS name, bt.code, bt.boarded_at AS "boardedAt",
                  t.travel_class
           FROM bus_tickets bt JOIN orders o ON o.id = bt.order_id
           JOIN bus_trips t ON t.id = bt.trip_id
           WHERE o.id = $1 AND o.buyer_id = $2 AND o.kind = 'ticket'
             AND o.status NOT IN ('pending_payment', 'cancelled', 'refunded')
           ORDER BY bt.seat`,
          [id, user.id],
        );
        return {
          items: rows.map(({ travel_class, ...r }) => ({
            ...r,
            ...seatView(r.seat, travel_class),
          })),
        };
      });

      /** Annuler ses billets jusqu'à 2 h avant le départ : remboursés en entier. */
      auth.post('/v1/bus/orders/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const a = actor(request, 'buyer');
        const o = await withTx(ctx.pool, async (tx) => {
          const order = await lockOrder(tx, id);
          if (order.buyer_id !== a.userId || order.kind !== 'ticket') throw notFound('Commande');
          const departs = new Date((order.ticket as TicketData).departsAt);
          if (departs.getTime() - now().getTime() < BUS.cancelUntilHours * 3_600_000)
            throw new HttpError(
              409,
              'too_late_to_cancel',
              `Annulation possible jusqu'à ${BUS.cancelUntilHours} h avant le départ`,
            );
          return applyOrderEvent(ctx, tx, id, { type: 'ticket_cancelled', reason: 'client' }, a);
        });
        return { id: o.id, status: o.status };
      });
    });

    // ---------------- Compagnie ----------------
    app.register(async (seller) => {
      seller.addHook('preHandler', requireAuth(ctx));
      seller.addHook('preHandler', requireRole('seller'));

      const companyOf = async (db: Db, userId: string | null) => {
        const shop = await shopOf(db, userId);
        const { rows } = await db.query<{ shop_type: string; verified: boolean }>(
          `SELECT shop_type, verification_status = 'verified' AS verified
           FROM seller_profiles WHERE id = $1`,
          [shop.id],
        );
        const type = rows[0]?.shop_type;
        if (type !== 'bus' && type !== 'carpool' && type !== 'train')
          throw new HttpError(
            403,
            'not_a_bus_company',
            'Réservé aux compagnies de transport et aux conducteurs',
          );
        return { ...shop, mode: type as TripMode, verified: rows[0]!.verified };
      };
      const ownTrip = async (db: Db, sellerId: string, id: string) => {
        const { rows } = await db.query<TripRow>(`${TRIPS} WHERE t.id = $1 AND t.seller_id = $2`, [
          id,
          sellerId,
        ]);
        if (!rows[0]) throw notFound('Départ');
        return rows[0];
      };

      seller.get('/v1/seller/bus/trips', async (request) => {
        const shop = await companyOf(ctx.pool, actor(request, 'seller').userId);
        const { rows } = await ctx.pool.query<TripRow>(
          `${TRIPS} WHERE t.seller_id = $1 AND t.departs_at > $2
           ORDER BY t.departs_at LIMIT 100`,
          [shop.id, new Date(now().getTime() - 2 * 86_400_000)],
        );
        return { items: rows.map((r) => ({ ...tripView(r), sold: r.sold, boarded: r.boarded })) };
      });

      seller.post('/v1/seller/bus/trips', async (request, reply) => {
        const body = z
          .object({
            fromCity: City,
            toCity: City,
            departsAt: z.iso.datetime(),
            durationMinutes: z.int().min(30).max(2880),
            fare: z.int().min(CARPOOL.minFare).max(BUS.maxFare),
            seats: z.int().min(CARPOOL.minSeats).max(TRAIN.maxSeats),
            busLabel: z.string().trim().max(60).optional(),
            departurePoint: z.string().trim().min(3).max(200),
            travelClass: z.enum(TRAIN.classes).optional(),
          })
          .refine((b) => b.fromCity !== b.toCity, { message: 'Villes identiques' })
          .parse(request.body);
        const shop = await companyOf(ctx.pool, actor(request, 'seller').userId);
        // Voiture : 7 places au plus, prix plus bas ; conducteur vérifié (pièce et permis).
        const limits = tripLimits(shop.mode);
        if (body.seats < limits.minSeats || body.seats > limits.maxSeats)
          throw new HttpError(
            422,
            'bad_seats',
            `Entre ${limits.minSeats} et ${limits.maxSeats} places`,
          );
        if (body.fare < limits.minFare || body.fare > limits.maxFare)
          throw new HttpError(
            422,
            'bad_fare',
            `Prix entre ${limits.minFare} et ${limits.maxFare} FCFA`,
          );
        // Train : une classe par départ, entre deux gares de la ligne.
        const stations: readonly string[] = TRAIN.stations;
        if (shop.mode === 'train') {
          if (!body.travelClass)
            throw new HttpError(422, 'travel_class_required', 'Choisissez la classe du départ');
          if (!stations.includes(body.fromCity) || !stations.includes(body.toCity))
            throw new HttpError(
              422,
              'not_on_line',
              'Gare hors de la ligne Pointe-Noire – Brazzaville',
            );
        }
        if (shop.mode === 'carpool' && !shop.verified)
          throw new HttpError(
            403,
            'driver_not_verified',
            'Faites vérifier votre pièce d’identité et votre permis avant de publier un trajet',
          );
        const departsAt = new Date(body.departsAt);
        if (departsAt.getTime() <= now().getTime())
          throw new HttpError(422, 'date_in_past', 'Choisissez une heure à venir');
        const { rows } = await ctx.pool.query<{ id: string }>(
          `INSERT INTO bus_trips (seller_id, from_city, to_city, departs_at, duration_minutes, fare, seats,
                                  bus_label, departure_point, created_at, mode, travel_class)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
          [
            shop.id,
            body.fromCity,
            body.toCity,
            departsAt,
            body.durationMinutes,
            body.fare,
            body.seats,
            body.busLabel || null,
            body.departurePoint,
            now(),
            shop.mode,
            shop.mode === 'train' ? body.travelClass : null,
          ],
        );
        const trip = await ownTrip(ctx.pool, shop.id, rows[0]!.id);
        return reply.status(201).send({ ...tripView(trip), sold: 0, boarded: 0 });
      });

      /** Liste des passagers (sans leurs codes ni numéros) et embarquement. */
      seller.get('/v1/seller/bus/trips/:id/passengers', async (request) => {
        const { id } = IdParam.parse(request.params);
        const shop = await companyOf(ctx.pool, actor(request, 'seller').userId);
        const trip = await ownTrip(ctx.pool, shop.id, id);
        const { rows } = await ctx.pool.query(
          `SELECT bt.seat, bt.passenger_name AS name, bt.boarded_at AS "boardedAt", o.public_ref AS ref
           FROM bus_tickets bt JOIN orders o ON o.id = bt.order_id
           WHERE bt.trip_id = $1 AND o.status NOT IN ('cancelled', 'refunded', 'pending_payment')
           ORDER BY bt.seat`,
          [id],
        );
        return { trip: { ...tripView(trip), sold: trip.sold, boarded: trip.boarded }, items: rows };
      });

      seller.post('/v1/seller/bus/trips/:id/board', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { code } = z
          .object({
            code: z
              .string()
              .trim()
              .toUpperCase()
              .regex(/^[A-Z0-9]{6}$/),
          })
          .parse(request.body);
        const shop = await companyOf(ctx.pool, actor(request, 'seller').userId);
        await ownTrip(ctx.pool, shop.id, id);
        const { rows } = await ctx.pool.query<{
          id: string;
          seat: number;
          name: string;
          boarded_at: Date | null;
        }>(
          `SELECT bt.id, bt.seat, bt.passenger_name AS name, bt.boarded_at
           FROM bus_tickets bt JOIN orders o ON o.id = bt.order_id
           WHERE bt.trip_id = $1 AND bt.code = $2 AND o.status IN ('preparing', 'delivered', 'completed')`,
          [id, code],
        );
        const ticket = rows[0];
        if (!ticket) throw new HttpError(404, 'ticket_not_found', 'Billet inconnu pour ce départ');
        if (ticket.boarded_at)
          throw new HttpError(409, 'already_boarded', `Place ${ticket.seat} déjà embarquée`, {
            seat: ticket.seat,
          });
        await ctx.pool.query('UPDATE bus_tickets SET boarded_at = $2 WHERE id = $1', [
          ticket.id,
          now(),
        ]);
        return { seat: ticket.seat, name: ticket.name, boarded: true };
      });

      /** Départ annulé par la compagnie : chaque voyageur est remboursé et prévenu. */
      seller.post('/v1/seller/bus/trips/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { reason } = z
          .object({ reason: z.string().trim().min(3).max(300) })
          .parse(request.body);
        const a = actor(request, 'seller');
        const shop = await companyOf(ctx.pool, a.userId);
        const refunded = await withTx(ctx.pool, async (tx) => {
          const { rowCount } = await tx.query(
            `UPDATE bus_trips SET status = 'cancelled', cancel_reason = $3
             WHERE id = $1 AND seller_id = $2 AND status = 'scheduled'`,
            [id, shop.id, reason],
          );
          if (!rowCount)
            throw new HttpError(409, 'trip_not_cancellable', 'Départ déjà parti ou annulé');
          const { rows } = await tx.query<{ order_id: string }>(
            `SELECT DISTINCT o.id AS order_id FROM bus_tickets bt JOIN orders o ON o.id = bt.order_id
             WHERE bt.trip_id = $1 AND o.status = 'preparing'`,
            [id],
          );
          for (const r of rows)
            await applyOrderEvent(
              ctx,
              tx,
              r.order_id,
              { type: 'ticket_cancelled', reason: `départ annulé : ${reason}` },
              a,
            );
          return rows.length;
        });
        return { id, status: 'cancelled', refundedOrders: refunded };
      });
    });
  };
}

/**
 * Tâche de fond : un car parti (heure prévue + 30 min) rend ses billets « remis » (48 h de
 * réclamation, puis la compagnie est payée).
 */
export async function runBusDepartures(ctx: AppContext): Promise<number> {
  const limit = new Date(ctx.clock.now().getTime() - BUS.departedAfterMinutes * 60_000);
  const { rows: trips } = await ctx.pool.query<{ id: string }>(
    `UPDATE bus_trips SET status = 'departed'
     WHERE id IN (SELECT id FROM bus_trips WHERE status = 'scheduled' AND departs_at <= $1
                  ORDER BY departs_at LIMIT 50 FOR UPDATE SKIP LOCKED)
     RETURNING id`,
    [limit],
  );
  let done = 0;
  for (const trip of trips) {
    const { rows } = await ctx.pool.query<{ id: string }>(
      `SELECT DISTINCT o.id FROM bus_tickets bt JOIN orders o ON o.id = bt.order_id
       WHERE bt.trip_id = $1 AND o.status = 'preparing'`,
      [trip.id],
    );
    for (const o of rows) {
      await withTx(ctx.pool, (tx) =>
        applyOrderEvent(ctx, tx, o.id, { type: 'trip_departed' }, SYSTEM),
      ).catch((error: unknown) => {
        if (!(error instanceof DomainError)) throw error;
      });
      done++;
    }
  }
  return done;
}

/** Billets d'une commande (pour les SMS de paiement). */
export async function ticketsOf(db: Db, orderId: string) {
  const { rows } = await db.query<{ name: string; phone: string; seat: number; code: string }>(
    `SELECT passenger_name AS name, passenger_phone AS phone, seat, code
     FROM bus_tickets WHERE order_id = $1 ORDER BY seat`,
    [orderId],
  );
  return rows;
}

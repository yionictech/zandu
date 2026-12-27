import {
  DomainError,
  lineCommission,
  rentalCancellable,
  rentalDatesError,
  rentalDays,
  rentalNoShow,
  RENTALS,
  rentalTotal,
  resolveCommissionRate,
  withDriver,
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

export const RENTALS_CATEGORY = '10000000-0000-4000-8000-000000000018';
const IdParam = z.object({ id: z.uuid() });
const City = z.enum(['Brazzaville', 'Pointe-Noire']);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Category = z.enum(RENTALS.categories);
const Driver = z.enum(['no', 'optional', 'always']);

/** Location figée dans la commande. */
export interface RentalData {
  agencyId: string;
  agency: string;
  address: string;
  landmark: string;
  city: string;
  vehicleId: string;
  vehicle: string;
  category: string;
  start: string;
  end: string;
  days: number;
  withDriver: boolean;
  pricePerDay: number;
  driverPrice: number;
  deposit: number;
  note: string | null;
  /** Clés remises contre le code du client. */
  pickedUpAt: string | null;
}

interface VehicleRow {
  id: string;
  seller_id: string;
  agency: string;
  slug: string;
  city: string;
  zone: string;
  verified: boolean;
  address: string;
  landmark: string;
  conditions: string;
  name: string;
  category: (typeof RENTALS.categories)[number];
  seats: number;
  automatic: boolean;
  air_con: boolean;
  description: string;
  price: number;
  driver: 'no' | 'optional' | 'always';
  driver_price: number;
  deposit: number;
  photo_key: string | null;
  active: boolean;
  busy: boolean;
}

/** Véhicules et occupation aux dates [retrait, retour) ; une location en attente tient 15 min. */
const VEHICLE_SELECT = `SELECT v.id, v.seller_id, s.shop_name AS agency, s.slug, s.city, z.name AS zone,
       s.verification_status = 'verified' AS verified, p.address, p.landmark, p.conditions,
       v.name, v.category, v.seats, v.automatic, v.air_con, v.description, v.price::int AS price,
       v.driver, v.driver_price::int AS driver_price, v.deposit::int AS deposit, v.photo_key, v.active,
       CASE WHEN $1::date IS NULL THEN false ELSE EXISTS (
         SELECT 1 FROM vehicle_bookings b JOIN orders o ON o.id = b.order_id
         WHERE b.vehicle_id = v.id AND b.start_date < $2::date AND $1::date < b.end_date
           AND o.status NOT IN ('cancelled', 'refunded', 'completed', 'delivered')) END AS busy
  FROM rental_vehicles v
  JOIN seller_profiles s ON s.id = v.seller_id
  JOIN rental_profiles p ON p.seller_id = s.id
  JOIN delivery_zones z ON z.id = s.pickup_zone_id`;

function vehicleView(ctx: AppContext, v: VehicleRow) {
  return {
    id: v.id,
    agencyId: v.seller_id,
    agency: v.agency,
    city: v.city,
    zone: v.zone,
    verified: v.verified,
    address: v.address,
    landmark: v.landmark,
    conditions: v.conditions,
    name: v.name,
    category: v.category,
    seats: v.seats,
    automatic: v.automatic,
    airCon: v.air_con,
    description: v.description,
    price: v.price,
    driver: v.driver,
    driverPrice: v.driver_price,
    deposit: v.deposit,
    active: v.active,
    available: v.active && !v.busy,
    photo: v.photo_key ? ctx.storage.publicUrl(v.photo_key) : null,
  };
}

const datesError = (start: string, end: string, now: Date) => {
  const error = rentalDatesError(start, end, now);
  if (!error) return;
  const messages = {
    bad_dates: 'Le retour doit suivre le retrait',
    in_past: 'Choisissez un retrait à partir d’aujourd’hui',
    too_long: `${RENTALS.maxDays} jours au plus`,
    too_far: `Réservation jusqu’à ${RENTALS.maxAdvanceDays} jours à l’avance`,
  } as const;
  throw new HttpError(422, error, messages[error]);
};

/**
 * Location de voitures : véhicules libres aux dates choisies, réservation payée d'avance,
 * annulation jusqu'à 24 h avant le retrait ; côté loueur, sa fiche, ses véhicules, ses
 * locations, le retrait au code du client (POST /v1/seller/orders/{id}/job-done) et le retour.
 */
export function rentalsRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    const now = () => ctx.clock.now();

    app.get('/v1/rentals/vehicles', async (request) => {
      const q = z
        .object({
          city: City.optional(),
          start: Day.optional(),
          end: Day.optional(),
          category: Category.optional(),
          driver: z.enum(['true', 'false']).optional(),
        })
        .refine((x) => !x.start === !x.end, 'start et end vont ensemble')
        .parse(request.query);
      if (q.start) datesError(q.start, q.end!, now());
      const { rows } = await ctx.pool.query<VehicleRow>(
        `${VEHICLE_SELECT}
         WHERE s.shop_type = 'rental' AND s.is_open AND s.verification_status <> 'suspended'
           AND v.active AND ($3::text IS NULL OR s.city = $3) AND ($4::text IS NULL OR v.category = $4)
         ORDER BY v.price, v.name LIMIT 200`,
        [q.start ?? null, q.end ?? null, q.city ?? null, q.category ?? null],
      );
      const driver = q.driver === undefined ? null : q.driver === 'true';
      return {
        items: rows
          .filter((v) => driver === null || withDriver(v.driver, driver) !== null)
          .filter((v) => driver !== false || v.driver !== 'always')
          .map((v) => vehicleView(ctx, v)),
      };
    });

    app.get('/v1/rentals/vehicles/:id', async (request) => {
      const { id } = IdParam.parse(request.params);
      const q = z
        .object({ start: Day.optional(), end: Day.optional() })
        .refine((x) => !x.start === !x.end, 'start et end vont ensemble')
        .parse(request.query);
      if (q.start) datesError(q.start, q.end!, now());
      const { rows } = await ctx.pool.query<VehicleRow>(
        `${VEHICLE_SELECT} WHERE v.id = $3 AND s.shop_type = 'rental'`,
        [q.start ?? null, q.end ?? null, id],
      );
      if (!rows[0]) throw notFound('Véhicule');
      return vehicleView(ctx, rows[0]);
    });

    app.register(async (auth) => {
      auth.addHook('preHandler', requireAuth(ctx));

      /** Réserver : une commande à payer ; le code de retrait part par SMS après le paiement. */
      auth.post('/v1/rentals/vehicles/:id/bookings', async (request, reply) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({
            start: Day,
            end: Day,
            driver: z.boolean().default(false),
            note: z.string().trim().max(300).optional(),
          })
          .parse(request.body);
        const user = currentUser(request);
        const t = now();
        datesError(body.start, body.end, t);
        const result = await withTx(ctx.pool, async (tx) => {
          // Verrou du véhicule : deux clients ne le réservent jamais aux mêmes dates.
          const { rows: locked } = await tx.query(
            'SELECT id FROM rental_vehicles WHERE id = $1 AND active FOR UPDATE',
            [id],
          );
          if (!locked[0]) throw notFound('Véhicule');
          const { rows } = await tx.query<
            VehicleRow & { user_id: string; zone_id: string; is_open: boolean; status: string }
          >(
            `${VEHICLE_SELECT.replace(
              'v.photo_key, v.active,',
              'v.photo_key, v.active, s.user_id, s.pickup_zone_id AS zone_id, s.is_open, s.verification_status AS status,',
            )} WHERE v.id = $3 AND s.shop_type = 'rental'`,
            [body.start, body.end, id],
          );
          const v = rows[0];
          if (!v || !v.is_open || v.status === 'suspended')
            throw new HttpError(409, 'agency_unavailable', 'Ce loueur ne prend pas de réservation');
          if (v.user_id === user.id)
            throw new HttpError(409, 'own_vehicle', 'Vous ne pouvez pas louer votre véhicule');
          if (v.busy)
            throw new HttpError(409, 'vehicle_busy', 'Ce véhicule est déjà loué à ces dates');
          const driver = withDriver(v.driver, body.driver);
          if (driver === null)
            throw new HttpError(422, 'driver_unavailable', 'Ce véhicule se loue sans chauffeur');
          const days = rentalDays(body.start, body.end);
          const subtotal = rentalTotal(days, v.price, v.driver_price, driver);
          const rateBps = resolveCommissionRate(
            await loadCommissionRules(tx),
            { sellerId: v.seller_id, categoryPath: [RENTALS_CATEGORY] },
            t,
          );
          const commission = lineCommission(subtotal, rateBps);
          const { rows: checkouts } = await tx.query<{ id: string }>(
            `INSERT INTO checkouts (buyer_id, items_total, delivery_total, grand_total, expires_at, created_at)
             VALUES ($1, $2, 0, $2, $3, $4) RETURNING id`,
            [user.id, subtotal, addMinutes(t, ctx.config.payments.ttlMinutes), t],
          );
          const data: RentalData = {
            agencyId: v.seller_id,
            agency: v.agency,
            address: v.address,
            landmark: v.landmark,
            city: v.city,
            vehicleId: v.id,
            vehicle: v.name,
            category: v.category,
            start: body.start,
            end: body.end,
            days,
            withDriver: driver,
            pricePerDay: v.price,
            driverPrice: driver ? v.driver_price : 0,
            deposit: v.deposit,
            note: body.note ?? null,
            pickedUpAt: null,
          };
          const { rows: orders } = await tx.query<{ id: string }>(
            `INSERT INTO orders (public_ref, checkout_id, buyer_id, seller_id, kind, items_subtotal, delivery_fee,
                                 courier_share, commission_total, total, delivery_mode, delivery_zone_id,
                                 shipping_address, rental, created_at)
             VALUES ($1, $2, $3, $4, 'rental', $5, 0, 0, $6, $5, 'home', $7, $8, $9, $10) RETURNING id`,
            [
              publicOrderRef(),
              checkouts[0]!.id,
              user.id,
              v.seller_id,
              subtotal,
              commission,
              v.zone_id,
              {
                recipientName: user.fullName ?? 'Client Zandu',
                phone: user.phone,
                landmark: v.address,
              },
              data,
              t,
            ],
          );
          const orderId = orders[0]!.id;
          await tx.query(
            `INSERT INTO vehicle_bookings (order_id, vehicle_id, start_date, end_date)
             VALUES ($1, $2, $3, $4)`,
            [orderId, v.id, body.start, body.end],
          );
          await tx.query(
            `INSERT INTO order_status_history (order_id, from_status, to_status, event, actor_id, actor_role, created_at)
             VALUES ($1, NULL, 'pending_payment', 'rental_booked', $2, 'buyer', $3)`,
            [orderId, user.id, t],
          );
          return { checkoutId: checkouts[0]!.id, orderId, total: subtotal, days };
        });
        return reply.status(201).send(result);
      });

      /** Annuler jusqu'à 24 h avant le retrait : remboursé en entier. */
      auth.post('/v1/rentals/orders/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const a = actor(request, 'buyer');
        const o = await withTx(ctx.pool, async (tx) => {
          const order = await lockOrder(tx, id);
          if (order.buyer_id !== a.userId || order.kind !== 'rental') throw notFound('Commande');
          const r = order.rental as RentalData;
          if (r.pickedUpAt || !rentalCancellable(r.start, now()))
            throw new HttpError(
              409,
              'too_late_to_cancel',
              `Annulation possible jusqu'à ${RENTALS.cancelUntilHours} h avant le retrait`,
            );
          return applyOrderEvent(ctx, tx, id, { type: 'rental_cancelled', reason: 'client' }, a);
        });
        return { id: o.id, status: o.status };
      });
    });

    // ---------------- Loueur ----------------
    app.register(async (seller) => {
      seller.addHook('preHandler', requireAuth(ctx));
      seller.addHook('preHandler', requireRole('seller'));

      const agencyOf = async (db: Db, userId: string | null) => {
        const shop = await shopOf(db, userId);
        const { rows } = await db.query<{ shop_type: string }>(
          'SELECT shop_type FROM seller_profiles WHERE id = $1',
          [shop.id],
        );
        if (rows[0]?.shop_type !== 'rental')
          throw new HttpError(403, 'not_a_rental', 'Réservé aux loueurs de véhicules');
        return shop;
      };
      const agencyView = async (sellerId: string) => {
        const { rows: profile } = await ctx.pool.query<{
          address: string;
          landmark: string;
          conditions: string;
        }>('SELECT address, landmark, conditions FROM rental_profiles WHERE seller_id = $1', [
          sellerId,
        ]);
        const { rows } = await ctx.pool.query<VehicleRow>(
          `${VEHICLE_SELECT} WHERE v.seller_id = $3 ORDER BY v.position, v.price`,
          [null, null, sellerId],
        );
        return {
          profile: profile[0] ?? null,
          vehicles: rows.map((v) => vehicleView(ctx, v)),
        };
      };

      seller.get('/v1/seller/rental', async (request) => {
        const shop = await agencyOf(ctx.pool, actor(request, 'seller').userId);
        return agencyView(shop.id);
      });

      seller.put('/v1/seller/rental', async (request) => {
        const body = z
          .object({
            address: z.string().trim().min(3).max(200),
            landmark: z.string().trim().max(200).default(''),
            conditions: z.string().trim().max(2000).default(''),
          })
          .parse(request.body);
        const shop = await agencyOf(ctx.pool, actor(request, 'seller').userId);
        await ctx.pool.query(
          `INSERT INTO rental_profiles (seller_id, address, landmark, conditions, updated_at)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (seller_id) DO UPDATE SET address = $2, landmark = $3, conditions = $4,
             updated_at = $5`,
          [shop.id, body.address, body.landmark, body.conditions, now()],
        );
        return agencyView(shop.id);
      });

      seller.post('/v1/seller/rental/vehicles', async (request, reply) => {
        const body = z
          .object({
            name: z.string().trim().min(2).max(80),
            category: Category,
            seats: z.int().min(2).max(30),
            automatic: z.boolean().default(false),
            airCon: z.boolean().default(true),
            description: z.string().trim().max(1000).default(''),
            price: z.int().min(RENTALS.minPrice).max(RENTALS.maxPrice),
            driver: Driver.default('optional'),
            driverPrice: z.int().min(0).max(RENTALS.maxDriverPrice).default(0),
            deposit: z.int().min(0).max(RENTALS.maxDeposit).default(0),
            photoUploadId: z.uuid().optional(),
          })
          .parse(request.body);
        const a = actor(request, 'seller');
        const shop = await agencyOf(ctx.pool, a.userId);
        await withTx(ctx.pool, async (tx) => {
          const { rows: profile } = await tx.query(
            'SELECT 1 FROM rental_profiles WHERE seller_id = $1',
            [shop.id],
          );
          if (!profile.length)
            throw new HttpError(409, 'rental_profile_missing', 'Renseignez d’abord l’adresse');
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
            `INSERT INTO rental_vehicles (seller_id, name, category, seats, automatic, air_con, description,
                                          price, driver, driver_price, deposit, photo_key, position, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
                     (SELECT count(*) FROM rental_vehicles WHERE seller_id = $1), $13)`,
            [
              shop.id,
              body.name,
              body.category,
              body.seats,
              body.automatic,
              body.airCon,
              body.description,
              body.price,
              body.driver,
              body.driver === 'no' ? 0 : body.driverPrice,
              body.deposit,
              photo,
              now(),
            ],
          );
        });
        return reply.status(201).send(await agencyView(shop.id));
      });

      seller.patch('/v1/seller/rental/vehicles/:id', async (request) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({
            price: z.int().min(RENTALS.minPrice).max(RENTALS.maxPrice).optional(),
            driverPrice: z.int().min(0).max(RENTALS.maxDriverPrice).optional(),
            deposit: z.int().min(0).max(RENTALS.maxDeposit).optional(),
            active: z.boolean().optional(),
          })
          .parse(request.body);
        const shop = await agencyOf(ctx.pool, actor(request, 'seller').userId);
        // Les locations déjà payées gardent leur prix.
        const { rowCount } = await ctx.pool.query(
          `UPDATE rental_vehicles SET price = coalesce($3, price),
                  driver_price = coalesce($4, driver_price), deposit = coalesce($5, deposit),
                  active = coalesce($6, active)
           WHERE id = $1 AND seller_id = $2`,
          [
            id,
            shop.id,
            body.price ?? null,
            body.driverPrice ?? null,
            body.deposit ?? null,
            body.active ?? null,
          ],
        );
        if (!rowCount) throw notFound('Véhicule');
        return agencyView(shop.id);
      });

      /** Locations à venir et en cours (payées), par date de retrait. */
      seller.get('/v1/seller/rentals', async (request) => {
        const shop = await agencyOf(ctx.pool, actor(request, 'seller').userId);
        const { rows } = await ctx.pool.query<{
          id: string;
          public_ref: string;
          status: string;
          rental: RentalData;
          shipping_address: { recipientName: string; phone: string };
          total: string;
          delivered_at: Date | null;
        }>(
          `SELECT o.id, o.public_ref, o.status, o.rental, o.shipping_address,
                  o.items_subtotal AS total, o.delivered_at
           FROM orders o
           WHERE o.seller_id = $1 AND o.kind = 'rental'
             AND o.status IN ('preparing', 'delivered', 'completed', 'disputed')
             AND (o.rental->>'end')::date >= ($2::date - 7)
           ORDER BY (o.rental->>'start')::date, o.created_at LIMIT 200`,
          [shop.id, now()],
        );
        return {
          items: rows.map((r) => ({
            orderId: r.id,
            ref: r.public_ref,
            status: r.status,
            customer: r.shipping_address.recipientName,
            phone: r.shipping_address.phone,
            note: r.rental.note,
            vehicle: r.rental.vehicle,
            start: r.rental.start,
            end: r.rental.end,
            days: r.rental.days,
            withDriver: r.rental.withDriver,
            deposit: r.rental.deposit,
            amount: Number(r.total),
            pickedUpAt: r.rental.pickedUpAt,
            returnedAt: r.delivered_at?.toISOString() ?? null,
          })),
        };
      });

      /** Retour du véhicule (après le retrait) : 48 h de réclamation, puis le loueur est payé. */
      seller.post('/v1/seller/rentals/:id/return', async (request) => {
        const { id } = IdParam.parse(request.params);
        const a = actor(request, 'seller');
        const shop = await agencyOf(ctx.pool, a.userId);
        const o = await withTx(ctx.pool, async (tx) => {
          const order = await lockOrder(tx, id);
          if (order.seller_id !== shop.id || order.kind !== 'rental') throw notFound('Commande');
          if (!(order.rental as RentalData).pickedUpAt)
            throw new HttpError(
              409,
              'not_picked_up',
              'Le client n’a pas encore retiré le véhicule',
            );
          return applyOrderEvent(ctx, tx, id, { type: 'job_done' }, a);
        });
        return { id: o.id, status: o.status };
      });

      /** Le loueur annule avant le retrait (panne, accident…) : client remboursé. */
      seller.post('/v1/seller/rentals/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { reason } = z
          .object({ reason: z.string().trim().min(3).max(300) })
          .parse(request.body);
        const a = actor(request, 'seller');
        const shop = await agencyOf(ctx.pool, a.userId);
        const o = await withTx(ctx.pool, async (tx) => {
          const order = await lockOrder(tx, id);
          if (order.seller_id !== shop.id || order.kind !== 'rental') throw notFound('Commande');
          if ((order.rental as RentalData).pickedUpAt)
            throw new HttpError(409, 'already_picked_up', 'Le véhicule a déjà été retiré');
          return applyOrderEvent(
            ctx,
            tx,
            id,
            { type: 'rental_cancelled', reason: `loueur : ${reason}` },
            a,
          );
        });
        return { id: o.id, status: o.status };
      });
    });
  };
}

/** Tâche de fond : véhicule jamais retiré 24 h après l'heure de retrait → annulé, remboursé. */
export async function runRentalNoShows(ctx: AppContext): Promise<number> {
  const t = ctx.clock.now();
  const { rows } = await ctx.pool.query<{ id: string; rental: RentalData }>(
    `SELECT id, rental FROM orders
     WHERE kind = 'rental' AND status = 'preparing' AND rental->>'pickedUpAt' IS NULL
       AND (rental->>'start')::date <= $1::date
     ORDER BY id LIMIT 100`,
    [t],
  );
  let done = 0;
  for (const r of rows) {
    if (!rentalNoShow(r.rental.start, t)) continue;
    await withTx(ctx.pool, (tx) =>
      applyOrderEvent(ctx, tx, r.id, { type: 'rental_cancelled', reason: 'no_show' }, SYSTEM),
    ).catch((error: unknown) => {
      if (!(error instanceof DomainError)) throw error;
    });
    done++;
  }
  return done;
}

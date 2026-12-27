import {
  appointmentCancellable,
  appointmentDoneOpen,
  appointmentStart,
  appointmentUnconfirmed,
  daySlots,
  DomainError,
  HEALTH,
  lessonEnd,
  lessonStart,
  lineCommission,
  normalizeHours,
  reminderDue,
  resolveCommissionRate,
  type ClinicHours,
} from '@zandu/domain';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { SYSTEM, type AppContext } from '../../context.js';
import { withTx, type Db, type Tx } from '../../db/pool.js';
import { addMinutes } from '../../lib/clock.js';
import { publicOrderRef } from '../../lib/crypto.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { actor, currentUser, requireAuth, requireRole } from '../auth/guards.js';
import { loadCommissionRules } from '../checkout/checkout.service.js';
import { publish } from '../notifications/outbox.js';
import { applyOrderEvent, lockOrder } from '../orders/orders.service.js';
import { shopOf } from '../seller/seller.routes.js';

export const HEALTH_CATEGORY = '10000000-0000-4000-8000-000000000020';
const IdParam = z.object({ id: z.uuid() });
const City = z.enum(['Brazzaville', 'Pointe-Noire']);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const Specialty = z.enum(HEALTH.specialties);
const Payment = z.enum(HEALTH.payments);
const Hours = z.object({ day: z.int().min(1).max(7), from: Time, to: Time });

/** Rendez-vous figé dans la commande payée d'avance. */
export interface AppointmentData {
  appointmentId: string;
  clinicId: string;
  clinic: string;
  practitioner: string;
  specialty: string;
  address: string;
  landmark: string;
  serviceId: string;
  service: string;
  minutes: number;
  price: number;
  patient: string;
  startsAt: string;
  reason: string | null;
}

interface ClinicRow {
  seller_id: string;
  clinic: string;
  city: string;
  zone: string;
  verified: boolean;
  practitioner: string;
  specialty: (typeof HEALTH.specialties)[number];
  address: string;
  landmark: string;
  about: string;
  payment: (typeof HEALTH.payments)[number];
  hours: ClinicHours[];
}
interface ServiceRow {
  id: string;
  seller_id: string;
  title: string;
  minutes: number;
  price: number;
  active: boolean;
}

const CLINIC_SELECT = `SELECT p.seller_id, s.shop_name AS clinic, s.city, z.name AS zone,
       s.verification_status = 'verified' AS verified, p.practitioner, p.specialty, p.address,
       p.landmark, p.about, p.payment, p.hours
  FROM clinic_profiles p
  JOIN seller_profiles s ON s.id = p.seller_id
  JOIN delivery_zones z ON z.id = s.pickup_zone_id`;

/** État d'un rendez-vous : celui de sa commande s'il est payé d'avance. */
const STATUS_SQL = `CASE WHEN a.pay = 'onsite' THEN a.status
       WHEN o.status = 'pending_payment' THEN 'pending_payment'
       WHEN o.status = 'preparing' THEN 'booked'
       WHEN o.status IN ('delivered', 'completed', 'disputed') THEN 'done'
       ELSE 'cancelled' END`;
/** Rendez-vous qui tiennent un créneau. */
const HOLDS_SQL = `((a.pay = 'onsite' AND a.status <> 'cancelled')
       OR (a.pay = 'online' AND o.status NOT IN ('cancelled', 'refunded')))`;

async function servicesOf(db: Db, sellerIds: string[], all = false) {
  const { rows } = await db.query<ServiceRow>(
    `SELECT id, seller_id, title, minutes, price::int AS price, active FROM clinic_services
     WHERE seller_id = ANY($1) AND ($2 OR active) ORDER BY position, price`,
    [sellerIds, all],
  );
  return rows;
}

const clinicView = (c: ClinicRow, services: ServiceRow[]) => ({
  id: c.seller_id,
  clinic: c.clinic,
  city: c.city,
  zone: c.zone,
  verified: c.verified,
  practitioner: c.practitioner,
  specialty: c.specialty,
  address: c.address,
  landmark: c.landmark,
  about: c.about,
  payment: c.payment,
  hours: c.hours,
  services: services
    .filter((s) => s.seller_id === c.seller_id)
    .map((s) => ({
      id: s.id,
      title: s.title,
      minutes: s.minutes,
      price: s.price,
      active: s.active,
    })),
});

const domainHttp = (error: unknown): never => {
  if (error instanceof DomainError) throw new HttpError(422, error.code, error.message);
  throw error;
};

interface AppointmentRow {
  id: string;
  seller_id: string;
  clinic: string;
  practitioner: string;
  address: string;
  service: string;
  minutes: number;
  price: number;
  patient_id: string;
  patient_name: string;
  phone: string;
  reason: string | null;
  starts_at: Date;
  pay: 'online' | 'onsite';
  order_id: string | null;
  status: string;
  done_at: Date | null;
}
const APPOINTMENT_SELECT = `SELECT a.id, a.seller_id, s.shop_name AS clinic, p.practitioner, p.address,
       sv.title AS service, sv.minutes, sv.price::int AS price, a.patient_id, a.patient_name,
       u.phone, a.reason, a.starts_at, a.pay, a.order_id, ${STATUS_SQL} AS status,
       coalesce(a.done_at, o.delivered_at) AS done_at
  FROM appointments a
  JOIN seller_profiles s ON s.id = a.seller_id
  JOIN clinic_profiles p ON p.seller_id = a.seller_id
  JOIN clinic_services sv ON sv.id = a.service_id
  JOIN users u ON u.id = a.patient_id
  LEFT JOIN orders o ON o.id = a.order_id`;

const appointmentView = (r: AppointmentRow) => ({
  id: r.id,
  clinicId: r.seller_id,
  clinic: r.clinic,
  practitioner: r.practitioner,
  address: r.address,
  service: r.service,
  minutes: r.minutes,
  price: r.price,
  patient: r.patient_name,
  phone: r.phone,
  reason: r.reason,
  startsAt: r.starts_at.toISOString(),
  pay: r.pay,
  orderId: r.order_id,
  status: r.status as 'pending_payment' | 'booked' | 'done' | 'no_show' | 'cancelled',
  doneAt: r.done_at?.toISOString() ?? null,
});

async function loadAppointment(db: Db, id: string, lock = false) {
  if (lock) await db.query('SELECT id FROM appointments WHERE id = $1 FOR UPDATE', [id]);
  const { rows } = await db.query<AppointmentRow>(`${APPOINTMENT_SELECT} WHERE a.id = $1`, [id]);
  if (!rows[0]) throw notFound('Rendez-vous');
  return rows[0];
}

/** Annule un rendez-vous : sa commande (remboursée) s'il est payé d'avance. */
async function cancelAppointment(
  ctx: AppContext,
  tx: Tx,
  a: AppointmentRow,
  by: 'patient' | 'clinic' | 'system',
  reason: string,
  who: Parameters<typeof applyOrderEvent>[4],
) {
  const now = ctx.clock.now();
  await tx.query(`UPDATE appointments SET status = 'cancelled', cancelled_at = $2 WHERE id = $1`, [
    a.id,
    now,
  ]);
  if (a.order_id)
    // Les messages partent avec l'annulation de la commande (order.cancelled).
    await applyOrderEvent(ctx, tx, a.order_id, { type: 'appointment_cancelled', reason }, who);
  else await publish(tx, 'appointment.cancelled', { type: 'appointment', id: a.id }, { by }, now);
}

/**
 * Santé : cabinets par ville et spécialité, créneaux libres d'un jour, rendez-vous payé d'avance
 * (séquestre) ou sur place, annulation jusqu'à 2 h avant ; côté cabinet, sa fiche, ses actes,
 * son agenda, « consultation faite », patient absent et annulation.
 */
export function healthRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    const now = () => ctx.clock.now();

    app.get('/v1/health/clinics', async (request) => {
      const q = z
        .object({ city: City.optional(), specialty: Specialty.optional() })
        .parse(request.query);
      const { rows } = await ctx.pool.query<ClinicRow>(
        `${CLINIC_SELECT}
         WHERE s.shop_type = 'clinic' AND s.is_open AND s.verification_status <> 'suspended'
           AND ($1::text IS NULL OR s.city = $1) AND ($2::text IS NULL OR p.specialty = $2)
           AND EXISTS (SELECT 1 FROM clinic_services c WHERE c.seller_id = p.seller_id AND c.active)
         ORDER BY s.verification_status = 'verified' DESC, s.shop_name LIMIT 200`,
        [q.city ?? null, q.specialty ?? null],
      );
      const services = await servicesOf(
        ctx.pool,
        rows.map((r) => r.seller_id),
      );
      return { items: rows.map((c) => clinicView(c, services)) };
    });

    app.get('/v1/health/clinics/:id', async (request) => {
      const { id } = IdParam.parse(request.params);
      const { rows } = await ctx.pool.query<ClinicRow>(
        `${CLINIC_SELECT} WHERE p.seller_id = $1 AND s.shop_type = 'clinic'`,
        [id],
      );
      if (!rows[0]) throw notFound('Cabinet');
      return clinicView(rows[0], await servicesOf(ctx.pool, [id]));
    });

    /** Créneaux d'un jour pour un acte : libres ou pris (les créneaux passés sont omis). */
    app.get('/v1/health/clinics/:id/slots', async (request) => {
      const { id } = IdParam.parse(request.params);
      const q = z.object({ date: Day, serviceId: z.uuid() }).parse(request.query);
      const { rows } = await ctx.pool.query<ClinicRow>(
        `${CLINIC_SELECT} WHERE p.seller_id = $1 AND s.shop_type = 'clinic'`,
        [id],
      );
      const service = (await servicesOf(ctx.pool, [id])).find((s) => s.id === q.serviceId);
      if (!rows[0] || !service) throw notFound('Cabinet');
      const { rows: busy } = await ctx.pool.query<{ starts_at: Date; ends_at: Date }>(
        `SELECT a.starts_at, a.ends_at FROM appointments a LEFT JOIN orders o ON o.id = a.order_id
         WHERE a.seller_id = $1 AND ${HOLDS_SQL}
           AND a.starts_at < $2::date + 2 AND a.ends_at > $2::date - 1`,
        [id, q.date],
      );
      const soon = now().getTime() + 30 * 60_000;
      return {
        date: q.date,
        slots: daySlots(q.date, rows[0].hours, service.minutes)
          .map((time) => {
            const start = lessonStart(q.date, time).getTime();
            const end = start + service.minutes * 60_000;
            return {
              time,
              start,
              free: !busy.some((b) => b.starts_at.getTime() < end && start < b.ends_at.getTime()),
            };
          })
          .filter((s) => s.start >= soon)
          .map(({ time, free }) => ({ time, free })),
      };
    });

    app.register(async (auth) => {
      auth.addHook('preHandler', requireAuth(ctx));

      /** Prendre rendez-vous : payé d'avance (une commande à payer) ou sur place. */
      auth.post('/v1/health/clinics/:id/appointments', async (request, reply) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({
            serviceId: z.uuid(),
            date: Day,
            time: Time,
            pay: z.enum(['online', 'onsite']),
            patient: z.string().trim().min(2).max(80),
            reason: z.string().trim().max(300).optional(),
          })
          .parse(request.body);
        const user = currentUser(request);
        const t = now();
        const result = await withTx(ctx.pool, async (tx) => {
          const { rows } = await tx.query<
            ClinicRow & { user_id: string; zone_id: string; is_open: boolean; status: string }
          >(
            `${CLINIC_SELECT.replace(
              'p.payment, p.hours',
              'p.payment, p.hours, s.user_id, s.pickup_zone_id AS zone_id, s.is_open, s.verification_status AS status',
            )} WHERE p.seller_id = $1 AND s.shop_type = 'clinic'`,
            [id],
          );
          const c = rows[0];
          const service = (await servicesOf(tx, [id])).find((s) => s.id === body.serviceId);
          if (!c || !service) throw notFound('Cabinet');
          if (!c.is_open || c.status === 'suspended')
            throw new HttpError(
              409,
              'clinic_unavailable',
              'Ce cabinet ne prend pas de rendez-vous',
            );
          if (c.user_id === user.id)
            throw new HttpError(
              409,
              'own_clinic',
              'Vous ne pouvez pas prendre rendez-vous chez vous',
            );
          if (c.payment !== 'both' && c.payment !== body.pay)
            throw new HttpError(
              422,
              'payment_unavailable',
              c.payment === 'online'
                ? 'Ce cabinet demande le paiement à la réservation'
                : 'Ce cabinet se règle sur place',
            );
          let start = t;
          try {
            start = appointmentStart(body.date, body.time, c.hours, service.minutes, t);
          } catch (error) {
            domainHttp(error);
          }
          const end = lessonEnd(start, service.minutes);
          // Verrou du cabinet : deux patients ne prennent jamais le même créneau.
          await tx.query('SELECT id FROM seller_profiles WHERE id = $1 FOR UPDATE', [id]);
          const { rows: clash } = await tx.query(
            `SELECT 1 FROM appointments a LEFT JOIN orders o ON o.id = a.order_id
             WHERE a.seller_id = $1 AND ${HOLDS_SQL} AND a.starts_at < $3 AND $2 < a.ends_at LIMIT 1`,
            [id, start, end],
          );
          if (clash.length) throw new HttpError(409, 'slot_taken', 'Ce créneau vient d’être pris');
          // Un patient ne prend qu'un rendez-vous à la fois dans un même cabinet le même jour.
          const { rows: same } = await tx.query(
            `SELECT 1 FROM appointments a LEFT JOIN orders o ON o.id = a.order_id
             WHERE a.seller_id = $1 AND a.patient_id = $2 AND ${HOLDS_SQL}
               AND a.starts_at > $3 AND (a.starts_at AT TIME ZONE 'Africa/Brazzaville')::date = $4::date
             LIMIT 1`,
            [id, user.id, t, body.date],
          );
          if (same.length)
            throw new HttpError(
              409,
              'already_booked',
              'Vous avez déjà un rendez-vous ce jour-là ici',
            );
          const { rows: created } = await tx.query<{ id: string }>(
            `INSERT INTO appointments (seller_id, service_id, patient_id, patient_name, reason, starts_at,
                                       ends_at, pay, order_id, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, $9) RETURNING id`,
            [id, service.id, user.id, body.patient, body.reason ?? null, start, end, 'onsite', t],
          );
          const appointmentId = created[0]!.id;
          if (body.pay === 'onsite') {
            await publish(
              tx,
              'appointment.booked',
              { type: 'appointment', id: appointmentId },
              {},
              t,
            );
            return { appointmentId, checkoutId: null, orderId: null, total: service.price };
          }
          const rateBps = resolveCommissionRate(
            await loadCommissionRules(tx),
            { sellerId: id, categoryPath: [HEALTH_CATEGORY] },
            t,
          );
          const { rows: checkouts } = await tx.query<{ id: string }>(
            `INSERT INTO checkouts (buyer_id, items_total, delivery_total, grand_total, expires_at, created_at)
             VALUES ($1, $2, 0, $2, $3, $4) RETURNING id`,
            [user.id, service.price, addMinutes(t, ctx.config.payments.ttlMinutes), t],
          );
          const checkoutId = checkouts[0]!.id;
          const data: AppointmentData = {
            appointmentId,
            clinicId: id,
            clinic: c.clinic,
            practitioner: c.practitioner,
            specialty: c.specialty,
            address: c.address,
            landmark: c.landmark,
            serviceId: service.id,
            service: service.title,
            minutes: service.minutes,
            price: service.price,
            patient: body.patient,
            startsAt: start.toISOString(),
            reason: body.reason ?? null,
          };
          const { rows: orders } = await tx.query<{ id: string }>(
            `INSERT INTO orders (public_ref, checkout_id, buyer_id, seller_id, kind, items_subtotal, delivery_fee,
                                 courier_share, commission_total, total, delivery_mode, delivery_zone_id,
                                 shipping_address, appointment, created_at)
             VALUES ($1, $2, $3, $4, 'appointment', $5, 0, 0, $6, $5, 'home', $7, $8, $9, $10) RETURNING id`,
            [
              publicOrderRef(),
              checkoutId,
              user.id,
              id,
              service.price,
              lineCommission(service.price, rateBps),
              c.zone_id,
              {
                recipientName: user.fullName ?? 'Client Zandu',
                phone: user.phone,
                landmark: c.address,
              },
              data,
              t,
            ],
          );
          const orderId = orders[0]!.id;
          await tx.query(`UPDATE appointments SET pay = 'online', order_id = $2 WHERE id = $1`, [
            appointmentId,
            orderId,
          ]);
          await tx.query(
            `INSERT INTO order_status_history (order_id, from_status, to_status, event, actor_id, actor_role, created_at)
             VALUES ($1, NULL, 'pending_payment', 'appointment_booked', $2, 'buyer', $3)`,
            [orderId, user.id, t],
          );
          return { appointmentId, checkoutId, orderId, total: service.price };
        });
        return reply.status(201).send(result);
      });

      auth.get('/v1/health/appointments', async (request) => {
        const user = currentUser(request);
        const { rows } = await ctx.pool.query<AppointmentRow>(
          `${APPOINTMENT_SELECT} WHERE a.patient_id = $1 ORDER BY a.starts_at DESC LIMIT 100`,
          [user.id],
        );
        return { items: rows.map(appointmentView) };
      });

      /** Annuler jusqu'à 2 h avant : remboursé s'il est payé d'avance. */
      auth.post('/v1/health/appointments/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const a = actor(request, 'buyer');
        const view = await withTx(ctx.pool, async (tx) => {
          const row = await loadAppointment(tx, id, true);
          if (row.patient_id !== a.userId) throw notFound('Rendez-vous');
          if (row.status !== 'booked' && row.status !== 'pending_payment')
            throw new HttpError(409, 'not_cancellable', 'Ce rendez-vous n’est plus à venir');
          if (!appointmentCancellable(row.starts_at, now()))
            throw new HttpError(
              409,
              'too_late_to_cancel',
              `Annulation possible jusqu'à ${HEALTH.cancelUntilHours} h avant`,
            );
          if (row.order_id) await lockOrder(tx, row.order_id);
          await cancelAppointment(ctx, tx, row, 'patient', 'patient', a);
          return appointmentView(await loadAppointment(tx, id));
        });
        return view;
      });
    });

    // ---------------- Cabinet ----------------
    app.register(async (seller) => {
      seller.addHook('preHandler', requireAuth(ctx));
      seller.addHook('preHandler', requireRole('seller'));

      const clinicOf = async (db: Db, userId: string | null) => {
        const shop = await shopOf(db, userId);
        const { rows } = await db.query<{ shop_type: string }>(
          'SELECT shop_type FROM seller_profiles WHERE id = $1',
          [shop.id],
        );
        if (rows[0]?.shop_type !== 'clinic')
          throw new HttpError(403, 'not_a_clinic', 'Réservé aux cabinets médicaux');
        return shop;
      };
      const sellerView = async (sellerId: string) => {
        const { rows } = await ctx.pool.query<ClinicRow>(
          `${CLINIC_SELECT} WHERE p.seller_id = $1`,
          [sellerId],
        );
        const services = await servicesOf(ctx.pool, [sellerId], true);
        return {
          profile: rows[0]
            ? (({ services: _s, ...rest }) => rest)(clinicView(rows[0], services))
            : null,
          services: services.map((s) => ({
            id: s.id,
            title: s.title,
            minutes: s.minutes,
            price: s.price,
            active: s.active,
          })),
        };
      };

      seller.get('/v1/seller/clinic', async (request) => {
        const shop = await clinicOf(ctx.pool, actor(request, 'seller').userId);
        return sellerView(shop.id);
      });

      seller.put('/v1/seller/clinic', async (request) => {
        const body = z
          .object({
            practitioner: z.string().trim().min(3).max(100),
            specialty: Specialty,
            address: z.string().trim().min(3).max(200),
            landmark: z.string().trim().max(200).default(''),
            about: z.string().trim().max(1000).default(''),
            payment: Payment.default('both'),
            hours: z.array(Hours).min(1).max(HEALTH.maxRanges),
          })
          .parse(request.body);
        let hours: ClinicHours[] = [];
        try {
          hours = normalizeHours(body.hours);
        } catch (error) {
          domainHttp(error);
        }
        const shop = await clinicOf(ctx.pool, actor(request, 'seller').userId);
        await ctx.pool.query(
          `INSERT INTO clinic_profiles (seller_id, practitioner, specialty, address, landmark, about,
                                        payment, hours, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (seller_id) DO UPDATE SET practitioner = $2, specialty = $3, address = $4,
             landmark = $5, about = $6, payment = $7, hours = $8, updated_at = $9`,
          [
            shop.id,
            body.practitioner,
            body.specialty,
            body.address,
            body.landmark,
            body.about,
            body.payment,
            JSON.stringify(hours),
            now(),
          ],
        );
        return sellerView(shop.id);
      });

      seller.post('/v1/seller/clinic/services', async (request, reply) => {
        const body = z
          .object({
            title: z.string().trim().min(3).max(100),
            minutes: z.union([
              z.literal(15),
              z.literal(20),
              z.literal(30),
              z.literal(45),
              z.literal(60),
            ]),
            price: z.int().min(HEALTH.minPrice).max(HEALTH.maxPrice),
          })
          .parse(request.body);
        const shop = await clinicOf(ctx.pool, actor(request, 'seller').userId);
        const { rows: profile } = await ctx.pool.query(
          'SELECT 1 FROM clinic_profiles WHERE seller_id = $1',
          [shop.id],
        );
        if (!profile.length)
          throw new HttpError(
            409,
            'clinic_profile_missing',
            'Renseignez d’abord la fiche du cabinet',
          );
        await ctx.pool.query(
          `INSERT INTO clinic_services (seller_id, title, minutes, price, position, created_at)
           VALUES ($1, $2, $3, $4, (SELECT count(*) FROM clinic_services WHERE seller_id = $1), $5)`,
          [shop.id, body.title, body.minutes, body.price, now()],
        );
        return reply.status(201).send(await sellerView(shop.id));
      });

      seller.patch('/v1/seller/clinic/services/:id', async (request) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({
            price: z.int().min(HEALTH.minPrice).max(HEALTH.maxPrice).optional(),
            active: z.boolean().optional(),
          })
          .parse(request.body);
        const shop = await clinicOf(ctx.pool, actor(request, 'seller').userId);
        const { rowCount } = await ctx.pool.query(
          `UPDATE clinic_services SET price = coalesce($3, price), active = coalesce($4, active)
           WHERE id = $1 AND seller_id = $2`,
          [id, shop.id, body.price ?? null, body.active ?? null],
        );
        if (!rowCount) throw notFound('Acte');
        return sellerView(shop.id);
      });

      /** Agenda : rendez-vous d'un jour (aujourd'hui par défaut), payés ou sur place. */
      seller.get('/v1/seller/appointments', async (request) => {
        const q = z.object({ date: Day.optional() }).parse(request.query);
        const shop = await clinicOf(ctx.pool, actor(request, 'seller').userId);
        const { rows } = await ctx.pool.query<AppointmentRow>(
          `${APPOINTMENT_SELECT}
           WHERE a.seller_id = $1
             AND (a.starts_at AT TIME ZONE 'Africa/Brazzaville')::date =
                 coalesce($2::date, ($3::timestamptz AT TIME ZONE 'Africa/Brazzaville')::date)
             AND ${STATUS_SQL} <> 'pending_payment'
           ORDER BY a.starts_at LIMIT 200`,
          [shop.id, q.date ?? null, now()],
        );
        return { items: rows.map(appointmentView) };
      });

      const ownAppointment = async (tx: Tx, sellerId: string, id: string) => {
        const row = await loadAppointment(tx, id, true);
        if (row.seller_id !== sellerId) throw notFound('Rendez-vous');
        if (row.status !== 'booked')
          throw new HttpError(409, 'invalid_transition', 'Rendez-vous déjà traité ou annulé');
        if (row.order_id) await lockOrder(tx, row.order_id);
        return row;
      };

      /** Consultation faite (à partir de l'heure) : payée d'avance, versée 48 h après. */
      seller.post('/v1/seller/appointments/:id/done', async (request) => {
        const { id } = IdParam.parse(request.params);
        const a = actor(request, 'seller');
        const shop = await clinicOf(ctx.pool, a.userId);
        return withTx(ctx.pool, async (tx) => {
          const row = await ownAppointment(tx, shop.id, id);
          if (!appointmentDoneOpen(row.starts_at, now()))
            throw new HttpError(409, 'not_started', 'Le rendez-vous n’a pas encore commencé');
          await tx.query(`UPDATE appointments SET status = 'done', done_at = $2 WHERE id = $1`, [
            id,
            now(),
          ]);
          if (row.order_id) await applyOrderEvent(ctx, tx, row.order_id, { type: 'job_done' }, a);
          return appointmentView(await loadAppointment(tx, id));
        });
      });

      /** Patient absent (rendez-vous sur place seulement). */
      seller.post('/v1/seller/appointments/:id/no-show', async (request) => {
        const { id } = IdParam.parse(request.params);
        const shop = await clinicOf(ctx.pool, actor(request, 'seller').userId);
        return withTx(ctx.pool, async (tx) => {
          const row = await ownAppointment(tx, shop.id, id);
          if (row.pay !== 'onsite')
            throw new HttpError(
              409,
              'paid_online',
              'Payé d’avance : marquez la consultation faite ou annulez-la',
            );
          if (!appointmentDoneOpen(row.starts_at, now()))
            throw new HttpError(409, 'not_started', 'Le rendez-vous n’a pas encore commencé');
          await tx.query(`UPDATE appointments SET status = 'no_show' WHERE id = $1`, [id]);
          return appointmentView(await loadAppointment(tx, id));
        });
      });

      /** Le cabinet annule (médecin absent…) : patient prévenu, remboursé s'il a payé. */
      seller.post('/v1/seller/appointments/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { reason } = z
          .object({ reason: z.string().trim().min(3).max(300) })
          .parse(request.body);
        const a = actor(request, 'seller');
        const shop = await clinicOf(ctx.pool, a.userId);
        return withTx(ctx.pool, async (tx) => {
          const row = await ownAppointment(tx, shop.id, id);
          if (row.starts_at <= now())
            throw new HttpError(409, 'already_started', 'Le rendez-vous a déjà commencé');
          await cancelAppointment(ctx, tx, row, 'clinic', `cabinet : ${reason}`, a);
          return appointmentView(await loadAppointment(tx, id));
        });
      });
    });
  };
}

/** Tâche de fond : rappel la veille (moins de 24 h avant) des rendez-vous confirmés. */
export async function runAppointmentReminders(ctx: AppContext): Promise<number> {
  const t = ctx.clock.now();
  const { rows } = await ctx.pool.query<{ id: string; starts_at: Date }>(
    `SELECT a.id, a.starts_at FROM appointments a LEFT JOIN orders o ON o.id = a.order_id
     WHERE a.reminded_at IS NULL AND ${STATUS_SQL} = 'booked'
       AND a.starts_at > $1 AND a.starts_at <= $1::timestamptz + interval '24 hours'
     ORDER BY a.starts_at LIMIT 200`,
    [t],
  );
  let sent = 0;
  for (const r of rows) {
    if (!reminderDue(r.starts_at, t)) continue;
    await withTx(ctx.pool, async (tx) => {
      const { rowCount } = await tx.query(
        'UPDATE appointments SET reminded_at = $2 WHERE id = $1 AND reminded_at IS NULL',
        [r.id, t],
      );
      if (rowCount)
        await publish(tx, 'appointment.reminder', { type: 'appointment', id: r.id }, {}, t);
    });
    sent++;
  }
  return sent;
}

/** Tâche de fond : consultation payée jamais marquée faite 48 h après → remboursée. */
export async function runAppointmentUnconfirmed(ctx: AppContext): Promise<number> {
  const t = ctx.clock.now();
  const { rows } = await ctx.pool.query<{ id: string; starts_at: Date }>(
    `SELECT a.id, a.starts_at FROM appointments a JOIN orders o ON o.id = a.order_id
     WHERE o.status = 'preparing' AND a.starts_at < $1::timestamptz - interval '48 hours'
     ORDER BY a.starts_at LIMIT 100`,
    [t],
  );
  let done = 0;
  for (const r of rows) {
    if (!appointmentUnconfirmed(r.starts_at, t)) continue;
    await withTx(ctx.pool, async (tx) => {
      const row = await loadAppointment(tx, r.id, true);
      if (row.status !== 'booked' || !row.order_id) return;
      await lockOrder(tx, row.order_id);
      await cancelAppointment(ctx, tx, row, 'system', 'not_confirmed', SYSTEM);
    }).catch((error: unknown) => {
      if (!(error instanceof DomainError)) throw error;
    });
    done++;
  }
  return done;
}

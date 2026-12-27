import {
  DomainError,
  lessonCancellable,
  lessonDoneOpen,
  lessonEnd,
  LESSONS,
  lessonSchedule,
  lessonUnconfirmed,
  lineCommission,
  normalizeSlots,
  resolveCommissionRate,
  type LessonSlot,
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

export const LESSONS_CATEGORY = '10000000-0000-4000-8000-000000000019';
const IdParam = z.object({ id: z.uuid() });
const City = z.enum(['Brazzaville', 'Pointe-Noire']);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const Subject = z.enum(LESSONS.subjects);
const Level = z.enum(LESSONS.levels);
const Mode = z.enum(LESSONS.modes);
const Slot = z.object({ day: z.int().min(1).max(7), time: Time });

/** Séance figée dans la commande. */
export interface LessonData {
  tutorId: string;
  tutor: string;
  courseId: string;
  title: string;
  subject: string;
  level: string;
  mode: string;
  /** Chez l'élève : son repère ; chez le professeur ou en ligne : les indications du professeur. */
  place: string;
  student: string;
  startsAt: string;
  minutes: number;
  session: number;
  sessions: number;
  price: number;
  note: string | null;
}

interface CourseRow {
  id: string;
  seller_id: string;
  tutor: string;
  city: string;
  zone: string;
  verified: boolean;
  bio: string;
  areas: string;
  subject: (typeof LESSONS.subjects)[number];
  level: (typeof LESSONS.levels)[number];
  mode: (typeof LESSONS.modes)[number];
  title: string;
  description: string;
  minutes: 60 | 90 | 120;
  price: number;
  slots: LessonSlot[];
  active: boolean;
}

const COURSE_SELECT = `SELECT c.id, c.seller_id, s.shop_name AS tutor, s.city, z.name AS zone,
       s.verification_status = 'verified' AS verified, p.bio, p.areas, c.subject, c.level, c.mode,
       c.title, c.description, c.minutes, c.price::int AS price, c.slots, c.active
  FROM tutor_courses c
  JOIN seller_profiles s ON s.id = c.seller_id
  JOIN tutor_profiles p ON p.seller_id = s.id
  JOIN delivery_zones z ON z.id = s.pickup_zone_id`;

const courseView = (c: CourseRow) => ({
  id: c.id,
  tutorId: c.seller_id,
  tutor: c.tutor,
  city: c.city,
  zone: c.zone,
  verified: c.verified,
  bio: c.bio,
  areas: c.areas,
  subject: c.subject,
  level: c.level,
  mode: c.mode,
  title: c.title,
  description: c.description,
  minutes: c.minutes,
  price: c.price,
  slots: c.slots,
  active: c.active,
});

/** Séances déjà prises chez un professeur (à venir), pour griser les créneaux. */
async function takenStarts(db: Db, sellerId: string, now: Date): Promise<string[]> {
  const { rows } = await db.query<{ starts_at: Date }>(
    `SELECT b.starts_at FROM lesson_bookings b JOIN orders o ON o.id = b.order_id
     WHERE b.seller_id = $1 AND b.starts_at >= $2
       AND o.status NOT IN ('cancelled', 'refunded')
     ORDER BY b.starts_at LIMIT 500`,
    [sellerId, now],
  );
  return rows.map((r) => r.starts_at.toISOString());
}

const domainHttp = (error: unknown): never => {
  if (error instanceof DomainError) {
    throw new HttpError(422, error.code, error.message);
  }
  throw error;
};

/**
 * Cours et soutien scolaire : cours par ville, matière, niveau et lieu ; réservation d'une
 * séance ou d'un forfait payé d'avance ; annulation jusqu'à 24 h avant chaque séance. Côté
 * professeur : sa fiche, ses cours, ses séances, « séance faite » et annulation.
 */
export function lessonsRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    const now = () => ctx.clock.now();

    app.get('/v1/lessons/courses', async (request) => {
      const q = z
        .object({
          city: City.optional(),
          subject: Subject.optional(),
          level: Level.optional(),
          mode: Mode.optional(),
        })
        .parse(request.query);
      const { rows } = await ctx.pool.query<CourseRow>(
        `${COURSE_SELECT}
         WHERE s.shop_type = 'tutoring' AND s.is_open AND s.verification_status <> 'suspended'
           AND c.active AND ($1::text IS NULL OR s.city = $1) AND ($2::text IS NULL OR c.subject = $2)
           AND ($3::text IS NULL OR c.level = $3) AND ($4::text IS NULL OR c.mode = $4)
         ORDER BY c.price, c.title LIMIT 200`,
        [q.city ?? null, q.subject ?? null, q.level ?? null, q.mode ?? null],
      );
      return { items: rows.map(courseView) };
    });

    app.get('/v1/lessons/courses/:id', async (request) => {
      const { id } = IdParam.parse(request.params);
      const { rows } = await ctx.pool.query<CourseRow>(
        `${COURSE_SELECT} WHERE c.id = $1 AND s.shop_type = 'tutoring'`,
        [id],
      );
      if (!rows[0]) throw notFound('Cours');
      return {
        ...courseView(rows[0]),
        taken: await takenStarts(ctx.pool, rows[0].seller_id, now()),
      };
    });

    app.register(async (auth) => {
      auth.addHook('preHandler', requireAuth(ctx));

      /** Réserver une séance ou un forfait : une commande par séance, un seul paiement. */
      auth.post('/v1/lessons/courses/:id/bookings', async (request, reply) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({
            date: Day,
            time: Time,
            sessions: z.union([z.literal(1), z.literal(4), z.literal(8)]),
            student: z.string().trim().min(2).max(80),
            landmark: z.string().trim().min(3).max(200).optional(),
            note: z.string().trim().max(300).optional(),
          })
          .parse(request.body);
        const user = currentUser(request);
        const t = now();
        const result = await withTx(ctx.pool, async (tx) => {
          const { rows } = await tx.query<
            CourseRow & { user_id: string; zone_id: string; is_open: boolean; status: string }
          >(
            `${COURSE_SELECT.replace(
              'c.slots, c.active',
              'c.slots, c.active, s.user_id, s.pickup_zone_id AS zone_id, s.is_open, s.verification_status AS status',
            )} WHERE c.id = $1 AND s.shop_type = 'tutoring'`,
            [id],
          );
          const c = rows[0];
          if (!c || !c.active) throw notFound('Cours');
          if (!c.is_open || c.status === 'suspended')
            throw new HttpError(409, 'tutor_unavailable', 'Ce professeur ne prend pas d’élève');
          if (c.user_id === user.id)
            throw new HttpError(409, 'own_course', 'Vous ne pouvez pas réserver votre cours');
          if (c.mode === 'home' && !body.landmark)
            throw new HttpError(422, 'landmark_required', 'Indiquez où a lieu le cours (repère)');
          let starts: Date[] = [];
          try {
            starts = lessonSchedule(body.date, body.time, body.sessions, c.slots, t);
          } catch (error) {
            domainHttp(error);
          }
          // Verrou du professeur : deux parents ne prennent jamais le même créneau.
          await tx.query('SELECT id FROM seller_profiles WHERE id = $1 FOR UPDATE', [c.seller_id]);
          for (const start of starts) {
            const { rows: clash } = await tx.query(
              `SELECT 1 FROM lesson_bookings b JOIN orders o ON o.id = b.order_id
               WHERE b.seller_id = $1 AND b.starts_at < $3 AND $2 < b.ends_at
                 AND o.status NOT IN ('cancelled', 'refunded') LIMIT 1`,
              [c.seller_id, start, lessonEnd(start, c.minutes)],
            );
            if (clash.length)
              throw new HttpError(
                409,
                'slot_taken',
                `Le créneau du ${start.toISOString().slice(0, 10)} est déjà pris`,
              );
          }
          const rateBps = resolveCommissionRate(
            await loadCommissionRules(tx),
            { sellerId: c.seller_id, categoryPath: [LESSONS_CATEGORY] },
            t,
          );
          const total = c.price * starts.length;
          const { rows: checkouts } = await tx.query<{ id: string }>(
            `INSERT INTO checkouts (buyer_id, items_total, delivery_total, grand_total, expires_at, created_at)
             VALUES ($1, $2, 0, $2, $3, $4) RETURNING id`,
            [user.id, total, addMinutes(t, ctx.config.payments.ttlMinutes), t],
          );
          const checkoutId = checkouts[0]!.id;
          const place =
            c.mode === 'home' ? body.landmark! : c.mode === 'online' ? 'En ligne' : c.areas;
          const orderIds: string[] = [];
          for (const [index, start] of starts.entries()) {
            const data: LessonData = {
              tutorId: c.seller_id,
              tutor: c.tutor,
              courseId: c.id,
              title: c.title,
              subject: c.subject,
              level: c.level,
              mode: c.mode,
              place,
              student: body.student,
              startsAt: start.toISOString(),
              minutes: c.minutes,
              session: index + 1,
              sessions: starts.length,
              price: c.price,
              note: body.note ?? null,
            };
            const { rows: orders } = await tx.query<{ id: string }>(
              `INSERT INTO orders (public_ref, checkout_id, buyer_id, seller_id, kind, items_subtotal, delivery_fee,
                                   courier_share, commission_total, total, delivery_mode, delivery_zone_id,
                                   shipping_address, lesson, created_at)
               VALUES ($1, $2, $3, $4, 'lesson', $5, 0, 0, $6, $5, 'home', $7, $8, $9, $10) RETURNING id`,
              [
                publicOrderRef(),
                checkoutId,
                user.id,
                c.seller_id,
                c.price,
                lineCommission(c.price, rateBps),
                c.zone_id,
                {
                  recipientName: user.fullName ?? 'Client Zandu',
                  phone: user.phone,
                  landmark: place,
                },
                data,
                t,
              ],
            );
            const orderId = orders[0]!.id;
            orderIds.push(orderId);
            await tx.query(
              `INSERT INTO lesson_bookings (order_id, seller_id, course_id, starts_at, ends_at)
               VALUES ($1, $2, $3, $4, $5)`,
              [orderId, c.seller_id, c.id, start, lessonEnd(start, c.minutes)],
            );
            await tx.query(
              `INSERT INTO order_status_history (order_id, from_status, to_status, event, actor_id, actor_role, created_at)
               VALUES ($1, NULL, 'pending_payment', 'lesson_booked', $2, 'buyer', $3)`,
              [orderId, user.id, t],
            );
          }
          return { checkoutId, orderIds, total, sessions: starts.length };
        });
        return reply.status(201).send(result);
      });

      /** Annuler une séance jusqu'à 24 h avant : remboursée. */
      auth.post('/v1/lessons/orders/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const a = actor(request, 'buyer');
        const o = await withTx(ctx.pool, async (tx) => {
          const order = await lockOrder(tx, id);
          if (order.buyer_id !== a.userId || order.kind !== 'lesson') throw notFound('Commande');
          const l = order.lesson as LessonData;
          if (!lessonCancellable(new Date(l.startsAt), now()))
            throw new HttpError(
              409,
              'too_late_to_cancel',
              `Annulation possible jusqu'à ${LESSONS.cancelUntilHours} h avant la séance`,
            );
          return applyOrderEvent(ctx, tx, id, { type: 'lesson_cancelled', reason: 'client' }, a);
        });
        return { id: o.id, status: o.status };
      });
    });

    // ---------------- Professeur ----------------
    app.register(async (seller) => {
      seller.addHook('preHandler', requireAuth(ctx));
      seller.addHook('preHandler', requireRole('seller'));

      const tutorOf = async (db: Db, userId: string | null) => {
        const shop = await shopOf(db, userId);
        const { rows } = await db.query<{ shop_type: string }>(
          'SELECT shop_type FROM seller_profiles WHERE id = $1',
          [shop.id],
        );
        if (rows[0]?.shop_type !== 'tutoring')
          throw new HttpError(403, 'not_a_tutor', 'Réservé aux professeurs');
        return shop;
      };
      const tutorView = async (sellerId: string) => {
        const { rows: profile } = await ctx.pool.query<{ bio: string; areas: string }>(
          'SELECT bio, areas FROM tutor_profiles WHERE seller_id = $1',
          [sellerId],
        );
        const { rows } = await ctx.pool.query<CourseRow>(
          `${COURSE_SELECT} WHERE c.seller_id = $1 ORDER BY c.position, c.price`,
          [sellerId],
        );
        return { profile: profile[0] ?? null, courses: rows.map(courseView) };
      };
      const slotsOf = (slots: LessonSlot[]) => {
        try {
          return normalizeSlots(slots);
        } catch (error) {
          return domainHttp(error);
        }
      };

      seller.get('/v1/seller/tutoring', async (request) => {
        const shop = await tutorOf(ctx.pool, actor(request, 'seller').userId);
        return tutorView(shop.id);
      });

      seller.put('/v1/seller/tutoring', async (request) => {
        const body = z
          .object({
            bio: z.string().trim().min(10).max(2000),
            areas: z.string().trim().max(300).default(''),
          })
          .parse(request.body);
        const shop = await tutorOf(ctx.pool, actor(request, 'seller').userId);
        await ctx.pool.query(
          `INSERT INTO tutor_profiles (seller_id, bio, areas, updated_at) VALUES ($1, $2, $3, $4)
           ON CONFLICT (seller_id) DO UPDATE SET bio = $2, areas = $3, updated_at = $4`,
          [shop.id, body.bio, body.areas, now()],
        );
        return tutorView(shop.id);
      });

      seller.post('/v1/seller/tutoring/courses', async (request, reply) => {
        const body = z
          .object({
            subject: Subject,
            level: Level,
            mode: Mode,
            title: z.string().trim().min(3).max(100),
            description: z.string().trim().max(1000).default(''),
            minutes: z.union([z.literal(60), z.literal(90), z.literal(120)]),
            price: z.int().min(LESSONS.minPrice).max(LESSONS.maxPrice),
            slots: z.array(Slot).min(1).max(LESSONS.maxSlots),
          })
          .parse(request.body);
        const shop = await tutorOf(ctx.pool, actor(request, 'seller').userId);
        const { rows: profile } = await ctx.pool.query(
          'SELECT 1 FROM tutor_profiles WHERE seller_id = $1',
          [shop.id],
        );
        if (!profile.length)
          throw new HttpError(409, 'tutor_profile_missing', 'Présentez-vous d’abord');
        await ctx.pool.query(
          `INSERT INTO tutor_courses (seller_id, subject, level, mode, title, description, minutes, price,
                                      slots, position, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
                   (SELECT count(*) FROM tutor_courses WHERE seller_id = $1), $10)`,
          [
            shop.id,
            body.subject,
            body.level,
            body.mode,
            body.title,
            body.description,
            body.minutes,
            body.price,
            JSON.stringify(slotsOf(body.slots)),
            now(),
          ],
        );
        return reply.status(201).send(await tutorView(shop.id));
      });

      seller.patch('/v1/seller/tutoring/courses/:id', async (request) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({
            price: z.int().min(LESSONS.minPrice).max(LESSONS.maxPrice).optional(),
            slots: z.array(Slot).min(1).max(LESSONS.maxSlots).optional(),
            active: z.boolean().optional(),
          })
          .parse(request.body);
        const shop = await tutorOf(ctx.pool, actor(request, 'seller').userId);
        // Les séances déjà payées gardent leur prix et leur horaire.
        const { rowCount } = await ctx.pool.query(
          `UPDATE tutor_courses SET price = coalesce($3, price), slots = coalesce($4::jsonb, slots),
                  active = coalesce($5, active)
           WHERE id = $1 AND seller_id = $2`,
          [
            id,
            shop.id,
            body.price ?? null,
            body.slots ? JSON.stringify(slotsOf(body.slots)) : null,
            body.active ?? null,
          ],
        );
        if (!rowCount) throw notFound('Cours');
        return tutorView(shop.id);
      });

      /** Séances payées, à venir et des 7 derniers jours, par horaire. */
      seller.get('/v1/seller/lessons', async (request) => {
        const shop = await tutorOf(ctx.pool, actor(request, 'seller').userId);
        const { rows } = await ctx.pool.query<{
          id: string;
          public_ref: string;
          status: string;
          lesson: LessonData;
          shipping_address: { recipientName: string; phone: string };
          total: string;
          delivered_at: Date | null;
        }>(
          `SELECT o.id, o.public_ref, o.status, o.lesson, o.shipping_address,
                  o.items_subtotal AS total, o.delivered_at
           FROM orders o
           WHERE o.seller_id = $1 AND o.kind = 'lesson'
             AND o.status IN ('preparing', 'delivered', 'completed', 'disputed')
             AND (o.lesson->>'startsAt')::timestamptz >= $2::timestamptz - interval '7 days'
           ORDER BY (o.lesson->>'startsAt')::timestamptz, o.created_at LIMIT 300`,
          [shop.id, now()],
        );
        return {
          items: rows.map((r) => ({
            orderId: r.id,
            ref: r.public_ref,
            status: r.status,
            parent: r.shipping_address.recipientName,
            phone: r.shipping_address.phone,
            student: r.lesson.student,
            title: r.lesson.title,
            mode: r.lesson.mode,
            place: r.lesson.place,
            startsAt: r.lesson.startsAt,
            minutes: r.lesson.minutes,
            session: r.lesson.session,
            sessions: r.lesson.sessions,
            note: r.lesson.note,
            amount: Number(r.total),
            doneAt: r.delivered_at?.toISOString() ?? null,
          })),
        };
      });

      /** Séance faite (après l'heure de fin) : 48 h de réclamation, puis le professeur est payé. */
      seller.post('/v1/seller/lessons/:id/done', async (request) => {
        const { id } = IdParam.parse(request.params);
        const a = actor(request, 'seller');
        const shop = await tutorOf(ctx.pool, a.userId);
        const o = await withTx(ctx.pool, async (tx) => {
          const order = await lockOrder(tx, id);
          if (order.seller_id !== shop.id || order.kind !== 'lesson') throw notFound('Commande');
          const l = order.lesson as LessonData;
          if (!lessonDoneOpen(new Date(l.startsAt), l.minutes, now()))
            throw new HttpError(
              409,
              'lesson_not_finished',
              'La séance se marque faite après son heure de fin',
            );
          return applyOrderEvent(ctx, tx, id, { type: 'job_done' }, a);
        });
        return { id: o.id, status: o.status };
      });

      /** Le professeur annule une séance à venir (maladie…) : parent remboursé. */
      seller.post('/v1/seller/lessons/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { reason } = z
          .object({ reason: z.string().trim().min(3).max(300) })
          .parse(request.body);
        const a = actor(request, 'seller');
        const shop = await tutorOf(ctx.pool, a.userId);
        const o = await withTx(ctx.pool, async (tx) => {
          const order = await lockOrder(tx, id);
          if (order.seller_id !== shop.id || order.kind !== 'lesson') throw notFound('Commande');
          if (new Date((order.lesson as LessonData).startsAt) <= now())
            throw new HttpError(409, 'lesson_started', 'La séance a déjà commencé');
          return applyOrderEvent(
            ctx,
            tx,
            id,
            { type: 'lesson_cancelled', reason: `professeur : ${reason}` },
            a,
          );
        });
        return { id: o.id, status: o.status };
      });
    });
  };
}

/** Tâche de fond : séance jamais marquée faite 48 h après sa fin → remboursée au parent. */
export async function runLessonUnconfirmed(ctx: AppContext): Promise<number> {
  const t = ctx.clock.now();
  const { rows } = await ctx.pool.query<{ id: string; lesson: LessonData }>(
    `SELECT id, lesson FROM orders
     WHERE kind = 'lesson' AND status = 'preparing'
       AND (lesson->>'startsAt')::timestamptz < $1::timestamptz - interval '48 hours'
     ORDER BY id LIMIT 100`,
    [t],
  );
  let done = 0;
  for (const r of rows) {
    if (!lessonUnconfirmed(new Date(r.lesson.startsAt), r.lesson.minutes, t)) continue;
    await withTx(ctx.pool, (tx) =>
      applyOrderEvent(ctx, tx, r.id, { type: 'lesson_cancelled', reason: 'not_confirmed' }, SYSTEM),
    ).catch((error: unknown) => {
      if (!(error instanceof DomainError)) throw error;
    });
    done++;
  }
  return done;
}

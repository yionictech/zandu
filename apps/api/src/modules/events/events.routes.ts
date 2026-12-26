import { randomInt } from 'node:crypto';
import {
  checkInOpen,
  codeFromQr,
  DomainError,
  eventCancellable,
  EVENTS,
  lineCommission,
  resolveCommissionRate,
  ticketCode,
  ticketQr,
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

export const EVENTS_CATEGORY = '10000000-0000-4000-8000-000000000016';
const IdParam = z.object({ id: z.uuid() });
const City = z.enum(['Brazzaville', 'Pointe-Noire']);
const Category = z.enum(EVENTS.categories);

/** Événement figé dans la commande. */
export interface EventData {
  eventId: string;
  title: string;
  organizer: string;
  venue: string;
  city: string;
  startsAt: string;
  tickets: Array<{ tier: string; count: number }>;
}

interface EventRow {
  id: string;
  seller_id: string;
  organizer: string;
  title: string;
  description: string;
  category: string;
  city: string;
  venue: string;
  starts_at: Date;
  poster_key: string | null;
  status: string;
  cancel_reason: string | null;
  verified: boolean;
}
interface TierRow {
  id: string;
  event_id: string;
  name: string;
  price: number;
  quota: number;
  sold: number;
  checked_in: number;
}

const EVENT_SELECT = `SELECT e.id, e.seller_id, s.shop_name AS organizer, e.title, e.description,
       e.category, e.city, e.venue, e.starts_at, e.poster_key, e.status, e.cancel_reason,
       (s.verification_status = 'verified') AS verified
  FROM events e JOIN seller_profiles s ON s.id = e.seller_id`;

/** Billets vendus (commandes en attente de paiement comprises : la place est tenue 15 min). */
async function tiersOf(db: Db, eventIds: string[]): Promise<TierRow[]> {
  if (!eventIds.length) return [];
  const { rows } = await db.query<TierRow>(
    `SELECT t.id, t.event_id, t.name, t.price::int AS price, t.quota,
            (SELECT count(*)::int FROM event_tickets et JOIN orders o ON o.id = et.order_id
              WHERE et.tier_id = t.id AND o.status NOT IN ('cancelled', 'refunded')) AS sold,
            (SELECT count(*)::int FROM event_tickets et
              WHERE et.tier_id = t.id AND et.checked_in_at IS NOT NULL) AS checked_in
     FROM event_tiers t WHERE t.event_id = ANY($1) ORDER BY t.position, t.price`,
    [eventIds],
  );
  return rows;
}

function eventView(ctx: AppContext, e: EventRow, tiers: TierRow[]) {
  const own = tiers.filter((t) => t.event_id === e.id);
  return {
    id: e.id,
    title: e.title,
    description: e.description,
    category: e.category as (typeof EVENTS.categories)[number],
    city: e.city,
    venue: e.venue,
    startsAt: e.starts_at.toISOString(),
    poster: e.poster_key ? ctx.storage.publicUrl(e.poster_key) : null,
    status: e.status as 'scheduled' | 'held' | 'cancelled',
    cancelReason: e.cancel_reason,
    organizer: { id: e.seller_id, name: e.organizer, verified: e.verified },
    priceFrom: own.length ? Math.min(...own.map((t) => t.price)) : 0,
    soldOut: own.every((t) => t.sold >= t.quota),
    tiers: own.map((t) => ({
      id: t.id,
      name: t.name,
      price: t.price,
      left: Math.max(0, t.quota - t.sold),
    })),
  };
}

const sellerStats = (tiers: TierRow[], eventId: string) => {
  const own = tiers.filter((t) => t.event_id === eventId);
  return {
    sold: own.reduce((n, t) => n + t.sold, 0),
    checkedIn: own.reduce((n, t) => n + t.checked_in, 0),
    capacity: own.reduce((n, t) => n + t.quota, 0),
  };
};

/**
 * Billetterie d'événements : agenda par ville, achat des billets (un QR code par entrée),
 * annulation jusqu'à 24 h avant ; côté organisateur, ses événements, la vente par catégorie,
 * le contrôle à l'entrée (QR code ou code) et l'annulation (tout le monde remboursé).
 */
export function eventsRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    const now = () => ctx.clock.now();

    app.get('/v1/events', async (request) => {
      const q = z
        .object({ city: City.optional(), category: Category.optional() })
        .parse(request.query);
      const { rows } = await ctx.pool.query<EventRow>(
        `${EVENT_SELECT}
         WHERE e.status = 'scheduled' AND e.starts_at > $1
           AND ($2::text IS NULL OR e.city = $2) AND ($3::text IS NULL OR e.category = $3)
           AND s.verification_status <> 'suspended'
         ORDER BY e.starts_at LIMIT 60`,
        [now(), q.city ?? null, q.category ?? null],
      );
      const tiers = await tiersOf(
        ctx.pool,
        rows.map((r) => r.id),
      );
      return { items: rows.map((r) => eventView(ctx, r, tiers)) };
    });

    app.get('/v1/events/:id', async (request) => {
      const { id } = IdParam.parse(request.params);
      const { rows } = await ctx.pool.query<EventRow>(`${EVENT_SELECT} WHERE e.id = $1`, [id]);
      if (!rows[0]) throw notFound('Événement');
      return eventView(ctx, rows[0], await tiersOf(ctx.pool, [id]));
    });

    app.register(async (auth) => {
      auth.addHook('preHandler', requireAuth(ctx));

      /** Acheter des billets : une commande à payer, un billet (QR code) par entrée. */
      auth.post('/v1/events/:id/orders', async (request, reply) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({
            items: z
              .array(z.object({ tierId: z.uuid(), quantity: z.int().min(1).max(10) }))
              .min(1)
              .max(EVENTS.maxTiers),
            holderName: z.string().trim().min(2).max(80).optional(),
          })
          .parse(request.body);
        const user = currentUser(request);
        const count = body.items.reduce((n, i) => n + i.quantity, 0);
        if (count > EVENTS.maxTicketsPerOrder)
          throw new HttpError(
            422,
            'too_many_tickets',
            `${EVENTS.maxTicketsPerOrder} billets par commande au plus`,
          );
        const t = now();
        const result = await withTx(ctx.pool, async (tx) => {
          // Verrou de l'événement : deux acheteurs ne dépassent jamais le quota.
          const { rows: locked } = await tx.query<
            EventRow & { seller_user_id: string; zone_id: string }
          >(
            `${EVENT_SELECT.replace(
              'FROM events e',
              ', s.user_id AS seller_user_id, s.pickup_zone_id AS zone_id FROM events e',
            )} WHERE e.id = $1 FOR UPDATE OF e`,
            [id],
          );
          const ev = locked[0];
          if (!ev) throw notFound('Événement');
          if (ev.status !== 'scheduled' || ev.starts_at.getTime() <= t.getTime())
            throw new HttpError(409, 'event_unavailable', 'Cet événement n’est plus en vente');
          if (ev.seller_user_id === user.id)
            throw new HttpError(409, 'own_event', 'Vous ne pouvez pas acheter vos propres billets');
          const tiers = await tiersOf(tx, [id]);
          const lines = body.items.map((i) => {
            const tier = tiers.find((x) => x.id === i.tierId);
            if (!tier) throw notFound('Catégorie de billet');
            if (tier.quota - tier.sold < i.quantity)
              throw new HttpError(409, 'sold_out', `Plus assez de billets « ${tier.name} »`, {
                tierId: tier.id,
                left: Math.max(0, tier.quota - tier.sold),
              });
            return { tier, quantity: i.quantity };
          });
          const subtotal = lines.reduce((n, l) => n + l.tier.price * l.quantity, 0);
          const rateBps = resolveCommissionRate(
            await loadCommissionRules(tx),
            { sellerId: ev.seller_id, categoryPath: [EVENTS_CATEGORY] },
            t,
          );
          const commission = lineCommission(subtotal, rateBps);
          const { rows: checkouts } = await tx.query<{ id: string }>(
            `INSERT INTO checkouts (buyer_id, items_total, delivery_total, grand_total, expires_at, created_at)
             VALUES ($1, $2, 0, $2, $3, $4) RETURNING id`,
            [user.id, subtotal, addMinutes(t, ctx.config.payments.ttlMinutes), t],
          );
          const holder = body.holderName ?? user.fullName ?? 'Client Zandu';
          const data: EventData = {
            eventId: ev.id,
            title: ev.title,
            organizer: ev.organizer,
            venue: ev.venue,
            city: ev.city,
            startsAt: ev.starts_at.toISOString(),
            tickets: lines.map((l) => ({ tier: l.tier.name, count: l.quantity })),
          };
          const { rows: orders } = await tx.query<{ id: string }>(
            `INSERT INTO orders (public_ref, checkout_id, buyer_id, seller_id, kind, items_subtotal, delivery_fee,
                                 courier_share, commission_total, total, delivery_mode, delivery_zone_id,
                                 shipping_address, event, created_at)
             VALUES ($1, $2, $3, $4, 'event', $5, 0, 0, $6, $5, 'home', $7, $8, $9, $10) RETURNING id`,
            [
              publicOrderRef(),
              checkouts[0]!.id,
              user.id,
              ev.seller_id,
              subtotal,
              commission,
              ev.zone_id,
              { recipientName: holder, phone: user.phone, landmark: ev.venue },
              data,
              t,
            ],
          );
          const orderId = orders[0]!.id;
          for (const l of lines)
            for (let n = 0; n < l.quantity; n++)
              // Code unique sur l'événement (la contrainte refuse un doublon : on retire au sort).
              for (let attempt = 0; ; attempt++) {
                const { rowCount } = await tx.query(
                  `INSERT INTO event_tickets (order_id, event_id, tier_id, holder_name, code)
                   VALUES ($1, $2, $3, $4, $5) ON CONFLICT (event_id, code) DO NOTHING`,
                  [orderId, ev.id, l.tier.id, holder, ticketCode((k) => randomInt(0, k))],
                );
                if (rowCount || attempt > 5) break;
              }
          await tx.query(
            `INSERT INTO order_status_history (order_id, from_status, to_status, event, actor_id, actor_role, created_at)
             VALUES ($1, NULL, 'pending_payment', 'event_ordered', $2, 'buyer', $3)`,
            [orderId, user.id, t],
          );
          return { checkoutId: checkouts[0]!.id, orderId, total: subtotal };
        });
        return reply.status(201).send(result);
      });

      /** Mes billets d'une commande payée : catégorie, code, contenu du QR code, contrôle. */
      auth.get('/v1/events/orders/:id/tickets', async (request) => {
        const { id } = IdParam.parse(request.params);
        const user = currentUser(request);
        const { rows } = await ctx.pool.query<{
          id: string;
          tier: string;
          code: string;
          event_id: string;
          checked_in_at: Date | null;
        }>(
          `SELECT et.id, t.name AS tier, et.code, et.event_id, et.checked_in_at
           FROM event_tickets et JOIN event_tiers t ON t.id = et.tier_id
           JOIN orders o ON o.id = et.order_id
           WHERE o.id = $1 AND o.buyer_id = $2 AND o.kind = 'event'
             AND o.status NOT IN ('pending_payment', 'cancelled', 'refunded')
           ORDER BY t.position, et.code`,
          [id, user.id],
        );
        return {
          items: rows.map((r) => ({
            id: r.id,
            tier: r.tier,
            code: r.code,
            qr: ticketQr(r.event_id, r.code),
            checkedInAt: r.checked_in_at?.toISOString() ?? null,
          })),
        };
      });

      /** Annuler ses billets jusqu'à 24 h avant : remboursés en entier. */
      auth.post('/v1/events/orders/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const a = actor(request, 'buyer');
        const o = await withTx(ctx.pool, async (tx) => {
          const order = await lockOrder(tx, id);
          if (order.buyer_id !== a.userId || order.kind !== 'event') throw notFound('Commande');
          const startsAt = new Date((order.event as EventData).startsAt);
          if (!eventCancellable(startsAt, now()))
            throw new HttpError(
              409,
              'too_late_to_cancel',
              `Annulation possible jusqu'à ${EVENTS.cancelUntilHours} h avant le début`,
            );
          const { rows } = await tx.query(
            'SELECT 1 FROM event_tickets WHERE order_id = $1 AND checked_in_at IS NOT NULL',
            [id],
          );
          if (rows.length)
            throw new HttpError(409, 'already_checked_in', 'Un billet a déjà été contrôlé');
          return applyOrderEvent(ctx, tx, id, { type: 'event_cancelled', reason: 'client' }, a);
        });
        return { id: o.id, status: o.status };
      });
    });

    // ---------------- Organisateur ----------------
    app.register(async (seller) => {
      seller.addHook('preHandler', requireAuth(ctx));
      seller.addHook('preHandler', requireRole('seller'));

      const organizerOf = async (db: Db, userId: string | null) => {
        const shop = await shopOf(db, userId);
        const { rows } = await db.query<{ shop_type: string }>(
          'SELECT shop_type FROM seller_profiles WHERE id = $1',
          [shop.id],
        );
        if (rows[0]?.shop_type !== 'events')
          throw new HttpError(403, 'not_an_organizer', 'Réservé aux organisateurs d’événements');
        return shop;
      };
      const ownEvent = async (db: Db, sellerId: string, id: string) => {
        const { rows } = await db.query<EventRow>(
          `${EVENT_SELECT} WHERE e.id = $1 AND e.seller_id = $2`,
          [id, sellerId],
        );
        if (!rows[0]) throw notFound('Événement');
        return rows[0];
      };
      const sellerView = async (e: EventRow) => {
        const tiers = await tiersOf(ctx.pool, [e.id]);
        return { ...eventView(ctx, e, tiers), ...sellerStats(tiers, e.id) };
      };

      seller.get('/v1/seller/events', async (request) => {
        const shop = await organizerOf(ctx.pool, actor(request, 'seller').userId);
        const { rows } = await ctx.pool.query<EventRow>(
          `${EVENT_SELECT} WHERE e.seller_id = $1 AND e.starts_at > $2
           ORDER BY e.starts_at LIMIT 100`,
          [shop.id, new Date(now().getTime() - 7 * 86_400_000)],
        );
        const tiers = await tiersOf(
          ctx.pool,
          rows.map((r) => r.id),
        );
        return {
          items: rows.map((r) => ({ ...eventView(ctx, r, tiers), ...sellerStats(tiers, r.id) })),
        };
      });

      seller.post('/v1/seller/events', async (request, reply) => {
        const body = z
          .object({
            title: z.string().trim().min(3).max(120),
            description: z.string().trim().max(2000).default(''),
            category: Category,
            city: City,
            venue: z.string().trim().min(3).max(200),
            startsAt: z.iso.datetime(),
            posterUploadId: z.uuid().optional(),
            tiers: z
              .array(
                z.object({
                  name: z.string().trim().min(2).max(40),
                  price: z.int().min(EVENTS.minPrice).max(EVENTS.maxPrice),
                  quota: z.int().min(1).max(EVENTS.maxQuota),
                }),
              )
              .min(1)
              .max(EVENTS.maxTiers),
          })
          .parse(request.body);
        const a = actor(request, 'seller');
        const shop = await organizerOf(ctx.pool, a.userId);
        const startsAt = new Date(body.startsAt);
        if (startsAt.getTime() <= now().getTime())
          throw new HttpError(422, 'date_in_past', 'Choisissez une date à venir');
        const id = await withTx(ctx.pool, async (tx) => {
          const poster = body.posterUploadId
            ? (
                await consumeUpload(ctx, tx, {
                  uploadId: body.posterUploadId,
                  userId: a.userId!,
                  purpose: 'product_photo',
                })
              ).storageKey
            : null;
          const { rows } = await tx.query<{ id: string }>(
            `INSERT INTO events (seller_id, title, description, category, city, venue, starts_at,
                                 poster_key, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
            [
              shop.id,
              body.title,
              body.description,
              body.category,
              body.city,
              body.venue,
              startsAt,
              poster,
              now(),
            ],
          );
          for (const [i, t] of body.tiers.entries())
            await tx.query(
              'INSERT INTO event_tiers (event_id, name, price, quota, position) VALUES ($1, $2, $3, $4, $5)',
              [rows[0]!.id, t.name, t.price, t.quota, i],
            );
          return rows[0]!.id;
        });
        return reply.status(201).send(await sellerView(await ownEvent(ctx.pool, shop.id, id)));
      });

      seller.get('/v1/seller/events/:id', async (request) => {
        const { id } = IdParam.parse(request.params);
        const shop = await organizerOf(ctx.pool, actor(request, 'seller').userId);
        return sellerView(await ownEvent(ctx.pool, shop.id, id));
      });

      /** Contrôle à l'entrée : QR code lu ou code saisi ; un billet ne passe qu'une fois. */
      seller.post('/v1/seller/events/:id/check-in', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { code: scanned } = z
          .object({ code: z.string().trim().min(6).max(120) })
          .parse(request.body);
        const shop = await organizerOf(ctx.pool, actor(request, 'seller').userId);
        const ev = await ownEvent(ctx.pool, shop.id, id);
        if (ev.status === 'cancelled')
          throw new HttpError(409, 'event_cancelled', 'Événement annulé');
        if (!checkInOpen(ev.starts_at, now()))
          throw new HttpError(409, 'check_in_closed', 'Contrôle ouvert 6 h avant le début');
        const code = codeFromQr(scanned, id);
        if (!code)
          throw new HttpError(404, 'ticket_not_found', 'Ce billet n’est pas pour cet événement');
        const { rows } = await ctx.pool.query<{
          id: string;
          tier: string;
          holder: string;
          checked_in_at: Date | null;
        }>(
          `SELECT et.id, t.name AS tier, et.holder_name AS holder, et.checked_in_at
           FROM event_tickets et JOIN event_tiers t ON t.id = et.tier_id
           JOIN orders o ON o.id = et.order_id
           WHERE et.event_id = $1 AND et.code = $2 AND o.status IN ('preparing', 'delivered', 'completed')`,
          [id, code],
        );
        const ticket = rows[0];
        if (!ticket) throw new HttpError(404, 'ticket_not_found', 'Billet inconnu ou non payé');
        // Mise à jour conditionnelle : deux contrôleurs ne laissent jamais passer le même billet.
        const { rowCount } = await ctx.pool.query(
          'UPDATE event_tickets SET checked_in_at = $2 WHERE id = $1 AND checked_in_at IS NULL',
          [ticket.id, now()],
        );
        if (!rowCount || ticket.checked_in_at)
          throw new HttpError(409, 'already_checked_in', 'Billet déjà contrôlé', {
            checkedInAt: (ticket.checked_in_at ?? now()).toISOString(),
          });
        return { code, tier: ticket.tier, holder: ticket.holder, valid: true };
      });

      /** Événement annulé par l'organisateur : chaque acheteur est remboursé et prévenu. */
      seller.post('/v1/seller/events/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { reason } = z
          .object({ reason: z.string().trim().min(3).max(300) })
          .parse(request.body);
        const a = actor(request, 'seller');
        const shop = await organizerOf(ctx.pool, a.userId);
        const refunded = await withTx(ctx.pool, async (tx) => {
          const { rowCount } = await tx.query(
            `UPDATE events SET status = 'cancelled', cancel_reason = $3
             WHERE id = $1 AND seller_id = $2 AND status = 'scheduled'`,
            [id, shop.id, reason],
          );
          if (!rowCount)
            throw new HttpError(409, 'event_not_cancellable', 'Événement déjà passé ou annulé');
          const { rows } = await tx.query<{ order_id: string }>(
            `SELECT DISTINCT o.id AS order_id FROM event_tickets et JOIN orders o ON o.id = et.order_id
             WHERE et.event_id = $1 AND o.status = 'preparing'`,
            [id],
          );
          for (const r of rows)
            await applyOrderEvent(
              ctx,
              tx,
              r.order_id,
              { type: 'event_cancelled', reason: `événement annulé : ${reason}` },
              a,
            );
          return rows.length;
        });
        return { id, status: 'cancelled' as const, refundedOrders: refunded };
      });
    });
  };
}

/**
 * Tâche de fond : un événement commencé depuis 6 h est « tenu » ; ses billets sont remis
 * (48 h de réclamation, puis l'organisateur est payé).
 */
export async function runEventsHeld(ctx: AppContext): Promise<number> {
  const limit = new Date(ctx.clock.now().getTime() - EVENTS.heldAfterHours * 3_600_000);
  const { rows: events } = await ctx.pool.query<{ id: string }>(
    `UPDATE events SET status = 'held'
     WHERE id IN (SELECT id FROM events WHERE status = 'scheduled' AND starts_at <= $1
                  ORDER BY starts_at LIMIT 50 FOR UPDATE SKIP LOCKED)
     RETURNING id`,
    [limit],
  );
  let done = 0;
  for (const ev of events) {
    const { rows } = await ctx.pool.query<{ id: string }>(
      `SELECT DISTINCT o.id FROM event_tickets et JOIN orders o ON o.id = et.order_id
       WHERE et.event_id = $1 AND o.status = 'preparing'`,
      [ev.id],
    );
    for (const o of rows) {
      await withTx(ctx.pool, (tx) =>
        applyOrderEvent(ctx, tx, o.id, { type: 'event_held' }, SYSTEM),
      ).catch((error: unknown) => {
        if (!(error instanceof DomainError)) throw error;
      });
      done++;
    }
  }
  return done;
}

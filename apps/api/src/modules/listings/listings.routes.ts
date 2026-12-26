import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { withTx, type Db } from '../../db/pool.js';
import { addHours } from '../../lib/clock.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { currentUser, requireAuth, requireStaff, staffActor } from '../auth/guards.js';
import { audit } from '../admin/audit.js';
import { publish } from '../notifications/outbox.js';
import { consumeUpload } from '../uploads/uploads.service.js';

/** Règles des petites annonces. */
export const LISTINGS = {
  lifetimeDays: 30,
  maxActivePerUser: 10,
  maxPhotos: 6,
  /** Signalements de personnes différentes qui masquent l'annonce jusqu'au support. */
  hideAfterReports: 3,
} as const;

const KIND = z.enum(['job', 'housing', 'vehicle', 'item']);
const IdParam = z.object({ id: z.uuid() });

const ListingBody = z.object({
  kind: KIND,
  title: z.string().trim().min(5).max(120),
  description: z.string().trim().min(10).max(3000),
  price: z.int().positive().max(1_000_000_000).optional(),
  pricePeriod: z.enum(['once', 'month']).default('once'),
  zoneId: z.uuid(),
  photoUploadIds: z.array(z.uuid()).max(LISTINGS.maxPhotos).default([]),
});

interface ListingRow {
  id: string;
  user_id: string;
  kind: string;
  title: string;
  description: string;
  price: number | null;
  price_period: string;
  photos: string[];
  status: string;
  close_reason: string | null;
  report_count: number;
  expires_at: Date;
  created_at: Date;
  zone: string;
  city: string;
  zone_id: string;
  owner_name: string | null;
  owner_since: Date;
}

const SELECT = `SELECT l.id, l.user_id, l.kind, l.title, l.description, l.price::int AS price,
       l.price_period, l.photos, l.status, l.close_reason, l.report_count, l.expires_at,
       l.created_at, l.zone_id, z.name AS zone, z.city,
       u.full_name AS owner_name, u.created_at AS owner_since
  FROM listings l JOIN delivery_zones z ON z.id = l.zone_id JOIN users u ON u.id = l.user_id`;

/**
 * Petites annonces entre particuliers : emplois, logements, véhicules, objets d'occasion. Zandu
 * ne prend pas l'argent : on se contacte par la messagerie de l'annonce, sans voir le numéro de
 * l'autre. 30 jours en ligne (renouvelables) ; signalées trois fois, elles attendent le support.
 */
export function listingRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    const now = () => ctx.clock.now();
    const view = (r: ListingRow, forOwner = false) => ({
      id: r.id,
      kind: r.kind as z.infer<typeof KIND>,
      title: r.title,
      description: r.description,
      price: r.price,
      pricePeriod: r.price_period as 'once' | 'month',
      photos: r.photos.map((key) => ctx.storage.publicUrl(key)),
      zone: r.zone,
      zoneId: r.zone_id,
      city: r.city,
      // Prénom seulement : ni nom complet ni numéro.
      owner: {
        name: (r.owner_name ?? 'Particulier').trim().split(/\s+/)[0]!,
        since: r.owner_since.toISOString(),
      },
      status: r.status as 'active' | 'closed' | 'hidden' | 'removed',
      expiresAt: r.expires_at.toISOString(),
      createdAt: r.created_at.toISOString(),
      ...(forOwner ? { closeReason: r.close_reason, reportCount: r.report_count } : {}),
    });
    const load = async (db: Db, id: string) => {
      const { rows } = await db.query<ListingRow>(`${SELECT} WHERE l.id = $1`, [id]);
      return rows[0];
    };

    app.get('/v1/listings', async (request) => {
      const q = z
        .object({
          kind: KIND.optional(),
          city: z.string().max(60).optional(),
          q: z.string().trim().max(80).optional(),
          limit: z.coerce.number().int().min(1).max(50).default(30),
          before: z.iso.datetime().optional(),
        })
        .parse(request.query);
      const { rows } = await ctx.pool.query<ListingRow>(
        `${SELECT}
         WHERE l.status = 'active' AND l.expires_at > $1
           AND ($2::text IS NULL OR l.kind = $2) AND ($3::text IS NULL OR z.city = $3)
           AND ($4::text IS NULL OR l.title ILIKE '%' || $4 || '%' OR l.description ILIKE '%' || $4 || '%')
           AND ($5::timestamptz IS NULL OR l.created_at < $5)
         ORDER BY l.created_at DESC LIMIT $6`,
        [now(), q.kind ?? null, q.city ?? null, q.q || null, q.before ?? null, q.limit],
      );
      return { items: rows.map((r) => view(r)) };
    });

    app.get('/v1/listings/:id', async (request) => {
      const { id } = IdParam.parse(request.params);
      const r = await load(ctx.pool, id);
      if (!r || r.status === 'removed' || r.status === 'hidden') throw notFound('Annonce');
      return view(r);
    });

    app.register(async (auth) => {
      auth.addHook('preHandler', requireAuth(ctx));

      auth.post('/v1/listings', async (request, reply) => {
        const body = ListingBody.parse(request.body);
        const user = currentUser(request);
        const t = now();
        const id = await withTx(ctx.pool, async (tx) => {
          const { rows: active } = await tx.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM listings
             WHERE user_id = $1 AND status IN ('active', 'hidden') AND expires_at > $2`,
            [user.id, t],
          );
          if (active[0]!.n >= LISTINGS.maxActivePerUser)
            throw new HttpError(
              409,
              'too_many_listings',
              `${LISTINGS.maxActivePerUser} annonces en ligne au plus : fermez-en une`,
            );
          const photos: string[] = [];
          for (const uploadId of body.photoUploadIds)
            photos.push(
              (
                await consumeUpload(ctx, tx, {
                  uploadId,
                  userId: user.id,
                  purpose: 'listing_photo',
                })
              ).storageKey,
            );
          const { rows } = await tx.query<{ id: string }>(
            `INSERT INTO listings (user_id, kind, title, description, price, price_period, zone_id,
                                   photos, expires_at, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) RETURNING id`,
            [
              user.id,
              body.kind,
              body.title,
              body.description,
              body.price ?? null,
              body.pricePeriod,
              body.zoneId,
              JSON.stringify(photos),
              addHours(t, LISTINGS.lifetimeDays * 24),
              t,
            ],
          );
          return rows[0]!.id;
        });
        return reply.status(201).send(view((await load(ctx.pool, id))!, true));
      });

      auth.get('/v1/me/listings', async (request) => {
        const { rows } = await ctx.pool.query<ListingRow>(
          `${SELECT} WHERE l.user_id = $1 AND l.status <> 'removed'
           ORDER BY l.created_at DESC LIMIT 100`,
          [currentUser(request).id],
        );
        return { items: rows.map((r) => view(r, true)) };
      });

      const mine = async (request: { params: unknown }, userId: string) => {
        const { id } = IdParam.parse(request.params);
        const r = await load(ctx.pool, id);
        if (!r || r.user_id !== userId || r.status === 'removed') throw notFound('Annonce');
        return r;
      };

      auth.post('/v1/listings/:id/close', async (request) => {
        const user = currentUser(request);
        const r = await mine(request, user.id);
        const { reason } = z
          .object({ reason: z.enum(['done', 'cancelled']) })
          .parse(request.body ?? {});
        await ctx.pool.query(
          `UPDATE listings SET status = 'closed', close_reason = $2, updated_at = $3 WHERE id = $1`,
          [r.id, reason, now()],
        );
        return view((await load(ctx.pool, r.id))!, true);
      });

      auth.post('/v1/listings/:id/renew', async (request) => {
        const user = currentUser(request);
        const r = await mine(request, user.id);
        if (r.status === 'hidden')
          throw new HttpError(409, 'listing_hidden', "Annonce en cours d'examen par le support");
        await ctx.pool.query(
          `UPDATE listings SET status = 'active', close_reason = NULL, expires_at = $2, updated_at = $3
           WHERE id = $1`,
          [r.id, addHours(now(), LISTINGS.lifetimeDays * 24), now()],
        );
        return view((await load(ctx.pool, r.id))!, true);
      });

      auth.post('/v1/listings/:id/report', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { reason } = z
          .object({ reason: z.string().trim().min(3).max(300) })
          .parse(request.body);
        const user = currentUser(request);
        const r = await load(ctx.pool, id);
        if (!r || r.status !== 'active') throw notFound('Annonce');
        if (r.user_id === user.id)
          throw new HttpError(409, 'own_listing', 'Vous ne pouvez pas signaler votre annonce');
        await withTx(ctx.pool, async (tx) => {
          const { rowCount } = await tx.query(
            `INSERT INTO listing_reports (listing_id, reporter_id, reason, created_at)
             VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
            [id, user.id, reason, now()],
          );
          if (!rowCount) return;
          const { rows } = await tx.query<{ report_count: number }>(
            `UPDATE listings SET report_count = report_count + 1,
                    status = CASE WHEN report_count + 1 >= $2 THEN 'hidden' ELSE status END
             WHERE id = $1 RETURNING report_count`,
            [id, LISTINGS.hideAfterReports],
          );
          if (rows[0]!.report_count === LISTINGS.hideAfterReports)
            await publish(
              tx,
              'alert.support',
              { type: 'listing', id },
              {
                message: `Annonce masquée après ${LISTINGS.hideAfterReports} signalements : ${r.title}`,
              },
              now(),
            );
        });
        return { id, reported: true };
      });

      // ---------------- Messagerie de l'annonce ----------------
      /**
       * La conversation d'une annonce avec une personne intéressée. L'auteur de l'annonce doit
       * dire avec qui (`buyerId`) ; la personne intéressée parle toujours à l'auteur.
       */
      const thread = async (listingId: string, userId: string, buyerId?: string) => {
        const r = await load(ctx.pool, listingId);
        if (!r || r.status === 'removed') throw notFound('Annonce');
        if (r.user_id === userId) {
          if (!buyerId) throw new HttpError(422, 'buyer_required', 'Précisez la conversation');
          return { listing: r, buyerId, recipientId: buyerId };
        }
        return { listing: r, buyerId: userId, recipientId: r.user_id };
      };

      auth.get('/v1/listings/:id/messages', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { buyerId } = z.object({ buyerId: z.uuid().optional() }).parse(request.query);
        const user = currentUser(request);
        const th = await thread(id, user.id, buyerId);
        const { rows } = await ctx.pool.query(
          `SELECT id, body, sender_id = $3 AS mine, created_at AS "createdAt"
           FROM listing_messages WHERE listing_id = $1 AND buyer_id = $2
           ORDER BY created_at LIMIT 500`,
          [id, th.buyerId, user.id],
        );
        const { rows: names } = await ctx.pool.query<{ full_name: string | null }>(
          'SELECT full_name FROM users WHERE id = $1',
          [th.recipientId],
        );
        return {
          listing: view(th.listing),
          with: { name: (names[0]?.full_name ?? 'Particulier').trim().split(/\s+/)[0]! },
          items: rows,
        };
      });

      auth.post('/v1/listings/:id/messages', async (request, reply) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({ body: z.string().trim().min(1).max(2000), buyerId: z.uuid().optional() })
          .parse(request.body);
        const user = currentUser(request);
        const th = await thread(id, user.id, body.buyerId);
        // Seule une annonce en ligne accepte une nouvelle conversation ; l'auteur peut répondre.
        if (th.listing.status !== 'active' && th.listing.user_id !== user.id)
          throw new HttpError(409, 'listing_closed', "L'annonce n'est plus en ligne");
        if (th.listing.user_id === user.id) {
          const { rows } = await ctx.pool.query(
            'SELECT 1 FROM listing_messages WHERE listing_id = $1 AND buyer_id = $2 LIMIT 1',
            [id, th.buyerId],
          );
          if (!rows[0]) throw notFound('Conversation');
        }
        const message = await withTx(ctx.pool, async (tx) => {
          const { rows } = await tx.query<{ id: string; createdAt: Date }>(
            `INSERT INTO listing_messages (listing_id, buyer_id, sender_id, body, created_at)
             VALUES ($1, $2, $3, $4, $5) RETURNING id, created_at AS "createdAt"`,
            [id, th.buyerId, user.id, body.body, now()],
          );
          await publish(
            tx,
            'listing.message',
            { type: 'listing', id },
            { messageId: rows[0]!.id, recipientId: th.recipientId, buyerId: th.buyerId },
            now(),
          );
          return rows[0]!;
        });
        return reply
          .status(201)
          .send({ id: message.id, body: body.body, mine: true, createdAt: message.createdAt });
      });

      /** Mes conversations d'annonces, des deux côtés, la plus récente d'abord. */
      auth.get('/v1/me/listing-conversations', async (request) => {
        const user = currentUser(request);
        const { rows } = await ctx.pool.query(
          `SELECT DISTINCT ON (m.listing_id, m.buyer_id)
                  m.listing_id AS "listingId", m.buyer_id AS "buyerId", l.title,
                  l.user_id = $1 AS "asOwner",
                  split_part(coalesce(CASE WHEN l.user_id = $1 THEN bu.full_name ELSE ou.full_name END,
                                      'Particulier'), ' ', 1) AS "withName",
                  m.body AS "lastMessage", m.created_at AS "lastAt"
           FROM listing_messages m JOIN listings l ON l.id = m.listing_id
           JOIN users bu ON bu.id = m.buyer_id JOIN users ou ON ou.id = l.user_id
           WHERE (m.buyer_id = $1 OR l.user_id = $1) AND l.status <> 'removed'
           ORDER BY m.listing_id, m.buyer_id, m.created_at DESC`,
          [user.id],
        );
        return {
          items: rows.sort(
            (a, b) =>
              new Date(b.lastAt as string).getTime() - new Date(a.lastAt as string).getTime(),
          ),
        };
      });
    });

    // ---------------- Support : annonces signalées ----------------
    app.register(async (staff) => {
      staff.addHook('preHandler', requireAuth(ctx));
      staff.addHook('preHandler', requireStaff(ctx));

      staff.get('/v1/support/listings', async () => {
        const { rows } = await ctx.pool.query<ListingRow & { reasons: string[] }>(
          `${SELECT.replace(
            'FROM listings l',
            `, (SELECT coalesce(json_agg(r.reason ORDER BY r.created_at), '[]')
                  FROM listing_reports r WHERE r.listing_id = l.id) AS reasons
             FROM listings l`,
          )}
           WHERE l.report_count > 0 AND l.status IN ('active', 'hidden')
           ORDER BY (l.status = 'hidden') DESC, l.report_count DESC, l.created_at DESC LIMIT 100`,
        );
        return { items: rows.map((r) => ({ ...view(r, true), reasons: r.reasons })) };
      });

      staff.post('/v1/support/listings/:id/moderate', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { action } = z.object({ action: z.enum(['remove', 'restore']) }).parse(request.body);
        const a = staffActor(request);
        const { rowCount } = await ctx.pool.query(
          `UPDATE listings SET status = $2, report_count = CASE WHEN $2 = 'active' THEN 0 ELSE report_count END,
                  updated_at = $3
           WHERE id = $1 AND status IN ('active', 'hidden')`,
          [id, action === 'remove' ? 'removed' : 'active', now()],
        );
        if (!rowCount) throw notFound('Annonce');
        if (action === 'restore')
          await ctx.pool.query('DELETE FROM listing_reports WHERE listing_id = $1', [id]);
        await audit(ctx.pool, a, `listing.${action}`, { type: 'listing', id });
        return { id, status: action === 'remove' ? 'removed' : 'active' };
      });
    });
  };
}

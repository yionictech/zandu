import { checkDuty, isOpenAt, PHARMACY, type WeeklyHours } from '@zandu/domain';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { Db } from '../../db/pool.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { actor, requireAuth, requireRole } from '../auth/guards.js';
import { COVER_KEY_SQL } from '../media/media.service.js';
import { shopOf } from '../seller/seller.routes.js';

const DUTY_ERRORS: Record<string, string> = {
  invalid_period: 'La fin doit venir après le début',
  too_long: `Une garde dure au plus ${PHARMACY.maxDutyHours / 24} jours`,
  in_past: 'Cette garde est déjà terminée',
  too_far: `Gardes déclarées au plus ${PHARMACY.horizonDays} jours à l'avance`,
  overlap: 'Cette garde chevauche une garde déjà déclarée',
};

interface DutyRow {
  id: string;
  starts_at: Date;
  ends_at: Date;
  note: string | null;
}

/** La pharmacie est-elle de garde à cet instant ? (délai d'acceptation de 30 minutes) */
export async function isOnDuty(db: Db, sellerId: string, at: Date): Promise<boolean> {
  const { rowCount } = await db.query(
    'SELECT 1 FROM pharmacy_duties WHERE seller_id = $1 AND starts_at <= $2 AND ends_at > $2',
    [sellerId, at],
  );
  return (rowCount ?? 0) > 0;
}

/**
 * Pharmacies de garde : liste publique (de garde maintenant en tête, ouvertes ensuite) et
 * tours de garde déclarés par chaque pharmacie.
 */
export function pharmacyRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    app.get('/v1/pharmacies', async (request) => {
      const { city } = z.object({ city: z.string().max(60).optional() }).parse(request.query);
      const now = ctx.clock.now();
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
        dutyEndsAt: Date | null;
        nextDutyAt: Date | null;
        productCount: number;
        coverImage: string | null;
      }>(
        `SELECT s.id, s.shop_name AS "shopName", s.slug, s.city, z.name AS zone,
                s.verification_status = 'verified' AS verified,
                s.rating_avg::float AS "ratingAvg", s.rating_count AS "ratingCount",
                s.opening_hours AS "openingHours", s.weekly_hours AS "weeklyHours",
                (SELECT max(d.ends_at) FROM pharmacy_duties d
                  WHERE d.seller_id = s.id AND d.starts_at <= $2 AND d.ends_at > $2) AS "dutyEndsAt",
                (SELECT min(d.starts_at) FROM pharmacy_duties d
                  WHERE d.seller_id = s.id AND d.starts_at > $2) AS "nextDutyAt",
                (SELECT count(*)::int FROM products p
                  WHERE p.seller_id = s.id AND p.status = 'published' AND p.stock > 0) AS "productCount",
                (SELECT ${COVER_KEY_SQL} FROM products p
                  WHERE p.seller_id = s.id AND p.status = 'published'
                  ORDER BY p.published_at DESC LIMIT 1) AS "coverImage"
         FROM seller_profiles s JOIN delivery_zones z ON z.id = s.pickup_zone_id
         WHERE s.shop_type = 'pharmacy' AND s.is_open AND s.verification_status <> 'suspended'
           AND ($1::text IS NULL OR s.city = $1)
         ORDER BY s.shop_name LIMIT 200`,
        [city ?? null, now],
      );
      const items = rows
        .map(({ weeklyHours, dutyEndsAt, nextDutyAt, coverImage, ...r }) => ({
          ...r,
          onDuty: dutyEndsAt !== null,
          dutyEndsAt: dutyEndsAt?.toISOString() ?? null,
          nextDutyAt: nextDutyAt?.toISOString() ?? null,
          openNow: dutyEndsAt !== null || isOpenAt(weeklyHours, now),
          coverImage: coverImage ? ctx.storage.publicUrl(coverImage) : null,
        }))
        .sort(
          (a, b) =>
            Number(b.onDuty) - Number(a.onDuty) ||
            Number(b.openNow) - Number(a.openNow) ||
            a.shopName.localeCompare(b.shopName, 'fr'),
        );
      return { items };
    });

    app.register(async (seller) => {
      seller.addHook('preHandler', requireAuth(ctx));
      seller.addHook('preHandler', requireRole('seller'));

      const pharmacyOf = async (userId: string | null) => {
        const shop = await shopOf(ctx.pool, userId);
        const { rows } = await ctx.pool.query<{ shop_type: string }>(
          'SELECT shop_type FROM seller_profiles WHERE id = $1',
          [shop.id],
        );
        if (rows[0]?.shop_type !== 'pharmacy')
          throw new HttpError(403, 'not_a_pharmacy', 'Réservé aux pharmacies');
        return shop;
      };
      const view = (r: DutyRow) => ({
        id: r.id,
        startsAt: r.starts_at.toISOString(),
        endsAt: r.ends_at.toISOString(),
        note: r.note,
      });

      seller.get('/v1/seller/pharmacy/duties', async (request) => {
        const shop = await pharmacyOf(actor(request, 'seller').userId);
        const { rows } = await ctx.pool.query<DutyRow>(
          `SELECT id, starts_at, ends_at, note FROM pharmacy_duties
           WHERE seller_id = $1 AND ends_at > $2 ORDER BY starts_at`,
          [shop.id, ctx.clock.now()],
        );
        return { items: rows.map(view) };
      });

      seller.post('/v1/seller/pharmacy/duties', async (request, reply) => {
        const body = z
          .object({
            startsAt: z.iso.datetime(),
            endsAt: z.iso.datetime(),
            note: z.string().trim().max(200).optional(),
          })
          .parse(request.body);
        const shop = await pharmacyOf(actor(request, 'seller').userId);
        const now = ctx.clock.now();
        const duty = { startsAt: new Date(body.startsAt), endsAt: new Date(body.endsAt) };
        const { rows: existing } = await ctx.pool.query<{ startsAt: Date; endsAt: Date }>(
          `SELECT starts_at AS "startsAt", ends_at AS "endsAt" FROM pharmacy_duties
           WHERE seller_id = $1 AND ends_at > $2`,
          [shop.id, now],
        );
        const verdict = checkDuty(duty, existing, now);
        if (verdict !== 'ok') throw new HttpError(422, `duty_${verdict}`, DUTY_ERRORS[verdict]!);
        const { rows } = await ctx.pool.query<DutyRow>(
          `INSERT INTO pharmacy_duties (seller_id, starts_at, ends_at, note, created_at)
           VALUES ($1, $2, $3, $4, $5) RETURNING id, starts_at, ends_at, note`,
          [shop.id, duty.startsAt, duty.endsAt, body.note || null, now],
        );
        return reply.status(201).send(view(rows[0]!));
      });

      seller.delete('/v1/seller/pharmacy/duties/:id', async (request, reply) => {
        const { id } = z.object({ id: z.uuid() }).parse(request.params);
        const shop = await pharmacyOf(actor(request, 'seller').userId);
        const { rowCount } = await ctx.pool.query(
          'DELETE FROM pharmacy_duties WHERE id = $1 AND seller_id = $2',
          [id, shop.id],
        );
        if (!rowCount) throw notFound('Garde');
        return reply.status(204).send();
      });
    });
  };
}

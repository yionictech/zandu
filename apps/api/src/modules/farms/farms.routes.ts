import { FARM, normalizeCrops, normalizeMarketDays } from '@zandu/domain';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import type { Db } from '../../db/pool.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { actor, requireAuth, requireRole } from '../auth/guards.js';
import { COVER_KEY_SQL } from '../media/media.service.js';
import { shopOf } from '../seller/seller.routes.js';

interface FarmRow {
  id: string;
  shopName: string;
  slug: string;
  city: string;
  zone: string;
  verified: boolean;
  ratingAvg: number | null;
  ratingCount: number;
  open: boolean;
  village: string;
  department: string;
  crops: string[];
  market: string;
  marketDays: number[];
  about: string;
  productCount: number;
  minPrice: number | null;
  coverImage: string | null;
}

const FARM_SQL = `
  SELECT s.id, s.shop_name AS "shopName", s.slug, s.city, z.name AS zone,
         s.verification_status = 'verified' AS verified,
         s.rating_avg::float AS "ratingAvg", s.rating_count AS "ratingCount", s.is_open AS open,
         f.village, f.department, f.crops, f.market, f.market_days AS "marketDays", f.about,
         (SELECT count(*)::int FROM products p
           WHERE p.seller_id = s.id AND p.status = 'published' AND p.stock > 0) AS "productCount",
         (SELECT min(p.price)::int FROM products p
           WHERE p.seller_id = s.id AND p.status = 'published' AND p.stock > 0) AS "minPrice",
         (SELECT ${COVER_KEY_SQL} FROM products p
           WHERE p.seller_id = s.id AND p.status = 'published' AND p.stock > 0
           ORDER BY p.harvested_at DESC NULLS LAST, p.published_at DESC LIMIT 1) AS "coverImage"
  FROM seller_profiles s
  JOIN farm_profiles f ON f.seller_id = s.id
  JOIN delivery_zones z ON z.id = s.pickup_zone_id
  WHERE s.shop_type = 'farm' AND s.verification_status <> 'suspended'`;

const profileOf = async (db: Db, sellerId: string) => {
  const { rows } = await db.query(
    `SELECT village, department, crops, market, market_days AS "marketDays", about
     FROM farm_profiles WHERE seller_id = $1`,
    [sellerId],
  );
  return rows[0] ?? null;
};

/**
 * Vente directe agricole : producteurs par ville et par production, fiche d'un producteur et
 * ses récoltes en vente (produits ordinaires : panier, paiement bloqué, livraison ou relais).
 */
export function farmsRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    const view = (r: FarmRow) => ({
      ...r,
      coverImage: r.coverImage ? ctx.storage.publicUrl(r.coverImage) : null,
    });

    app.get('/v1/farms', async (request) => {
      const { city, crop } = z
        .object({ city: z.string().max(60).optional(), crop: z.enum(FARM.crops).optional() })
        .parse(request.query);
      const { rows } = await ctx.pool.query<FarmRow>(
        `${FARM_SQL} AND s.is_open
           AND ($1::text IS NULL OR s.city = $1) AND ($2::text IS NULL OR $2 = ANY (f.crops))
         ORDER BY (s.verification_status = 'verified') DESC, s.rating_avg DESC NULLS LAST,
                  s.shop_name
         LIMIT 200`,
        [city ?? null, crop ?? null],
      );
      return { items: rows.filter((r) => r.productCount > 0).map(view) };
    });

    app.get('/v1/farms/:id', async (request) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const { rows } = await ctx.pool.query<FarmRow>(
        `${FARM_SQL}
           AND s.id = $1`,
        [id],
      );
      if (!rows[0]) throw notFound('Producteur');
      const products = await ctx.pool.query<{ coverImage: string | null }>(
        `SELECT p.id, p.title, p.price, p.compare_at_price AS "compareAtPrice", p.stock, p.city,
                p.category_id AS "categoryId", p.condition, p.unit,
                to_char(p.harvested_at, 'YYYY-MM-DD') AS "harvestedAt",
                ${COVER_KEY_SQL} AS "coverImage",
                json_build_object('id', s.id, 'shopName', s.shop_name, 'slug', s.slug,
                                  'verified', s.verification_status = 'verified', 'open', s.is_open,
                                  'ratingAvg', s.rating_avg::float, 'ratingCount', s.rating_count) AS seller
         FROM products p JOIN seller_profiles s ON s.id = p.seller_id
         WHERE p.seller_id = $1 AND p.status = 'published' AND p.stock > 0
         ORDER BY p.harvested_at DESC NULLS LAST, p.published_at DESC LIMIT 100`,
        [id],
      );
      return {
        ...view(rows[0]),
        products: products.rows.map((p) => ({
          ...p,
          coverImage: p.coverImage ? ctx.storage.publicUrl(p.coverImage) : null,
        })),
      };
    });

    app.register(async (seller) => {
      seller.addHook('preHandler', requireAuth(ctx));
      seller.addHook('preHandler', requireRole('seller'));

      const farmOf = async (userId: string | null) => {
        const shop = await shopOf(ctx.pool, userId);
        const { rows } = await ctx.pool.query<{ shop_type: string }>(
          'SELECT shop_type FROM seller_profiles WHERE id = $1',
          [shop.id],
        );
        if (rows[0]?.shop_type !== 'farm')
          throw new HttpError(403, 'not_a_farm', 'Réservé aux producteurs');
        return shop;
      };

      seller.get('/v1/seller/farm', async (request) => {
        const shop = await farmOf(actor(request, 'seller').userId);
        return { profile: await profileOf(ctx.pool, shop.id) };
      });

      seller.put('/v1/seller/farm', async (request) => {
        const shop = await farmOf(actor(request, 'seller').userId);
        const body = z
          .object({
            village: z.string().trim().min(2).max(100),
            department: z.string().trim().max(100).default(''),
            crops: z.array(z.string()).max(12),
            market: z.string().trim().max(100).default(''),
            marketDays: z.array(z.int()).max(7).default([]),
            about: z.string().trim().max(1000).default(''),
          })
          .parse(request.body);
        const crops = normalizeCrops(body.crops);
        const marketDays = normalizeMarketDays(body.marketDays);
        await ctx.pool.query(
          `INSERT INTO farm_profiles (seller_id, village, department, crops, market, market_days, about)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (seller_id) DO UPDATE SET village = $2, department = $3, crops = $4,
             market = $5, market_days = $6, about = $7, updated_at = now()`,
          [shop.id, body.village, body.department, crops, body.market, marketDays, body.about],
        );
        return { profile: await profileOf(ctx.pool, shop.id) };
      });
    });
  };
}

import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { COVER_KEY_SQL } from '../media/media.service.js';

interface WholesalerRow {
  id: string;
  shopName: string;
  slug: string;
  city: string;
  zone: string;
  verified: boolean;
  ratingAvg: number | null;
  ratingCount: number;
  openingHours: string | null;
  productCount: number;
  categories: string[];
  minPrice: number | null;
  coverImage: string | null;
}

/**
 * Réassort : les grossistes d'une ville (boutiques « wholesale ») avec leurs rayons. Leurs
 * produits sont des produits ordinaires vendus au carton, avec un minimum de cartons.
 */
export function wholesaleRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    app.get('/v1/wholesalers', async (request) => {
      const { city } = z.object({ city: z.string().max(60).optional() }).parse(request.query);
      const { rows } = await ctx.pool.query<WholesalerRow>(
        `SELECT s.id, s.shop_name AS "shopName", s.slug, s.city, z.name AS zone,
                s.verification_status = 'verified' AS verified,
                s.rating_avg::float AS "ratingAvg", s.rating_count AS "ratingCount",
                s.opening_hours AS "openingHours",
                count(p.id)::int AS "productCount",
                coalesce(array_agg(DISTINCT c.name) FILTER (WHERE c.name IS NOT NULL), '{}') AS categories,
                min(p.price)::int AS "minPrice",
                (SELECT ${COVER_KEY_SQL} FROM products p
                  WHERE p.seller_id = s.id AND p.status = 'published' AND p.stock > 0
                  ORDER BY p.published_at DESC LIMIT 1) AS "coverImage"
         FROM seller_profiles s
         JOIN delivery_zones z ON z.id = s.pickup_zone_id
         LEFT JOIN products p ON p.seller_id = s.id AND p.status = 'published' AND p.stock > 0
         LEFT JOIN categories c ON c.id = p.category_id
         WHERE s.shop_type = 'wholesale' AND s.is_open AND s.verification_status <> 'suspended'
           AND ($1::text IS NULL OR s.city = $1)
         GROUP BY s.id, z.name
         HAVING count(p.id) > 0
         ORDER BY (s.verification_status = 'verified') DESC, s.rating_avg DESC NULLS LAST, s.shop_name
         LIMIT 200`,
        [city ?? null],
      );
      return {
        items: rows.map((r) => ({
          ...r,
          coverImage: r.coverImage ? ctx.storage.publicUrl(r.coverImage) : null,
        })),
      };
    });
  };
}

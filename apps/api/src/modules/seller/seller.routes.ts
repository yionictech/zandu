import {
  lineCommission,
  parseCongoMobile,
  resolveCommissionRate,
  sellerPayableAccount,
  assertWeeklyHours,
  checkHarvestDate,
  DomainError,
  FARM,
  WHOLESALE,
  MAX_CHOICES,
  normalizeDishOptions,
  weeklyHoursSummary,
  type WeeklyHours,
} from '@zandu/domain';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Actor, AppContext } from '../../context.js';
import { withTx, type Db, type Tx } from '../../db/pool.js';
import { randomDigits } from '../../lib/crypto.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { claimIdempotency, completeIdempotency } from '../../lib/idempotency.js';
import { audit } from '../admin/audit.js';
import { actor, currentUser, requireAuth } from '../auth/guards.js';
import { loadCategoryPaths, loadCommissionRules } from '../checkout/checkout.service.js';
import { accountBalance, sellerEscrowBalance } from '../ledger/ledger.repository.js';
import { COVER_KEY_SQL, DISPLAYABLE, variantKeySql } from '../media/media.service.js';
import { payoutSettings } from '../settings/settings.js';
import { consumeUpload } from '../uploads/uploads.service.js';

const MAX_PHOTOS = 6;

/** État du produit, affiché sur la fiche (« Reconditionné », « Occasion »). */
const Condition = z.enum(['new', 'refurbished', 'used']);

interface Shop {
  id: string;
  kind: 'individual' | 'business';
  city: string;
  verification_status: string;
}

function slugify(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'boutique'
  );
}

/** « Prêt dans 15 min / 30 min / 1 h / 2 h » (préparation par défaut et à l'acceptation). */
/** « 08:00 » – « 18:00 » : la cohérence (fermeture après ouverture) est vérifiée par le domaine. */
const DayHoursSchema = z.object({
  open: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  close: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
});

/** Vérifie la semaine et en tire le texte affiché (« Lun – Sam · 08:00 – 18:00 »). */
function hoursText(week: WeeklyHours | undefined): string | null {
  if (!week) return null;
  try {
    assertWeeklyHours(week);
  } catch (error) {
    if (error instanceof DomainError) throw new HttpError(400, error.code, error.message);
    throw error;
  }
  return weeklyHoursSummary(week).slice(0, 80);
}

/** Vente directe agricole : unité de vente et date de récolte d'un produit. */
const FarmUnitSchema = z.enum(FARM.units);
const PackSize = z.int().min(WHOLESALE.minPackSize).max(WHOLESALE.maxPackSize);
const MinQuantity = z.int().min(1).max(WHOLESALE.maxMinQuantity);
function harvestDate(date: string | null | undefined, now: Date) {
  if (date === undefined || date === null) return date;
  try {
    return checkHarvestDate(date, now);
  } catch (error) {
    if (error instanceof DomainError) throw new HttpError(400, error.code, error.message);
    throw error;
  }
}

/** Options d'un plat (restaurants) : vérifiées par le domaine, erreurs en 400. */
const DishOptionsSchema = z
  .array(
    z.object({
      name: z.string(),
      choices: z.array(z.object({ label: z.string(), extra: z.int() })).max(MAX_CHOICES),
    }),
  )
  .max(3);
function dishOptions(groups: z.infer<typeof DishOptionsSchema> | null | undefined) {
  if (groups === undefined) return undefined;
  if (groups === null || groups.length === 0) return null;
  try {
    return normalizeDishOptions(groups);
  } catch (error) {
    if (error instanceof DomainError) throw new HttpError(400, error.code, error.message);
    throw error;
  }
}

export const PrepMinutes = z.union([z.literal(15), z.literal(30), z.literal(60), z.literal(120)]);

async function shopView(db: Db, userId: string | null) {
  const { rows } = await db.query(
    `SELECT s.id, s.shop_name AS "shopName", s.slug, s.kind, s.city, s.pickup_zone_id AS "pickupZoneId",
            z.name AS "pickupZoneName", s.payout_msisdn AS "payoutPhone",
            s.payout_operator AS "payoutOperator", s.payout_account_name AS "payoutAccountName",
            s.verification_status AS "verificationStatus", s.rating_avg::float AS "ratingAvg",
            s.rating_count AS "ratingCount", s.is_open AS "isOpen",
            s.default_prep_minutes AS "defaultPrepMinutes", s.opening_hours AS "openingHours", s.weekly_hours AS "weeklyHours",
            s.sold_category_ids AS "soldCategoryIds", s.terms_accepted_at IS NOT NULL AS "termsAccepted",
            s.shop_type AS "shopType"
     FROM seller_profiles s JOIN delivery_zones z ON z.id = s.pickup_zone_id
     WHERE s.user_id = $1`,
    [userId],
  );
  return rows[0] ?? null;
}

export async function shopOf(db: Db, userId: string | null): Promise<Shop> {
  const { rows } = await db.query<Shop>(
    'SELECT id, kind, city, verification_status FROM seller_profiles WHERE user_id = $1',
    [userId],
  );
  if (!rows[0]) throw new HttpError(409, 'no_shop', "Ouvrez d'abord votre boutique");
  return rows[0];
}

/** Verrouille un produit de la boutique de l'acteur (404 s'il appartient à un autre vendeur). */
async function ownProduct(tx: Tx, productId: string, shop: Shop) {
  const { rows } = await tx.query<{ id: string; status: string }>(
    'SELECT id, status FROM products WHERE id = $1 AND seller_id = $2 FOR UPDATE',
    [productId, shop.id],
  );
  if (!rows[0]) throw notFound('Produit');
  return rows[0];
}

/**
 * Rampe de confiance : un vendeur non vérifié repasse en modération dès qu'il modifie le
 * contenu visible (texte, catégorie, photos) d'un produit publié.
 */
function statusAfterContentChange(shop: Shop, current: string): string {
  return shop.verification_status !== 'verified' && current === 'published'
    ? 'pending_review'
    : current;
}

/** Statut d'un produit mis en vente : en ligne si la boutique est vérifiée, sinon modération. */
const publishedStatus = (shop: Shop): 'published' | 'pending_review' =>
  shop.verification_status === 'verified' ? 'published' : 'pending_review';

/** Photos d'un produit vues par son vendeur : vignettes, y compris un fichier refusé (à retirer). */
async function productPhotos(ctx: AppContext, db: Db, productId: string) {
  const { rows } = await db.query<{ id: string; key: string; position: number }>(
    `SELECT m.id, ${variantKeySql('thumb')} AS key, m.position
     FROM product_media m WHERE m.product_id = $1 ORDER BY m.position`,
    [productId],
  );
  return rows.map((r) => ({
    id: r.id,
    position: r.position,
    url: ctx.storage.publicUrl(r.key),
  }));
}

/** Pièces exigées pour demander la vérification : identité + selfie (+ RCCM et NIU pour une entreprise). */
function missingKycDocuments(kind: Shop['kind'], types: Set<string>): string[] {
  const missing: string[] = [];
  if (!types.has('national_id') && !types.has('passport')) missing.push('national_id');
  if (!types.has('selfie')) missing.push('selfie');
  if (kind === 'business') {
    if (!types.has('rccm')) missing.push('rccm');
    if (!types.has('niu')) missing.push('niu');
  }
  return missing;
}

async function kycView(db: Db, shopId: string) {
  const { rows: shops } = await db.query<{
    kind: Shop['kind'];
    verification_status: string;
    rejection_reason: string | null;
  }>('SELECT kind, verification_status, rejection_reason FROM seller_profiles WHERE id = $1', [
    shopId,
  ]);
  const { rows: documents } = await db.query<{
    id: string;
    type: string;
    status: string;
    createdAt: Date;
  }>(
    `SELECT id, type, status, created_at AS "createdAt" FROM kyc_documents
     WHERE seller_id = $1 AND status <> 'rejected' ORDER BY created_at`,
    [shopId],
  );
  const shop = shops[0]!;
  return {
    verificationStatus: shop.verification_status,
    rejectionReason: shop.rejection_reason,
    documents,
    missing: missingKycDocuments(shop.kind, new Set(documents.map((d) => d.type))),
  };
}

export function sellerRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    app.addHook('preHandler', requireAuth(ctx));

    /**
     * Ouvrir sa boutique (étape 1 sur 3) : nom, ce qui est vendu, lieu de retrait, horaires.
     * Le compte Mobile Money vient à l'étape 3 (PATCH) ; d'ici là, les ventes seraient
     * reversées au numéro du gérant.
     */
    app.post('/v1/seller/shop', async (request, reply) => {
      const body = z
        .object({
          shopName: z.string().trim().min(2).max(80),
          city: z.string().trim().min(2).max(60),
          pickupZoneId: z.uuid(),
          soldCategoryIds: z.array(z.uuid()).max(10).default([]),
          openingHours: z.string().trim().min(3).max(80).optional(),
          weeklyHours: z.array(DayHoursSchema.nullable()).length(7).optional(),
          payoutPhone: z.string().optional(),
          payoutOperator: z.enum(['mtn', 'airtel']).optional(),
          kind: z.enum(['individual', 'business']).default('individual'),
        })
        .parse(request.body);
      const user = currentUser(request);
      const openingHours = hoursText(body.weeklyHours) ?? body.openingHours ?? null;
      const payout = parseCongoMobile(body.payoutPhone ?? user.phone);
      const payoutOperator = body.payoutOperator ?? payout.suggestedOperator;
      if (!payoutOperator) {
        throw new HttpError(400, 'operator_required', 'Choisissez MTN MoMo ou Airtel Money');
      }
      const id = await withTx(ctx.pool, async (tx) => {
        const exists = await tx.query('SELECT 1 FROM seller_profiles WHERE user_id = $1', [
          user.id,
        ]);
        if (exists.rowCount) throw new HttpError(409, 'shop_exists', 'Vous avez déjà une boutique');
        const { rows } = await tx.query<{ id: string }>(
          `INSERT INTO seller_profiles (user_id, shop_name, slug, kind, city, pickup_zone_id, payout_msisdn,
                                        payout_operator, sold_category_ids, opening_hours, weekly_hours)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb) RETURNING id`,
          [
            user.id,
            body.shopName,
            `${slugify(body.shopName)}-${randomDigits(4)}`,
            body.kind,
            body.city,
            body.pickupZoneId,
            payout.e164,
            payoutOperator,
            [...new Set(body.soldCategoryIds)],
            openingHours,
            body.weeklyHours ? JSON.stringify(body.weeklyHours) : null,
          ],
        );
        await tx.query(
          `UPDATE users SET roles = array_append(roles, 'seller') WHERE id = $1 AND NOT 'seller' = ANY(roles)`,
          [user.id],
        );
        await audit(tx, { role: 'buyer', userId: user.id, ip: request.ip }, 'seller.shop_created', {
          type: 'seller',
          id: rows[0]!.id,
        });
        return rows[0]!.id;
      });
      return reply.status(201).send({ id });
    });

    app.get('/v1/seller/shop', async (request) => {
      const a = actor(request, 'seller');
      const shop = await shopView(ctx.pool, a.userId);
      if (!shop) throw notFound('Boutique');
      return shop;
    });

    /**
     * Ma boutique : congés, préparation par défaut, horaires, compte Mobile Money (étape 3 de
     * l'ouverture), acceptation des conditions. Un numéro de reversement changé APRÈS la
     * vérification déclenche le délai de carence anti-piratage des reversements.
     */
    app.patch('/v1/seller/shop', async (request) => {
      const body = z
        .object({
          shopName: z.string().trim().min(2).max(80).optional(),
          city: z.string().trim().min(2).max(60).optional(),
          pickupZoneId: z.uuid().optional(),
          soldCategoryIds: z.array(z.uuid()).max(10).optional(),
          openingHours: z.string().trim().min(3).max(80).optional(),
          /** Lundi d'abord ; null = fermé ce jour-là. Remplace le texte des horaires. */
          weeklyHours: z.array(DayHoursSchema.nullable()).length(7).optional(),
          isOpen: z.boolean().optional(),
          defaultPrepMinutes: PrepMinutes.optional(),
          payoutPhone: z.string().optional(),
          payoutOperator: z.enum(['mtn', 'airtel']).optional(),
          payoutAccountName: z.string().trim().min(2).max(80).optional(),
          acceptTerms: z.literal(true).optional(),
          /** « restaurant » : plats préparés, rayon Repas, acceptation en 15 minutes. */
          shopType: z
            .enum([
              'shop',
              'restaurant',
              'artisan',
              'pharmacy',
              'bus',
              'pressing',
              'events',
              'hotel',
              'rental',
              'tutoring',
              'clinic',
              'farm',
              'carpool',
              'wholesale',
              'train',
            ])
            .optional(),
        })
        .refine((b) => Object.keys(b).length > 0, 'Aucune modification')
        .refine(
          (b) => (b.payoutPhone === undefined) === (b.payoutOperator === undefined),
          'Numéro et opérateur vont ensemble',
        )
        .parse(request.body);
      const a = actor(request, 'seller');
      const openingHours = hoursText(body.weeklyHours) ?? body.openingHours ?? null;
      await withTx(ctx.pool, async (tx) => {
        const shop = await shopOf(tx, a.userId);
        const { rows } = await tx.query<{ payout_msisdn: string }>(
          'SELECT payout_msisdn FROM seller_profiles WHERE id = $1 FOR UPDATE',
          [shop.id],
        );
        const payoutPhone =
          body.payoutPhone === undefined ? null : parseCongoMobile(body.payoutPhone).e164;
        const payoutChanged = payoutPhone !== null && payoutPhone !== rows[0]!.payout_msisdn;
        await tx.query(
          `UPDATE seller_profiles SET
             shop_name = coalesce($2, shop_name),
             sold_category_ids = coalesce($3, sold_category_ids),
             opening_hours = coalesce($4, opening_hours),
             is_open = coalesce($5, is_open),
             default_prep_minutes = coalesce($6, default_prep_minutes),
             payout_msisdn = coalesce($7, payout_msisdn),
             payout_operator = coalesce($8::mobile_operator, payout_operator),
             payout_account_name = coalesce($9, payout_account_name),
             terms_accepted_at = CASE WHEN $10 THEN coalesce(terms_accepted_at, $11) ELSE terms_accepted_at END,
             payout_msisdn_changed_at = CASE WHEN $12 THEN $11 ELSE payout_msisdn_changed_at END,
             city = coalesce($13, city),
             pickup_zone_id = coalesce($14, pickup_zone_id),
             weekly_hours = coalesce($15::jsonb, weekly_hours),
             shop_type = coalesce($16, shop_type)
           WHERE id = $1`,
          [
            shop.id,
            body.shopName ?? null,
            body.soldCategoryIds ? [...new Set(body.soldCategoryIds)] : null,
            openingHours,
            body.isOpen ?? null,
            body.defaultPrepMinutes ?? null,
            payoutPhone,
            body.payoutOperator ?? null,
            body.payoutAccountName ?? null,
            body.acceptTerms === true,
            ctx.clock.now(),
            payoutChanged && shop.verification_status === 'verified',
            body.city ?? null,
            body.pickupZoneId ?? null,
            body.weeklyHours ? JSON.stringify(body.weeklyHours) : null,
            body.shopType ?? null,
          ],
        );
        if (payoutChanged) {
          await audit(tx, a, 'seller.payout_number_changed', { type: 'seller', id: shop.id });
        }
        if (body.isOpen !== undefined) {
          await audit(tx, a, body.isOpen ? 'seller.shop_opened' : 'seller.shop_closed', {
            type: 'seller',
            id: shop.id,
          });
        }
      });
      return shopView(ctx.pool, a.userId);
    });

    /**
     * Tableau de bord : ventes et commandes du jour (heure de Brazzaville), commandes à
     * accepter avec la première échéance, produits sous leur seuil d'alerte.
     */
    app.get('/v1/seller/dashboard', async (request) => {
      const shop = await shopOf(ctx.pool, actor(request, 'seller').userId);
      const now = ctx.clock.now();
      const { rows: today } = await ctx.pool.query<{ sales: string; orders: number }>(
        `SELECT coalesce(sum(items_subtotal), 0) AS sales, count(*)::int AS orders FROM orders
         WHERE seller_id = $1 AND paid_at IS NOT NULL
           AND paid_at >= date_trunc('day', $2::timestamptz AT TIME ZONE 'Africa/Brazzaville') AT TIME ZONE 'Africa/Brazzaville'
           AND status NOT IN ('cancelled', 'refunded')`,
        [shop.id, now],
      );
      const { rows: toAccept } = await ctx.pool.query<{ count: number; next: Date | null }>(
        `SELECT count(*)::int AS count, min(seller_accept_deadline) AS next FROM orders
         WHERE seller_id = $1 AND status = 'paid'`,
        [shop.id],
      );
      const { rows: lowStock } = await ctx.pool.query(
        `SELECT id, title, stock, low_stock_threshold AS "lowStockThreshold" FROM products
         WHERE seller_id = $1 AND status = 'published' AND stock <= low_stock_threshold
         ORDER BY stock, title LIMIT 5`,
        [shop.id],
      );
      const { rows: products } = await ctx.pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM products WHERE seller_id = $1 AND status <> 'archived'`,
        [shop.id],
      );
      return {
        todaySales: Number(today[0]!.sales),
        todayOrders: today[0]!.orders,
        toAccept: { count: toAccept[0]!.count, nextDeadline: toAccept[0]!.next },
        lowStock,
        productCount: products[0]!.n,
      };
    });

    /** « Vous recevrez : 45 000 FCFA » — affiché pendant la saisie du prix. */
    app.get('/v1/seller/commission-preview', async (request) => {
      const query = z
        .object({
          categoryId: z.uuid(),
          price: z.coerce.number().int().positive().max(100_000_000),
        })
        .parse(request.query);
      const shop = await shopOf(ctx.pool, actor(request, 'seller').userId);
      const rate = resolveCommissionRate(
        await loadCommissionRules(ctx.pool),
        {
          sellerId: shop.id,
          categoryPath: (await loadCategoryPaths(ctx.pool)).get(query.categoryId) ?? [],
        },
        ctx.clock.now(),
      );
      const commission = lineCommission(query.price, rate);
      return { rateBps: rate, commission, net: query.price - commission };
    });

    // ---------------- Produits ----------------

    /** Produits de la boutique (hors archives) ; `?status=archived` pour les archives. */
    app.get('/v1/seller/products', async (request) => {
      const { status } = z
        .object({ status: z.literal('archived').optional() })
        .parse(request.query);
      const shop = await shopOf(ctx.pool, actor(request, 'seller').userId);
      const { rows } = await ctx.pool.query<{ coverImage: string | null }>(
        `SELECT p.id, p.title, p.price, p.stock, p.status, p.category_id AS "categoryId",
                p.condition, p.low_stock_threshold AS "lowStockThreshold",
                p.rejection_reason AS "rejectionReason", p.updated_at AS "updatedAt",
                ${COVER_KEY_SQL} AS "coverImage",
                (SELECT count(*)::int FROM product_media m WHERE m.product_id = p.id AND ${DISPLAYABLE}) AS "photoCount"
         FROM products p WHERE p.seller_id = $1 AND NOT p.internal AND (p.status = 'archived') = $2
         ORDER BY p.updated_at DESC LIMIT 200`,
        [shop.id, status === 'archived'],
      );
      return {
        items: rows.map((r) => ({
          ...r,
          coverImage: r.coverImage ? ctx.storage.publicUrl(r.coverImage) : null,
        })),
      };
    });

    /** Fiche complète pour l'écran de modification (description et photos comprises). */
    app.get('/v1/seller/products/:id', async (request) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const shop = await shopOf(ctx.pool, actor(request, 'seller').userId);
      const { rows } = await ctx.pool.query(
        `SELECT id, title, description, price, stock, status, category_id AS "categoryId",
                condition, low_stock_threshold AS "lowStockThreshold",
                rejection_reason AS "rejectionReason", updated_at AS "updatedAt",
                compare_at_price::int AS "compareAtPrice", sale_ends_at AS "saleEndsAt", options,
                unit, to_char(harvested_at, 'YYYY-MM-DD') AS "harvestedAt",
                pack_size AS "packSize", min_quantity AS "minQuantity"
         FROM products WHERE id = $1 AND seller_id = $2`,
        [id, shop.id],
      );
      if (!rows[0]) throw notFound('Produit');
      return { ...rows[0], photos: await productPhotos(ctx, ctx.pool, id) };
    });

    /**
     * Publier un produit (F3). Vendeur vérifié : en ligne immédiatement (modération a
     * posteriori). Vendeur non vérifié : file de modération (rampe de confiance).
     * `publish: false` crée un brouillon : l'application y rattache les photos, puis publie.
     */
    app.post('/v1/seller/products', async (request, reply) => {
      const body = z
        .object({
          categoryId: z.uuid(),
          title: z.string().trim().min(3).max(140),
          description: z.string().trim().max(5000).default(''),
          price: z.int().positive().max(100_000_000),
          stock: z.int().min(0).max(100_000),
          condition: Condition.default('new'),
          lowStockThreshold: z.int().min(0).max(1000).default(2),
          publish: z.boolean().default(true),
          options: DishOptionsSchema.nullable().optional(),
          unit: FarmUnitSchema.nullable().optional(),
          harvestedAt: z.string().nullable().optional(),
          packSize: PackSize.nullable().optional(),
          minQuantity: MinQuantity.optional(),
        })
        .parse(request.body);
      const options = dishOptions(body.options) ?? null;
      const harvestedAt = harvestDate(body.harvestedAt, ctx.clock.now()) ?? null;
      const shop = await shopOf(ctx.pool, actor(request, 'seller').userId);
      if (shop.verification_status === 'suspended') {
        throw new HttpError(403, 'seller_suspended', 'Boutique suspendue');
      }
      const status = body.publish ? publishedStatus(shop) : 'draft';
      // Fiche préparée sans réseau et envoyée plus tard : un renvoi ne crée pas de doublon.
      const key = request.headers['idempotency-key'];
      const userId = actor(request, 'seller').userId!;
      const product = await withTx(ctx.pool, async (tx) => {
        if (typeof key === 'string') {
          const existing = await claimIdempotency(tx, {
            userId,
            key,
            method: 'POST',
            path: '/v1/seller/products',
            body: request.body,
          });
          if (existing) {
            const { rows } = await tx.query<{ id: string; status: string }>(
              'SELECT id, status FROM products WHERE id = $1',
              [existing],
            );
            return rows[0]!;
          }
        }
        const { rows } = await tx.query<{ id: string; status: string }>(
          `INSERT INTO products (seller_id, category_id, title, description, price, stock, city, status, published_at,
                                 condition, low_stock_threshold, options, unit, harvested_at,
                                 pack_size, min_quantity)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::product_status,
                   CASE WHEN $8::product_status = 'published' THEN $9::timestamptz END, $10, $11, $12,
                   $13, $14::date, $15, $16)
           RETURNING id, status`,
          [
            shop.id,
            body.categoryId,
            body.title,
            body.description,
            body.price,
            body.stock,
            shop.city,
            status,
            ctx.clock.now(),
            body.condition,
            body.lowStockThreshold,
            options === null ? null : JSON.stringify(options),
            body.unit ?? null,
            harvestedAt,
            body.packSize ?? null,
            body.minQuantity ?? 1,
          ],
        );
        if (typeof key === 'string') await completeIdempotency(tx, userId, key, rows[0]!.id);
        return rows[0]!;
      });
      return reply.status(201).send(product);
    });

    /** Modifier, archiver ou remettre en vente un produit. */
    app.patch('/v1/seller/products/:id', async (request) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const body = z
        .object({
          categoryId: z.uuid().optional(),
          title: z.string().trim().min(3).max(140).optional(),
          description: z.string().trim().max(5000).optional(),
          price: z.int().positive().max(100_000_000).optional(),
          stock: z.int().min(0).max(100_000).optional(),
          condition: Condition.optional(),
          lowStockThreshold: z.int().min(0).max(1000).optional(),
          status: z.enum(['archived', 'published']).optional(),
          /** Options du plat ; null ou [] les retire. */
          options: DishOptionsSchema.nullable().optional(),
          /** Unité de vente (prix au kg, au régime…) ; null la retire. */
          unit: FarmUnitSchema.nullable().optional(),
          /** Date de récolte « AAAA-MM-JJ » ; null la retire. */
          harvestedAt: z.string().nullable().optional(),
          /** Unités par carton (grossistes) ; null : vendu à l'unité. */
          packSize: PackSize.nullable().optional(),
          /** Minimum de cartons par commande. */
          minQuantity: MinQuantity.optional(),
        })
        .refine((b) => Object.keys(b).length > 0, 'Aucune modification')
        .parse(request.body);
      const options = dishOptions(body.options);
      const harvestedAt = harvestDate(body.harvestedAt, ctx.clock.now());
      const a = actor(request, 'seller');
      return withTx(ctx.pool, async (tx) => {
        const shop = await shopOf(tx, a.userId);
        const product = await ownProduct(tx, id, shop);
        let status = product.status;
        if (
          body.title !== undefined ||
          body.description !== undefined ||
          body.categoryId !== undefined ||
          body.condition !== undefined
        ) {
          status = statusAfterContentChange(shop, status);
        }
        if (body.status === 'archived') status = 'archived';
        if (body.status === 'published' && ['archived', 'draft', 'rejected'].includes(status)) {
          if (shop.verification_status === 'suspended') {
            throw new HttpError(403, 'seller_suspended', 'Boutique suspendue');
          }
          if (status === 'draft') {
            const { rowCount } = await tx.query(
              `SELECT 1 FROM product_media m WHERE m.product_id = $1 AND ${DISPLAYABLE} LIMIT 1`,
              [id],
            );
            if (!rowCount) {
              throw new HttpError(409, 'photo_required', 'Ajoutez au moins une photo');
            }
          }
          // Un produit refusé corrigé repart en modération, même chez un vendeur vérifié.
          status = status === 'rejected' ? 'pending_review' : publishedStatus(shop);
        }
        const { rows } = await tx.query(
          `UPDATE products SET
             category_id = coalesce($2, category_id), title = coalesce($3, title),
             description = coalesce($4, description), price = coalesce($5, price),
             stock = coalesce($6, stock), status = $7::product_status,
             published_at = CASE WHEN $7::product_status = 'published' THEN coalesce(published_at, $8::timestamptz)
                                 ELSE published_at END,
             condition = coalesce($9::product_condition, condition),
             low_stock_threshold = coalesce($10, low_stock_threshold),
             -- Prix remonté au niveau de l'ancien prix : la promotion s'arrête.
             compare_at_price = CASE WHEN $5::bigint >= compare_at_price THEN NULL ELSE compare_at_price END,
             sale_ends_at = CASE WHEN $5::bigint >= compare_at_price THEN NULL ELSE sale_ends_at END,
             options = CASE WHEN $11 THEN $12::jsonb ELSE options END,
             unit = CASE WHEN $13 THEN $14 ELSE unit END,
             harvested_at = CASE WHEN $15 THEN $16::date ELSE harvested_at END,
             pack_size = CASE WHEN $17 THEN $18::int ELSE pack_size END,
             min_quantity = coalesce($19, min_quantity)
           WHERE id = $1
           RETURNING id, title, price, stock, status`,
          [
            id,
            body.categoryId ?? null,
            body.title ?? null,
            body.description ?? null,
            body.price ?? null,
            body.stock ?? null,
            status,
            ctx.clock.now(),
            body.condition ?? null,
            body.lowStockThreshold ?? null,
            options !== undefined,
            options ? JSON.stringify(options) : null,
            body.unit !== undefined,
            body.unit ?? null,
            harvestedAt !== undefined,
            harvestedAt ?? null,
            body.packSize !== undefined,
            body.packSize ?? null,
            body.minQuantity ?? null,
          ],
        );
        return rows[0];
      });
    });

    /** Ajouter une photo déjà envoyée au stockage (jusqu'à 6 par produit). */
    app.post('/v1/seller/products/:id/photos', async (request, reply) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const { uploadId } = z.object({ uploadId: z.uuid() }).parse(request.body);
      const a = actor(request, 'seller');
      await withTx(ctx.pool, async (tx) => {
        const shop = await shopOf(tx, a.userId);
        const product = await ownProduct(tx, id, shop);
        const { rows } = await tx.query<{ position: number; upload_id: string | null }>(
          'SELECT position, upload_id FROM product_media WHERE product_id = $1',
          [id],
        );
        // Renvoi après une réponse perdue (réseau coupé) : la photo est déjà là.
        if (rows.some((r) => r.upload_id === uploadId)) return;
        const used = new Set(rows.map((r) => r.position));
        const position = [...Array(MAX_PHOTOS).keys()].find((p) => !used.has(p));
        if (position === undefined) {
          throw new HttpError(
            409,
            'too_many_photos',
            `${MAX_PHOTOS} photos au maximum par produit`,
          );
        }
        const upload = await consumeUpload(ctx, tx, {
          uploadId,
          userId: a.userId!,
          purpose: 'product_photo',
        });
        await tx.query(
          'INSERT INTO product_media (product_id, storage_key, position, upload_id) VALUES ($1, $2, $3, $4)',
          [id, upload.storageKey, position, upload.id],
        );
        const status = statusAfterContentChange(shop, product.status);
        if (status !== product.status) {
          await tx.query('UPDATE products SET status = $2::product_status WHERE id = $1', [
            id,
            status,
          ]);
        }
      });
      return reply.status(201).send({ photos: await productPhotos(ctx, ctx.pool, id) });
    });

    app.delete('/v1/seller/products/:id/photos/:photoId', async (request) => {
      const { id, photoId } = z.object({ id: z.uuid(), photoId: z.uuid() }).parse(request.params);
      const a = actor(request, 'seller');
      await withTx(ctx.pool, async (tx) => {
        await ownProduct(tx, id, await shopOf(tx, a.userId));
        const { rowCount } = await tx.query(
          'DELETE FROM product_media WHERE id = $1 AND product_id = $2',
          [photoId, id],
        );
        if (!rowCount) throw notFound('Photo');
      });
      return { photos: await productPhotos(ctx, ctx.pool, id) };
    });

    // ---------------- Vérification (KYC, F2) ----------------

    app.get('/v1/seller/kyc', async (request) => {
      const shop = await shopOf(ctx.pool, actor(request, 'seller').userId);
      return kycView(ctx.pool, shop.id);
    });

    /**
     * Ajoute une pièce. Quand le dossier est complet, la boutique passe en « en cours de
     * vérification » et apparaît dans la file du support.
     */
    app.post('/v1/seller/kyc-documents', async (request, reply) => {
      const body = z
        .object({
          uploadId: z.uuid(),
          type: z.enum(['national_id', 'passport', 'residence_proof', 'selfie', 'rccm', 'niu']),
        })
        .parse(request.body);
      const a: Actor = actor(request, 'seller');
      const shopId = await withTx(ctx.pool, async (tx) => {
        const shop = await shopOf(tx, a.userId);
        await tx.query('SELECT 1 FROM seller_profiles WHERE id = $1 FOR UPDATE', [shop.id]);
        if (shop.verification_status === 'verified' || shop.verification_status === 'suspended') {
          throw new HttpError(409, 'kyc_closed', 'Votre dossier ne peut plus être modifié');
        }
        const upload = await consumeUpload(ctx, tx, {
          uploadId: body.uploadId,
          userId: a.userId!,
          purpose: 'kyc_document',
        });
        await tx.query(
          'INSERT INTO kyc_documents (seller_id, type, storage_key, upload_id) VALUES ($1, $2, $3, $4)',
          [shop.id, body.type, upload.storageKey, upload.id],
        );
        const view = await kycView(tx, shop.id);
        if (
          view.missing.length === 0 &&
          ['unverified', 'rejected'].includes(shop.verification_status)
        ) {
          await tx.query(
            `UPDATE seller_profiles SET verification_status = 'pending_review', rejection_reason = NULL WHERE id = $1`,
            [shop.id],
          );
          await audit(tx, a, 'seller.kyc_submitted', { type: 'seller', id: shop.id });
        }
        return shop.id;
      });
      return reply.status(201).send(await kycView(ctx.pool, shopId));
    });

    // ---------------- Argent (F15) ----------------

    /** Tableau de bord vendeur : solde disponible, argent en séquestre, reversements. */
    app.get('/v1/seller/balance', async (request) => {
      const shop = await shopOf(ctx.pool, actor(request, 'seller').userId);
      const { rows: payouts } = await ctx.pool.query(
        `SELECT p.id, p.amount, p.status, p.order_id AS "orderId", o.public_ref AS "publicRef",
                p.created_at AS "createdAt", p.succeeded_at AS "succeededAt"
         FROM payouts p LEFT JOIN orders o ON o.id = p.order_id
         WHERE p.seller_id = $1 ORDER BY p.created_at DESC LIMIT 50`,
        [shop.id],
      );
      // Mouvements lisibles par le vendeur : argent bloqué à la commande payée, libéré à la
      // remise confirmée, reversé sur Mobile Money. Montants nets de commission.
      const { rows: movements } = await ctx.pool.query(
        `SELECT * FROM (
           SELECT 'held' AS kind, o.public_ref AS "publicRef", o.items_subtotal - o.commission_total AS amount,
                  o.paid_at AS at
           FROM orders o WHERE o.seller_id = $1 AND o.paid_at IS NOT NULL
             AND o.status IN ('paid', 'preparing', 'ready_for_pickup', 'in_delivery',
                              'awaiting_collection', 'delivered', 'disputed')
           UNION ALL
           SELECT 'released', o.public_ref, o.items_subtotal - o.commission_total - o.refunded_amount, o.completed_at
           FROM orders o WHERE o.seller_id = $1 AND o.status = 'completed'
           UNION ALL
           SELECT 'paid_out', o.public_ref, p.amount, coalesce(p.succeeded_at, p.created_at)
           FROM payouts p LEFT JOIN orders o ON o.id = p.order_id
           WHERE p.seller_id = $1 AND p.status = 'succeeded'
         ) m WHERE amount > 0 ORDER BY at DESC LIMIT 30`,
        [shop.id],
      );
      const { rows: account } = await ctx.pool.query(
        `SELECT payout_operator AS operator, payout_msisdn AS phone FROM seller_profiles WHERE id = $1`,
        [shop.id],
      );
      return {
        payoutMode: (await payoutSettings(ctx.pool)).mode,
        available: await accountBalance(ctx.pool, sellerPayableAccount(shop.id)),
        inEscrow: await sellerEscrowBalance(ctx.pool, shop.id),
        payoutAccount: account[0],
        payouts,
        movements,
      };
    });

    // ---------------- Avis clients ----------------

    /** Avis reçus, répartition des notes, réponses déjà publiées. */
    app.get('/v1/seller/reviews', async (request) => {
      const shop = await shopOf(ctx.pool, actor(request, 'seller').userId);
      const { rows: items } = await ctx.pool.query(
        `SELECT r.id, r.rating, r.comment, r.tags, r.created_at AS "createdAt",
                coalesce(split_part(u.full_name, ' ', 1), 'Acheteur') AS "authorName",
                p.title AS "productTitle", r.seller_reply AS reply, r.seller_replied_at AS "repliedAt"
         FROM reviews r JOIN users u ON u.id = r.buyer_id JOIN products p ON p.id = r.product_id
         WHERE r.seller_id = $1 AND NOT r.hidden
         ORDER BY r.created_at DESC LIMIT 100`,
        [shop.id],
      );
      const { rows: stats } = await ctx.pool.query<{ rating: number; n: number }>(
        `SELECT rating, count(*)::int AS n FROM reviews WHERE seller_id = $1 AND NOT hidden GROUP BY rating`,
        [shop.id],
      );
      const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } as Record<number, number>;
      let total = 0;
      let sum = 0;
      for (const { rating, n } of stats) {
        distribution[rating] = n;
        total += n;
        sum += rating * n;
      }
      return {
        average: total ? Math.round((sum / total) * 10) / 10 : null,
        count: total,
        distribution,
        items,
      };
    });

    /** Réponse publique du vendeur, affichée sous l'avis ; modifiable. */
    app.post('/v1/seller/reviews/:id/reply', async (request) => {
      const { id } = z.object({ id: z.uuid() }).parse(request.params);
      const { text } = z.object({ text: z.string().trim().min(2).max(1000) }).parse(request.body);
      const a = actor(request, 'seller');
      const shop = await shopOf(ctx.pool, a.userId);
      const { rows } = await ctx.pool.query(
        `UPDATE reviews SET seller_reply = $3, seller_replied_at = $4
         WHERE id = $1 AND seller_id = $2 AND NOT hidden
         RETURNING id, seller_reply AS reply, seller_replied_at AS "repliedAt"`,
        [id, shop.id, text, ctx.clock.now()],
      );
      if (!rows[0]) throw notFound('Avis');
      return rows[0];
    });
  };
}

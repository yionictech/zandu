import {
  DomainError,
  lineCommission,
  parseCongoMobile,
  PRESCRIPTIONS,
  quoteStillValid,
  quoteTotal,
  resolveCommissionRate,
  type QuoteLine,
} from '@zandu/domain';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { withTx, type Db, type Tx } from '../../db/pool.js';
import { addMinutes } from '../../lib/clock.js';
import { publicOrderRef } from '../../lib/crypto.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { actor, currentUser, requireAuth, requireRole } from '../auth/guards.js';
import { loadCategoryPaths, loadCommissionRules } from '../checkout/checkout.service.js';
import { publish } from '../notifications/outbox.js';
import { shopOf } from '../seller/seller.routes.js';
import { consumeUpload } from '../uploads/uploads.service.js';

/** Rayon « Santé et pharmacie » : le produit interne des ordonnances y est rangé. */
const HEALTH_CATEGORY = '10000000-0000-4000-8000-000000000011';
const PHOTO_URL_SECONDS = 15 * 60;
const IdParam = z.object({ id: z.uuid() });

interface Row {
  id: string;
  buyer_id: string;
  seller_id: string;
  shop_name: string;
  shop_zone: string;
  photo_keys: string[];
  note: string | null;
  zone_id: string;
  zone_name: string;
  address: { recipientName: string; phone: string; landmark: string };
  status: string;
  quote_lines: QuoteLine[] | null;
  quote_total: number | null;
  delivery_fee: number | null;
  quote_note: string | null;
  quoted_at: Date | null;
  decline_reason: string | null;
  order_id: string | null;
  created_at: Date;
}

const SELECT = `SELECT r.id, r.buyer_id, r.seller_id, s.shop_name, sz.name AS shop_zone, r.photo_keys,
  r.note, r.zone_id, z.name AS zone_name, r.address, r.status, r.quote_lines,
  r.quote_total::int AS quote_total, r.delivery_fee::int AS delivery_fee, r.quote_note, r.quoted_at,
  r.decline_reason, r.order_id, r.created_at
  FROM prescription_requests r
  JOIN seller_profiles s ON s.id = r.seller_id
  JOIN delivery_zones sz ON sz.id = s.pickup_zone_id
  JOIN delivery_zones z ON z.id = r.zone_id`;

const domain = <T>(run: () => T): T => {
  try {
    return run();
  } catch (error) {
    if (error instanceof DomainError) throw new HttpError(422, error.code, error.message);
    throw error;
  }
};

async function view(ctx: AppContext, r: Row) {
  const t = ctx.clock.now();
  const expired = r.status === 'quoted' && !!r.quoted_at && !quoteStillValid(r.quoted_at, t);
  return {
    id: r.id,
    pharmacy: { id: r.seller_id, shopName: r.shop_name, zone: r.shop_zone },
    photos: await Promise.all(
      r.photo_keys.map((key) =>
        ctx.storage.presignDownload({
          bucket: 'private',
          key,
          expiresInSeconds: PHOTO_URL_SECONDS,
        }),
      ),
    ),
    note: r.note,
    delivery: { zoneId: r.zone_id, zone: r.zone_name, ...r.address },
    status: expired ? 'expired' : r.status,
    quote: r.quote_lines
      ? {
          lines: r.quote_lines,
          itemsTotal: r.quote_total!,
          deliveryFee: r.delivery_fee ?? 0,
          total: r.quote_total! + (r.delivery_fee ?? 0),
          note: r.quote_note,
          quotedAt: r.quoted_at!.toISOString(),
          validUntil: new Date(
            r.quoted_at!.getTime() + PRESCRIPTIONS.quoteValidHours * 3_600_000,
          ).toISOString(),
        }
      : null,
    declineReason: r.decline_reason,
    orderId: r.order_id,
    createdAt: r.created_at.toISOString(),
  };
}

async function views(ctx: AppContext, db: Db, where: string, params: unknown[]) {
  const { rows } = await db.query<Row>(
    `${SELECT} WHERE ${where} ORDER BY r.created_at DESC LIMIT 100`,
    params,
  );
  return Promise.all(rows.map((r) => view(ctx, r)));
}

/** Tarif de livraison de la pharmacie vers la zone du client (null : zone non desservie). */
async function deliveryRate(db: Db, sellerId: string, zoneId: string) {
  const { rows } = await db.query<{ price: number; courier_share: number }>(
    `SELECT r.price::int AS price, r.courier_share::int AS courier_share
     FROM delivery_rates r JOIN seller_profiles s ON s.pickup_zone_id = r.from_zone_id
     WHERE s.id = $1 AND r.to_zone_id = $2 AND r.mode = 'home' AND r.active`,
    [sellerId, zoneId],
  );
  return rows[0] ?? null;
}

/** Produit interne de la pharmacie qui porte les lignes des ordonnances (créé au besoin). */
async function internalProduct(tx: Tx, sellerId: string): Promise<string> {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO products (seller_id, category_id, title, price, stock, city, status, internal)
     SELECT id, $2, 'Médicaments sur ordonnance', 1, 0, city, 'archived', true
     FROM seller_profiles WHERE id = $1
     ON CONFLICT (seller_id) WHERE internal DO UPDATE SET internal = true
     RETURNING id`,
    [sellerId, HEALTH_CATEGORY],
  );
  return rows[0]!.id;
}

/**
 * Ordonnances : envoi des photos à une pharmacie, devis du pharmacien, paiement qui crée une
 * commande ordinaire de la pharmacie (préparation, livreur, code de remise).
 */
export function prescriptionRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    const now = () => ctx.clock.now();

    // ---------------- Client ----------------
    app.register(async (auth) => {
      auth.addHook('preHandler', requireAuth(ctx));

      auth.post('/v1/prescriptions', async (request, reply) => {
        const body = z
          .object({
            pharmacyId: z.uuid(),
            photoUploadIds: z.array(z.uuid()).min(1).max(PRESCRIPTIONS.maxPhotos),
            note: z.string().trim().max(500).optional(),
            delivery: z.object({
              zoneId: z.uuid(),
              recipientName: z.string().trim().min(2).max(80),
              phone: z.string().trim().min(6).max(20),
              landmark: z.string().trim().min(5).max(300),
            }),
          })
          .parse(request.body);
        const user = currentUser(request);
        const phone = parseCongoMobile(body.delivery.phone).e164;
        const id = await withTx(ctx.pool, async (tx) => {
          const { rows: shops } = await tx.query<{ shop_type: string; is_open: boolean }>(
            `SELECT shop_type, is_open FROM seller_profiles
             WHERE id = $1 AND verification_status <> 'suspended'`,
            [body.pharmacyId],
          );
          if (shops[0]?.shop_type !== 'pharmacy') throw notFound('Pharmacie');
          if (!(await deliveryRate(tx, body.pharmacyId, body.delivery.zoneId)))
            throw new HttpError(
              422,
              'delivery_unavailable',
              'Cette pharmacie ne livre pas votre zone',
            );
          const { rows: open } = await tx.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM prescription_requests
             WHERE buyer_id = $1 AND status IN ('requested', 'quoted')`,
            [user.id],
          );
          if (open[0]!.n >= PRESCRIPTIONS.maxOpen)
            throw new HttpError(
              409,
              'too_many_prescriptions',
              `${PRESCRIPTIONS.maxOpen} ordonnances en attente au plus`,
            );
          const keys: string[] = [];
          for (const uploadId of body.photoUploadIds) {
            const upload = await consumeUpload(ctx, tx, {
              uploadId,
              userId: user.id,
              purpose: 'prescription_photo',
            });
            keys.push(upload.storageKey);
          }
          const { rows } = await tx.query<{ id: string }>(
            `INSERT INTO prescription_requests (buyer_id, seller_id, photo_keys, note, zone_id, address, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [
              user.id,
              body.pharmacyId,
              keys,
              body.note || null,
              body.delivery.zoneId,
              {
                recipientName: body.delivery.recipientName,
                phone,
                landmark: body.delivery.landmark,
              },
              now(),
            ],
          );
          await publish(
            tx,
            'prescription.submitted',
            { type: 'prescription', id: rows[0]!.id },
            {},
            now(),
          );
          return rows[0]!.id;
        });
        const [v] = await views(ctx, ctx.pool, 'r.id = $1', [id]);
        return reply.status(201).send(v);
      });

      auth.get('/v1/prescriptions', async (request) => ({
        items: await views(ctx, ctx.pool, 'r.buyer_id = $1', [currentUser(request).id]),
      }));

      auth.post('/v1/prescriptions/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { rowCount } = await ctx.pool.query(
          `UPDATE prescription_requests SET status = 'cancelled'
           WHERE id = $1 AND buyer_id = $2 AND status IN ('requested', 'quoted')`,
          [id, currentUser(request).id],
        );
        if (!rowCount) throw new HttpError(409, 'not_cancellable', 'Demande déjà traitée');
        const [v] = await views(ctx, ctx.pool, 'r.id = $1', [id]);
        return v;
      });

      /** Payer le devis : une commande de la pharmacie, une ligne par médicament. */
      auth.post('/v1/prescriptions/:id/accept', async (request, reply) => {
        const { id } = IdParam.parse(request.params);
        const user = currentUser(request);
        const t = now();
        const result = await withTx(ctx.pool, async (tx) => {
          const { rows } = await tx.query<Row>(
            `${SELECT} WHERE r.id = $1 AND r.buyer_id = $2 FOR UPDATE OF r`,
            [id, user.id],
          );
          const r = rows[0];
          if (!r) throw notFound('Ordonnance');
          if (r.status !== 'quoted' || !r.quote_lines)
            throw new HttpError(409, 'no_quote', "La pharmacie n'a pas encore envoyé de devis");
          if (!quoteStillValid(r.quoted_at!, t))
            throw new HttpError(409, 'quote_expired', 'Devis expiré : demandez-en un nouveau');
          const rate = await deliveryRate(tx, r.seller_id, r.zone_id);
          if (!rate)
            throw new HttpError(
              422,
              'delivery_unavailable',
              'Cette pharmacie ne livre plus votre zone',
            );
          const productId = await internalProduct(tx, r.seller_id);
          const rateBps = resolveCommissionRate(
            await loadCommissionRules(tx),
            {
              sellerId: r.seller_id,
              categoryPath: (await loadCategoryPaths(tx)).get(HEALTH_CATEGORY) ?? [],
            },
            t,
          );
          const lines = r.quote_lines.map((l) => {
            const lineTotal = l.unitPrice * l.quantity;
            return { ...l, lineTotal, commission: lineCommission(lineTotal, rateBps) };
          });
          const items = r.quote_total!;
          const commission = lines.reduce((s, l) => s + l.commission, 0);
          const total = items + rate.price;
          const { rows: checkouts } = await tx.query<{ id: string }>(
            `INSERT INTO checkouts (buyer_id, items_total, delivery_total, grand_total, expires_at, created_at)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [user.id, items, rate.price, total, addMinutes(t, ctx.config.payments.ttlMinutes), t],
          );
          const checkoutId = checkouts[0]!.id;
          const { rows: orders } = await tx.query<{ id: string }>(
            `INSERT INTO orders (public_ref, checkout_id, buyer_id, seller_id, items_subtotal, delivery_fee,
                                 courier_share, commission_total, total, delivery_mode, delivery_zone_id,
                                 shipping_address, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'home', $10, $11, $12) RETURNING id`,
            [
              publicOrderRef(),
              checkoutId,
              user.id,
              r.seller_id,
              items,
              rate.price,
              rate.courier_share,
              commission,
              total,
              r.zone_id,
              r.address,
              t,
            ],
          );
          const orderId = orders[0]!.id;
          for (const l of lines) {
            await tx.query(
              `INSERT INTO order_items (order_id, product_id, title_snapshot, unit_price, quantity, line_total,
                                        commission_rate_bps, commission_amount)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
              [
                orderId,
                productId,
                l.substitute ? `${l.name} (équivalent)` : l.name,
                l.unitPrice,
                l.quantity,
                l.lineTotal,
                rateBps,
                l.commission,
              ],
            );
          }
          await tx.query(
            `INSERT INTO order_status_history (order_id, from_status, to_status, event, actor_id, actor_role, created_at)
             VALUES ($1, NULL, 'pending_payment', 'prescription_accepted', $2, 'buyer', $3)`,
            [orderId, user.id, t],
          );
          await tx.query(
            `UPDATE prescription_requests SET status = 'accepted', order_id = $2 WHERE id = $1`,
            [id, orderId],
          );
          return { checkoutId, orderId, total };
        });
        return reply.status(201).send(result);
      });
    });

    // ---------------- Pharmacie ----------------
    app.register(async (seller) => {
      seller.addHook('preHandler', requireAuth(ctx));
      seller.addHook('preHandler', requireRole('seller'));
      const pharmacy = async (userId: string | null) => {
        const shop = await shopOf(ctx.pool, userId);
        const { rows } = await ctx.pool.query<{ shop_type: string }>(
          'SELECT shop_type FROM seller_profiles WHERE id = $1',
          [shop.id],
        );
        if (rows[0]?.shop_type !== 'pharmacy')
          throw new HttpError(403, 'not_a_pharmacy', 'Réservé aux pharmacies');
        return shop;
      };

      seller.get('/v1/seller/prescriptions', async (request) => {
        const shop = await pharmacy(actor(request, 'seller').userId);
        return { items: await views(ctx, ctx.pool, 'r.seller_id = $1', [shop.id]) };
      });

      seller.post('/v1/seller/prescriptions/:id/quote', async (request) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({
            lines: z
              .array(
                z.object({
                  name: z.string().max(120),
                  quantity: z.int(),
                  unitPrice: z.int(),
                  substitute: z.boolean().optional(),
                }),
              )
              .max(PRESCRIPTIONS.maxLines),
            note: z.string().trim().max(500).optional(),
          })
          .parse(request.body);
        const shop = await pharmacy(actor(request, 'seller').userId);
        const quote = domain(() => quoteTotal(body.lines));
        await withTx(ctx.pool, async (tx) => {
          const { rows } = await tx.query<{ zone_id: string }>(
            `SELECT zone_id FROM prescription_requests
             WHERE id = $1 AND seller_id = $2 AND status IN ('requested', 'quoted') FOR UPDATE`,
            [id, shop.id],
          );
          if (!rows[0]) throw new HttpError(409, 'not_quotable', 'Demande déjà traitée');
          const rate = await deliveryRate(tx, shop.id, rows[0].zone_id);
          await tx.query(
            `UPDATE prescription_requests SET status = 'quoted', quote_lines = $2, quote_total = $3,
               delivery_fee = $4, quote_note = $5, quoted_at = $6 WHERE id = $1`,
            [
              id,
              JSON.stringify(quote.lines),
              quote.total,
              rate?.price ?? 0,
              body.note || null,
              now(),
            ],
          );
          await publish(tx, 'prescription.quoted', { type: 'prescription', id }, {}, now());
        });
        const [v] = await views(ctx, ctx.pool, 'r.id = $1', [id]);
        return v;
      });

      seller.post('/v1/seller/prescriptions/:id/decline', async (request) => {
        const { id } = IdParam.parse(request.params);
        const { reason } = z
          .object({ reason: z.string().trim().min(3).max(300) })
          .parse(request.body);
        const shop = await pharmacy(actor(request, 'seller').userId);
        await withTx(ctx.pool, async (tx) => {
          const { rowCount } = await tx.query(
            `UPDATE prescription_requests SET status = 'declined', decline_reason = $3
             WHERE id = $1 AND seller_id = $2 AND status IN ('requested', 'quoted')`,
            [id, shop.id, reason],
          );
          if (!rowCount) throw new HttpError(409, 'not_declinable', 'Demande déjà traitée');
          await publish(tx, 'prescription.declined', { type: 'prescription', id }, {}, now());
        });
        const [v] = await views(ctx, ctx.pool, 'r.id = $1', [id]);
        return v;
      });
    });
  };
}

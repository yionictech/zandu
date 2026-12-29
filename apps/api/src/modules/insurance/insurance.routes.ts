import { randomInt } from 'node:crypto';
import {
  certificateNumber,
  checkClaim,
  DomainError,
  extendPaidUntil,
  INSURANCE,
  INSURANCE_PLANS,
  insurancePlan,
  insurancePrice,
  parseCongoMobile,
  policyState,
  premiumReminderDue,
  type InsurancePlan,
} from '@zandu/domain';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { withTx, type Db, type Tx } from '../../db/pool.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { audit } from '../admin/audit.js';
import { actor, currentUser, requireAuth, requireConsole } from '../auth/guards.js';
import { publish } from '../notifications/outbox.js';
import { insertServiceOrder, type ServiceData } from '../services/services.routes.js';
import { consumeUpload } from '../uploads/uploads.service.js';

interface PolicyRow {
  id: string;
  user_id: string;
  plan_id: string;
  insured_name: string;
  insured_phone: string;
  detail: string | null;
  certificate_no: string | null;
  covered_from: string | null;
  paid_until: string | null;
  cancelled_at: Date | null;
  created_at: Date;
}

const POLICY_SQL = `SELECT id, user_id, plan_id, insured_name, insured_phone, detail, certificate_no,
  to_char(covered_from, 'YYYY-MM-DD') AS covered_from, to_char(paid_until, 'YYYY-MM-DD') AS paid_until,
  cancelled_at, created_at FROM insurance_policies`;

const domain = <T>(run: () => T, status = 422): T => {
  try {
    return run();
  } catch (error) {
    if (error instanceof DomainError) throw new HttpError(status, error.code, error.message);
    throw error;
  }
};

const planOf = (id: string) => domain(() => insurancePlan(id), 404);
const Months = z.union(INSURANCE.months.map((m) => z.literal(m)) as never) as z.ZodType<number>;
const IdParam = z.object({ id: z.uuid() });

interface ClaimRow {
  id: string;
  policy_id: string;
  occurred_on: string;
  description: string;
  amount: number;
  status: string;
  photo_keys: string[];
  approved_amount: number | null;
  decision_note: string | null;
  decided_at: Date | null;
  paid_at: Date | null;
  payout_reference: string | null;
  created_at: Date;
}

const CLAIM_SQL = `SELECT c.id, c.policy_id, to_char(c.occurred_on, 'YYYY-MM-DD') AS occurred_on,
  c.description, c.amount::int AS amount, c.status, c.photo_keys, c.approved_amount::int AS approved_amount,
  c.decision_note, c.decided_at, c.paid_at, c.payout_reference, c.created_at
  FROM insurance_claims c`;

/** Photos privées : liens signés valables 15 minutes. */
const PHOTO_URL_SECONDS = 15 * 60;

async function claimView(ctx: AppContext, r: ClaimRow) {
  return {
    id: r.id,
    occurredOn: r.occurred_on,
    description: r.description,
    amount: r.amount,
    status: r.status,
    photos: await Promise.all(
      r.photo_keys.map((key) =>
        ctx.storage.presignDownload({
          bucket: 'private',
          key,
          expiresInSeconds: PHOTO_URL_SECONDS,
        }),
      ),
    ),
    approvedAmount: r.approved_amount,
    decisionNote: r.decision_note,
    decidedAt: r.decided_at?.toISOString() ?? null,
    paidAt: r.paid_at?.toISOString() ?? null,
    payoutReference: r.payout_reference,
    createdAt: r.created_at.toISOString(),
  };
}

async function claimsOf(ctx: AppContext, policyIds: string[]) {
  const map = new Map<string, unknown[]>();
  if (!policyIds.length) return map;
  const { rows } = await ctx.pool.query<ClaimRow>(
    `${CLAIM_SQL} WHERE c.policy_id = ANY($1) ORDER BY c.created_at DESC`,
    [policyIds],
  );
  for (const r of rows)
    map.set(r.policy_id, [...(map.get(r.policy_id) ?? []), await claimView(ctx, r)]);
  return map;
}

const planView = (p: InsurancePlan) => ({ ...p });

function policyView(r: PolicyRow, claims: unknown[], now: Date) {
  const plan = planOf(r.plan_id);
  return {
    id: r.id,
    plan: planView(plan),
    insuredName: r.insured_name,
    insuredPhone: r.insured_phone,
    detail: r.detail,
    certificateNumber: r.certificate_no,
    coveredFrom: r.covered_from,
    paidUntil: r.paid_until,
    state: policyState(r.paid_until, !!r.cancelled_at, now),
    insurer: INSURANCE.insurer,
    claims,
    createdAt: r.created_at.toISOString(),
  };
}

/** Mensualité payée : échéance prolongée ; premier paiement → attestation et début de couverture. */
export async function applyPremium(
  tx: Db,
  ctx: AppContext,
  policyId: string,
  months: number,
): Promise<void> {
  const t = ctx.clock.now();
  const { rows } = await tx.query<PolicyRow>(`${POLICY_SQL} WHERE id = $1 FOR UPDATE`, [policyId]);
  const p = rows[0];
  if (!p) return;
  const paidUntil = extendPaidUntil(p.paid_until, months, t);
  await tx.query(
    `UPDATE insurance_policies SET paid_until = $2,
       covered_from = coalesce(covered_from, $3::date),
       certificate_no = coalesce(certificate_no, $4), reminded_for = NULL
     WHERE id = $1`,
    [policyId, paidUntil, extendPaidUntil(null, 0, t), certificateNumber((n) => randomInt(0, n))],
  );
}

/**
 * Petites assurances : formules, souscription (premier mois payé par Mobile Money), mensualités,
 * attestation, résiliation, déclaration de sinistre (instruit par l'assureur partenaire).
 */
export function insuranceRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    app.get('/v1/insurance/plans', async () => ({
      insurer: INSURANCE.insurer,
      months: [...INSURANCE.months],
      graceDays: INSURANCE.graceDays,
      items: INSURANCE_PLANS.map(planView),
    }));

    app.register(async (auth) => {
      auth.addHook('preHandler', requireAuth(ctx));

      const own = async (db: Db, userId: string, id: string, lock = false) => {
        const { rows } = await db.query<PolicyRow>(
          `${POLICY_SQL} WHERE id = $1 AND user_id = $2${lock ? ' FOR UPDATE' : ''}`,
          [id, userId],
        );
        if (!rows[0]) throw notFound('Contrat');
        return rows[0];
      };
      const premium = async (
        tx: Tx,
        user: { id: string; phone: string },
        policy: PolicyRow,
        months: number,
      ) => {
        const plan = planOf(policy.plan_id);
        const price = domain(() => insurancePrice(plan, months));
        const data: ServiceData = {
          type: 'insurance',
          label: `Assurance ${plan.name} · ${months} mois`,
          operator: null,
          phone: null,
          bundleId: null,
          billerId: null,
          reference: policy.certificate_no,
          customerName: policy.insured_name,
          amount: price.total,
          providerRef: null,
          token: null,
          failure: null,
          policyId: policy.id,
          months,
        };
        const checkoutId = await insertServiceOrder(tx, ctx, user, price, data);
        const { rows } = await tx.query<{ id: string }>(
          'SELECT id FROM orders WHERE checkout_id = $1',
          [checkoutId],
        );
        return { policyId: policy.id, checkoutId, orderId: rows[0]!.id, total: price.total };
      };

      auth.get('/v1/insurance/policies', async (request) => {
        const user = currentUser(request);
        const { rows } = await ctx.pool.query<PolicyRow>(
          `${POLICY_SQL} WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
          [user.id],
        );
        const claims = await claimsOf(
          ctx,
          rows.map((r) => r.id),
        );
        const t = ctx.clock.now();
        return { items: rows.map((r) => policyView(r, claims.get(r.id) ?? [], t)) };
      });

      /** Souscrire : le contrat est créé « en attente », le premier paiement l'active. */
      auth.post('/v1/insurance/policies', async (request, reply) => {
        const body = z
          .object({
            planId: z.string().max(40),
            insuredName: z.string().trim().min(2).max(80),
            insuredPhone: z.string().trim().min(6).max(20),
            detail: z.string().trim().max(120).optional(),
            months: Months,
          })
          .parse(request.body);
        const user = currentUser(request);
        const plan = planOf(body.planId);
        if (plan.detailLabel && !body.detail?.trim())
          throw new HttpError(422, 'detail_required', `Indiquez : ${plan.detailLabel}`);
        const phone = parseCongoMobile(body.insuredPhone).e164;
        const result = await withTx(ctx.pool, async (tx) => {
          const { rows } = await tx.query<PolicyRow>(
            `INSERT INTO insurance_policies (user_id, plan_id, insured_name, insured_phone, detail, created_at)
             VALUES ($1, $2, $3, $4, $5, $6)
             RETURNING id, user_id, plan_id, insured_name, insured_phone, detail, certificate_no,
                       NULL::text AS covered_from, NULL::text AS paid_until, cancelled_at, created_at`,
            [user.id, plan.id, body.insuredName, phone, body.detail || null, ctx.clock.now()],
          );
          return premium(tx, user, rows[0]!, body.months);
        });
        return reply.status(201).send(result);
      });

      /** Payer des mois d'avance (ou rattraper pendant la grâce). */
      auth.post('/v1/insurance/policies/:id/premiums', async (request, reply) => {
        const { id } = IdParam.parse(request.params);
        const { months } = z.object({ months: Months }).parse(request.body);
        const user = currentUser(request);
        const result = await withTx(ctx.pool, async (tx) => {
          const p = await own(tx, user.id, id, true);
          const state = policyState(p.paid_until, !!p.cancelled_at, ctx.clock.now());
          if (state === 'cancelled' || state === 'lapsed')
            throw new HttpError(
              409,
              'policy_closed',
              'Contrat résilié ou expiré : souscrivez à nouveau',
            );
          return premium(tx, user, p, months);
        });
        return reply.status(201).send(result);
      });

      auth.post('/v1/insurance/policies/:id/cancel', async (request) => {
        const { id } = IdParam.parse(request.params);
        const user = currentUser(request);
        const p = await own(ctx.pool, user.id, id);
        if (p.cancelled_at) throw new HttpError(409, 'policy_closed', 'Contrat déjà résilié');
        await ctx.pool.query('UPDATE insurance_policies SET cancelled_at = $2 WHERE id = $1', [
          id,
          ctx.clock.now(),
        ]);
        const claims = await claimsOf(ctx, [id]);
        const { rows } = await ctx.pool.query<PolicyRow>(`${POLICY_SQL} WHERE id = $1`, [id]);
        return policyView(rows[0]!, claims.get(id) ?? [], ctx.clock.now());
      });

      /** Déclarer un sinistre (photos facultatives) : transmis à l'assureur, qui l'instruit. */
      auth.post('/v1/insurance/policies/:id/claims', async (request, reply) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({
            occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            description: z.string().trim().min(10).max(1000),
            amount: z.int().min(1).max(100_000_000),
            photoUploadIds: z.array(z.uuid()).max(INSURANCE.maxClaimPhotos).default([]),
          })
          .parse(request.body);
        const user = currentUser(request);
        const p = await own(ctx.pool, user.id, id);
        const plan = planOf(p.plan_id);
        if (p.cancelled_at || !p.covered_from)
          throw new HttpError(409, 'not_covered', 'Ce contrat ne couvre rien pour le moment');
        domain(() =>
          checkClaim(plan, p.covered_from!, p.paid_until, body.occurredOn, ctx.clock.now()),
        );
        if (body.amount > plan.ceiling)
          throw new HttpError(422, 'over_ceiling', `Plafond de la formule : ${plan.ceiling} FCFA`);
        const t = ctx.clock.now();
        const claimId = await withTx(ctx.pool, async (tx) => {
          const keys: string[] = [];
          for (const uploadId of body.photoUploadIds) {
            const upload = await consumeUpload(ctx, tx, {
              uploadId,
              userId: user.id,
              purpose: 'claim_photo',
            });
            keys.push(upload.storageKey);
          }
          const { rows } = await tx.query<{ id: string }>(
            `INSERT INTO insurance_claims (policy_id, occurred_on, description, amount, photo_keys, created_at)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [id, body.occurredOn, body.description, body.amount, keys, t],
          );
          await publish(
            tx,
            'insurance.claim_submitted',
            { type: 'insurance_claim', id: rows[0]!.id },
            {},
            t,
          );
          return rows[0]!.id;
        });
        const { rows } = await ctx.pool.query<ClaimRow>(`${CLAIM_SQL} WHERE c.id = $1`, [claimId]);
        return reply.status(201).send(await claimView(ctx, rows[0]!));
      });
    });
  };
}

interface QueueRow extends ClaimRow {
  plan_id: string;
  insured_name: string;
  insured_phone: string;
  detail: string | null;
  certificate_no: string | null;
  covered_from: string | null;
  paid_until: string | null;
  cancelled_at: Date | null;
  holder_phone: string;
}

const QUEUE_SQL = `SELECT c.id, c.policy_id, to_char(c.occurred_on, 'YYYY-MM-DD') AS occurred_on,
  c.description, c.amount::int AS amount, c.status, c.photo_keys, c.approved_amount::int AS approved_amount,
  c.decision_note, c.decided_at, c.paid_at, c.payout_reference, c.created_at,
  p.plan_id, p.insured_name, p.insured_phone, p.detail, p.certificate_no,
  to_char(p.covered_from, 'YYYY-MM-DD') AS covered_from, to_char(p.paid_until, 'YYYY-MM-DD') AS paid_until,
  p.cancelled_at, u.phone AS holder_phone
  FROM insurance_claims c
  JOIN insurance_policies p ON p.id = c.policy_id
  JOIN users u ON u.id = p.user_id`;

async function queueView(ctx: AppContext, r: QueueRow) {
  const plan = planOf(r.plan_id);
  return {
    ...(await claimView(ctx, r)),
    policy: {
      id: r.policy_id,
      plan: planView(plan),
      insuredName: r.insured_name,
      insuredPhone: r.insured_phone,
      holderPhone: r.holder_phone,
      detail: r.detail,
      certificateNumber: r.certificate_no,
      coveredFrom: r.covered_from,
      paidUntil: r.paid_until,
      state: policyState(r.paid_until, !!r.cancelled_at, ctx.clock.now()),
    },
  };
}

const ClaimStatus = z.enum(['submitted', 'accepted', 'rejected', 'paid']);

/**
 * Espace assureur (back-office) : l'assureur partenaire instruit les sinistres — accepte avec
 * le montant retenu ou refuse en motivant, puis confirme le versement de l'indemnité, qu'il
 * fait lui-même par Mobile Money. Le client est prévenu à chaque étape. Tout est journalisé.
 */
export function insurerRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    app.addHook('preHandler', requireAuth(ctx));
    app.addHook('preHandler', requireConsole(ctx, 'insurer', 'admin'));
    const who = (request: FastifyRequest) =>
      actor(request, currentUser(request).roles.includes('insurer') ? 'insurer' : 'admin');

    app.get('/v1/insurer/overview', async () => {
      const t = ctx.clock.now();
      const [{ rows: policies }, { rows: claims }] = await Promise.all([
        ctx.pool.query<{ active: number; grace: number; pending: number }>(
          `SELECT
             count(*) FILTER (WHERE paid_until >= ($1::timestamptz + interval '1 hour')::date)::int AS active,
             count(*) FILTER (WHERE paid_until < ($1::timestamptz + interval '1 hour')::date
               AND paid_until >= ($1::timestamptz + interval '1 hour')::date - $2::int)::int AS grace,
             count(*) FILTER (WHERE paid_until IS NULL)::int AS pending
           FROM insurance_policies WHERE cancelled_at IS NULL`,
          [t, INSURANCE.graceDays],
        ),
        ctx.pool.query<{ status: string; n: number; total: number }>(
          `SELECT status, count(*)::int AS n,
                  coalesce(sum(coalesce(approved_amount, amount)), 0)::int AS total
           FROM insurance_claims GROUP BY status`,
        ),
      ]);
      const by = (status: string) => claims.find((c) => c.status === status) ?? { n: 0, total: 0 };
      return {
        insurer: INSURANCE.insurer,
        policies: policies[0]!,
        claims: {
          submitted: by('submitted').n,
          accepted: by('accepted').n,
          toPay: by('accepted').total,
          rejected: by('rejected').n,
          paid: by('paid').n,
          paidTotal: by('paid').total,
        },
      };
    });

    app.get('/v1/insurer/claims', async (request) => {
      const { status } = z.object({ status: ClaimStatus.optional() }).parse(request.query);
      const { rows } = await ctx.pool.query<QueueRow>(
        `${QUEUE_SQL} WHERE ($1::text IS NULL OR c.status = $1)
         ORDER BY (c.status = 'submitted') DESC, (c.status = 'accepted') DESC, c.created_at
         LIMIT 200`,
        [status ?? null],
      );
      return { items: await Promise.all(rows.map((r) => queueView(ctx, r))) };
    });

    const load = async (db: Db, id: string, lock = false) => {
      const { rows } = await db.query<QueueRow>(
        `${QUEUE_SQL} WHERE c.id = $1${lock ? ' FOR UPDATE OF c' : ''}`,
        [id],
      );
      if (!rows[0]) throw notFound('Sinistre');
      return rows[0];
    };

    app.get('/v1/insurer/claims/:id', async (request) => {
      const { id } = IdParam.parse(request.params);
      return queueView(ctx, await load(ctx.pool, id));
    });

    /** Décision : acceptation (montant retenu, au plus le plafond) ou refus motivé. */
    app.post('/v1/insurer/claims/:id/decision', async (request) => {
      const { id } = IdParam.parse(request.params);
      const body = z
        .discriminatedUnion('decision', [
          z.object({
            decision: z.literal('accept'),
            approvedAmount: z.int().min(1),
            note: z.string().trim().max(500).optional(),
          }),
          z.object({ decision: z.literal('reject'), note: z.string().trim().min(5).max(500) }),
        ])
        .parse(request.body);
      const a = who(request);
      const t = ctx.clock.now();
      await withTx(ctx.pool, async (tx) => {
        const c = await load(tx, id, true);
        if (c.status !== 'submitted')
          throw new HttpError(409, 'claim_decided', 'Ce sinistre a déjà été instruit');
        const plan = planOf(c.plan_id);
        const amount = body.decision === 'accept' ? body.approvedAmount : null;
        if (amount !== null && amount > plan.ceiling)
          throw new HttpError(422, 'over_ceiling', `Plafond de la formule : ${plan.ceiling} FCFA`);
        await tx.query(
          `UPDATE insurance_claims SET status = $2, approved_amount = $3, decision_note = $4,
             decided_at = $5, decided_by = $6 WHERE id = $1`,
          [
            id,
            body.decision === 'accept' ? 'accepted' : 'rejected',
            amount,
            body.note || null,
            t,
            a.userId,
          ],
        );
        await audit(
          tx,
          a,
          `insurance.claim_${body.decision === 'accept' ? 'accepted' : 'rejected'}`,
          {
            type: 'insurance_claim',
            id,
          },
          { amount, note: body.note ?? null },
        );
        await publish(tx, 'insurance.claim_decided', { type: 'insurance_claim', id }, {}, t);
      });
      return queueView(ctx, await load(ctx.pool, id));
    });

    /** Indemnité versée par l'assureur (Mobile Money) : référence de l'opération. */
    app.post('/v1/insurer/claims/:id/paid', async (request) => {
      const { id } = IdParam.parse(request.params);
      const { reference } = z
        .object({ reference: z.string().trim().min(3).max(60) })
        .parse(request.body);
      const a = who(request);
      const t = ctx.clock.now();
      await withTx(ctx.pool, async (tx) => {
        const c = await load(tx, id, true);
        if (c.status !== 'accepted')
          throw new HttpError(
            409,
            'claim_not_accepted',
            'Seul un sinistre accepté peut être réglé',
          );
        await tx.query(
          `UPDATE insurance_claims SET status = 'paid', paid_at = $2, payout_reference = $3 WHERE id = $1`,
          [id, t, reference],
        );
        await audit(tx, a, 'insurance.claim_paid', { type: 'insurance_claim', id }, { reference });
        await publish(tx, 'insurance.claim_paid', { type: 'insurance_claim', id }, {}, t);
      });
      return queueView(ctx, await load(ctx.pool, id));
    });
  };
}

/** Tâche de fond : rappel de l'échéance 3 jours avant (une fois par échéance). */
export async function runPremiumReminders(ctx: AppContext): Promise<number> {
  const t = ctx.clock.now();
  const { rows } = await ctx.pool.query<{ id: string; paid_until: string }>(
    `SELECT id, to_char(paid_until, 'YYYY-MM-DD') AS paid_until FROM insurance_policies
     WHERE cancelled_at IS NULL AND paid_until IS NOT NULL
       AND (reminded_for IS NULL OR reminded_for <> paid_until)
       AND paid_until <= ($1::timestamptz + interval '4 days')::date
     ORDER BY paid_until LIMIT 200`,
    [t],
  );
  let sent = 0;
  for (const r of rows) {
    if (!premiumReminderDue(r.paid_until, t)) continue;
    await withTx(ctx.pool, async (tx) => {
      const { rowCount } = await tx.query(
        `UPDATE insurance_policies SET reminded_for = paid_until
         WHERE id = $1 AND (reminded_for IS NULL OR reminded_for <> paid_until)`,
        [r.id],
      );
      if (rowCount) await publish(tx, 'insurance.due', { type: 'insurance', id: r.id }, {}, t);
    });
    sent++;
  }
  return sent;
}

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
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { withTx, type Db, type Tx } from '../../db/pool.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { currentUser, requireAuth } from '../auth/guards.js';
import { publish } from '../notifications/outbox.js';
import { insertServiceOrder, type ServiceData } from '../services/services.routes.js';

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

async function claimsOf(db: Db, policyIds: string[]) {
  if (!policyIds.length) return new Map<string, unknown[]>();
  const { rows } = await db.query<{
    id: string;
    policy_id: string;
    occurred_on: string;
    description: string;
    amount: number;
    status: string;
    created_at: Date;
  }>(
    `SELECT id, policy_id, to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on, description,
            amount::int AS amount, status, created_at
     FROM insurance_claims WHERE policy_id = ANY($1) ORDER BY created_at DESC`,
    [policyIds],
  );
  const map = new Map<string, unknown[]>();
  for (const r of rows)
    map.set(r.policy_id, [
      ...(map.get(r.policy_id) ?? []),
      {
        id: r.id,
        occurredOn: r.occurred_on,
        description: r.description,
        amount: r.amount,
        status: r.status,
        createdAt: r.created_at.toISOString(),
      },
    ]);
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
          ctx.pool,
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
        const claims = await claimsOf(ctx.pool, [id]);
        const { rows } = await ctx.pool.query<PolicyRow>(`${POLICY_SQL} WHERE id = $1`, [id]);
        return policyView(rows[0]!, claims.get(id) ?? [], ctx.clock.now());
      });

      /** Déclarer un sinistre : transmis à l'assureur, qui l'instruit. */
      auth.post('/v1/insurance/policies/:id/claims', async (request, reply) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({
            occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            description: z.string().trim().min(10).max(1000),
            amount: z.int().min(1).max(100_000_000),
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
        const { rows } = await ctx.pool.query<{ id: string }>(
          `INSERT INTO insurance_claims (policy_id, occurred_on, description, amount, created_at)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [id, body.occurredOn, body.description, body.amount, t],
        );
        return reply.status(201).send({
          id: rows[0]!.id,
          occurredOn: body.occurredOn,
          description: body.description,
          amount: body.amount,
          status: 'submitted',
          createdAt: t.toISOString(),
        });
      });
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

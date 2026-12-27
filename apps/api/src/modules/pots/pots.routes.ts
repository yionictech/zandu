import {
  congoDate,
  currentRound,
  drawOrder,
  parseCongoMobile,
  potAccount,
  POTS,
  potSettlement,
  reservePotPayout,
  roundDueDate,
  shareCode,
  TONTINES,
  type TontineFrequency,
} from '@zandu/domain';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { withTx, type Db, type Tx } from '../../db/pool.js';
import { addMinutes } from '../../lib/clock.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { currentUser, requireAuth } from '../auth/guards.js';
import { accountBalance, postJournal } from '../ledger/ledger.repository.js';
import { publish } from '../notifications/outbox.js';
import { shortName } from '../orders/orders.routes.js';

const IdParam = z.object({ id: z.uuid() });
const CodeParam = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z2-9]{6}$/),
});
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

interface PotRow {
  id: string;
  owner_id: string;
  owner_name: string | null;
  code: string;
  title: string;
  description: string;
  purpose: string;
  goal: string | null;
  deadline: Date | string;
  payout_operator: 'mtn' | 'airtel';
  payout_msisdn: string;
  status: 'open' | 'closed';
  collected: string;
  donors: number;
  fee_taken: string;
  closed_at: Date | null;
  created_at: Date;
}

const POT_SELECT = `SELECT p.*, u.full_name AS owner_name FROM pots p JOIN users u ON u.id = p.owner_id`;
const dateOnly = (d: Date | string) =>
  typeof d === 'string' ? d.slice(0, 10) : congoDate(new Date(d.getTime() + 12 * 3_600_000));

async function insertWithCode<T>(make: (code: string) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await make(shareCode());
    } catch (error) {
      const unique = (error as { code?: string }).code === '23505';
      if (!unique || attempt >= 4) throw error;
    }
  }
}

/**
 * Clôture d'une cagnotte : le solde de son compte part à l'organisateur, frais de service
 * déduits (une seule fois, même si un premier versement a échoué).
 */
export async function payOutPot(ctx: AppContext, tx: Tx, potId: string): Promise<string | null> {
  const { rows } = await tx.query<PotRow>('SELECT * FROM pots WHERE id = $1 FOR UPDATE', [potId]);
  const pot = rows[0];
  if (!pot || pot.status !== 'closed') return null;
  const busy = await tx.query(
    `SELECT 1 FROM payouts WHERE pot_id = $1 AND status IN ('awaiting_review', 'pending', 'processing')`,
    [potId],
  );
  if (busy.rowCount) return null;
  const balance = await accountBalance(tx, potAccount(potId));
  if (balance <= 0) return null;
  const fee = Number(pot.fee_taken) > 0 ? 0 : potSettlement(balance).fee;
  const now = ctx.clock.now();
  const { rows: created } = await tx.query<{ id: string }>(
    `INSERT INTO payouts (pot_id, amount, provider, operator, msisdn, next_attempt_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
    [potId, balance - fee, ctx.providers.defaultCode, pot.payout_operator, pot.payout_msisdn, now],
  );
  const payoutId = created[0]!.id;
  await postJournal(tx, reservePotPayout({ payoutId, potId, collected: balance, fee }), now);
  if (fee > 0) await tx.query('UPDATE pots SET fee_taken = $2 WHERE id = $1', [potId, fee]);
  return payoutId;
}

async function closePot(ctx: AppContext, tx: Tx, potId: string, reason: 'owner' | 'deadline') {
  const now = ctx.clock.now();
  const { rowCount } = await tx.query(
    `UPDATE pots SET status = 'closed', closed_at = $2 WHERE id = $1 AND status = 'open'`,
    [potId, now],
  );
  if (!rowCount) return;
  await publish(tx, 'pot.closed', { type: 'pot', id: potId }, { reason }, now);
  await payOutPot(ctx, tx, potId);
}

function potView(p: PotRow, viewerId: string | null) {
  const mine = viewerId === p.owner_id;
  return {
    id: p.id,
    code: p.code,
    title: p.title,
    description: p.description,
    purpose: p.purpose as (typeof POTS.purposes)[number],
    goal: p.goal === null ? null : Number(p.goal),
    deadline: dateOnly(p.deadline),
    status: p.status,
    collected: Number(p.collected),
    donors: p.donors,
    organizer: shortName(p.owner_name ?? 'Organisateur'),
    mine,
    closedAt: p.closed_at?.toISOString() ?? null,
    createdAt: p.created_at.toISOString(),
  };
}

// ---------------------------------------------------------------- tontines

interface TontineRow {
  id: string;
  owner_id: string;
  code: string;
  name: string;
  amount: string;
  frequency: TontineFrequency;
  max_members: number;
  start_date: Date | string | null;
  status: 'forming' | 'active' | 'finished';
  created_at: Date;
}

async function tontineDetail(db: Db, ctx: AppContext, id: string, viewerId: string) {
  const { rows } = await db.query<TontineRow>('SELECT * FROM tontines WHERE id = $1', [id]);
  const tn = rows[0];
  if (!tn) throw notFound('Tontine');
  const { rows: members } = await db.query<{
    user_id: string;
    full_name: string | null;
    phone: string;
    position: number | null;
  }>(
    `SELECT m.user_id, u.full_name, u.phone, m.position FROM tontine_members m
     JOIN users u ON u.id = m.user_id WHERE m.tontine_id = $1
     ORDER BY m.position NULLS LAST, m.joined_at`,
    [id],
  );
  if (!members.some((m) => m.user_id === viewerId)) throw notFound('Tontine');
  const { rows: payments } = await db.query<{
    round: number;
    payer_id: string;
    reference: string | null;
    declared_at: Date | null;
    confirmed_at: Date | null;
  }>(
    'SELECT round, payer_id, reference, declared_at, confirmed_at FROM tontine_payments WHERE tontine_id = $1',
    [id],
  );
  const name = (userId: string) =>
    shortName(members.find((m) => m.user_id === userId)?.full_name ?? 'Membre');
  const start = tn.start_date ? dateOnly(tn.start_date) : null;
  const today = congoDate(ctx.clock.now());
  const ordered = members.filter((m) => m.position !== null);
  const rounds = start
    ? ordered.map((b) => {
        const list = payments
          .filter((p) => p.round === b.position)
          .map((p) => ({
            payerId: p.payer_id,
            payer: name(p.payer_id),
            reference: p.reference,
            declaredAt: p.declared_at?.toISOString() ?? null,
            confirmedAt: p.confirmed_at?.toISOString() ?? null,
          }))
          .sort((x, y) => x.payer.localeCompare(y.payer));
        return {
          round: b.position!,
          dueDate: roundDueDate(start, tn.frequency, b.position!),
          beneficiaryId: b.user_id,
          beneficiary: name(b.user_id),
          payments: list,
          complete: list.every((p) => p.confirmedAt),
        };
      })
    : [];
  return {
    id: tn.id,
    code: tn.code,
    name: tn.name,
    amount: Number(tn.amount),
    frequency: tn.frequency,
    maxMembers: tn.max_members,
    status: tn.status,
    startDate: start,
    mine: tn.owner_id === viewerId,
    potAmount: Number(tn.amount) * Math.max(0, members.length - 1),
    currentRound: start ? currentRound(start, tn.frequency, ordered.length, today) : null,
    members: members.map((m) => ({
      userId: m.user_id,
      name: shortName(m.full_name ?? 'Membre'),
      position: m.position,
      isMe: m.user_id === viewerId,
      // Le numéro sert à payer le bénéficiaire du tour : visible des seuls membres.
      phone: m.phone,
    })),
    rounds,
  };
}

/**
 * Cagnottes (dons par Mobile Money, versés à l'organisateur à la clôture) et tontines (tour de
 * rôle et suivi des paiements entre membres ; Zandu ne détient pas l'épargne).
 */
export function potsRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    const now = () => ctx.clock.now();

    /** Page publique d'une cagnotte (lien partagé, code à 6 caractères). */
    app.get('/v1/pots/:code', async (request) => {
      const { code } = CodeParam.parse(request.params);
      const { rows } = await ctx.pool.query<PotRow>(`${POT_SELECT} WHERE p.code = $1`, [code]);
      if (!rows[0]) throw notFound('Cagnotte');
      const { rows: donations } = await ctx.pool.query<{
        display_name: string | null;
        amount: string;
        message: string | null;
        paid_at: Date;
      }>(
        `SELECT display_name, amount, message, paid_at FROM pot_donations
         WHERE pot_id = $1 AND status = 'paid' ORDER BY paid_at DESC LIMIT 50`,
        [rows[0].id],
      );
      return {
        ...potView(rows[0], request.user?.id ?? null),
        donations: donations.map((d) => ({
          name: d.display_name,
          amount: Number(d.amount),
          message: d.message,
          at: d.paid_at.toISOString(),
        })),
      };
    });

    app.register(async (auth) => {
      auth.addHook('preHandler', requireAuth(ctx));

      auth.post('/v1/pots', async (request, reply) => {
        const body = z
          .object({
            title: z.string().trim().min(3).max(100),
            description: z.string().trim().max(2000).default(''),
            purpose: z.enum(POTS.purposes),
            goal: z.int().min(1000).max(POTS.maxGoal).optional(),
            deadline: Day,
            payoutOperator: z.enum(['mtn', 'airtel']),
            payoutPhone: z.string().min(8).max(20).optional(),
          })
          .parse(request.body);
        const user = currentUser(request);
        const today = congoDate(now());
        const limit = congoDate(new Date(now().getTime() + POTS.maxDays * 86_400_000));
        if (body.deadline < today || body.deadline > limit)
          throw new HttpError(
            422,
            'bad_deadline',
            `Date limite entre aujourd’hui et ${POTS.maxDays} jours`,
          );
        const phone = parseCongoMobile(body.payoutPhone ?? user.phone);
        const pot = await insertWithCode(async (code) => {
          const { rows } = await ctx.pool.query<{ id: string }>(
            `INSERT INTO pots (owner_id, code, title, description, purpose, goal, deadline,
                               payout_operator, payout_msisdn, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
            [
              user.id,
              code,
              body.title,
              body.description,
              body.purpose,
              body.goal ?? null,
              body.deadline,
              body.payoutOperator,
              phone.e164,
              now(),
            ],
          );
          return rows[0]!.id;
        });
        const { rows } = await ctx.pool.query<PotRow>(`${POT_SELECT} WHERE p.id = $1`, [pot]);
        return reply.status(201).send(potView(rows[0]!, user.id));
      });

      auth.get('/v1/pots', async (request) => {
        const user = currentUser(request);
        const { rows } = await ctx.pool.query<PotRow>(
          `${POT_SELECT} WHERE p.owner_id = $1 ORDER BY p.created_at DESC LIMIT 50`,
          [user.id],
        );
        return { items: rows.map((p) => potView(p, user.id)) };
      });

      /** Donner : un panier sans commande, payé par Mobile Money comme une commande. */
      auth.post('/v1/pots/:code/donations', async (request, reply) => {
        const { code } = CodeParam.parse(request.params);
        const body = z
          .object({
            amount: z.int().min(POTS.minDonation).max(POTS.maxDonation),
            anonymous: z.boolean().default(false),
            displayName: z.string().trim().min(2).max(60).optional(),
            message: z.string().trim().max(300).optional(),
          })
          .parse(request.body);
        const user = currentUser(request);
        const t = now();
        const result = await withTx(ctx.pool, async (tx) => {
          const { rows } = await tx.query<PotRow>('SELECT * FROM pots WHERE code = $1 FOR UPDATE', [
            code,
          ]);
          const pot = rows[0];
          if (!pot) throw notFound('Cagnotte');
          if (pot.status !== 'open' || dateOnly(pot.deadline) < congoDate(t))
            throw new HttpError(409, 'pot_closed', 'Cette cagnotte est close');
          const { rows: checkouts } = await tx.query<{ id: string }>(
            `INSERT INTO checkouts (buyer_id, items_total, delivery_total, grand_total, expires_at, created_at, pot_id)
             VALUES ($1, $2, 0, $2, $3, $4, $5) RETURNING id`,
            [user.id, body.amount, addMinutes(t, ctx.config.payments.ttlMinutes), t, pot.id],
          );
          const name = body.anonymous
            ? null
            : (body.displayName ?? (user.fullName ? shortName(user.fullName) : null));
          await tx.query(
            `INSERT INTO pot_donations (pot_id, checkout_id, donor_id, amount, display_name, message, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [pot.id, checkouts[0]!.id, user.id, body.amount, name, body.message ?? null, t],
          );
          return { checkoutId: checkouts[0]!.id, amount: body.amount, potId: pot.id };
        });
        return reply.status(201).send(result);
      });

      /** L'organisateur clôt sa cagnotte : le solde lui est versé, frais déduits. */
      auth.post('/v1/pots/:id/close', async (request) => {
        const { id } = IdParam.parse(request.params);
        const user = currentUser(request);
        await withTx(ctx.pool, async (tx) => {
          const { rows } = await tx.query<{ owner_id: string; status: string }>(
            'SELECT owner_id, status FROM pots WHERE id = $1 FOR UPDATE',
            [id],
          );
          if (!rows[0] || rows[0].owner_id !== user.id) throw notFound('Cagnotte');
          if (rows[0].status === 'open') await closePot(ctx, tx, id, 'owner');
          else await payOutPot(ctx, tx, id); // nouvel essai après un versement en échec
        });
        const { rows } = await ctx.pool.query<PotRow>(`${POT_SELECT} WHERE p.id = $1`, [id]);
        return potView(rows[0]!, user.id);
      });

      // ---------------- Tontines ----------------

      auth.post('/v1/tontines', async (request, reply) => {
        const body = z
          .object({
            name: z.string().trim().min(3).max(80),
            amount: z.int().min(TONTINES.minAmount).max(TONTINES.maxAmount),
            frequency: z.enum(TONTINES.frequencies),
            maxMembers: z.int().min(TONTINES.minMembers).max(TONTINES.maxMembers),
          })
          .parse(request.body);
        const user = currentUser(request);
        const id = await insertWithCode((code) =>
          withTx(ctx.pool, async (tx) => {
            const { rows } = await tx.query<{ id: string }>(
              `INSERT INTO tontines (owner_id, code, name, amount, frequency, max_members, created_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
              [user.id, code, body.name, body.amount, body.frequency, body.maxMembers, now()],
            );
            await tx.query(
              'INSERT INTO tontine_members (tontine_id, user_id, joined_at) VALUES ($1, $2, $3)',
              [rows[0]!.id, user.id, now()],
            );
            return rows[0]!.id;
          }),
        );
        return reply.status(201).send(await tontineDetail(ctx.pool, ctx, id, user.id));
      });

      auth.post('/v1/tontines/join', async (request) => {
        const { code } = CodeParam.parse(request.body);
        const user = currentUser(request);
        const id = await withTx(ctx.pool, async (tx) => {
          const { rows } = await tx.query<TontineRow>(
            'SELECT * FROM tontines WHERE code = $1 FOR UPDATE',
            [code],
          );
          const tn = rows[0];
          if (!tn) throw notFound('Tontine');
          const { rows: members } = await tx.query<{ user_id: string }>(
            'SELECT user_id FROM tontine_members WHERE tontine_id = $1',
            [tn.id],
          );
          if (members.some((m) => m.user_id === user.id)) return tn.id;
          if (tn.status !== 'forming')
            throw new HttpError(409, 'tontine_started', 'Cette tontine a déjà commencé');
          if (members.length >= tn.max_members)
            throw new HttpError(409, 'tontine_full', 'Cette tontine est complète');
          await tx.query(
            'INSERT INTO tontine_members (tontine_id, user_id, joined_at) VALUES ($1, $2, $3)',
            [tn.id, user.id, now()],
          );
          await publish(
            tx,
            'tontine.joined',
            { type: 'tontine', id: tn.id },
            { userId: user.id },
            now(),
          );
          return tn.id;
        });
        return tontineDetail(ctx.pool, ctx, id, user.id);
      });

      auth.get('/v1/tontines', async (request) => {
        const user = currentUser(request);
        const { rows } = await ctx.pool.query<TontineRow & { members: number }>(
          `SELECT t.*, (SELECT count(*)::int FROM tontine_members x WHERE x.tontine_id = t.id) AS members
           FROM tontines t JOIN tontine_members m ON m.tontine_id = t.id AND m.user_id = $1
           ORDER BY t.created_at DESC LIMIT 50`,
          [user.id],
        );
        return {
          items: rows.map((tn) => ({
            id: tn.id,
            name: tn.name,
            amount: Number(tn.amount),
            frequency: tn.frequency,
            status: tn.status,
            members: tn.members,
            maxMembers: tn.max_members,
            startDate: tn.start_date ? dateOnly(tn.start_date) : null,
          })),
        };
      });

      auth.get('/v1/tontines/:id', async (request) => {
        const { id } = IdParam.parse(request.params);
        return tontineDetail(ctx.pool, ctx, id, currentUser(request).id);
      });

      /** Lancement : l'ordre des tours est fixé (ordre d'arrivée ou tirage au sort). */
      auth.post('/v1/tontines/:id/start', async (request) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({ startDate: Day, order: z.enum(['joined', 'random']).default('random') })
          .parse(request.body);
        const user = currentUser(request);
        if (body.startDate < congoDate(now()))
          throw new HttpError(422, 'in_past', 'Choisissez un premier tour à partir d’aujourd’hui');
        await withTx(ctx.pool, async (tx) => {
          const { rows } = await tx.query<TontineRow>(
            'SELECT * FROM tontines WHERE id = $1 FOR UPDATE',
            [id],
          );
          const tn = rows[0];
          if (!tn || tn.owner_id !== user.id) throw notFound('Tontine');
          if (tn.status !== 'forming')
            throw new HttpError(409, 'tontine_started', 'Cette tontine a déjà commencé');
          const { rows: members } = await tx.query<{ user_id: string }>(
            'SELECT user_id FROM tontine_members WHERE tontine_id = $1 ORDER BY joined_at',
            [id],
          );
          if (members.length < TONTINES.minMembers)
            throw new HttpError(409, 'not_enough_members', 'Il faut au moins deux membres');
          const order =
            body.order === 'random'
              ? drawOrder(members.map((m) => m.user_id))
              : members.map((m) => m.user_id);
          for (const [position, userId] of order.entries()) {
            await tx.query(
              'UPDATE tontine_members SET position = $3 WHERE tontine_id = $1 AND user_id = $2',
              [id, userId, position],
            );
            for (const payer of order)
              if (payer !== userId)
                await tx.query(
                  'INSERT INTO tontine_payments (tontine_id, round, payer_id) VALUES ($1, $2, $3)',
                  [id, position, payer],
                );
          }
          await tx.query(`UPDATE tontines SET status = 'active', start_date = $2 WHERE id = $1`, [
            id,
            body.startDate,
          ]);
          await publish(tx, 'tontine.started', { type: 'tontine', id }, {}, now());
        });
        return tontineDetail(ctx.pool, ctx, id, user.id);
      });

      /** Le membre déclare avoir payé le bénéficiaire du tour (référence Mobile Money). */
      auth.post('/v1/tontines/:id/rounds/:round/declare', async (request) => {
        const { id, round } = z
          .object({ id: z.uuid(), round: z.coerce.number().int().min(0).max(29) })
          .parse(request.params);
        const { reference } = z
          .object({ reference: z.string().trim().max(80).optional() })
          .parse(request.body ?? {});
        const user = currentUser(request);
        const { rowCount } = await ctx.pool.query(
          `UPDATE tontine_payments SET declared_at = coalesce(declared_at, $4), reference = coalesce($5, reference)
           WHERE tontine_id = $1 AND round = $2 AND payer_id = $3`,
          [id, round, user.id, now(), reference ?? null],
        );
        if (!rowCount) throw notFound('Tour');
        await publish(
          ctx.pool,
          'tontine.declared',
          { type: 'tontine', id },
          { round, payerId: user.id },
          now(),
        );
        return tontineDetail(ctx.pool, ctx, id, user.id);
      });

      /** Le bénéficiaire du tour confirme avoir reçu la part d'un membre. */
      auth.post('/v1/tontines/:id/rounds/:round/confirm', async (request) => {
        const { id, round } = z
          .object({ id: z.uuid(), round: z.coerce.number().int().min(0).max(29) })
          .parse(request.params);
        const { payerId } = z.object({ payerId: z.uuid() }).parse(request.body);
        const user = currentUser(request);
        await withTx(ctx.pool, async (tx) => {
          const { rows } = await tx.query(
            'SELECT 1 FROM tontine_members WHERE tontine_id = $1 AND user_id = $2 AND position = $3',
            [id, user.id, round],
          );
          if (!rows.length)
            throw new HttpError(403, 'not_beneficiary', 'Seul le bénéficiaire du tour confirme');
          const { rowCount } = await tx.query(
            `UPDATE tontine_payments SET confirmed_at = coalesce(confirmed_at, $4),
                    declared_at = coalesce(declared_at, $4)
             WHERE tontine_id = $1 AND round = $2 AND payer_id = $3`,
            [id, round, payerId, now()],
          );
          if (!rowCount) throw notFound('Paiement');
          await publish(
            tx,
            'tontine.confirmed',
            { type: 'tontine', id },
            { round, payerId },
            now(),
          );
          const { rows: left } = await tx.query(
            'SELECT 1 FROM tontine_payments WHERE tontine_id = $1 AND confirmed_at IS NULL LIMIT 1',
            [id],
          );
          if (!left.length)
            await tx.query(`UPDATE tontines SET status = 'finished' WHERE id = $1`, [id]);
        });
        return tontineDetail(ctx.pool, ctx, id, user.id);
      });

      /** Quitter une tontine pas encore lancée (l'organisateur reste). */
      auth.post('/v1/tontines/:id/leave', async (request) => {
        const { id } = IdParam.parse(request.params);
        const user = currentUser(request);
        const { rows } = await ctx.pool.query<TontineRow>('SELECT * FROM tontines WHERE id = $1', [
          id,
        ]);
        if (!rows[0]) throw notFound('Tontine');
        if (rows[0].owner_id === user.id)
          throw new HttpError(409, 'owner_stays', 'L’organisateur ne quitte pas sa tontine');
        if (rows[0].status !== 'forming')
          throw new HttpError(409, 'tontine_started', 'La tontine a commencé');
        await ctx.pool.query('DELETE FROM tontine_members WHERE tontine_id = $1 AND user_id = $2', [
          id,
          user.id,
        ]);
        return { ok: true };
      });
    });
  };
}

/** Tâche de fond : cagnottes arrivées à leur date limite → closes, solde versé. */
export async function runPotDeadlines(ctx: AppContext): Promise<number> {
  const today = congoDate(ctx.clock.now());
  const { rows } = await ctx.pool.query<{ id: string }>(
    `SELECT id FROM pots WHERE status = 'open' AND deadline < $1::date ORDER BY deadline LIMIT 100`,
    [today],
  );
  for (const r of rows) await withTx(ctx.pool, (tx) => closePot(ctx, tx, r.id, 'deadline'));
  return rows.length;
}

/** Tâche de fond : rappel aux membres qui n'ont pas payé, la veille de l'échéance du tour. */
export async function runTontineReminders(ctx: AppContext): Promise<number> {
  const t = ctx.clock.now();
  const { rows } = await ctx.pool.query<{
    tontine_id: string;
    round: number;
    payer_id: string;
    start_date: Date | string;
    frequency: TontineFrequency;
  }>(
    `SELECT p.tontine_id, p.round, p.payer_id, t.start_date, t.frequency
     FROM tontine_payments p JOIN tontines t ON t.id = p.tontine_id AND t.status = 'active'
     WHERE p.declared_at IS NULL AND p.reminded_at IS NULL
     ORDER BY p.tontine_id, p.round LIMIT 500`,
  );
  let sent = 0;
  for (const r of rows) {
    const due = roundDueDate(dateOnly(r.start_date), r.frequency, r.round);
    // Échéance à minuit (Brazzaville) du jour dû : rappel 24 h avant.
    const dueAt = Date.parse(`${due}T23:00:00Z`);
    if (dueAt - t.getTime() > TONTINES.reminderHours * 3_600_000) continue;
    await withTx(ctx.pool, async (tx) => {
      const { rowCount } = await tx.query(
        `UPDATE tontine_payments SET reminded_at = $4
         WHERE tontine_id = $1 AND round = $2 AND payer_id = $3 AND reminded_at IS NULL`,
        [r.tontine_id, r.round, r.payer_id, t],
      );
      if (rowCount)
        await publish(
          tx,
          'tontine.reminder',
          { type: 'tontine', id: r.tontine_id },
          { round: r.round, payerId: r.payer_id, due },
          t,
        );
    });
    sent++;
  }
  return sent;
}

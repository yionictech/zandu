import {
  DomainError,
  normalizePieces,
  procedureGuide,
  procedureReminderDue,
  PROCEDURE_CATEGORIES,
  PROCEDURE_LIMITS,
  PROCEDURES,
  type ProcedureGuide,
} from '@zandu/domain';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { withTx } from '../../db/pool.js';
import { HttpError, notFound } from '../../lib/errors.js';
import { currentUser, requireAuth } from '../auth/guards.js';
import { publish } from '../notifications/outbox.js';

interface Row {
  id: string;
  procedure_id: string;
  pieces_done: string[];
  appointment_at: Date | null;
  place: string;
  notes: string;
  status: 'open' | 'done';
  created_at: Date;
}

const guideOf = (id: string): ProcedureGuide => {
  try {
    return procedureGuide(id);
  } catch (error) {
    if (error instanceof DomainError) throw notFound('Démarche');
    throw error;
  }
};

const view = (r: Row) => {
  const guide = guideOf(r.procedure_id);
  return {
    id: r.id,
    procedure: { id: guide.id, title: guide.title, office: guide.office, pieces: guide.pieces },
    piecesDone: r.pieces_done,
    ready: r.pieces_done.length === guide.pieces.length,
    appointmentAt: r.appointment_at?.toISOString() ?? null,
    place: r.place,
    notes: r.notes,
    status: r.status,
    createdAt: r.created_at.toISOString(),
  };
};

const IdParam = z.object({ id: z.uuid() });

/**
 * Démarches administratives : le guide (ouvert à tous) et les dossiers de l'utilisateur —
 * pièces réunies, rendez-vous au guichet, rappel la veille.
 */
export function proceduresRoutes(ctx: AppContext): FastifyPluginAsync {
  return async (app) => {
    app.get('/v1/procedures', async (request) => {
      const q = z
        .object({ category: z.enum(PROCEDURE_CATEGORIES).optional() })
        .parse(request.query);
      return {
        items: PROCEDURES.filter((p) => !q.category || p.category === q.category),
      };
    });
    app.get('/v1/procedures/:id', async (request) => {
      const { id } = z.object({ id: z.string().max(60) }).parse(request.params);
      return guideOf(id);
    });

    app.register(async (auth) => {
      auth.addHook('preHandler', requireAuth(ctx));
      const own = async (userId: string, id: string) => {
        const { rows } = await ctx.pool.query<Row>(
          'SELECT * FROM user_procedures WHERE id = $1 AND user_id = $2',
          [id, userId],
        );
        if (!rows[0]) throw notFound('Dossier');
        return rows[0];
      };

      auth.get('/v1/me/procedures', async (request) => {
        const user = currentUser(request);
        const { rows } = await ctx.pool.query<Row>(
          `SELECT * FROM user_procedures WHERE user_id = $1
           ORDER BY status, appointment_at NULLS LAST, created_at DESC LIMIT 100`,
          [user.id],
        );
        return { items: rows.map(view) };
      });

      auth.post('/v1/me/procedures', async (request, reply) => {
        const body = z.object({ procedureId: z.string().max(60) }).parse(request.body);
        const user = currentUser(request);
        guideOf(body.procedureId);
        const t = ctx.clock.now();
        const row = await withTx(ctx.pool, async (tx) => {
          const { rows: count } = await tx.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM user_procedures WHERE user_id = $1 AND status = 'open'`,
            [user.id],
          );
          if (count[0]!.n >= PROCEDURE_LIMITS.maxOpen)
            throw new HttpError(409, 'too_many_procedures', 'Trop de dossiers en cours');
          const { rows } = await tx.query<Row>(
            `INSERT INTO user_procedures (user_id, procedure_id, created_at, updated_at)
             VALUES ($1, $2, $3, $3) RETURNING *`,
            [user.id, body.procedureId, t],
          );
          return rows[0]!;
        });
        return reply.status(201).send(view(row));
      });

      auth.patch('/v1/me/procedures/:id', async (request) => {
        const { id } = IdParam.parse(request.params);
        const body = z
          .object({
            piecesDone: z.array(z.string().max(200)).max(30).optional(),
            appointmentAt: z.iso.datetime().nullable().optional(),
            place: z.string().trim().max(PROCEDURE_LIMITS.placeMax).optional(),
            notes: z.string().trim().max(PROCEDURE_LIMITS.notesMax).optional(),
            status: z.enum(['open', 'done']).optional(),
          })
          .parse(request.body);
        const user = currentUser(request);
        const current = await own(user.id, id);
        const guide = guideOf(current.procedure_id);
        let pieces: string[] | null = null;
        if (body.piecesDone) {
          try {
            pieces = normalizePieces(guide, body.piecesDone);
          } catch (error) {
            if (error instanceof DomainError) throw new HttpError(400, error.code, error.message);
            throw error;
          }
        }
        const t = ctx.clock.now();
        const at: Date | null | undefined =
          body.appointmentAt === undefined || body.appointmentAt === null
            ? body.appointmentAt
            : new Date(body.appointmentAt);
        if (at && at.getTime() <= t.getTime())
          throw new HttpError(422, 'date_in_past', 'Choisissez une date à venir');
        const { rows } = await ctx.pool.query<Row>(
          `UPDATE user_procedures SET
             pieces_done = coalesce($3, pieces_done),
             appointment_at = CASE WHEN $4 THEN $5 ELSE appointment_at END,
             reminded_at = CASE WHEN $4 THEN NULL ELSE reminded_at END,
             place = coalesce($6, place),
             notes = coalesce($7, notes),
             status = coalesce($8, status),
             updated_at = $9
           WHERE id = $1 AND user_id = $2 RETURNING *`,
          [
            id,
            user.id,
            pieces,
            at !== undefined,
            at ?? null,
            body.place ?? null,
            body.notes ?? null,
            body.status ?? null,
            t,
          ],
        );
        return view(rows[0]!);
      });

      auth.delete('/v1/me/procedures/:id', async (request, reply) => {
        const { id } = IdParam.parse(request.params);
        const user = currentUser(request);
        await own(user.id, id);
        await ctx.pool.query('DELETE FROM user_procedures WHERE id = $1', [id]);
        return reply.status(204).send();
      });
    });
  };
}

/** Tâche de fond : rappel la veille d'un rendez-vous au guichet. */
export async function runProcedureReminders(ctx: AppContext): Promise<number> {
  const t = ctx.clock.now();
  const { rows } = await ctx.pool.query<{ id: string; appointment_at: Date }>(
    `SELECT id, appointment_at FROM user_procedures
     WHERE status = 'open' AND reminded_at IS NULL AND appointment_at > $1
       AND appointment_at <= $1::timestamptz + interval '24 hours'
     ORDER BY appointment_at LIMIT 200`,
    [t],
  );
  let sent = 0;
  for (const r of rows) {
    if (!procedureReminderDue(r.appointment_at, t)) continue;
    await withTx(ctx.pool, async (tx) => {
      const { rowCount } = await tx.query(
        'UPDATE user_procedures SET reminded_at = $2 WHERE id = $1 AND reminded_at IS NULL',
        [r.id, t],
      );
      if (rowCount) await publish(tx, 'procedure.reminder', { type: 'procedure', id: r.id }, {}, t);
    });
    sent++;
  }
  return sent;
}

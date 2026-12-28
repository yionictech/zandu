import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  call,
  createTestEnv,
  setupMarketplace,
  sweep,
  type Marketplace,
  type TestEnv,
} from './helpers.js';

let env: TestEnv;
let m: Marketplace;

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
});

describe('Démarches administratives', () => {
  it('guide, dossier, pièces cochées, rendez-vous, rappel la veille, dossier clos', async () => {
    const guide = await call(env, null, { method: 'GET', url: '/v1/procedures?category=identite' });
    expect(guide.body.items.map((p: { id: string }) => p.id)).toEqual(['cni', 'passeport']);
    expect((await call(env, null, { method: 'GET', url: '/v1/procedures/xx' })).status).toBe(404);

    const started = await call(env, m.buyer, {
      method: 'POST',
      url: '/v1/me/procedures',
      payload: { procedureId: 'casier-judiciaire' },
    });
    expect(started.status).toBe(201);
    expect(started.body).toMatchObject({ ready: false, piecesDone: [], status: 'open' });
    const id = started.body.id as string;
    const patch = (payload: object) =>
      call(env, m.buyer, { method: 'PATCH', url: `/v1/me/procedures/${id}`, payload });

    expect((await patch({ piecesDone: ['Photo'] })).body.error.code).toBe('bad_pieces');
    const past = new Date(env.clock.now().getTime() - 3_600_000).toISOString();
    expect((await patch({ appointmentAt: past })).body.error.code).toBe('date_in_past');

    const at = new Date(env.clock.now().getTime() + 40 * 3_600_000).toISOString();
    const updated = await patch({
      piecesDone: ['Pièce d’identité', 'Copie intégrale d’acte de naissance'],
      appointmentAt: at,
      place: 'Tribunal de Pointe-Noire, guichet 2',
    });
    expect(updated.body).toMatchObject({
      ready: true,
      piecesDone: ['Copie intégrale d’acte de naissance', 'Pièce d’identité'],
      appointmentAt: at,
    });

    // Rien à 40 h ; rappel une seule fois à moins de 24 h.
    await sweep(env);
    const reminders = async () =>
      (
        await env.pool.query(
          `SELECT 1 FROM notifications WHERE template = 'procedure_reminder' AND user_id = $1`,
          [m.buyer.userId],
        )
      ).rowCount;
    expect(await reminders()).toBe(0);
    env.clock.advanceHours(20);
    await sweep(env);
    await sweep(env);
    expect(await reminders()).toBe(1);

    // Un autre utilisateur ne voit pas le dossier.
    expect(
      (await call(env, m.seller, { method: 'PATCH', url: `/v1/me/procedures/${id}`, payload: {} }))
        .status,
    ).toBe(404);

    expect((await patch({ status: 'done' })).body.status).toBe('done');
    const mine = await call(env, m.buyer, { method: 'GET', url: '/v1/me/procedures' });
    expect(mine.body.items).toHaveLength(1);
    expect(
      (await call(env, m.buyer, { method: 'DELETE', url: `/v1/me/procedures/${id}` })).status,
    ).toBe(204);
  });
});

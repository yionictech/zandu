import { congoDate } from '@zandu/domain';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  approveAndNotify,
  balance,
  call,
  createTestEnv,
  login,
  pay,
  setupMarketplace,
  sweep,
  trialBalance,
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

const day = (n: number) => congoDate(new Date(env.clock.now().getTime() + n * 86_400_000));

describe('Cagnottes', () => {
  it('dons par Mobile Money, clôture, versement à l’organisateur frais déduits, don tardif rendu', async () => {
    const owner = await login(env, '06 444 10 10');
    const created = await call(env, owner, {
      method: 'POST',
      url: '/v1/pots',
      payload: {
        title: 'Mariage de Grâce et Junior',
        purpose: 'mariage',
        goal: 500_000,
        deadline: day(10),
        payoutOperator: 'mtn',
      },
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const pot = created.body as { id: string; code: string };
    expect(pot.code).toMatch(/^[A-Z2-9]{6}$/);

    const give = async (amount: number, extra: Record<string, unknown> = {}) => {
      const res = await call(env, m.buyer, {
        method: 'POST',
        url: `/v1/pots/${pot.code}/donations`,
        payload: { amount, ...extra },
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      return res.body.checkoutId as string;
    };
    for (const [amount, extra] of [
      [20_000, { message: 'Tous nos vœux !' }],
      [80_000, { anonymous: true }],
    ] as const) {
      const payment = await pay(env, m.buyer, await give(amount, extra));
      await approveAndNotify(env, payment.body.id);
    }
    await sweep(env);
    expect(await balance(env, `liability:pot:${pot.id}`)).toBe(100_000);
    const page = await call(env, null, { method: 'GET', url: `/v1/pots/${pot.code}` });
    expect(page.body).toMatchObject({ collected: 100_000, donors: 2, status: 'open', mine: false });
    expect(page.body.donations.map((d: { name: string | null }) => d.name)).toContain(null);

    // Un don lancé avant la clôture, payé après : rendu, la cagnotte n'est pas créditée.
    const late = await give(5_000);
    const latePayment = await pay(env, m.buyer, late);
    expect(
      (await call(env, m.buyer, { method: 'POST', url: `/v1/pots/${pot.id}/close` })).status,
    ).toBe(404); // seul l'organisateur clôt
    const closed = await call(env, owner, { method: 'POST', url: `/v1/pots/${pot.id}/close` });
    expect(closed.body.status).toBe('closed');
    await approveAndNotify(env, latePayment.body.id);
    expect(
      (
        await call(env, m.buyer, {
          method: 'POST',
          url: `/v1/pots/${pot.code}/donations`,
          payload: { amount: 1000 },
        })
      ).body.error.code,
    ).toBe('pot_closed');

    await sweep(env);
    await sweep(env);
    expect(await balance(env, `liability:pot:${pot.id}`)).toBe(0);
    expect(await balance(env, 'revenue:commission')).toBe(3_000);
    expect(await balance(env, 'liability:payouts_in_transit')).toBe(0);
    const { rows } = await env.pool.query<{ amount: number; status: string }>(
      'SELECT amount::int AS amount, status::text AS status FROM payouts WHERE pot_id = $1',
      [pot.id],
    );
    expect(rows).toEqual([{ amount: 97_000, status: 'succeeded' }]);
    expect(env.notifier.lastTo(owner.phone, 'pot_closed')).toBeTruthy();
    expect(env.notifier.lastTo(owner.phone, 'pot_paid_out')!.variables.amount).toContain('97');
    const donation = await env.pool.query<{ status: string }>(
      'SELECT status FROM pot_donations WHERE checkout_id = $1',
      [late],
    );
    expect(donation.rows[0]!.status).toBe('refunded');
    expect(await trialBalance(env)).toBe(0);
  });

  it('date limite passée : close et versée par la tâche de fond', async () => {
    const owner = await login(env, '06 444 10 11');
    const pot = (
      await call(env, owner, {
        method: 'POST',
        url: '/v1/pots',
        payload: {
          title: 'Soutien à la famille',
          purpose: 'deuil',
          deadline: day(1),
          payoutOperator: 'airtel',
        },
      })
    ).body;
    const res = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/pots/${pot.code}/donations`,
      payload: { amount: 10_000 },
    });
    await approveAndNotify(env, (await pay(env, m.buyer, res.body.checkoutId)).body.id);
    env.clock.advanceHours(3 * 24);
    await sweep(env);
    await sweep(env);
    const mine = await call(env, owner, { method: 'GET', url: '/v1/pots' });
    expect(mine.body.items[0]).toMatchObject({ status: 'closed', collected: 10_000 });
    expect(await balance(env, `liability:pot:${pot.id}`)).toBe(0);
    expect(await trialBalance(env)).toBe(0);
  });
});

describe('Tontines', () => {
  it('membres, tirage des tours, déclaration, confirmation du bénéficiaire, rappels', async () => {
    const owner = await login(env, '06 444 20 20');
    const b = await login(env, '06 444 20 21');
    const c = await login(env, '06 444 20 22');
    const tn = await call(env, owner, {
      method: 'POST',
      url: '/v1/tontines',
      payload: { name: 'Tontine du marché', amount: 25_000, frequency: 'weekly', maxMembers: 3 },
    });
    expect(tn.status, JSON.stringify(tn.body)).toBe(201);
    const join = (s: typeof b) =>
      call(env, s, { method: 'POST', url: '/v1/tontines/join', payload: { code: tn.body.code } });
    await join(b);
    expect((await join(c)).body.members).toHaveLength(3);
    expect((await join(m.buyer)).body.error.code).toBe('tontine_full');
    expect(
      (await call(env, b, { method: 'GET', url: `/v1/tontines/${tn.body.id}` })).body.potAmount,
    ).toBe(50_000);

    const started = await call(env, owner, {
      method: 'POST',
      url: `/v1/tontines/${tn.body.id}/start`,
      payload: { startDate: day(2), order: 'joined' },
    });
    expect(started.body.status).toBe('active');
    expect(started.body.rounds.map((r: { dueDate: string }) => r.dueDate)).toEqual([
      day(2),
      day(9),
      day(16),
    ]);
    await sweep(env);
    expect(env.notifier.lastTo(c.phone, 'tontine_started')!.variables.position).toBe('3');

    // Tour 0 : le bénéficiaire est l'organisateur. b déclare, puis l'organisateur confirme.
    const declare = await call(env, b, {
      method: 'POST',
      url: `/v1/tontines/${tn.body.id}/rounds/0/declare`,
      payload: { reference: 'MP240101.1234' },
    });
    expect(
      declare.body.rounds[0].payments.find((p: { payerId: string }) => p.payerId === b.userId)
        .declaredAt,
    ).toBeTruthy();
    const confirm = (who: typeof b, round: number, payerId: string) =>
      call(env, who, {
        method: 'POST',
        url: `/v1/tontines/${tn.body.id}/rounds/${round}/confirm`,
        payload: { payerId },
      });
    expect((await confirm(c, 0, b.userId)).body.error.code).toBe('not_beneficiary');
    expect((await confirm(owner, 0, b.userId)).status).toBe(200);

    // c n'a rien déclaré : rappel la veille de l'échéance, une seule fois.
    env.clock.advanceHours(48);
    await sweep(env);
    await sweep(env);
    const reminders = await env.pool.query<{ variables: Record<string, string> }>(
      `SELECT variables FROM notifications WHERE user_id = $1 AND template = 'tontine_reminder'`,
      [c.userId],
    );
    expect(reminders.rows).toHaveLength(1);
    expect(reminders.rows[0]!.variables.amount).toContain('25');

    // Tous les tours confirmés : tontine terminée.
    await confirm(owner, 0, c.userId);
    for (const [round, who] of [
      [1, b],
      [2, c],
    ] as const)
      for (const payer of [owner, b, c]) if (payer !== who) await confirm(who, round, payer.userId);
    const done = await call(env, owner, { method: 'GET', url: `/v1/tontines/${tn.body.id}` });
    expect(done.body.status).toBe('finished');
    expect(done.body.rounds.every((r: { complete: boolean }) => r.complete)).toBe(true);
    // Zandu ne détient rien : aucune écriture comptable.
    expect(await trialBalance(env)).toBe(0);
    const outsider = await call(env, m.buyer, { method: 'GET', url: `/v1/tontines/${tn.body.id}` });
    expect(outsider.status).toBe(404);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addProduct,
  call,
  createTestEnv,
  homeDelivery,
  idemKey,
  openShop,
  setupMarketplace,
  sweep,
  type Marketplace,
  type Session,
  type TestEnv,
} from './helpers.js';

let env: TestEnv;
let m: Marketplace;
let depot: Session & { sellerId: string };
let gas: string;
const GAZ = '10000000-0000-4000-8000-000000000013';
const BOTTLE = [
  {
    name: 'Bouteille',
    choices: [
      { label: 'Échange', extra: 0 },
      { label: 'Consigne', extra: 15_000 },
    ],
  },
];

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
  depot = await openShop(env, m.admin, '06 444 33 22');
  gas = await addProduct(env, depot, {
    categoryId: GAZ,
    title: 'Gaz butane 12,5 kg',
    description: 'Recharge livrée ; le livreur reprend la bouteille vide.',
    price: 6_500,
    stock: 40,
    options: BOTTLE,
  });
});

const { mode: _mode, ...delivery } = homeDelivery;

describe('Gaz et eau', () => {
  it('abonnement : rappel à l’échéance, recommande en un geste, commission de 5 %', async () => {
    const create = (payload: Record<string, unknown>) =>
      call(env, m.buyer, { method: 'POST', url: '/v1/refills/subscriptions', payload });
    const base = {
      productId: gas,
      options: ['Échange'],
      quantity: 1,
      everyDays: 14,
      firstAt: new Date(env.clock.now().getTime() + 3_600_000).toISOString(),
      delivery,
    };
    expect((await create({ ...base, options: [] })).body.error.code).toBe('options_required');
    expect((await create({ ...base, productId: m.productId })).body.error.code).toBe(
      'not_a_refill',
    );
    const sub = await create(base);
    expect(sub.status, JSON.stringify(sub.body)).toBe(201);
    expect(sub.body).toMatchObject({ everyDays: 14, due: false, unitPrice: 6_500 });

    // Échéance atteinte : un seul rappel, même après plusieurs passes.
    env.clock.advanceHours(2);
    await sweep(env);
    await sweep(env);
    const { rows } = await env.pool.query(
      `SELECT count(*)::int AS n FROM outbox_events WHERE topic = 'refill.due'`,
    );
    expect(rows[0].n).toBe(1);
    const list = await call(env, m.buyer, { method: 'GET', url: '/v1/refills/subscriptions' });
    expect(list.body.items[0]).toMatchObject({ id: sub.body.id, due: true });

    const order = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/refills/subscriptions/${sub.body.id}/order`,
      headers: { 'idempotency-key': idemKey() },
    });
    expect(order.status, JSON.stringify(order.body)).toBe(201);
    expect(order.body.orders[0].items[0]).toMatchObject({ quantity: 1, unitPrice: 6_500 });
    const { rows: commission } = await env.pool.query(
      'SELECT commission_total::int AS c FROM orders WHERE checkout_id = $1',
      [order.body.id],
    );
    expect(commission[0].c).toBe(325);
    const after = await call(env, m.buyer, { method: 'GET', url: '/v1/refills/subscriptions' });
    expect(after.body.items[0].due).toBe(false);
    expect(Date.parse(after.body.items[0].nextAt) - env.clock.now().getTime()).toBe(
      14 * 86_400_000,
    );

    const stop = await call(env, m.buyer, {
      method: 'DELETE',
      url: `/v1/refills/subscriptions/${sub.body.id}`,
    });
    expect(stop.status).toBe(200);
    const none = await call(env, m.buyer, { method: 'GET', url: '/v1/refills/subscriptions' });
    expect(none.body.items).toHaveLength(0);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addProduct,
  approveAndNotify,
  call,
  createTestEnv,
  openShop,
  pay,
  setupMarketplace,
  sweep,
  ZONES,
  type Marketplace,
  type Session,
  type TestEnv,
} from './helpers.js';

let env: TestEnv;
let m: Marketplace;
let pressing: Session & { sellerId: string };
let shirt: string;
let suit: string;
const PRESSING = '10000000-0000-4000-8000-000000000015';

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
  pressing = await openShop(env, m.admin, '06 333 22 11');
  await call(env, pressing, {
    method: 'PATCH',
    url: '/v1/seller/shop',
    payload: { shopType: 'pressing' },
  });
  const piece = (title: string, price: number) =>
    addProduct(env, pressing, {
      categoryId: PRESSING,
      title,
      description: 'Lavé, repassé, rendu sur cintre.',
      price,
      stock: 1000,
    });
  shirt = await piece('Chemise', 700);
  suit = await piece('Costume deux pièces', 3_500);
});

/** Demain à 10 h, heure de Brazzaville. */
const tomorrowAt10 = () => {
  const d = new Date(env.clock.now().getTime() + 86_400_000);
  return `${d.toISOString().slice(0, 10)}T09:00:00.000Z`;
};

const order = (payload: Record<string, unknown>) =>
  call(env, m.buyer, {
    method: 'POST',
    url: '/v1/laundry/orders',
    payload: {
      sellerId: pressing.sellerId,
      zoneId: ZONES.tieTie,
      landmark: "Tié-Tié, derrière l'école Saint-Pierre",
      collectAt: tomorrowAt10(),
      ...payload,
    },
  });

describe('Pressing à domicile', () => {
  it('pièces, collecte, prêt, retour avec le code, pressing payé', async () => {
    const list = await call(env, null, { method: 'GET', url: '/v1/pressings?city=Pointe-Noire' });
    expect(list.body.items[0]).toMatchObject({ id: pressing.sellerId, priceFrom: 700 });

    expect((await order({ items: [{ productId: shirt, quantity: 2 }] })).body.error.code).toBe(
      'laundry_min_order',
    );
    expect(
      (
        await order({
          items: [{ productId: shirt, quantity: 5 }],
          collectAt: tomorrowAt10().replace('T09', 'T20'),
        })
      ).body.error.code,
    ).toBe('laundry_slot');
    const created = await order({
      items: [
        { productId: shirt, quantity: 5 },
        { productId: suit, quantity: 1 },
      ],
      note: 'Costume : pli au pantalon',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.total).toBe(7_000);
    const payment = await pay(env, m.buyer, created.body.checkoutId);
    await approveAndNotify(env, payment.body.id);
    await sweep(env);
    const code = env.notifier.lastTo(m.buyer.phone, 'laundry_code')!.variables.code!;
    const id = created.body.orderId;

    const ready = (step: string) =>
      call(env, pressing, { method: 'POST', url: `/v1/seller/laundry/${id}/${step}` });
    expect((await ready('ready')).body.error.code).toBe('not_collected');
    expect((await ready('collected')).status).toBe(200);
    const r = await ready('ready');
    expect(r.body.laundry.readyAt).toEqual(expect.any(String));
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'laundry_ready')).toBeTruthy();

    const seen = await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${id}` });
    expect(seen.body).toMatchObject({ kind: 'laundry', status: 'preparing' });
    expect(seen.body.laundry).toMatchObject({ pieces: 6, note: 'Costume : pli au pantalon' });

    const done = await call(env, pressing, {
      method: 'POST',
      url: `/v1/seller/orders/${id}/job-done`,
      payload: { code },
    });
    expect(done.body.status).toBe('delivered');
    await call(env, m.buyer, { method: 'POST', url: `/v1/orders/${id}/confirm-receipt` });
    await sweep(env);
    const after = await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${id}` });
    expect(after.body.status).toBe('completed');
  });

  it('linge pas collecté 24 h après le créneau : annulé et remboursé', async () => {
    const created = await order({ items: [{ productId: suit, quantity: 1 }] });
    const payment = await pay(env, m.buyer, created.body.checkoutId);
    await approveAndNotify(env, payment.body.id);
    await sweep(env);
    env.clock.advanceHours(48 + 25); // créneau (demain 10 h) + 24 h dépassées
    await sweep(env);
    const o = await call(env, m.buyer, {
      method: 'GET',
      url: `/v1/orders/${created.body.orderId}`,
    });
    expect(o.body.status).toBe('cancelled');
    expect(o.body.cancelReason).toContain('laundry_not_collected');
  });
});

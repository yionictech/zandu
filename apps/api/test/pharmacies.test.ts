import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addProduct,
  approveAndNotify,
  call,
  checkout,
  createTestEnv,
  openShop,
  pay,
  setupMarketplace,
  sweep,
  type Marketplace,
  type Session,
  type TestEnv,
} from './helpers.js';

let env: TestEnv;
let m: Marketplace;
let pharmacy: Session & { sellerId: string };
let paracetamol: string;
const SANTE = '10000000-0000-4000-8000-000000000011';

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
  pharmacy = await openShop(env, m.admin, '06 555 66 77');
  await call(env, pharmacy, {
    method: 'PATCH',
    url: '/v1/seller/shop',
    payload: { shopType: 'pharmacy' },
  });
  paracetamol = await addProduct(env, pharmacy, {
    categoryId: SANTE,
    title: 'Paracétamol 500 mg, boîte de 16',
    description: 'Douleurs et fièvre. Sans ordonnance. Lire la notice.',
    price: 1_500,
    stock: 50,
  });
});

const hoursFromNow = (h: number) =>
  new Date(env.clock.now().getTime() + h * 3_600_000).toISOString();

describe('Pharmacies de garde', () => {
  it('garde déclarée : en tête de liste, commande à accepter en 30 minutes', async () => {
    const declare = (startsAt: string, endsAt: string) =>
      call(env, pharmacy, {
        method: 'POST',
        url: '/v1/seller/pharmacy/duties',
        payload: { startsAt, endsAt, note: 'Garde de nuit' },
      });
    const duty = await declare(hoursFromNow(-1), hoursFromNow(11));
    expect(duty.status, JSON.stringify(duty.body)).toBe(201);
    expect((await declare(hoursFromNow(5), hoursFromNow(15))).body.error.code).toBe('duty_overlap');
    expect((await declare(hoursFromNow(24), hoursFromNow(24 * 9))).body.error.code).toBe(
      'duty_too_long',
    );
    await declare(hoursFromNow(48), hoursFromNow(60));
    const mine = await call(env, pharmacy, { method: 'GET', url: '/v1/seller/pharmacy/duties' });
    expect(mine.body.items).toHaveLength(2);

    const list = await call(env, null, { method: 'GET', url: '/v1/pharmacies?city=Pointe-Noire' });
    expect(list.body.items[0]).toMatchObject({
      id: pharmacy.sellerId,
      onDuty: true,
      openNow: true,
      productCount: 1,
      nextDutyAt: expect.any(String),
    });

    const c = await checkout(env, m.buyer, [{ productId: paracetamol, quantity: 2 }]);
    const payment = await pay(env, m.buyer, c.id);
    await approveAndNotify(env, payment.body.id);
    await sweep(env);
    const order = await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${c.orders[0].id}` });
    const deadline = Date.parse(order.body.sellerAcceptDeadline);
    expect(deadline - env.clock.now().getTime()).toBeLessThanOrEqual(30 * 60_000);

    // Fin de la garde : plus en tête, la garde se supprime.
    const del = await call(env, pharmacy, {
      method: 'DELETE',
      url: `/v1/seller/pharmacy/duties/${duty.body.id}`,
    });
    expect(del.status).toBe(204);
    const after = await call(env, null, { method: 'GET', url: '/v1/pharmacies' });
    expect(after.body.items[0].onDuty).toBe(false);
  });

  it('3 boîtes au plus par produit ; réservé aux pharmacies', async () => {
    await expect(checkout(env, m.buyer, [{ productId: paracetamol, quantity: 4 }])).rejects.toThrow(
      /pharmacy_quantity_limit/,
    );
    const shop = await call(env, m.seller, { method: 'GET', url: '/v1/seller/pharmacy/duties' });
    expect(shop.body.error.code).toBe('not_a_pharmacy');
  });
});

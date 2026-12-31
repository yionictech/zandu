import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addProduct,
  approveAndNotify,
  call,
  checkout,
  createTestEnv,
  homeDelivery,
  idemKey,
  openShop,
  pay,
  setupMarketplace,
  type Marketplace,
  type Session,
  type TestEnv,
} from './helpers.js';

let env: TestEnv;
let m: Marketplace;
let grossiste: Session & { sellerId: string };
let riz: string;

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
  grossiste = await openShop(env, m.admin, '06 777 12 34');
  const shop = await call(env, grossiste, {
    method: 'PATCH',
    url: '/v1/seller/shop',
    payload: { shopType: 'wholesale' },
  });
  expect(shop.status, JSON.stringify(shop.body)).toBe(200);
  riz = await addProduct(env, grossiste, {
    title: 'Riz parfumé, sac de 25 kg',
    price: 18_500,
    stock: 40,
    packSize: 25,
    minQuantity: 3,
  });
  // Un produit sans carton : vendu à l'unité, minimum 1 par défaut.
  await addProduct(env, grossiste, { title: 'Balance de comptoir 30 kg', price: 22_000 });
});

describe('Réassort chez les grossistes', () => {
  it('liste des grossistes, carton et minimum au catalogue, minimum vérifié au paiement', async () => {
    const list = await call(env, null, {
      method: 'GET',
      url: '/v1/wholesalers?city=Pointe-Noire',
    });
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({ id: grossiste.sellerId, productCount: 2, minPrice: 18_500 }),
    ]);
    // La boutique ordinaire du marché de test n'est pas un grossiste.
    expect(list.body.items.map((x: { id: string }) => x.id)).not.toContain(m.seller.sellerId);

    const catalog = await call(env, null, {
      method: 'GET',
      url: `/v1/products?sellerId=${grossiste.sellerId}&sort=price_asc`,
    });
    expect(catalog.body.items[0]).toMatchObject({ id: riz, packSize: 25, minQuantity: 3 });
    expect(catalog.body.items[1]).toMatchObject({ packSize: null, minQuantity: 1 });
    const detail = await call(env, null, { method: 'GET', url: `/v1/products/${riz}` });
    expect(detail.body).toMatchObject({ packSize: 25, minQuantity: 3 });

    const short = await call(env, m.buyer, {
      method: 'POST',
      url: '/v1/checkouts',
      headers: { 'idempotency-key': idemKey() },
      payload: { items: [{ productId: riz, quantity: 2 }], delivery: homeDelivery },
    });
    expect(short.status).toBe(422);
    expect(short.body.error).toMatchObject({
      code: 'below_minimum',
      details: { productId: riz, minQuantity: 3 },
    });

    // Livraison groupée : un seul frais pour 4 sacs.
    const c = await checkout(env, m.buyer, [{ productId: riz, quantity: 4 }]);
    expect(c.orders).toHaveLength(1);
    const payment = await pay(env, m.buyer, c.id);
    await approveAndNotify(env, payment.body.id);
    const order = await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${c.orders[0].id}` });
    expect(order.body.status).toBe('paid');
    expect(order.body.itemsSubtotal).toBe(4 * 18_500);
    expect(order.body.total - order.body.itemsSubtotal).toBe(order.body.deliveryFee);
  });

  it('le grossiste règle le carton et le minimum, ou les retire', async () => {
    const patched = await call(env, grossiste, {
      method: 'PATCH',
      url: `/v1/seller/products/${riz}`,
      payload: { packSize: 50, minQuantity: 2 },
    });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    let mine = await call(env, grossiste, { method: 'GET', url: `/v1/seller/products/${riz}` });
    expect(mine.body).toMatchObject({ packSize: 50, minQuantity: 2 });

    await call(env, grossiste, {
      method: 'PATCH',
      url: `/v1/seller/products/${riz}`,
      payload: { packSize: null },
    });
    mine = await call(env, grossiste, { method: 'GET', url: `/v1/seller/products/${riz}` });
    expect(mine.body).toMatchObject({ packSize: null, minQuantity: 2 });

    const bad = await call(env, grossiste, {
      method: 'PATCH',
      url: `/v1/seller/products/${riz}`,
      payload: { minQuantity: 0, packSize: 1 },
    });
    expect(bad.status).toBe(400);
  });
});

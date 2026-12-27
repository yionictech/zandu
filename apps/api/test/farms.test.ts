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
  type Marketplace,
  type Session,
  type TestEnv,
} from './helpers.js';

let env: TestEnv;
let m: Marketplace;
let farm: Session & { sellerId: string };
const FERME = '10000000-0000-4000-8000-000000000021';

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
  farm = await openShop(env, m.admin, '06 555 77 88');
});

const day = (offset: number) =>
  new Date(env.clock.now().getTime() + offset * 86_400_000).toISOString().slice(0, 10);

describe('Vente directe agricole', () => {
  it('fiche du producteur, récolte au kg, achat par le panier ordinaire', async () => {
    // Pas encore producteur : fiche refusée.
    expect((await call(env, farm, { method: 'GET', url: '/v1/seller/farm' })).body.error.code).toBe(
      'not_a_farm',
    );
    await call(env, farm, {
      method: 'PATCH',
      url: '/v1/seller/shop',
      payload: { shopType: 'farm' },
    });
    expect((await call(env, farm, { method: 'GET', url: '/v1/seller/farm' })).body).toEqual({
      profile: null,
    });
    const bad = await call(env, farm, {
      method: 'PUT',
      url: '/v1/seller/farm',
      payload: { village: 'Loudima', crops: ['cacao'] },
    });
    expect(bad.body.error.code).toBe('bad_crops');
    const saved = await call(env, farm, {
      method: 'PUT',
      url: '/v1/seller/farm',
      payload: {
        village: 'Loudima',
        department: 'Bouenza',
        crops: ['manioc', 'banane', 'manioc'],
        market: 'Marché Total',
        marketDays: [6, 3],
        about: 'Coopérative de six familles.',
      },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.profile).toMatchObject({ crops: ['manioc', 'banane'], marketDays: [3, 6] });

    // Date de récolte vérifiée, unité de vente gardée.
    const future = await call(env, farm, {
      method: 'POST',
      url: '/v1/seller/products',
      payload: {
        categoryId: FERME,
        title: 'Manioc frais',
        price: 600,
        stock: 200,
        unit: 'kg',
        harvestedAt: day(3),
      },
    });
    expect(future.body.error.code).toBe('bad_harvest_date');
    const manioc = await addProduct(env, farm, {
      categoryId: FERME,
      title: 'Manioc frais',
      description: 'Racines arrachées le matin.',
      price: 600,
      stock: 200,
      unit: 'kg',
      harvestedAt: day(-1),
    });

    const list = await call(env, null, { method: 'GET', url: '/v1/farms?crop=manioc' });
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({
      id: farm.sellerId,
      village: 'Loudima',
      productCount: 1,
      minPrice: 600,
    });
    expect(
      (await call(env, null, { method: 'GET', url: '/v1/farms?crop=miel' })).body.items,
    ).toEqual([]);
    const one = await call(env, null, { method: 'GET', url: `/v1/farms/${farm.sellerId}` });
    expect(one.body.products[0]).toMatchObject({ id: manioc, unit: 'kg', harvestedAt: day(-1) });
    const detail = await call(env, null, { method: 'GET', url: `/v1/products/${manioc}` });
    expect(detail.body).toMatchObject({
      unit: 'kg',
      farm: { village: 'Loudima', market: 'Marché Total', marketDays: [3, 6] },
    });

    // Achat : 5 kg par le panier, paiement bloqué comme pour tout produit.
    const c = await checkout(env, m.buyer, [{ productId: manioc, quantity: 5 }]);
    const payment = await pay(env, m.buyer, c.id);
    await approveAndNotify(env, payment.body.id);
    const order = await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${c.orders[0].id}` });
    expect(order.body).toMatchObject({ status: 'paid', kind: 'shop' });
    expect(order.body.items[0]).toMatchObject({ quantity: 5, unitPrice: 600 });

    // Retirer l'unité et la date.
    await call(env, farm, {
      method: 'PATCH',
      url: `/v1/seller/products/${manioc}`,
      payload: { unit: null, harvestedAt: null },
    });
    const mine = await call(env, farm, { method: 'GET', url: `/v1/seller/products/${manioc}` });
    expect(mine.body).toMatchObject({ unit: null, harvestedAt: null });
  });
});

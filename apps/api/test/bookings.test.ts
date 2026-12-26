import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addProduct,
  approveAndNotify,
  balance,
  call,
  checkout,
  createTestEnv,
  openShop,
  pay,
  setupMarketplace,
  sweep,
  trialBalance,
  ZONES,
  type Marketplace,
  type Session,
  type TestEnv,
} from './helpers.js';

let env: TestEnv;
let m: Marketplace;
let artisan: Session & { sellerId: string };
let prestationId: string;
const SERVICES = '10000000-0000-4000-8000-000000000009';

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
  artisan = await openShop(env, m.admin, '06 333 44 55');
  await call(env, artisan, {
    method: 'PATCH',
    url: '/v1/seller/shop',
    payload: { shopType: 'artisan' },
  });
  prestationId = await addProduct(env, artisan, {
    categoryId: SERVICES,
    title: 'Réparation de fuite (plomberie)',
    description: 'Déplacement et main-d’œuvre, pièces en plus',
    price: 10_000,
    stock: 99,
  });
});

const tomorrow = () => new Date(env.clock.now().getTime() + 24 * 3600_000).toISOString();
const request = () =>
  call(env, m.buyer, {
    method: 'POST',
    url: '/v1/bookings',
    payload: {
      productId: prestationId,
      description: 'Fuite sous l’évier de la cuisine',
      zoneId: ZONES.tieTie,
      landmark: "Tié-Tié, derrière l'école Saint-Pierre",
      wantedAt: tomorrow(),
    },
  });

describe('Artisans à domicile', () => {
  it('devis, paiement, travail terminé avec le code du client, artisan payé', async () => {
    const list = await call(env, null, { method: 'GET', url: '/v1/artisans?city=Pointe-Noire' });
    expect(list.body.items[0]).toMatchObject({ id: artisan.sellerId });
    const detail = await call(env, null, { method: 'GET', url: `/v1/products/${prestationId}` });
    expect(detail.body.isService).toBe(true);

    const asked = await request();
    expect(asked.status).toBe(201);
    expect(asked.body.status).toBe('requested');
    await sweep(env);
    expect(env.notifier.lastTo(artisan.phone, 'booking_requested')).toBeTruthy();

    // Pas d'acceptation sans devis ; l'artisan répond par un prix et un créneau.
    expect(
      (await call(env, m.buyer, { method: 'POST', url: `/v1/bookings/${asked.body.id}/accept` }))
        .body.error.code,
    ).toBe('no_quote');
    const inbox = await call(env, artisan, { method: 'GET', url: '/v1/seller/bookings' });
    expect(inbox.body.items[0]).toMatchObject({ clientName: expect.any(String), zone: 'Tié-Tié' });
    const quoted = await call(env, artisan, {
      method: 'POST',
      url: `/v1/seller/bookings/${asked.body.id}/quote`,
      payload: { amount: 15_000, slotAt: tomorrow(), note: 'Joint et siphon à changer' },
    });
    expect(quoted.body).toMatchObject({ status: 'quoted', quoteAmount: 15_000 });
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'booking_quoted')).toBeTruthy();

    const accepted = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/bookings/${asked.body.id}/accept`,
    });
    expect(accepted.body, JSON.stringify(accepted.body)).toMatchObject({ total: 15_000 });
    const payment = await pay(env, m.buyer, accepted.body.checkoutId);
    await approveAndNotify(env, payment.body.id);
    await sweep(env);
    const code = env.notifier.lastTo(m.buyer.phone, 'booking_code')!.variables.code!;
    const order = await call(env, m.buyer, {
      method: 'GET',
      url: `/v1/orders/${accepted.body.orderId}`,
    });
    expect(order.body).toMatchObject({ kind: 'booking', status: 'preparing' });
    expect(order.body.booking.description).toMatch(/Fuite/);
    // Pas un colis : ni dans la file du support, ni dans les courses des livreurs.
    const queue = await call(env, m.admin, { method: 'GET', url: '/v1/support/deliveries' });
    expect(queue.body.items).toHaveLength(0);

    expect(
      (
        await call(env, artisan, {
          method: 'POST',
          url: `/v1/seller/orders/${accepted.body.orderId}/job-done`,
          payload: { code: code === '000000' ? '111111' : '000000' },
        })
      ).body.error.code,
    ).toBe('invalid_handover_code');
    const done = await call(env, artisan, {
      method: 'POST',
      url: `/v1/seller/orders/${accepted.body.orderId}/job-done`,
      payload: { code },
    });
    expect(done.body.status).toBe('delivered');
    await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/orders/${accepted.body.orderId}/confirm-receipt`,
    });
    await sweep(env);
    const { rows } = await env.pool.query<{ c: number }>(
      'SELECT commission_total::int AS c FROM orders WHERE id = $1',
      [accepted.body.orderId],
    );
    expect(await balance(env, 'revenue:commission')).toBe(rows[0]!.c);
    const payout = await env.pool.query<{ amount: number }>(
      'SELECT amount::int FROM payouts WHERE order_id = $1',
      [accepted.body.orderId],
    );
    expect(payout.rows[0]!.amount).toBe(15_000 - rows[0]!.c);
    expect(await balance(env, 'liability:escrow')).toBe(0);
    expect(await trialBalance(env)).toBe(0);
  });

  it('refus de l’artisan, annulation du client, date passée refusée', async () => {
    const asked = await request();
    const declined = await call(env, artisan, {
      method: 'POST',
      url: `/v1/seller/bookings/${asked.body.id}/decline`,
      payload: { reason: 'Pas disponible cette semaine' },
    });
    expect(declined.body.status).toBe('declined');
    const mine = await call(env, m.buyer, { method: 'GET', url: '/v1/bookings' });
    expect(mine.body.items[0]).toMatchObject({
      status: 'declined',
      declineReason: expect.any(String),
    });

    const other = await request();
    expect(
      (await call(env, m.buyer, { method: 'POST', url: `/v1/bookings/${other.body.id}/cancel` }))
        .body.status,
    ).toBe('cancelled');

    // Pas d'achat direct par le panier : une prestation passe par un devis.
    await expect(
      checkout(env, m.buyer, [{ productId: prestationId, quantity: 1 }]),
    ).rejects.toThrow(/quote_required/);

    const past = await call(env, m.buyer, {
      method: 'POST',
      url: '/v1/bookings',
      payload: {
        productId: prestationId,
        description: 'Fuite',
        zoneId: ZONES.tieTie,
        landmark: 'Quelque part au marché',
        wantedAt: new Date(env.clock.now().getTime() - 5 * 3600_000).toISOString(),
      },
    });
    expect(past.body.error.code).toBe('date_in_past');
  });
});

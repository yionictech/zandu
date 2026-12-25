import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  approveAndNotify,
  balance,
  call,
  COURIER_PARTNER,
  createTestEnv,
  idemKey,
  pay,
  setupMarketplace,
  sweep,
  trialBalance,
  uploadFile,
  ZONES,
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

const errandBody = {
  market: { zoneId: ZONES.lumumba, name: 'Grand marché de Pointe-Noire' },
  lines: ['2 kg de tomates', '1 régime de bananes plantain', '1 bouteille d’huile 1 L'],
  budget: 15_000,
  note: 'Tomates bien mûres',
  delivery: { zoneId: ZONES.tieTie, landmark: "Tié-Tié, derrière l'école Saint-Pierre" },
};

async function paidErrand() {
  const created = await call(env, m.buyer, {
    method: 'POST',
    url: '/v1/errands',
    headers: { 'idempotency-key': idemKey() },
    payload: errandBody,
  });
  expect(created.status).toBe(201);
  const payment = await pay(env, m.buyer, created.body.checkoutId);
  await approveAndNotify(env, payment.body.id);
  await sweep(env);
  return created.body as { orderId: string; total: number };
}

describe('Courses au marché', () => {
  it('budget payé, ticket saisi, reste remboursé, livreur remboursé de ses achats', async () => {
    const quote = await call(env, m.buyer, {
      method: 'GET',
      url: `/v1/errands/quote?marketZoneId=${ZONES.lumumba}&toZoneId=${ZONES.tieTie}&budget=15000`,
    });
    expect(quote.body.total).toBe(15_000 + quote.body.fee);

    const { orderId, total } = await paidErrand();
    expect(total).toBe(quote.body.total);
    const code = env.notifier.lastTo(m.buyer.phone, 'buyer_handover_code')!.variables.code!;

    const offers = await call(env, m.rider, { method: 'GET', url: '/v1/rider/offers' });
    expect(offers.body.items[0]).toMatchObject({
      orderId,
      kind: 'errand',
      errand: { lines: 3, budget: 15_000, market: 'Grand marché de Pointe-Noire' },
    });
    const mission = await call(env, m.rider, {
      method: 'POST',
      url: `/v1/rider/offers/${orderId}/accept`,
    });
    expect(mission.body.errand.lines).toHaveLength(3);

    // Pas de départ avant les achats ; pas plus que le budget.
    expect(
      (await call(env, m.rider, { method: 'POST', url: `/v1/rider/deliveries/${orderId}/pickup` }))
        .body.error.code,
    ).toBe('pickup_not_confirmed');
    const receipt = await uploadFile(env, m.rider, 'errand_receipt');
    expect(
      (
        await call(env, m.rider, {
          method: 'POST',
          url: `/v1/rider/deliveries/${orderId}/purchase`,
          payload: { spent: 16_000, uploadId: receipt },
        })
      ).body.error.code,
    ).toBe('over_budget');
    const bought = await call(env, m.rider, {
      method: 'POST',
      url: `/v1/rider/deliveries/${orderId}/purchase`,
      payload: { spent: 12_350, uploadId: receipt },
    });
    expect(bought.body).toEqual({ orderId, spent: 12_350, unused: 2_650 });
    const refund = await env.pool.query<{ amount: number }>(
      `SELECT amount::int FROM refunds WHERE order_id = $1`,
      [orderId],
    );
    expect(refund.rows).toEqual([{ amount: 2_650 }]);
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'errand_purchased')).toBeTruthy();
    const ticket = await call(env, m.buyer, {
      method: 'GET',
      url: `/v1/errands/${orderId}/receipt`,
    });
    expect(ticket.body.url).toMatch(/receipts\//);

    await call(env, m.rider, { method: 'POST', url: `/v1/rider/deliveries/${orderId}/pickup` });
    await call(env, m.rider, {
      method: 'POST',
      url: `/v1/rider/deliveries/${orderId}/handover`,
      payload: { code },
    });
    await call(env, m.buyer, { method: 'POST', url: `/v1/orders/${orderId}/confirm-receipt` });
    await sweep(env);

    const { rows } = await env.pool.query<{ fee: number; share: number }>(
      'SELECT delivery_fee::int AS fee, courier_share::int AS share FROM orders WHERE id = $1',
      [orderId],
    );
    // Le partenaire de livraison récupère les achats avancés et la part de la course.
    expect(await balance(env, `liability:courier_payable:${COURIER_PARTNER}`)).toBe(
      12_350 + rows[0]!.share,
    );
    expect(await balance(env, 'revenue:delivery_margin')).toBe(rows[0]!.fee - rows[0]!.share);
    expect(await balance(env, 'liability:escrow')).toBe(0);
    expect((await env.pool.query('SELECT 1 FROM payouts')).rowCount).toBe(0);
    expect(await trialBalance(env)).toBe(0);
    const mine = await call(env, m.buyer, { method: 'GET', url: '/v1/errands' });
    expect(mine.body.items[0]).toMatchObject({
      kind: 'errand',
      status: 'completed',
      refundedAmount: 2_650,
      errand: { spent: 12_350, hasReceipt: true },
    });
  });

  it('annulée avant les achats : tout est remboursé ; budget hors bornes refusé', async () => {
    const { orderId, total } = await paidErrand();
    const cancelled = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/errands/${orderId}/cancel`,
    });
    expect(cancelled.body.status).toBe('cancelled');
    const refund = await env.pool.query<{ amount: number }>(
      'SELECT amount::int FROM refunds WHERE order_id = $1',
      [orderId],
    );
    expect(refund.rows).toEqual([{ amount: total }]);
    const tooBig = await call(env, m.buyer, {
      method: 'POST',
      url: '/v1/errands',
      headers: { 'idempotency-key': idemKey() },
      payload: { ...errandBody, budget: 500_000 },
    });
    expect(tooBig.body.error.code).toBe('invalid_budget');
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  approveAndNotify,
  balance,
  call,
  createTestEnv,
  idemKey,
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

async function buy(payload: object) {
  const created = await call(env, m.buyer, {
    method: 'POST',
    url: '/v1/services',
    headers: { 'idempotency-key': idemKey() },
    payload,
  });
  if (created.status !== 201) throw new Error(JSON.stringify(created.body));
  const payment = await pay(env, m.buyer, created.body.checkoutId);
  await approveAndNotify(env, payment.body.id);
  await sweep(env); // le fournisseur exécute, puis les messages partent
  const order = await call(env, m.buyer, {
    method: 'GET',
    url: `/v1/orders/${created.body.orderId}`,
  });
  return { status: created.status, body: created.body, order: order.body as any };
}

describe('Recharges et factures', () => {
  it('crédit envoyé aussitôt ; le fournisseur et Zandu payés, rien en séquestre', async () => {
    const catalog = await call(env, null, { method: 'GET', url: '/v1/services/catalog' });
    expect(catalog.body.airtimeAmounts).toContain(1_000);
    expect(catalog.body.billers.map((b: { id: string }) => b.id)).toContain('e2c-prepaid');

    const r = await buy({
      type: 'airtime',
      operator: 'airtel',
      phone: '05 512 12 12',
      amount: 5_000,
    });
    expect(r.body.total).toBe(5_000);
    expect(r.order).toMatchObject({
      kind: 'service',
      status: 'completed',
      service: {
        type: 'airtime',
        phone: '+242055121212',
        providerRef: expect.stringMatching(/^SIM-/),
      },
    });
    expect(await balance(env, 'liability:supplier_payable:digital')).toBe(4_850);
    expect(await balance(env, 'revenue:commission')).toBe(150);
    expect(await balance(env, 'liability:escrow')).toBe(0);
    expect(await env.pool.query('SELECT 1 FROM deliveries')).toMatchObject({ rowCount: 0 });
    expect(await trialBalance(env)).toBe(0);
    expect(env.notifier.lastTo(m.buyer.phone, 'service_done')).toBeTruthy();
  });

  it('électricité prépayée : code du compteur ; eau : montant dû du facturier', async () => {
    const lookup = await call(env, m.buyer, {
      method: 'GET',
      url: '/v1/services/bills/lookup?billerId=lcde&reference=ab12345',
    });
    expect(lookup.body).toMatchObject({ reference: 'AB12345', amountDue: 8_450 });

    const water = await buy({ type: 'bill', billerId: 'lcde', reference: 'AB12345' });
    expect(water.body.total).toBe(8_450 + 150);
    expect(water.order.status).toBe('completed');

    const power = await buy({
      type: 'bill',
      billerId: 'e2c-prepaid',
      reference: '123 4567 8901',
      amount: 10_000,
    });
    expect(power.order.service.token).toMatch(/^\d{4}(-\d{4}){4}$/);
    const sms = env.notifier.lastTo(m.buyer.phone, 'service_done');
    expect(sms?.variables.token).toBe(power.order.service.token);

    const noAmount = await call(env, m.buyer, {
      method: 'POST',
      url: '/v1/services',
      headers: { 'idempotency-key': idemKey() },
      payload: { type: 'bill', billerId: 'e2c-prepaid', reference: '12345678901' },
    });
    expect(noAmount.body.error.code).toBe('amount_required');
  });

  it('refus du fournisseur : commande annulée et remboursée ; saisies invalides refusées', async () => {
    const r = await buy({ type: 'data', phone: '06 612 34 99', bundleId: 'mtn-3go-30j' });
    expect(r.order).toMatchObject({
      status: 'cancelled',
      service: { failure: expect.any(String) },
    });
    const refund = await env.pool.query<{ amount: number }>(
      'SELECT amount::int FROM refunds WHERE order_id = $1',
      [r.body.orderId],
    );
    expect(refund.rows).toEqual([{ amount: 3_000 }]);
    expect(env.notifier.lastTo(m.buyer.phone, 'service_failed')).toBeTruthy();

    const bad = await call(env, m.buyer, {
      method: 'POST',
      url: '/v1/services',
      headers: { 'idempotency-key': idemKey() },
      payload: { type: 'airtime', operator: 'mtn', phone: '06 612 34 98', amount: 50 },
    });
    expect(bad.body.error.code).toBe('invalid_service');
    const unknown = await call(env, m.buyer, {
      method: 'GET',
      url: '/v1/services/bills/lookup?billerId=lcde&reference=AB12000',
    });
    expect(unknown.body.error.code).toBe('reference_unknown');
  });
});

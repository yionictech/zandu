import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  approveAndNotify,
  balance,
  call,
  createTestEnv,
  openShop,
  pay,
  setupMarketplace,
  sweep,
  trialBalance,
  type Marketplace,
  type Session,
  type TestEnv,
} from './helpers.js';

let env: TestEnv;
let m: Marketplace;
let organizer: Session & { sellerId: string };

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
  organizer = await openShop(env, m.admin, '06 555 66 77');
  await call(env, organizer, {
    method: 'PATCH',
    url: '/v1/seller/shop',
    payload: { shopType: 'events' },
  });
});

/** Concert dans trois jours, deux catégories. */
async function publish(quotaVip = 2) {
  const startsAt = new Date(env.clock.now().getTime() + 3 * 86_400_000);
  const res = await call(env, organizer, {
    method: 'POST',
    url: '/v1/seller/events',
    payload: {
      title: 'Nuit de la rumba',
      description: 'Orchestres de Pointe-Noire et de Brazzaville.',
      category: 'concert',
      city: 'Pointe-Noire',
      venue: 'Esplanade de la Côte sauvage',
      startsAt: startsAt.toISOString(),
      tiers: [
        { name: 'Standard', price: 5_000, quota: 100 },
        { name: 'VIP', price: 20_000, quota: quotaVip },
      ],
    },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { event: res.body, startsAt };
}

const order = (eventId: string, items: Array<{ tierId: string; quantity: number }>) =>
  call(env, m.buyer, { method: 'POST', url: `/v1/events/${eventId}/orders`, payload: { items } });

async function buy(eventId: string, items: Array<{ tierId: string; quantity: number }>) {
  const res = await order(eventId, items);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const payment = await pay(env, m.buyer, res.body.checkoutId);
  await approveAndNotify(env, payment.body.id);
  await sweep(env);
  return res.body as { orderId: string; total: number };
}

describe('Billetterie d’événements', () => {
  it('agenda, achat, QR codes, contrôle à l’entrée, événement tenu, organisateur payé', async () => {
    const { event, startsAt } = await publish();
    const list = await call(env, null, { method: 'GET', url: '/v1/events?city=Pointe-Noire' });
    expect(list.body.items[0]).toMatchObject({ id: event.id, priceFrom: 5_000, soldOut: false });
    const [standard, vip] = event.tiers;

    const bought = await buy(event.id, [
      { tierId: standard.id, quantity: 2 },
      { tierId: vip.id, quantity: 1 },
    ]);
    expect(bought.total).toBe(30_000);
    const view = await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${bought.orderId}` });
    expect(view.body).toMatchObject({ kind: 'event', status: 'preparing' });
    expect(view.body.event).toMatchObject({ title: 'Nuit de la rumba', venue: expect.any(String) });
    const tickets = await call(env, m.buyer, {
      method: 'GET',
      url: `/v1/events/orders/${bought.orderId}/tickets`,
    });
    expect(tickets.body.items).toHaveLength(3);
    const [t1, t2] = tickets.body.items as Array<{ code: string; qr: string }>;
    expect(t1!.qr).toBe(`ZANDU-BILLET:${event.id}:${t1!.code}`);
    // Codes de secours par SMS ; l'organisateur est prévenu ; pas de livreur.
    expect(env.notifier.lastTo(m.buyer.phone, 'event_paid')!.variables.codes).toContain(t1!.code);
    expect(env.notifier.lastTo(organizer.phone, 'event_sold')).toBeTruthy();
    const queue = await call(env, m.admin, { method: 'GET', url: '/v1/support/deliveries' });
    expect(queue.body.items).toHaveLength(0);
    const after = await call(env, null, { method: 'GET', url: `/v1/events/${event.id}` });
    expect(after.body.tiers[1]).toMatchObject({ name: 'VIP', left: 1 });

    // Contrôle : fermé trop tôt ; puis QR code lu, code saisi, doublon et autre événement refusés.
    const check = (code: string) =>
      call(env, organizer, {
        method: 'POST',
        url: `/v1/seller/events/${event.id}/check-in`,
        payload: { code },
      });
    expect((await check(t1!.qr)).body.error.code).toBe('check_in_closed');
    env.clock.set(new Date(startsAt.getTime() - 3_600_000));
    expect((await check(t1!.qr)).body).toMatchObject({ valid: true, tier: expect.any(String) });
    expect((await check(t1!.qr)).body.error.code).toBe('already_checked_in');
    expect((await check(t2!.code.toLowerCase())).body.valid).toBe(true);
    expect(
      (await check(`ZANDU-BILLET:00000000-0000-4000-8000-000000000000:${t2!.code}`)).body.error
        .code,
    ).toBe('ticket_not_found');
    const stats = await call(env, organizer, {
      method: 'GET',
      url: `/v1/seller/events/${event.id}`,
    });
    expect(stats.body).toMatchObject({ sold: 3, checkedIn: 2 });

    // Trop tard pour annuler ; 6 h après le début, billets remis ; 48 h après, organisateur payé.
    expect(
      (
        await call(env, m.buyer, {
          method: 'POST',
          url: `/v1/events/orders/${bought.orderId}/cancel`,
        })
      ).body.error.code,
    ).toBe('too_late_to_cancel');
    env.clock.set(new Date(startsAt.getTime() + 7 * 3_600_000));
    await sweep(env);
    expect(
      (await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${bought.orderId}` })).body
        .status,
    ).toBe('delivered');
    env.clock.advanceHours(49);
    await sweep(env);
    const { rows } = await env.pool.query<{ c: number; s: string }>(
      'SELECT commission_total::int AS c, status::text AS s FROM orders WHERE id = $1',
      [bought.orderId],
    );
    expect(rows[0]!.s).toBe('completed');
    expect(await balance(env, 'revenue:commission')).toBe(rows[0]!.c);
    expect(await balance(env, 'liability:escrow')).toBe(0);
    expect(await trialBalance(env)).toBe(0);
  });

  it('quota, annulation remboursée, événement annulé par l’organisateur', async () => {
    const { event } = await publish(2);
    const vip = event.tiers[1];
    const held = await order(event.id, [{ tierId: vip.id, quantity: 2 }]);
    expect(held.status).toBe(201);
    // Deux billets VIP tenus (en attente de paiement) : plus rien.
    expect((await order(event.id, [{ tierId: vip.id, quantity: 1 }])).body.error).toMatchObject({
      code: 'sold_out',
    });

    const standard = event.tiers[0];
    const mine = await buy(event.id, [{ tierId: standard.id, quantity: 1 }]);
    const cancelled = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/events/orders/${mine.orderId}/cancel`,
    });
    expect(cancelled.body.status).toBe('cancelled');
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'event_cancelled')!.variables.refund).toMatch(/5/);

    const again = await buy(event.id, [{ tierId: standard.id, quantity: 2 }]);
    const off = await call(env, organizer, {
      method: 'POST',
      url: `/v1/seller/events/${event.id}/cancel`,
      payload: { reason: 'Intempéries' },
    });
    expect(off.body).toMatchObject({ status: 'cancelled', refundedOrders: 1 });
    expect(
      (await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${again.orderId}` })).body.status,
    ).toBe('cancelled');
    await sweep(env);
    expect(await trialBalance(env)).toBe(0);

    // Une boutique ordinaire ne publie pas d'événements.
    const shop = await call(env, m.seller, { method: 'GET', url: '/v1/seller/events' });
    expect(shop.body.error.code).toBe('not_an_organizer');
  });
});

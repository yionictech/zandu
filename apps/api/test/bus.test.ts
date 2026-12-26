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
let company: Session & { sellerId: string };

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
  company = await openShop(env, m.admin, '06 444 55 66');
  await call(env, company, {
    method: 'PATCH',
    url: '/v1/seller/shop',
    payload: { shopType: 'bus' },
  });
});

/** Départ demain à 8 h (heure de Brazzaville), 10 places. */
async function publishTrip(seats = 10) {
  const day = new Date(env.clock.now().getTime() + 24 * 3600_000).toISOString().slice(0, 10);
  const res = await call(env, company, {
    method: 'POST',
    url: '/v1/seller/bus/trips',
    payload: {
      fromCity: 'Pointe-Noire',
      toCity: 'Brazzaville',
      departsAt: `${day}T07:00:00.000Z`,
      durationMinutes: 600,
      fare: 12_000,
      seats,
      busLabel: 'Car climatisé',
      departurePoint: 'Gare routière du Grand Marché',
    },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { trip: res.body, day };
}

const book = (tripId: string, passengers: Array<{ name: string; phone: string }>) =>
  call(env, m.buyer, { method: 'POST', url: '/v1/bus/bookings', payload: { tripId, passengers } });

async function buy(tripId: string, passengers: Array<{ name: string; phone: string }>) {
  const booked = await book(tripId, passengers);
  expect(booked.status, JSON.stringify(booked.body)).toBe(201);
  const payment = await pay(env, m.buyer, booked.body.checkoutId);
  await approveAndNotify(env, payment.body.id);
  await sweep(env);
  return booked.body as { orderId: string; seats: number[]; total: number };
}

describe('Billets de bus', () => {
  it('recherche, achat de deux places, codes par SMS, embarquement, départ, compagnie payée', async () => {
    const { trip, day } = await publishTrip();
    const search = await call(env, null, {
      method: 'GET',
      url: `/v1/bus/trips?from=Pointe-Noire&to=Brazzaville&date=${day}`,
    });
    expect(search.body.items[0]).toMatchObject({ id: trip.id, seatsLeft: 10, fare: 12_000 });

    const order = await buy(trip.id, [
      { name: 'Mireille Bouanga', phone: '06 111 22 33' },
      { name: 'Junior Bouanga', phone: '05 222 33 44' },
    ]);
    expect(order).toMatchObject({ seats: [1, 2], total: 24_000 });
    const view = await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${order.orderId}` });
    expect(view.body).toMatchObject({ kind: 'ticket', status: 'preparing' });
    expect(view.body.ticket).toMatchObject({
      fromCity: 'Pointe-Noire',
      company: expect.any(String),
    });
    // Chaque passager reçoit son code ; la compagnie est prévenue ; pas de livreur.
    const code1 = env.notifier.lastTo('+242061112233', 'ticket_code')!.variables.code!;
    const code2 = env.notifier.lastTo('+242052223344', 'ticket_code')!.variables.code!;
    expect(code1).toMatch(/^[A-Z0-9]{6}$/);
    const mine = await call(env, m.buyer, {
      method: 'GET',
      url: `/v1/bus/orders/${order.orderId}/tickets`,
    });
    expect(mine.body.items.map((x: { code: string }) => x.code)).toEqual([code1, code2]);
    expect(env.notifier.lastTo(company.phone, 'ticket_sold')).toBeTruthy();
    const queue = await call(env, m.admin, { method: 'GET', url: '/v1/support/deliveries' });
    expect(queue.body.items).toHaveLength(0);

    const after = await call(env, null, { method: 'GET', url: `/v1/bus/trips/${trip.id}` });
    expect(after.body.seatsLeft).toBe(8);

    // Embarquement au code ; un code déjà utilisé ou inconnu est refusé.
    const board = (code: string) =>
      call(env, company, {
        method: 'POST',
        url: `/v1/seller/bus/trips/${trip.id}/board`,
        payload: { code },
      });
    expect((await board(code1.toLowerCase())).body).toMatchObject({ seat: 1, boarded: true });
    expect((await board(code1)).body.error.code).toBe('already_boarded');
    expect((await board('ZZZZZZ')).body.error.code).toBe('ticket_not_found');
    const list = await call(env, company, {
      method: 'GET',
      url: `/v1/seller/bus/trips/${trip.id}/passengers`,
    });
    expect(list.body.items).toHaveLength(2);
    expect(list.body.items[0]).toMatchObject({ seat: 1, boardedAt: expect.any(String) });
    expect(JSON.stringify(list.body)).not.toContain(code2);

    // Trop tard pour annuler ; le car part, 48 h passent, la compagnie est payée.
    env.clock.set(new Date(`${day}T06:00:00.000Z`));
    expect(
      (await call(env, m.buyer, { method: 'POST', url: `/v1/bus/orders/${order.orderId}/cancel` }))
        .body.error.code,
    ).toBe('too_late_to_cancel');
    env.clock.set(new Date(`${day}T07:45:00.000Z`));
    await sweep(env);
    expect(
      (await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${order.orderId}` })).body.status,
    ).toBe('delivered');
    env.clock.advanceHours(49);
    await sweep(env);
    const { rows } = await env.pool.query<{ c: number; s: string }>(
      'SELECT commission_total::int AS c, status::text AS s FROM orders WHERE id = $1',
      [order.orderId],
    );
    expect(rows[0]!.s).toBe('completed');
    expect(await balance(env, 'revenue:commission')).toBe(rows[0]!.c);
    expect(await balance(env, 'liability:escrow')).toBe(0);
    expect(await trialBalance(env)).toBe(0);
  });

  it('places limitées, annulation remboursée, départ annulé par la compagnie', async () => {
    const { trip } = await publishTrip(8);
    const full = await book(
      trip.id,
      Array.from({ length: 5 }, (_, i) => ({
        name: `Passager ${i + 1}`,
        phone: `06 100 00 0${i}`,
      })),
    );
    expect(full.status).toBe(201);
    // 5 places tenues (en attente de paiement) : il n'en reste que 3.
    const tooMany = await book(
      trip.id,
      Array.from({ length: 4 }, (_, i) => ({ name: `Autre ${i + 1}`, phone: `05 100 00 0${i}` })),
    );
    expect(tooMany.body.error).toMatchObject({ code: 'not_enough_seats' });

    const mine = await buy(trip.id, [{ name: 'Mireille Bouanga', phone: '06 111 22 33' }]);
    expect(mine.seats).toEqual([6]);
    const cancelled = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/bus/orders/${mine.orderId}/cancel`,
    });
    expect(cancelled.body.status).toBe('cancelled');
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'ticket_cancelled')!.variables.refund).toMatch(/12/);

    // La compagnie annule le départ : tous les billets payés sont remboursés.
    const again = await buy(trip.id, [{ name: 'Junior Bouanga', phone: '05 222 33 44' }]);
    const off = await call(env, company, {
      method: 'POST',
      url: `/v1/seller/bus/trips/${trip.id}/cancel`,
      payload: { reason: 'Panne du car' },
    });
    expect(off.body).toMatchObject({ status: 'cancelled', refundedOrders: 1 });
    expect(
      (await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${again.orderId}` })).body.status,
    ).toBe('cancelled');
    await sweep(env);
    expect(await trialBalance(env)).toBe(0);

    // Une boutique ordinaire ne publie pas de départs.
    const shop = await call(env, m.seller, { method: 'GET', url: '/v1/seller/bus/trips' });
    expect(shop.body.error.code).toBe('not_a_bus_company');
  });
});

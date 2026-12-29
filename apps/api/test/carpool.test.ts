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

async function driver(phone: string, verified: boolean) {
  const d = await openShop(env, m.admin, phone, verified);
  await call(env, d, { method: 'PATCH', url: '/v1/seller/shop', payload: { shopType: 'carpool' } });
  return d;
}

const ride = (day: string, extra: Record<string, unknown> = {}) => ({
  fromCity: 'Pointe-Noire',
  toCity: 'Dolisie',
  departsAt: `${day}T06:00:00.000Z`,
  durationMinutes: 180,
  fare: 6_000,
  seats: 3,
  busLabel: 'Berline grise',
  departurePoint: 'Rond-point Lumumba, devant la pharmacie',
  ...extra,
});

describe('Covoiturage entre villes', () => {
  it('conducteur vérifié, 7 places au plus, recherche séparée des cars, code au départ, payé après', async () => {
    const day = new Date(env.clock.now().getTime() + 24 * 3600_000).toISOString().slice(0, 10);
    const pending = await driver('06 555 01 02', false);
    const refused = await call(env, pending, {
      method: 'POST',
      url: '/v1/seller/bus/trips',
      payload: ride(day),
    });
    expect(refused.body.error.code).toBe('driver_not_verified');

    const d = await driver('06 555 03 04', true);
    const post = (payload: object) =>
      call(env, d, { method: 'POST', url: '/v1/seller/bus/trips', payload });
    expect((await post(ride(day, { seats: 8 }))).body.error.code).toBe('bad_seats');
    expect((await post(ride(day, { fare: 60_000 }))).body.error.code).toBe('bad_fare');
    const created = await post(ride(day));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ mode: 'carpool', seats: 3, company: { verified: true } });

    // Recherche : le covoiturage n'apparaît pas dans les cars, et inversement.
    const search = (mode?: string) =>
      call(env, null, {
        method: 'GET',
        url: `/v1/bus/trips?from=Pointe-Noire&to=Dolisie&date=${day}${mode ? `&mode=${mode}` : ''}`,
      });
    expect((await search()).body.items).toHaveLength(0);
    expect((await search('carpool')).body.items[0]).toMatchObject({
      id: created.body.id,
      seatsLeft: 3,
    });

    // Deux places payées d'avance ; une troisième personne de trop est refusée.
    const booked = await call(env, m.buyer, {
      method: 'POST',
      url: '/v1/bus/bookings',
      payload: {
        tripId: created.body.id,
        passengers: [
          { name: 'Nadège Itoua', phone: '06 111 22 33' },
          { name: 'Prince Itoua', phone: '05 222 33 44' },
        ],
      },
    });
    expect(booked.status).toBe(201);
    const payment = await pay(env, m.buyer, booked.body.checkoutId);
    await approveAndNotify(env, payment.body.id);
    await sweep(env);
    const tooMany = await call(env, m.buyer, {
      method: 'POST',
      url: '/v1/bus/bookings',
      payload: {
        tripId: created.body.id,
        passengers: [
          { name: 'Albert Ngoma', phone: '06 333 44 55' },
          { name: 'Rose Ngoma', phone: '06 333 44 56' },
        ],
      },
    });
    expect(tooMany.body.error.code).toBe('not_enough_seats');

    // Au départ, le conducteur saisit le code de chaque passager.
    const tickets = await call(env, m.buyer, {
      method: 'GET',
      url: `/v1/bus/orders/${booked.body.orderId}/tickets`,
    });
    const board = await call(env, d, {
      method: 'POST',
      url: `/v1/seller/bus/trips/${created.body.id}/board`,
      payload: { code: tickets.body.items[0].code },
    });
    expect(board.body).toMatchObject({ boarded: true, seat: 1 });

    // Parti, puis 48 h de réclamation : le conducteur est payé. Horloge calée sur le départ
    // (demain 06:00 UTC) : avancer d'une durée fixe échouait quand le test tournait avant 6 h.
    env.clock.set(new Date(Date.parse(`${day}T06:00:00.000Z`) + 5 * 3600_000));
    await sweep(env);
    env.clock.advanceHours(49);
    await sweep(env);
    const { rows } = await env.pool.query<{ s: string }>(
      'SELECT status::text AS s FROM orders WHERE id = $1',
      [booked.body.orderId],
    );
    expect(rows[0]!.s).toBe('completed');
    expect(await balance(env, 'liability:escrow')).toBe(0);
    expect(await trialBalance(env)).toBe(0);
  });
});

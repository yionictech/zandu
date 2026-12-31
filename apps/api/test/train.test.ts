import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  approveAndNotify,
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
let rail: Session & { sellerId: string };

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
  rail = await openShop(env, m.admin, '06 444 77 88');
  await call(env, rail, {
    method: 'PATCH',
    url: '/v1/seller/shop',
    payload: { shopType: 'train' },
  });
});

const day = () => new Date(env.clock.now().getTime() + 24 * 3600_000).toISOString().slice(0, 10);
const publish = (payload: Record<string, unknown>) =>
  call(env, rail, {
    method: 'POST',
    url: '/v1/seller/bus/trips',
    payload: {
      fromCity: 'Pointe-Noire',
      toCity: 'Brazzaville',
      departsAt: `${day()}T06:00:00.000Z`,
      durationMinutes: 780,
      departurePoint: 'Gare centrale de Pointe-Noire',
      ...payload,
    },
  });

describe('Billets de train', () => {
  it('départs par classe, place en voiture, SMS, contrôle à quai', async () => {
    const first = await publish({ fare: 25_000, seats: 80, travelClass: 'first' });
    const second = await publish({ fare: 15_000, seats: 400, travelClass: 'second' });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(second.body).toMatchObject({ mode: 'train', travelClass: 'second', seats: 400 });

    const search = await call(env, null, {
      method: 'GET',
      url: `/v1/bus/trips?from=Pointe-Noire&to=Brazzaville&date=${day()}&mode=train`,
    });
    expect(search.body.items.map((x: { travelClass: string }) => x.travelClass).sort()).toEqual([
      'first',
      'second',
    ]);
    const bus = await call(env, null, {
      method: 'GET',
      url: `/v1/bus/trips?from=Pointe-Noire&to=Brazzaville&date=${day()}`,
    });
    expect(bus.body.items).toHaveLength(0);

    const booked = await call(env, m.buyer, {
      method: 'POST',
      url: '/v1/bus/bookings',
      payload: {
        tripId: first.body.id,
        passengers: [{ name: 'Mireille Bouanga', phone: '06 111 22 33' }],
      },
    });
    expect(booked.status, JSON.stringify(booked.body)).toBe(201);
    const payment = await pay(env, m.buyer, booked.body.checkoutId);
    await approveAndNotify(env, payment.body.id);
    await sweep(env);
    const sms = env.notifier.lastTo('+242061112233', 'ticket_code')!;
    expect(sms.variables.seat).toBe('voiture A1, place 1');
    const mine = await call(env, m.buyer, {
      method: 'GET',
      url: `/v1/bus/orders/${booked.body.orderId}/tickets`,
    });
    expect(mine.body.items[0]).toMatchObject({ seat: 1, coach: 'A1', place: 1 });
    const order = await call(env, m.buyer, {
      method: 'GET',
      url: `/v1/orders/${booked.body.orderId}`,
    });
    expect(order.body.ticket).toMatchObject({ travelClass: 'first' });

    const board = await call(env, rail, {
      method: 'POST',
      url: `/v1/seller/bus/trips/${first.body.id}/board`,
      payload: { code: sms.variables.code },
    });
    expect(board.body).toMatchObject({ seat: 1, boarded: true });
    expect(await trialBalance(env)).toBe(0);
  });

  it('classe obligatoire, gares de la ligne, limites du train ; un car reste un car', async () => {
    expect((await publish({ fare: 15_000, seats: 400 })).body.error.code).toBe(
      'travel_class_required',
    );
    expect(
      (await publish({ toCity: 'Owando', fare: 15_000, seats: 400, travelClass: 'second' })).body
        .error.code,
    ).toBe('not_on_line');
    expect(
      (await publish({ fare: 1_000, seats: 400, travelClass: 'second' })).body.error.code,
    ).toBe('bad_fare');
    // Un car ne dépasse pas 90 places, même avec une classe.
    await call(env, rail, {
      method: 'PATCH',
      url: '/v1/seller/shop',
      payload: { shopType: 'bus' },
    });
    const car = await publish({ fare: 12_000, seats: 70, travelClass: 'first' });
    expect(car.body).toMatchObject({ mode: 'bus', travelClass: null });
    expect((await publish({ fare: 12_000, seats: 400 })).body.error.code).toBe('bad_seats');
  });
});

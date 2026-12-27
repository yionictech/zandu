import { congoDate } from '@zandu/domain';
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
let agency: Session & { sellerId: string };

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
  agency = await openShop(env, m.admin, '06 555 66 44');
  await call(env, agency, {
    method: 'PATCH',
    url: '/v1/seller/shop',
    payload: { shopType: 'rental' },
  });
});

const day = (n: number) => congoDate(new Date(env.clock.now().getTime() + n * 86_400_000));

/** Une berline à 30 000 le jour, chauffeur au choix à 10 000, caution 100 000 sur place. */
async function setup() {
  const before = await call(env, agency, {
    method: 'POST',
    url: '/v1/seller/rental/vehicles',
    payload: { name: 'Berline climatisée', category: 'berline', seats: 5, price: 30_000 },
  });
  expect(before.body.error.code).toBe('rental_profile_missing');
  await call(env, agency, {
    method: 'PUT',
    url: '/v1/seller/rental',
    payload: { address: 'Avenue Charles de Gaulle, Pointe-Noire', conditions: 'Permis B' },
  });
  const res = await call(env, agency, {
    method: 'POST',
    url: '/v1/seller/rental/vehicles',
    payload: {
      name: 'Berline climatisée',
      category: 'berline',
      seats: 5,
      price: 30_000,
      driver: 'optional',
      driverPrice: 10_000,
      deposit: 100_000,
    },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.vehicles[0] as { id: string };
}

const book = (vehicleId: string, start: string, end: string, driver = false) =>
  call(env, m.buyer, {
    method: 'POST',
    url: `/v1/rentals/vehicles/${vehicleId}/bookings`,
    payload: { start, end, driver },
  });

async function paid(vehicleId: string, start: string, end: string, driver = false) {
  const res = await book(vehicleId, start, end, driver);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const payment = await pay(env, m.buyer, res.body.checkoutId);
  await approveAndNotify(env, payment.body.id);
  await sweep(env);
  return res.body as { orderId: string; total: number; days: number };
}

const pickup = (orderId: string, code: string) =>
  call(env, agency, {
    method: 'POST',
    url: `/v1/seller/orders/${orderId}/job-done`,
    payload: { code },
  });

describe('Location de voitures', () => {
  it('recherche, location avec chauffeur, retrait au code, retour, loueur payé après 48 h', async () => {
    const car = await setup();
    const q = `start=${day(3)}&end=${day(5)}`;
    const list = await call(env, null, {
      method: 'GET',
      url: `/v1/rentals/vehicles?city=Pointe-Noire&${q}&driver=true`,
    });
    expect(list.body.items[0]).toMatchObject({ id: car.id, available: true, deposit: 100_000 });

    const rental = await paid(car.id, day(3), day(5), true);
    expect(rental).toMatchObject({ total: 80_000, days: 2 });
    const view = await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${rental.orderId}` });
    expect(view.body).toMatchObject({ kind: 'rental', status: 'preparing' });
    expect(view.body.rental).toMatchObject({ withDriver: true, days: 2, pickedUpAt: null });
    const code = env.notifier.lastTo(m.buyer.phone, 'rental_code')!.variables.code!;
    expect(env.notifier.lastTo(agency.phone, 'rental_new')).toBeTruthy();

    // Le même véhicule n'est plus libre à des dates qui chevauchent.
    expect((await book(car.id, day(4), day(6))).body.error.code).toBe('vehicle_busy');
    const busy = await call(env, null, {
      method: 'GET',
      url: `/v1/rentals/vehicles/${car.id}?${q}`,
    });
    expect(busy.body.available).toBe(false);

    // Retrait le jour J avec le bon code, puis retour : 48 h de réclamation, puis payé.
    expect((await pickup(rental.orderId, code)).body.error.code).toBe('arrival_closed');
    env.clock.advanceHours(3 * 24);
    const ret = () =>
      call(env, agency, { method: 'POST', url: `/v1/seller/rentals/${rental.orderId}/return` });
    expect((await ret()).body.error.code).toBe('not_picked_up');
    expect((await pickup(rental.orderId, '000000')).body.error.code).toBe('invalid_handover_code');
    expect((await pickup(rental.orderId, code)).body.status).toBe('preparing');
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'rental_picked')).toBeTruthy();
    const list2 = await call(env, agency, { method: 'GET', url: '/v1/seller/rentals' });
    expect(list2.body.items[0].pickedUpAt).toBeTruthy();
    expect(
      (
        await call(env, m.buyer, {
          method: 'POST',
          url: `/v1/rentals/orders/${rental.orderId}/cancel`,
        })
      ).body.error.code,
    ).toBe('too_late_to_cancel');
    env.clock.advanceHours(48);
    expect((await ret()).body.status).toBe('delivered');
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'rental_returned')).toBeTruthy();
    env.clock.advanceHours(49);
    await sweep(env);
    const { rows } = await env.pool.query<{ c: number; s: string }>(
      'SELECT commission_total::int AS c, status::text AS s FROM orders WHERE id = $1',
      [rental.orderId],
    );
    expect(rows[0]!.s).toBe('completed');
    expect(await balance(env, 'revenue:commission')).toBe(rows[0]!.c);
    expect(await balance(env, 'liability:escrow')).toBe(0);
    expect(await trialBalance(env)).toBe(0);
  });

  it('annulation, loueur qui annule, véhicule jamais retiré, sans chauffeur', async () => {
    const car = await setup();
    await call(env, agency, {
      method: 'POST',
      url: '/v1/seller/rental/vehicles',
      payload: { name: 'Citadine', category: 'citadine', seats: 4, price: 15_000, driver: 'no' },
    });
    const vehicles = await call(env, agency, { method: 'GET', url: '/v1/seller/rental' });
    const small = vehicles.body.vehicles.find((v: { name: string }) => v.name === 'Citadine');
    expect((await book(small.id, day(2), day(3), true)).body.error.code).toBe('driver_unavailable');

    const a = await paid(car.id, day(5), day(6));
    const cancel = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/rentals/orders/${a.orderId}/cancel`,
    });
    expect(cancel.body.status).toBe('cancelled');
    // Libre à nouveau.
    const b = await paid(car.id, day(5), day(6));
    const byAgency = await call(env, agency, {
      method: 'POST',
      url: `/v1/seller/rentals/${b.orderId}/cancel`,
      payload: { reason: 'Panne de climatisation' },
    });
    expect(byAgency.body.status).toBe('cancelled');
    expect(env.notifier.lastTo(m.buyer.phone, 'rental_cancelled')).toBeTruthy();

    const c = await paid(small.id, day(1), day(2));
    env.clock.advanceHours(24 + 24 + 24);
    await sweep(env);
    const { rows } = await env.pool.query<{ s: string }>(
      'SELECT status::text AS s FROM orders WHERE id = $1',
      [c.orderId],
    );
    expect(rows[0]!.s).toBe('cancelled');
    expect(await balance(env, 'liability:escrow')).toBe(0);
    expect(await trialBalance(env)).toBe(0);
  });
});

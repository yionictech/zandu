import { arrivalAt, congoDate, STAYS } from '@zandu/domain';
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
let host: Session & { sellerId: string };

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
  host = await openShop(env, m.admin, '06 555 77 88');
  await call(env, host, {
    method: 'PATCH',
    url: '/v1/seller/shop',
    payload: { shopType: 'hotel' },
  });
});

const day = (n: number) => congoDate(new Date(env.clock.now().getTime() + n * 86_400_000));

/** Maison d'hôtes : deux chambres doubles identiques à 25 000 la nuit. */
async function setup() {
  const before = await call(env, host, {
    method: 'POST',
    url: '/v1/seller/hotel/rooms',
    payload: { name: 'Chambre double', guests: 2, price: 25_000, quantity: 2 },
  });
  expect(before.body.error.code).toBe('hotel_profile_missing');
  const profile = await call(env, host, {
    method: 'PUT',
    url: '/v1/seller/hotel',
    payload: {
      kind: 'guesthouse',
      address: 'Avenue de l’Indépendance, Pointe-Noire',
      landmark: 'Après la station, portail bleu',
      amenities: ['wifi', 'clim', 'clim'],
    },
  });
  expect(profile.body.profile.amenities).toEqual(['wifi', 'clim']);
  const res = await call(env, host, {
    method: 'POST',
    url: '/v1/seller/hotel/rooms',
    payload: { name: 'Chambre double', guests: 2, price: 25_000, quantity: 2 },
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.rooms[0] as { id: string };
}

const book = (roomId: string, checkIn: string, checkOut: string, rooms = 1, guests = 2) =>
  call(env, m.buyer, {
    method: 'POST',
    url: `/v1/hotels/${host.sellerId}/bookings`,
    payload: { roomId, checkIn, checkOut, rooms, guests },
  });

async function paid(roomId: string, checkIn: string, checkOut: string, rooms = 1) {
  const res = await book(roomId, checkIn, checkOut, rooms);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const payment = await pay(env, m.buyer, res.body.checkoutId);
  await approveAndNotify(env, payment.body.id);
  await sweep(env);
  return res.body as { orderId: string; total: number; nights: number };
}

const arrive = (orderId: string, code: string) =>
  call(env, host, {
    method: 'POST',
    url: `/v1/seller/orders/${orderId}/job-done`,
    payload: { code },
  });

describe('Hôtels et maisons d’hôtes', () => {
  it('recherche, réservation, code d’arrivée, arrivée confirmée, hôte payé après 48 h', async () => {
    const room = await setup();
    const q = `checkIn=${day(5)}&checkOut=${day(8)}`;
    const list = await call(env, null, {
      method: 'GET',
      url: `/v1/hotels?city=Pointe-Noire&${q}&guests=2`,
    });
    expect(list.body.items[0]).toMatchObject({
      id: host.sellerId,
      kind: 'guesthouse',
      priceFrom: 25_000,
      available: true,
    });
    const three = await call(env, null, { method: 'GET', url: `/v1/hotels?${q}&guests=3` });
    expect(three.body.items).toHaveLength(0);

    const stay = await paid(room.id, day(5), day(8));
    expect(stay).toMatchObject({ total: 75_000, nights: 3 });
    const view = await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${stay.orderId}` });
    expect(view.body).toMatchObject({ kind: 'stay', status: 'preparing' });
    expect(view.body.stay).toMatchObject({ room: 'Chambre double', nights: 3, checkIn: day(5) });
    const code = env.notifier.lastTo(m.buyer.phone, 'stay_code')!.variables.code!;
    expect(env.notifier.lastTo(host.phone, 'stay_new')).toBeTruthy();
    const queue = await call(env, m.admin, { method: 'GET', url: '/v1/support/deliveries' });
    expect(queue.body.items).toHaveLength(0);
    const detail = await call(env, null, {
      method: 'GET',
      url: `/v1/hotels/${host.sellerId}?${q}`,
    });
    expect(detail.body.rooms[0]).toMatchObject({ left: 1 });

    // L'hôte voit la réservation ; l'arrivée se confirme le jour J, avec le bon code.
    const stays = await call(env, host, { method: 'GET', url: '/v1/seller/stays' });
    expect(stays.body.items[0]).toMatchObject({ orderId: stay.orderId, nights: 3, rooms: 1 });
    expect((await arrive(stay.orderId, code)).body.error.code).toBe('arrival_closed');
    env.clock.advanceHours(5 * 24);
    expect((await arrive(stay.orderId, '000000')).body.error.code).toBe('invalid_handover_code');
    expect((await arrive(stay.orderId, code)).body.status).toBe('delivered');
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'stay_arrived')).toBeTruthy();
    expect(
      (await call(env, m.buyer, { method: 'POST', url: `/v1/stays/orders/${stay.orderId}/cancel` }))
        .body.error.code,
    ).toBeTruthy();
    env.clock.advanceHours(49);
    await sweep(env);
    const { rows } = await env.pool.query<{ c: number; s: string }>(
      'SELECT commission_total::int AS c, status::text AS s FROM orders WHERE id = $1',
      [stay.orderId],
    );
    expect(rows[0]!.s).toBe('completed');
    expect(await balance(env, 'revenue:commission')).toBe(rows[0]!.c);
    expect(await balance(env, 'liability:escrow')).toBe(0);
    expect(await trialBalance(env)).toBe(0);
  });

  it('chambres comptées nuit par nuit, annulation, hôte qui annule, client jamais venu', async () => {
    const room = await setup();
    // Deux chambres : nuits 10-12 et 11-13 pleines la nuit du 11 si deux réservations s'y croisent.
    const a = await paid(room.id, day(10), day(12));
    await paid(room.id, day(11), day(13));
    expect((await book(room.id, day(11), day(12))).body.error.code).toBe('no_vacancy');
    expect((await book(room.id, day(12), day(14))).status).toBe(201); // la nuit du 12 : une libre
    expect((await book(room.id, day(3), day(4), 1, 5)).body.error.code).toBe('too_many_guests');
    expect((await book(room.id, day(-1), day(2))).body.error.code).toBe('in_past');
    expect((await book(room.id, day(3), day(40))).body.error.code).toBe('too_long');

    // Annulation par le client : remboursé ; la chambre redevient libre.
    const cancelled = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/stays/orders/${a.orderId}/cancel`,
    });
    expect(cancelled.body.status).toBe('cancelled');
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'stay_cancelled')!.variables.refund).toMatch(/50/);

    // L'hôte annule (travaux) : remboursé.
    const b = await paid(room.id, day(20), day(21));
    const off = await call(env, host, {
      method: 'POST',
      url: `/v1/seller/stays/${b.orderId}/cancel`,
      payload: { reason: 'Travaux dans la chambre' },
    });
    expect(off.body.status).toBe('cancelled');

    // Client jamais venu : 24 h après l'heure d'arrivée, annulé et remboursé.
    // Calé sur l'heure d'arrivée réelle (14 h à Brazzaville), pas sur l'heure UTC du test.
    const checkIn = day(2);
    const c = await paid(room.id, checkIn, day(3));
    const noShowAt = arrivalAt(checkIn).getTime() + STAYS.noShowAfterHours * 3_600_000;
    env.clock.set(new Date(noShowAt - 2 * 3_600_000));
    await sweep(env);
    expect(
      (await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${c.orderId}` })).body.status,
    ).toBe('preparing');
    env.clock.advanceHours(3);
    await sweep(env);
    expect(
      (await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${c.orderId}` })).body.status,
    ).toBe('cancelled');
    expect(await trialBalance(env)).toBe(0);

    // Une boutique ordinaire n'a pas d'espace hôtel.
    const shop = await call(env, m.seller, { method: 'GET', url: '/v1/seller/hotel' });
    expect(shop.body.error.code).toBe('not_a_hotel');
  });
});

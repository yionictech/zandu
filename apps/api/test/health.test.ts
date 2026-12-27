import { congoDate, weekday } from '@zandu/domain';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  approveAndNotify,
  balance,
  call,
  createTestEnv,
  login,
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
let clinic: Session & { sellerId: string };

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
  clinic = await openShop(env, m.admin, '06 555 88 22');
  await call(env, clinic, {
    method: 'PATCH',
    url: '/v1/seller/shop',
    payload: { shopType: 'clinic' },
  });
});

const day = (n: number) => congoDate(new Date(env.clock.now().getTime() + n * 86_400_000));

/** Cabinet de pédiatrie : consultation de 30 min à 10 000, le jour de day(3) de 8 h à 10 h. */
async function setup(payment = 'both') {
  const date = day(3);
  const before = await call(env, clinic, {
    method: 'POST',
    url: '/v1/seller/clinic/services',
    payload: { title: 'Consultation', minutes: 30, price: 10_000 },
  });
  expect(before.body.error.code).toBe('clinic_profile_missing');
  const profile = await call(env, clinic, {
    method: 'PUT',
    url: '/v1/seller/clinic',
    payload: {
      practitioner: 'Dr Test Pédiatre',
      specialty: 'pediatre',
      address: 'Avenue de la Paix, Tié-Tié',
      payment,
      hours: [{ day: weekday(date), from: '08:00', to: '10:00' }],
    },
  });
  expect(profile.status, JSON.stringify(profile.body)).toBe(200);
  const res = await call(env, clinic, {
    method: 'POST',
    url: '/v1/seller/clinic/services',
    payload: { title: 'Consultation', minutes: 30, price: 10_000 },
  });
  expect(res.status).toBe(201);
  return { id: clinic.sellerId, serviceId: res.body.services[0].id as string, date };
}

const book = (
  who: Session,
  c: { id: string; serviceId: string; date: string },
  time: string,
  payWith: string,
) =>
  call(env, who, {
    method: 'POST',
    url: `/v1/health/clinics/${c.id}/appointments`,
    payload: { serviceId: c.serviceId, date: c.date, time, pay: payWith, patient: 'Bébé Kevin' },
  });

describe('Santé : rendez-vous médecin', () => {
  it('payé d’avance : créneau pris, rappel la veille, consultation faite, médecin payé', async () => {
    const c = await setup();
    const list = await call(env, null, {
      method: 'GET',
      url: '/v1/health/clinics?city=Pointe-Noire&specialty=pediatre',
    });
    expect(list.body.items[0]).toMatchObject({ id: c.id, payment: 'both' });
    const slots = await call(env, null, {
      method: 'GET',
      url: `/v1/health/clinics/${c.id}/slots?date=${c.date}&serviceId=${c.serviceId}`,
    });
    expect(slots.body.slots.map((s: { time: string }) => s.time)).toEqual([
      '08:00',
      '08:30',
      '09:00',
      '09:30',
    ]);
    expect((await book(m.buyer, c, '08:10', 'online')).body.error.code).toBe('slot_unavailable');
    const res = await book(m.buyer, c, '08:30', 'online');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.total).toBe(10_000);
    await approveAndNotify(env, (await pay(env, m.buyer, res.body.checkoutId)).body.id);
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'appointment_booked')).toBeTruthy();
    const other = await login(env, '06 444 31 31');
    expect((await book(other, c, '08:30', 'onsite')).body.error.code).toBe('slot_taken');
    const after = await call(env, null, {
      method: 'GET',
      url: `/v1/health/clinics/${c.id}/slots?date=${c.date}&serviceId=${c.serviceId}`,
    });
    expect(after.body.slots[1]).toEqual({ time: '08:30', free: false });
    const mine = await call(env, m.buyer, { method: 'GET', url: '/v1/health/appointments' });
    expect(mine.body.items[0]).toMatchObject({ status: 'booked', pay: 'online' });

    // La veille : rappel par SMS, une seule fois.
    const startsAt = Date.parse(mine.body.items[0].startsAt);
    env.clock.advanceHours((startsAt - env.clock.now().getTime()) / 3_600_000 - 20);
    await sweep(env);
    await sweep(env);
    const reminders = await env.pool.query(
      `SELECT 1 FROM notifications WHERE template = 'appointment_reminder'`,
    );
    expect(reminders.rowCount).toBe(1);

    // Pas encore l'heure : « faite » refusé ; à l'heure : faite, 48 h, médecin payé.
    const id = mine.body.items[0].id;
    const done = () =>
      call(env, clinic, { method: 'POST', url: `/v1/seller/appointments/${id}/done` });
    expect((await done()).body.error.code).toBe('not_started');
    env.clock.advanceHours(20.1);
    const agenda = await call(env, clinic, { method: 'GET', url: '/v1/seller/appointments' });
    expect(agenda.body.items[0]).toMatchObject({ id, status: 'booked', patient: 'Bébé Kevin' });
    expect((await done()).body.status).toBe('done');
    env.clock.advanceHours(49);
    await sweep(env);
    const order = await env.pool.query<{ status: string }>(
      'SELECT status::text AS status FROM orders WHERE id = $1',
      [res.body.orderId],
    );
    expect(order.rows[0]!.status).toBe('completed');
    await sweep(env);
    expect(await balance(env, 'liability:escrow')).toBe(0);
    expect(await trialBalance(env)).toBe(0);
  });

  it('sur place : rien à payer ; annulation 2 h avant ; absent ; cabinet qui annule', async () => {
    const c = await setup('onsite');
    expect((await book(m.buyer, c, '08:00', 'online')).body.error.code).toBe('payment_unavailable');
    const res = await book(m.buyer, c, '08:00', 'onsite');
    expect(res.status).toBe(201);
    expect(res.body.checkoutId).toBeNull();
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'appointment_booked')).toBeTruthy();
    expect((await book(m.buyer, c, '09:00', 'onsite')).body.error.code).toBe('already_booked');
    const cancel = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/health/appointments/${res.body.appointmentId}/cancel`,
    });
    expect(cancel.body.status).toBe('cancelled');

    const second = await book(m.buyer, c, '09:00', 'onsite');
    const parent2 = await login(env, '06 444 32 32');
    const third = await book(parent2, c, '09:30', 'onsite');
    const byClinic = await call(env, clinic, {
      method: 'POST',
      url: `/v1/seller/appointments/${third.body.appointmentId}/cancel`,
      payload: { reason: 'Médecin en garde à l’hôpital' },
    });
    expect(byClinic.body.status).toBe('cancelled');
    await sweep(env);
    expect(env.notifier.lastTo(parent2.phone, 'appointment_cancelled')).toBeTruthy();

    const startsAt = Date.parse(
      (await call(env, m.buyer, { method: 'GET', url: '/v1/health/appointments' })).body.items[0]
        .startsAt,
    );
    env.clock.advanceHours((startsAt - env.clock.now().getTime()) / 3_600_000 - 1);
    expect(
      (
        await call(env, m.buyer, {
          method: 'POST',
          url: `/v1/health/appointments/${second.body.appointmentId}/cancel`,
        })
      ).body.error.code,
    ).toBe('too_late_to_cancel');
    env.clock.advanceHours(1.1);
    const absent = await call(env, clinic, {
      method: 'POST',
      url: `/v1/seller/appointments/${second.body.appointmentId}/no-show`,
    });
    expect(absent.body.status).toBe('no_show');
  });
});

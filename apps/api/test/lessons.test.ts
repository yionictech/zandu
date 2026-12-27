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
let tutor: Session & { sellerId: string };

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
  tutor = await openShop(env, m.admin, '06 555 77 11');
  await call(env, tutor, {
    method: 'PATCH',
    url: '/v1/seller/shop',
    payload: { shopType: 'tutoring' },
  });
});

const day = (n: number) => congoDate(new Date(env.clock.now().getTime() + n * 86_400_000));

/** Un cours de maths à domicile, 90 min à 5 000 la séance, le jour de day(3) à 17 h. */
async function setup() {
  const first = day(3);
  const course = {
    subject: 'maths',
    level: 'college',
    mode: 'home',
    title: 'Maths 3e, préparation du BEPC',
    minutes: 90,
    price: 5000,
    slots: [{ day: weekday(first), time: '17:00' }],
  };
  const before = await call(env, tutor, {
    method: 'POST',
    url: '/v1/seller/tutoring/courses',
    payload: course,
  });
  expect(before.body.error.code).toBe('tutor_profile_missing');
  await call(env, tutor, {
    method: 'PUT',
    url: '/v1/seller/tutoring',
    payload: { bio: 'Professeur de maths au collège depuis 10 ans.', areas: 'Tié-Tié, Lumumba' },
  });
  const res = await call(env, tutor, {
    method: 'POST',
    url: '/v1/seller/tutoring/courses',
    payload: course,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { id: res.body.courses[0].id as string, first };
}

const book = (who: Session, courseId: string, date: string, sessions: number) =>
  call(env, who, {
    method: 'POST',
    url: `/v1/lessons/courses/${courseId}/bookings`,
    payload: {
      date,
      time: '17:00',
      sessions,
      student: 'Junior',
      landmark: "Tié-Tié, derrière l'école Saint-Pierre",
    },
  });

describe('Cours et soutien scolaire', () => {
  it('forfait de 4 séances : payé d’avance, séance faite, professeur payé par séance', async () => {
    const course = await setup();
    const list = await call(env, null, {
      method: 'GET',
      url: '/v1/lessons/courses?city=Pointe-Noire&subject=maths',
    });
    expect(list.body.items[0]).toMatchObject({ id: course.id, price: 5000, minutes: 90 });

    const other = new Date(Date.parse(`${course.first}T12:00:00Z`) + 86_400_000)
      .toISOString()
      .slice(0, 10);
    expect((await book(m.buyer, course.id, other, 1)).body.error.code).toBe('slot_unavailable');
    expect((await book(m.buyer, course.id, course.first, 3)).status).toBe(400);
    const res = await book(m.buyer, course.id, course.first, 4);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ total: 20_000, sessions: 4 });
    const payment = await pay(env, m.buyer, res.body.checkoutId);
    await approveAndNotify(env, payment.body.id);
    await sweep(env);
    const ids: string[] = res.body.orderIds;
    const view = await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${ids[0]}` });
    expect(view.body).toMatchObject({ kind: 'lesson', status: 'preparing' });
    expect(view.body.lesson).toMatchObject({ session: 1, sessions: 4, student: 'Junior' });
    // Un seul message pour tout le forfait.
    const paid = await env.pool.query(`SELECT 1 FROM notifications WHERE template = 'lesson_paid'`);
    expect(paid.rowCount).toBe(1);
    expect(env.notifier.lastTo(tutor.phone, 'lesson_new')).toBeTruthy();

    // Le créneau est pris pour un autre parent.
    const parent2 = await login(env, '06 444 30 30');
    expect((await book(parent2, course.id, course.first, 1)).body.error.code).toBe('slot_taken');
    const detail = await call(env, null, {
      method: 'GET',
      url: `/v1/lessons/courses/${course.id}`,
    });
    expect(detail.body.taken).toHaveLength(4);

    // La 4e séance est annulée par le parent (plus de 24 h avant) : remboursée.
    const cancel = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/lessons/orders/${ids[3]}/cancel`,
    });
    expect(cancel.body.status).toBe('cancelled');

    // Séance 1 : « faite » seulement après l'heure de fin.
    const done = (id: string) =>
      call(env, tutor, { method: 'POST', url: `/v1/seller/lessons/${id}/done` });
    expect((await done(ids[0]!)).body.error.code).toBe('lesson_not_finished');
    const lessons = await call(env, tutor, { method: 'GET', url: '/v1/seller/lessons' });
    expect(lessons.body.items).toHaveLength(3);
    const startsAt = Date.parse(lessons.body.items[0].startsAt);
    env.clock.advanceHours((startsAt + 90 * 60_000 - env.clock.now().getTime()) / 3_600_000 + 0.1);
    expect(
      (
        await call(env, m.buyer, {
          method: 'POST',
          url: `/v1/lessons/orders/${ids[1]}/cancel`,
        })
      ).status,
    ).toBe(200); // séance 2 : dans 7 jours, encore annulable
    expect((await done(ids[0]!)).body.status).toBe('delivered');
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'lesson_done')).toBeTruthy();
    env.clock.advanceHours(49);
    await sweep(env);
    const completed = await env.pool.query<{ status: string }>(
      'SELECT status::text AS status FROM orders WHERE id = $1',
      [ids[0]],
    );
    expect(completed.rows[0]!.status).toBe('completed');

    // Séance 3 jamais marquée faite : remboursée 48 h après sa fin.
    env.clock.advanceHours(14 * 24);
    await sweep(env);
    const third = await env.pool.query<{ status: string }>(
      'SELECT status::text AS status FROM orders WHERE id = $1',
      [ids[2]],
    );
    expect(['cancelled', 'refunded']).toContain(third.rows[0]!.status);
    await sweep(env);
    expect(await balance(env, 'liability:escrow')).toBe(0);
    expect(await trialBalance(env)).toBe(0);
  });

  it('le professeur annule une séance à venir ; lieu obligatoire à domicile', async () => {
    const course = await setup();
    const noPlace = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/lessons/courses/${course.id}/bookings`,
      payload: { date: course.first, time: '17:00', sessions: 1, student: 'Junior' },
    });
    expect(noPlace.body.error.code).toBe('landmark_required');
    const res = await book(m.buyer, course.id, course.first, 1);
    await approveAndNotify(env, (await pay(env, m.buyer, res.body.checkoutId)).body.id);
    await sweep(env);
    const cancel = await call(env, tutor, {
      method: 'POST',
      url: `/v1/seller/lessons/${res.body.orderIds[0]}/cancel`,
      payload: { reason: 'Malade' },
    });
    expect(cancel.body.status).toBe('cancelled');
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'lesson_cancelled')).toBeTruthy();
    expect(await trialBalance(env)).toBe(0);
  });
});

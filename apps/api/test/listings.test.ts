import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  call,
  createTestEnv,
  login,
  setupMarketplace,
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

const post = (session: Marketplace['buyer'], payload: Record<string, unknown>) =>
  call(env, session, {
    method: 'POST',
    url: '/v1/listings',
    payload: {
      kind: 'housing',
      title: 'Studio meublé à Tié-Tié',
      description: 'Studio avec douche, eau et électricité, près du marché. Libre tout de suite.',
      price: 60_000,
      pricePeriod: 'month',
      zoneId: ZONES.tieTie,
      ...payload,
    },
  });

describe('Petites annonces', () => {
  it('publier avec photo, chercher, écrire sans voir le numéro, fermer', async () => {
    const owner = await login(env, '06 444 55 66');
    const photo = await uploadFile(env, owner, 'listing_photo');
    const created = await post(owner, { photoUploadIds: [photo] });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      status: 'active',
      pricePeriod: 'month',
      city: 'Pointe-Noire',
    });
    expect(created.body.photos).toHaveLength(1);

    const found = await call(env, null, {
      method: 'GET',
      url: '/v1/listings?kind=housing&city=Pointe-Noire&q=studio',
    });
    expect(found.body.items.map((l: { id: string }) => l.id)).toContain(created.body.id);
    const detail = await call(env, null, { method: 'GET', url: `/v1/listings/${created.body.id}` });
    expect(JSON.stringify(detail.body)).not.toContain('444');
    expect(detail.body.owner.name).toBeTruthy();

    // La personne intéressée écrit ; l'auteur voit la conversation et répond.
    const sent = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/listings/${created.body.id}/messages`,
      payload: { body: 'Bonjour, le studio est-il encore libre ?' },
    });
    expect(sent.status).toBe(201);
    const inbox = await call(env, owner, { method: 'GET', url: '/v1/me/listing-conversations' });
    expect(inbox.body.items[0]).toMatchObject({ asOwner: true, title: 'Studio meublé à Tié-Tié' });
    const buyerId = inbox.body.items[0].buyerId;
    expect(
      (
        await call(env, owner, {
          method: 'POST',
          url: `/v1/listings/${created.body.id}/messages`,
          payload: { body: 'Oui, visite demain à 10 h ?' },
        })
      ).body.error.code,
    ).toBe('buyer_required');
    await call(env, owner, {
      method: 'POST',
      url: `/v1/listings/${created.body.id}/messages`,
      payload: { body: 'Oui, visite demain à 10 h ?', buyerId },
    });
    const thread = await call(env, m.buyer, {
      method: 'GET',
      url: `/v1/listings/${created.body.id}/messages`,
    });
    expect(thread.body.items.map((x: { mine: boolean }) => x.mine)).toEqual([true, false]);
    expect(JSON.stringify(thread.body)).not.toMatch(/\+242/);
    const { rows } = await env.pool.query(
      `SELECT payload FROM outbox_events WHERE topic = 'listing.message'`,
    );
    expect(rows).toHaveLength(2);

    const closed = await call(env, owner, {
      method: 'POST',
      url: `/v1/listings/${created.body.id}/close`,
      payload: { reason: 'done' },
    });
    expect(closed.body.status).toBe('closed');
    const after = await call(env, null, { method: 'GET', url: '/v1/listings?kind=housing' });
    expect(after.body.items).toHaveLength(0);
    expect(
      (
        await call(env, m.buyer, {
          method: 'POST',
          url: `/v1/listings/${created.body.id}/messages`,
          payload: { body: 'Encore là ?' },
        })
      ).body.error.code,
    ).toBe('listing_closed');
  });

  it('trois signalements masquent l’annonce ; le support la retire ou la rétablit', async () => {
    const owner = await login(env, '06 444 55 67');
    const created = await post(owner, {
      kind: 'item',
      title: 'Téléphone neuf pas cher',
      price: 5_000,
    });
    for (const phone of ['06 700 00 01', '06 700 00 02', '06 700 00 03']) {
      const reporter = await login(env, phone);
      await call(env, reporter, {
        method: 'POST',
        url: `/v1/listings/${created.body.id}/report`,
        payload: { reason: 'Arnaque probable' },
      });
    }
    expect(
      (await call(env, null, { method: 'GET', url: `/v1/listings/${created.body.id}` })).status,
    ).toBe(404);
    const queue = await call(env, m.admin, { method: 'GET', url: '/v1/support/listings' });
    expect(queue.body.items[0]).toMatchObject({ status: 'hidden', reportCount: 3 });
    expect(queue.body.items[0].reasons).toHaveLength(3);
    const restored = await call(env, m.admin, {
      method: 'POST',
      url: `/v1/support/listings/${created.body.id}/moderate`,
      payload: { action: 'restore' },
    });
    expect(restored.body.status).toBe('active');
    const removed = await call(env, m.admin, {
      method: 'POST',
      url: `/v1/support/listings/${created.body.id}/moderate`,
      payload: { action: 'remove' },
    });
    expect(removed.body.status).toBe('removed');
    expect((await call(env, m.buyer, { method: 'GET', url: '/v1/support/listings' })).status).toBe(
      403,
    );
  });

  it('dix annonces en ligne au plus ; renouveler repart pour 30 jours', async () => {
    const owner = await login(env, '06 444 55 68');
    let last = '';
    for (let i = 0; i < 10; i++)
      last = (await post(owner, { title: `Chambre à louer ${i}` })).body.id;
    expect((await post(owner, { title: 'Une de trop ici' })).body.error.code).toBe(
      'too_many_listings',
    );
    await call(env, owner, {
      method: 'POST',
      url: `/v1/listings/${last}/close`,
      payload: { reason: 'cancelled' },
    });
    const renewed = await call(env, owner, { method: 'POST', url: `/v1/listings/${last}/renew` });
    expect(renewed.body.status).toBe('active');
    const mine = await call(env, owner, { method: 'GET', url: '/v1/me/listings' });
    expect(mine.body.items).toHaveLength(10);
  });
});

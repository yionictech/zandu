import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  approveAndNotify,
  call,
  confirmPickupCode,
  createTestEnv,
  handoverCodeFor,
  login,
  openShop,
  pay,
  setupMarketplace,
  sweep,
  uploadFile,
  ZONES,
  type Marketplace,
  type Session,
  type TestEnv,
} from './helpers.js';

let env: TestEnv;
let m: Marketplace;
let pharmacy: Session & { sellerId: string };

beforeAll(async () => {
  env = await createTestEnv();
});
afterAll(async () => env.close());
beforeEach(async () => {
  m = await setupMarketplace(env);
  pharmacy = await openShop(env, m.admin, '06 555 66 77');
  await call(env, pharmacy, {
    method: 'PATCH',
    url: '/v1/seller/shop',
    payload: { shopType: 'pharmacy' },
  });
});

const delivery = {
  zoneId: ZONES.tieTie,
  recipientName: 'Grâce M.',
  phone: '05 555 55 55',
  landmark: "Tié-Tié, derrière l'école Saint-Pierre, portail bleu",
};

async function submit(buyer: Session, pharmacyId = pharmacy.sellerId) {
  const photo = await uploadFile(env, buyer, 'prescription_photo');
  return call(env, buyer, {
    method: 'POST',
    url: '/v1/prescriptions',
    payload: { pharmacyId, photoUploadIds: [photo], note: 'Pour ma fille de 8 ans', delivery },
  });
}

const lines = [
  { name: 'Amoxicilline 250 mg sirop', quantity: 1, unitPrice: 3_500 },
  { name: 'Paracétamol pédiatrique', quantity: 2, unitPrice: 1_200, substitute: true },
];

describe('Ordonnances en pharmacie', () => {
  it('ordonnance → devis → paiement → commande livrée par un livreur', async () => {
    const sent = await submit(m.buyer);
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    expect(sent.body).toMatchObject({
      status: 'requested',
      pharmacy: { id: pharmacy.sellerId },
      photos: [expect.stringContaining('prescriptions')],
      quote: null,
    });
    const id: string = sent.body.id;
    await sweep(env);
    expect(env.notifier.lastTo(pharmacy.phone, 'prescription_submitted')).toBeTruthy();

    // Un autre vendeur (pas une pharmacie) n'y a pas accès ; une boutique n'est pas une pharmacie.
    expect(
      (await call(env, m.seller, { method: 'GET', url: '/v1/seller/prescriptions' })).status,
    ).toBe(403);
    expect((await submit(m.buyer, m.seller.sellerId)).status).toBe(404);

    const inbox = await call(env, pharmacy, { method: 'GET', url: '/v1/seller/prescriptions' });
    expect(inbox.body.items.map((x: { id: string }) => x.id)).toEqual([id]);
    expect(inbox.body.items[0].delivery.landmark).toContain('portail bleu');

    // Pas de paiement avant le devis ; devis invalide refusé.
    expect(
      (await call(env, m.buyer, { method: 'POST', url: `/v1/prescriptions/${id}/accept` })).body
        .error.code,
    ).toBe('no_quote');
    const bad = await call(env, pharmacy, {
      method: 'POST',
      url: `/v1/seller/prescriptions/${id}/quote`,
      payload: { lines: [{ name: 'Sirop', quantity: 0, unitPrice: 100 }] },
    });
    expect(bad.status).toBe(422);

    const quoted = await call(env, pharmacy, {
      method: 'POST',
      url: `/v1/seller/prescriptions/${id}/quote`,
      payload: { lines, note: 'Générique pour le paracétamol, même dosage' },
    });
    expect(quoted.status, JSON.stringify(quoted.body)).toBe(200);
    expect(quoted.body.status).toBe('quoted');
    expect(quoted.body.quote.itemsTotal).toBe(5_900);
    const fee: number = quoted.body.quote.deliveryFee;
    expect(fee).toBeGreaterThan(0);
    expect(quoted.body.quote.total).toBe(5_900 + fee);
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'prescription_quoted')).toBeTruthy();

    const accepted = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/prescriptions/${id}/accept`,
    });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(201);
    expect(accepted.body.total).toBe(5_900 + fee);
    const orderId: string = accepted.body.orderId;
    const payment = await pay(env, m.buyer, accepted.body.checkoutId);
    await approveAndNotify(env, payment.body.id);
    const code = await handoverCodeFor(env, m.buyer.phone);

    const order = await call(env, m.buyer, { method: 'GET', url: `/v1/orders/${orderId}` });
    expect(order.body.status).toBe('paid');
    expect(order.body.items.map((i: { title: string }) => i.title)).toEqual([
      'Amoxicilline 250 mg sirop',
      'Paracétamol pédiatrique (équivalent)',
    ]);
    // Le produit interne n'apparaît ni au catalogue ni dans les produits de la pharmacie.
    const shelf = await call(env, pharmacy, { method: 'GET', url: '/v1/seller/products' });
    expect(shelf.body.items).toHaveLength(0);
    const catalog = await call(env, null, {
      method: 'GET',
      url: `/v1/products?sellerId=${pharmacy.sellerId}`,
    });
    expect(catalog.body.items).toHaveLength(0);

    // Parcours ordinaire : préparation, livreur, code de remise.
    await call(env, pharmacy, { method: 'POST', url: `/v1/seller/orders/${orderId}/accept` });
    await call(env, pharmacy, { method: 'POST', url: `/v1/seller/orders/${orderId}/ready` });
    await call(env, m.admin, {
      method: 'POST',
      url: `/v1/support/deliveries/${orderId}/assign`,
      payload: { riderId: m.rider.riderId },
    });
    await confirmPickupCode(env, m.rider, pharmacy, orderId);
    await call(env, m.rider, { method: 'POST', url: `/v1/rider/deliveries/${orderId}/pickup` });
    const handover = await call(env, m.rider, {
      method: 'POST',
      url: `/v1/rider/deliveries/${orderId}/handover`,
      payload: { code },
    });
    expect(handover.status, JSON.stringify(handover.body)).toBe(200);

    const mine = await call(env, m.buyer, { method: 'GET', url: '/v1/prescriptions' });
    expect(mine.body.items[0]).toMatchObject({ status: 'accepted', orderId });
    // Une ordonnance servie ne se re-paie pas.
    expect(
      (await call(env, m.buyer, { method: 'POST', url: `/v1/prescriptions/${id}/accept` })).status,
    ).toBe(409);
  });

  it('refus motivé, devis expiré après 24 h, photos réservées au client', async () => {
    const a = (await submit(m.buyer)).body.id;
    const declined = await call(env, pharmacy, {
      method: 'POST',
      url: `/v1/seller/prescriptions/${a}/decline`,
      payload: { reason: 'Ordonnance de plus de 3 mois' },
    });
    expect(declined.body.status).toBe('declined');
    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'prescription_declined')!.variables.reason).toContain(
      '3 mois',
    );

    const b = (await submit(m.buyer)).body.id;
    await call(env, pharmacy, {
      method: 'POST',
      url: `/v1/seller/prescriptions/${b}/quote`,
      payload: { lines },
    });
    env.clock.advanceHours(25);
    const buyer = await login(env, m.buyer.phone);
    const mine = await call(env, buyer, { method: 'GET', url: '/v1/prescriptions' });
    expect(mine.body.items.find((x: { id: string }) => x.id === b).status).toBe('expired');
    expect(
      (await call(env, buyer, { method: 'POST', url: `/v1/prescriptions/${b}/accept` })).body.error
        .code,
    ).toBe('quote_expired');

    // La photo d'un autre client ne peut pas être jointe.
    const other = await login(env, '05 444 44 44');
    const photo = await uploadFile(env, other, 'prescription_photo');
    const stolen = await call(env, buyer, {
      method: 'POST',
      url: '/v1/prescriptions',
      payload: { pharmacyId: pharmacy.sellerId, photoUploadIds: [photo], delivery },
    });
    expect(stolen.status).toBeGreaterThanOrEqual(400);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  approveAndNotify,
  balance,
  call,
  createTestEnv,
  login,
  pay,
  setupMarketplace,
  uploadFile,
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

async function settle(checkoutId: string) {
  const payment = await pay(env, m.buyer, checkoutId);
  await approveAndNotify(env, payment.body.id);
  await sweep(env);
}

const mine = async () =>
  (await call(env, m.buyer, { method: 'GET', url: '/v1/insurance/policies' })).body.items;

describe('Petites assurances', () => {
  it('souscription, attestation au paiement, mensualités, rappel, sinistre, résiliation', async () => {
    const plans = await call(env, null, { method: 'GET', url: '/v1/insurance/plans' });
    expect(plans.body.items.map((p: { id: string }) => p.id)).toContain('moto-tiers');

    const subscribe = (payload: object) =>
      call(env, m.buyer, { method: 'POST', url: '/v1/insurance/policies', payload });
    const base = {
      planId: 'moto-tiers',
      insuredName: 'Rodrigue Mbemba',
      insuredPhone: '06 444 12 34',
    };
    expect((await subscribe({ ...base, months: 1 })).body.error.code).toBe('detail_required');
    expect((await subscribe({ ...base, detail: 'PN 1234 AB', months: 2 })).status).toBe(400);
    const sub = await subscribe({ ...base, detail: 'PN 1234 AB', months: 1 });
    expect(sub.status, JSON.stringify(sub.body)).toBe(201);
    expect(sub.body.total).toBe(2_500);

    // Avant le paiement : en attente, sans attestation.
    expect((await mine())[0]).toMatchObject({ state: 'pending', certificateNumber: null });
    await settle(sub.body.checkoutId);
    let [policy] = await mine();
    expect(policy).toMatchObject({ state: 'active', detail: 'PN 1234 AB' });
    expect(policy.certificateNumber).toMatch(/^ZA-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const firstUntil = policy.paidUntil as string;
    // Commission de Zandu : 10 % de la prime.
    expect(await balance(env, 'revenue:commission')).toBe(250);
    expect(await trialBalance(env)).toBe(0);

    // Trois mois d'avance : l'échéance recule de 90 jours.
    const renew = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/insurance/policies/${policy.id}/premiums`,
      payload: { months: 3 },
    });
    expect(renew.body.total).toBe(7_500);
    await settle(renew.body.checkoutId);
    [policy] = await mine();
    const days = (Date.parse(policy.paidUntil) - Date.parse(firstUntil)) / 86_400_000;
    expect(days).toBe(90);
    expect(policy.certificateNumber).toBeTruthy();

    // Sinistre : à déclarer (moto : pas de délai d'attente), plafond respecté.
    const today = new Date(env.clock.now().getTime() + 3_600_000).toISOString().slice(0, 10);
    const claim = (payload: object) =>
      call(env, m.buyer, {
        method: 'POST',
        url: `/v1/insurance/policies/${policy.id}/claims`,
        payload,
      });
    expect(
      (
        await claim({
          occurredOn: today,
          description: 'Choc avec un taxi au rond-point',
          amount: 9_000_000,
        })
      ).body.error.code,
    ).toBe('over_ceiling');
    const declared = await claim({
      occurredOn: today,
      description: 'Choc avec un taxi au rond-point Lumumba, rétroviseur cassé',
      amount: 45_000,
    });
    expect(declared.status, JSON.stringify(declared.body)).toBe(201);
    expect((await mine())[0].claims).toHaveLength(1);

    // Rappel 3 jours avant l'échéance, une seule fois.
    const reminders = async () =>
      (
        await env.pool.query(
          `SELECT 1 FROM notifications WHERE template = 'insurance_due' AND user_id = $1`,
          [m.buyer.userId],
        )
      ).rowCount;
    await sweep(env);
    expect(await reminders()).toBe(0);
    env.clock.set(new Date(Date.parse(`${policy.paidUntil}T09:00:00Z`) - 2 * 86_400_000));
    await sweep(env);
    await sweep(env);
    expect(await reminders()).toBe(1);

    // Session expirée après le saut de date : on se reconnecte. Un autre client ne voit pas le
    // contrat ; résiliation.
    m.buyer = await login(env, m.buyer.phone);
    m.seller = { ...m.seller, ...(await login(env, m.seller.phone)) };
    expect(
      (
        await call(env, m.seller, {
          method: 'POST',
          url: `/v1/insurance/policies/${policy.id}/cancel`,
        })
      ).status,
    ).toBe(404);
    const cancelled = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/insurance/policies/${policy.id}/cancel`,
    });
    expect(cancelled.body.state).toBe('cancelled');
    expect(
      (
        await call(env, m.buyer, {
          method: 'POST',
          url: `/v1/insurance/policies/${policy.id}/premiums`,
          payload: { months: 1 },
        })
      ).body.error.code,
    ).toBe('policy_closed');
  });

  it('santé : sinistre refusé pendant le délai d’attente de 30 jours', async () => {
    const sub = await call(env, m.buyer, {
      method: 'POST',
      url: '/v1/insurance/policies',
      payload: {
        planId: 'sante-essentiel',
        insuredName: 'Prisca Nkounkou',
        insuredPhone: '06 612 34 98',
        months: 1,
      },
    });
    await settle(sub.body.checkoutId);
    const [policy] = await mine();
    const today = new Date(env.clock.now().getTime() + 3_600_000).toISOString().slice(0, 10);
    const res = await call(env, m.buyer, {
      method: 'POST',
      url: `/v1/insurance/policies/${policy.id}/claims`,
      payload: { occurredOn: today, description: 'Consultation et médicaments', amount: 12_000 },
    });
    expect(res.body.error.code).toBe('waiting_period');
  });

  it('espace assureur : file, photos, acceptation, versement, refus, droits', async () => {
    const sub = await call(env, m.buyer, {
      method: 'POST',
      url: '/v1/insurance/policies',
      payload: {
        planId: 'boutique',
        insuredName: 'Boutique Nkounkou',
        insuredPhone: '06 612 34 98',
        detail: 'Marché Tié-Tié, allée 4',
        months: 1,
      },
    });
    await settle(sub.body.checkoutId);
    const [policy] = await mine();
    // Délai d'attente de 15 jours pour la formule boutique.
    env.clock.set(new Date(env.clock.now().getTime() + 20 * 86_400_000));
    m.buyer = await login(env, m.buyer.phone);
    const insurer = await login(env, '06 700 00 01', ['buyer', 'insurer']);
    const today = new Date(env.clock.now().getTime() + 3_600_000).toISOString().slice(0, 10);
    const photo = await uploadFile(env, m.buyer, 'claim_photo');
    const declare = (payload: object) =>
      call(env, m.buyer, {
        method: 'POST',
        url: `/v1/insurance/policies/${policy.id}/claims`,
        payload,
      });
    const first = await declare({
      occurredOn: today,
      description: 'Dégât des eaux : la toiture a cédé, sacs de riz et de farine mouillés',
      amount: 250_000,
      photoUploadIds: [photo],
    });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.photos).toHaveLength(1);
    // L'assureur est prévenu par SMS.
    await sweep(env);
    expect(env.notifier.lastTo(insurer.phone, 'insurance_claim_submitted')).toBeTruthy();
    const second = await declare({
      occurredOn: today,
      description: 'Vol de marchandises sans effraction constatée',
      amount: 90_000,
    });

    // Ni un client ni le support n'ont accès à l'espace assureur.
    expect((await call(env, m.buyer, { method: 'GET', url: '/v1/insurer/claims' })).status).toBe(
      403,
    );
    const support = await login(env, '06 700 00 02', ['buyer', 'support']);
    expect((await call(env, support, { method: 'GET', url: '/v1/insurer/claims' })).status).toBe(
      403,
    );

    const queue = await call(env, insurer, {
      method: 'GET',
      url: '/v1/insurer/claims',
      query: { status: 'submitted' },
    });
    expect(queue.body.items.map((c: { id: string }) => c.id).sort()).toEqual(
      [first.body.id, second.body.id].sort(),
    );
    expect(queue.body.items[0].policy).toMatchObject({ plan: { id: 'boutique' }, state: 'active' });
    const overview = await call(env, insurer, { method: 'GET', url: '/v1/insurer/overview' });
    expect(overview.body.claims.submitted).toBe(2);

    const decide = (id: string, payload: object) =>
      call(env, insurer, { method: 'POST', url: `/v1/insurer/claims/${id}/decision`, payload });
    expect(
      (await decide(first.body.id, { decision: 'accept', approvedAmount: 2_000_000 })).body.error
        .code,
    ).toBe('over_ceiling');
    expect((await decide(second.body.id, { decision: 'reject' })).status).toBe(400);
    const accepted = await decide(first.body.id, {
      decision: 'accept',
      approvedAmount: 200_000,
      note: 'Franchise de 50 000 FCFA déduite',
    });
    expect(accepted.body).toMatchObject({ status: 'accepted', approvedAmount: 200_000 });
    expect((await decide(first.body.id, { decision: 'reject', note: 'Doublon' })).status).toBe(409);
    await decide(second.body.id, { decision: 'reject', note: 'Le vol sans effraction est exclu' });

    // Versement : seulement après acceptation.
    const paid = (id: string) =>
      call(env, insurer, {
        method: 'POST',
        url: `/v1/insurer/claims/${id}/paid`,
        payload: { reference: 'MP2612290001' },
      });
    expect((await paid(second.body.id)).status).toBe(409);
    expect((await paid(first.body.id)).body).toMatchObject({
      status: 'paid',
      payoutReference: 'MP2612290001',
    });

    await sweep(env);
    expect(env.notifier.lastTo(m.buyer.phone, 'insurance_claim_accepted')).toBeTruthy();
    expect(
      env.notifier.lastTo(m.buyer.phone, 'insurance_claim_rejected')!.variables.note,
    ).toContain('exclu');
    expect(env.notifier.lastTo(m.buyer.phone, 'insurance_claim_paid')!.variables.reference).toBe(
      'MP2612290001',
    );
    const claims = (await mine()).find((p: { id: string }) => p.id === policy.id).claims;
    expect(claims.map((c: { status: string }) => c.status).sort()).toEqual(['paid', 'rejected']);
    const { rows } = await env.pool.query(
      `SELECT action FROM audit_logs WHERE entity_type = 'insurance_claim' ORDER BY created_at`,
    );
    expect(rows.map((r) => r.action)).toEqual([
      'insurance.claim_accepted',
      'insurance.claim_rejected',
      'insurance.claim_paid',
    ]);
  });
});

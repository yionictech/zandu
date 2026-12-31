import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  AUTO_PIN_MS,
  createDemoState,
  DEMO_ACCOUNTS,
  DemoApi,
  PICKUP_POINTS,
  TIE_TIE,
} from '@zandu/demo';

/**
 * Démonstration locale de l'application (apps/mobile/src/demo, docs/exploitation/demo-locale.md) :
 * chaque réponse de l'API fictive est validée contre le contrat OpenAPI, comme celles de la vraie
 * API dans contract.test.ts. Si le contrat change, la démonstration doit suivre.
 */
type Doc = {
  paths: Record<string, Record<string, { responses: Record<string, { $ref?: string }> }>>;
};
let doc: Doc;
let ajv: Ajv2020;

beforeAll(async () => {
  doc = parse(
    await readFile(
      fileURLToPath(new URL('../../../docs/api/openapi.yaml', import.meta.url)),
      'utf8',
    ),
  ) as Doc;
  ajv = new Ajv2020({ strict: false, validateSchema: false, allErrors: true });
  (addFormats as unknown as (a: Ajv2020) => void)(ajv);
  ajv.addSchema(doc as object, 'openapi.json');
});

const pointer = (...parts: string[]) =>
  parts.map((p) => p.replace(/~/g, '~0').replace(/\//g, '~1')).join('/');

function expectConforms(path: string, method: string, status: number, body: unknown): void {
  const response = doc.paths[path]?.[method]?.responses[String(status)];
  expect(response, `${method.toUpperCase()} ${path} ${status} absent du contrat`).toBeDefined();
  const ref = response!.$ref
    ? `openapi.json${response!.$ref}/content/application~1json/schema`
    : `openapi.json#/${pointer('paths', path, method, 'responses', String(status), 'content', 'application/json', 'schema')}`;
  if (status === 204 || (status === 202 && body === null)) return;
  const validate = ajv.compile({ $ref: ref });
  expect(
    validate(body),
    `${method.toUpperCase()} ${path} ${status} : ${JSON.stringify(validate.errors)}`,
  ).toBe(true);
}

/** Démonstration à une heure fixe, avec un hasard reproductible. */
function demo() {
  let now = Date.parse('2026-10-29T09:00:00Z');
  let seed = 42;
  const deps = {
    now: () => new Date(now),
    newId: () => randomUUID(),
    random: () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648,
  };
  const api = new DemoApi(createDemoState(deps), deps);
  /** Appel validé contre le contrat ; `path` est le modèle du contrat (« /v1/orders/{id} »). */
  const call = <T = Record<string, any>>(
    token: string | null,
    method: string,
    path: string,
    {
      params = {},
      query = {},
      body = null,
      expect: status,
    }: {
      params?: Record<string, string>;
      query?: Record<string, string>;
      body?: unknown;
      expect?: number;
    } = {},
  ): T => {
    const url = path.replace(/\{(\w+)\}/g, (_m, k: string) => params[k]!);
    const res = api.handle({ method, path: url, query: new URLSearchParams(query), token, body });
    if (status === undefined && res.status >= 400)
      throw new Error(`${method} ${url} → ${res.status} ${JSON.stringify(res.body)}`);
    if (status !== undefined) expect(res.status, JSON.stringify(res.body)).toBe(status);
    if (!path.startsWith('/dev/')) expectConforms(path, method.toLowerCase(), res.status, res.body);
    return res.body as T;
  };
  const login = (phone: string): string => {
    const asked = call(null, 'POST', '/v1/auth/otp/request', { body: { phone } });
    const code = api.state.messages.find((m) => m.template === 'otp_code' && m.recipient === phone)!
      .variables.code;
    return call(null, 'POST', '/v1/auth/otp/verify', {
      body: { challengeId: asked.challengeId, code },
    }).token;
  };
  const lastCode = (phone: string, template: string) =>
    api.state.messages.find((m) => m.recipient === phone && m.template === template)!.variables
      .code!;
  return { api, call, login, lastCode, advance: (ms: number) => (now += ms) };
}

const delivery = {
  mode: 'home',
  zoneId: TIE_TIE,
  recipientName: 'Prisca Nkounkou',
  phone: '06 612 34 98',
  landmark: "Tié-Tié, derrière l'école Saint-Pierre",
  location: { lat: -4.7612, lng: 11.8735, accuracy: 20 },
};

describe('Démonstration locale ⇄ contrat OpenAPI', () => {
  it('données de départ : catalogue, boutiques, commandes à traiter dans chaque espace', () => {
    const { call, login, advance } = demo();
    expect(call(null, 'GET', '/v1/categories')).toHaveLength(20);
    const zones = call<any[]>(null, 'GET', '/v1/delivery/zones');
    expect(zones.find((z) => z.id === TIE_TIE).pickupPoints).toHaveLength(1);
    const all = call(null, 'GET', '/v1/products', { query: { limit: '50' } });
    expect(all.items).toHaveLength(42);
    // Grossiste de démonstration : produits au carton, avec un minimum.
    const wholesalers = call<any>(null, 'GET', '/v1/wholesalers');
    expect(wholesalers.items).toHaveLength(1);
    expect(wholesalers.items[0]).toMatchObject({
      shopName: 'Dépôt du Grand Marché',
      productCount: 5,
    });
    expect(all.items.find((p: any) => p.title.startsWith('Eau minérale'))).toMatchObject({
      packSize: 12,
      minQuantity: 5,
    });
    expect(all.items[0].coverImage).toMatch(/^data:image\/jpeg;base64,/);
    const search = call(null, 'GET', '/v1/products', { query: { q: 'ecouteurs' } });
    expect(search.items.map((p: any) => p.title)).toEqual(['Écouteurs Bluetooth sans fil']);
    const detail = call(null, 'GET', '/v1/products/{id}', { params: { id: search.items[0].id } });
    expect(detail.reviews).toEqual({ average: 4, count: 1 });
    call(null, 'GET', '/v1/products/{id}/reviews', { params: { id: search.items[0].id } });
    call(null, 'GET', '/v1/products/{id}', { params: { id: randomUUID() }, expect: 404 });

    const buyer = login(DEMO_ACCOUNTS.buyer.phone);
    expect(call(buyer, 'GET', '/v1/me').fullName).toBe('Prisca Nkounkou');
    const orders = call(buyer, 'GET', '/v1/orders');
    expect(orders.items.map((o: any) => o.status).sort()).toEqual([
      'completed',
      'completed',
      'paid',
      'preparing',
      'preparing',
      'preparing',
    ]);
    expect(call(buyer, 'GET', '/v1/me/notifications').unread).toBeGreaterThan(0);

    // Cours : forfait déjà pris (séance d'hier à marquer faite) ; nouvelle séance réservée.
    const lessonStart = advance(0);
    const tutor = login(DEMO_ACCOUNTS.tutor.phone);
    const courses = call(null, 'GET', '/v1/lessons/courses', {
      query: { city: 'Pointe-Noire', subject: 'maths' },
    }).items;
    expect(courses.map((c: { price: number }) => c.price)).toEqual([3000, 5000]);
    const bepc = courses[1];
    expect(
      call(null, 'GET', '/v1/lessons/courses/{id}', { params: { id: bepc.id } }).taken,
    ).toHaveLength(2);
    const sessions = call(tutor, 'GET', '/v1/seller/lessons').items;
    expect(sessions.map((s: { status: string }) => s.status)).toEqual([
      'preparing',
      'preparing',
      'preparing',
    ]);
    expect(
      call(tutor, 'POST', '/v1/seller/lessons/{id}/done', {
        params: { id: sessions[1].orderId },
        expect: 409,
      }).error.code,
    ).toBe('lesson_not_finished');
    expect(
      call(tutor, 'POST', '/v1/seller/lessons/{id}/done', { params: { id: sessions[0].orderId } })
        .status,
    ).toBe('delivered');
    const lessonSlot = bepc.slots.find((s: { time: string }) => s.time === '09:00');
    let lessonDay = advance(0) + 2 * 86_400_000;
    while (new Date(lessonDay + 3_600_000).getUTCDay() % 7 !== lessonSlot.day % 7)
      lessonDay += 86_400_000;
    const oneLesson = call(buyer, 'POST', '/v1/lessons/courses/{id}/bookings', {
      params: { id: bepc.id },
      body: {
        date: new Date(lessonDay + 3_600_000).toISOString().slice(0, 10),
        time: '09:00',
        sessions: 1,
        student: 'Junior',
        landmark: 'Lumumba, maison bleue',
      },
      expect: 201,
    });
    expect(oneLesson).toMatchObject({ total: 5000, sessions: 1 });
    call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: oneLesson.checkoutId },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 201,
    });
    advance(20_000);
    expect(
      call(buyer, 'GET', '/v1/orders/{id}', { params: { id: oneLesson.orderIds[0] } }),
    ).toMatchObject({ kind: 'lesson', status: 'preparing' });
    expect(
      call(buyer, 'POST', '/v1/lessons/orders/{id}/cancel', {
        params: { id: oneLesson.orderIds[0] },
      }).status,
    ).toBe('refunded');
    expect(call(tutor, 'GET', '/v1/seller/tutoring').courses).toHaveLength(3);
    advance(lessonStart - advance(0));

    // Vente directe agricole : la productrice, ses récoltes à l'unité, sa fiche.
    const producteurs = call(null, 'GET', '/v1/farms', { query: { crop: 'banane' } }).items;
    expect(producteurs).toHaveLength(1);
    expect(producteurs[0]).toMatchObject({ village: 'Loudima', productCount: 5, minPrice: 700 });
    const recoltes = call(null, 'GET', '/v1/farms/{id}', {
      params: { id: producteurs[0].id },
    }).products;
    expect(recoltes.map((p: { unit: string }) => p.unit).sort()).toEqual([
      'douzaine',
      'kg',
      'regime',
      'sac',
      'tas',
    ]);
    const tomates = recoltes.find((p: { unit: string }) => p.unit === 'tas');
    expect(
      call(null, 'GET', '/v1/products/{id}', { params: { id: tomates.id } }).farm,
    ).toMatchObject({ village: 'Loudima', marketDays: [3, 6] });
    const farmer = login(DEMO_ACCOUNTS.farm.phone);
    expect(
      call(farmer, 'PUT', '/v1/seller/farm', {
        body: { village: 'Loudima', crops: ['cacao'] },
        expect: 400,
      }).error.code,
    ).toBe('bad_crops');
    expect(call(farmer, 'GET', '/v1/seller/farm').profile.crops).toContain('banane');

    // Santé : rendez-vous de demain (sur place) ; agenda du médecin ; rendez-vous payé d'avance.
    const healthStart = advance(0);
    const doctor = login(DEMO_ACCOUNTS.clinic.phone);
    const cabinets = call(null, 'GET', '/v1/health/clinics', {
      query: { city: 'Pointe-Noire', specialty: 'generaliste' },
    }).items;
    expect(cabinets).toHaveLength(1);
    const cab = cabinets[0];
    expect(cab.services.map((s: { price: number }) => s.price)).toEqual([10_000, 8000, 5000]);
    const myVisits = call(buyer, 'GET', '/v1/health/appointments').items;
    expect(myVisits[0]).toMatchObject({ status: 'booked', pay: 'onsite' });
    const agenda = call(doctor, 'GET', '/v1/seller/appointments').items;
    expect(agenda).toHaveLength(2);
    expect(
      call(doctor, 'POST', '/v1/seller/appointments/{id}/done', { params: { id: agenda[0].id } })
        .status,
    ).toBe('done');
    expect(
      call(doctor, 'POST', '/v1/seller/appointments/{id}/done', {
        params: { id: agenda[1].id },
        expect: 409,
      }).error.code,
    ).toBe('not_started');
    // Mercredi prochain (heure du cabinet : 15 h à 18 h)
    let visitDay = advance(0) + 2 * 86_400_000;
    while (new Date(visitDay).getUTCDay() !== 3) visitDay += 86_400_000;
    const visitDate = new Date(visitDay).toISOString().slice(0, 10);
    const slotsDay = call(null, 'GET', '/v1/health/clinics/{id}/slots', {
      params: { id: cab.id },
      query: { date: visitDate, serviceId: cab.services[0].id },
    });
    expect(slotsDay.slots).toHaveLength(14);
    const visit = call(buyer, 'POST', '/v1/health/clinics/{id}/appointments', {
      params: { id: cab.id },
      body: {
        serviceId: cab.services[0].id,
        date: visitDate,
        time: '15:30',
        pay: 'online',
        patient: 'Prisca Nkounkou',
      },
      expect: 201,
    });
    expect(visit).toMatchObject({ total: 10_000 });
    call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: visit.checkoutId },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 201,
    });
    advance(20_000);
    expect(call(buyer, 'GET', '/v1/orders/{id}', { params: { id: visit.orderId } })).toMatchObject({
      kind: 'appointment',
      status: 'preparing',
    });
    expect(
      call(buyer, 'POST', '/v1/health/clinics/{id}/appointments', {
        params: { id: cab.id },
        body: {
          serviceId: cab.services[0].id,
          date: visitDate,
          time: '15:30',
          pay: 'onsite',
          patient: 'Autre',
        },
        expect: 409,
      }).error.code,
    ).toBe('slot_taken');
    expect(
      call(buyer, 'POST', '/v1/health/appointments/{id}/cancel', {
        params: { id: visit.appointmentId },
      }).status,
    ).toBe('cancelled');
    expect(call(buyer, 'GET', '/v1/orders/{id}', { params: { id: visit.orderId } }).status).toBe(
      'refunded',
    );
    expect(call(doctor, 'GET', '/v1/seller/clinic').services).toHaveLength(3);
    advance(healthStart - advance(0));

    const seller = login(DEMO_ACCOUNTS.seller.phone);
    const dashboard = call(seller, 'GET', '/v1/seller/dashboard');
    expect(dashboard.toAccept.count).toBe(1);
    const sellerOrders = call(seller, 'GET', '/v1/seller/orders', {
      query: { status: 'paid,preparing,ready_for_pickup' },
    });
    expect(sellerOrders.items.map((o: any) => o.status).sort()).toEqual([
      'paid',
      'ready_for_pickup',
    ]);
    const balance = call(seller, 'GET', '/v1/seller/balance');
    // Écouteurs 12 500 FCFA, commission électronique 8 % (1 000) : 11 500 reversés.
    expect(balance.payouts.map((p: any) => p.amount)).toEqual([11_500]);

    const rider = login(DEMO_ACCOUNTS.rider.phone);
    expect(call(rider, 'GET', '/v1/rider/deliveries').items).toHaveLength(1);
    expect(call(rider, 'GET', '/v1/rider/history', { query: { period: '7d' } }).delivered).toBe(2);
    call(rider, 'GET', '/v1/rider/me');
  });

  it('parcours complet : achat, paiement, vendeur, livreur en route, remise, avis, argent', () => {
    const { api, call, login, lastCode, advance } = demo();
    const buyer = login(DEMO_ACCOUNTS.buyer.phone);
    const products = call(null, 'GET', '/v1/products', { query: { q: 'ventilateur' } });
    const checkout = call(buyer, 'POST', '/v1/checkouts', {
      body: { items: [{ productId: products.items[0].id, quantity: 1 }], delivery },
      expect: 201,
    });
    // Ventilateur 35 000 + livraison Lumumba → Tié-Tié 1 500.
    expect(checkout.grandTotal).toBe(36_500);
    const orderId = checkout.orders[0].id;
    const payment = call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: checkout.id },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 201,
    });
    expect(call(buyer, 'GET', '/v1/payments/{id}', { params: { id: payment.id } }).status).toBe(
      'pending',
    );
    const again = call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: checkout.id },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 409,
    });
    expect(again.error.code).toBe('payment_in_progress');
    advance(AUTO_PIN_MS);
    expect(call(buyer, 'GET', '/v1/payments/{id}', { params: { id: payment.id } }).status).toBe(
      'succeeded',
    );
    expect(call(buyer, 'GET', '/v1/checkouts/{id}', { params: { id: checkout.id } }).status).toBe(
      'paid',
    );

    const seller = login(DEMO_ACCOUNTS.seller.phone);
    call(seller, 'GET', '/v1/seller/orders/{id}', { params: { id: orderId } });
    call(seller, 'POST', '/v1/seller/orders/{id}/accept', {
      params: { id: orderId },
      body: { readyInMinutes: 30 },
    });
    call(seller, 'POST', '/v1/seller/orders/{id}/ready', { params: { id: orderId } });

    const rider = login(DEMO_ACCOUNTS.rider.phone);
    const mission = call(rider, 'GET', '/v1/rider/deliveries/{id}', { params: { id: orderId } });
    expect(mission.destination.location).toEqual({ lat: -4.7612, lng: 11.8735, accuracy: 20 });
    expect(
      call(rider, 'POST', '/v1/rider/deliveries/{id}/pickup', {
        params: { id: orderId },
        expect: 409,
      }).error.code,
    ).toBe('pickup_not_confirmed');
    call(seller, 'POST', '/v1/seller/orders/{id}/rider-pickup', {
      params: { id: orderId },
      body: { code: '0000' },
      expect: 422,
    });
    call(seller, 'POST', '/v1/seller/orders/{id}/rider-pickup', {
      params: { id: orderId },
      body: { code: mission.pickupCode },
    });
    call(rider, 'POST', '/v1/rider/deliveries/{id}/pickup', { params: { id: orderId } });
    call(rider, 'POST', '/v1/rider/deliveries/{id}/position', {
      params: { id: orderId },
      body: { lat: -4.7761, lng: 11.8635, accuracy: 15 },
    });
    const tracking = call(buyer, 'GET', '/v1/orders/{id}/tracking', { params: { id: orderId } });
    expect(tracking).toMatchObject({ onTheWay: true, etaMinutes: 10 });
    call(rider, 'POST', '/v1/rider/deliveries/{id}/arrived', { params: { id: orderId } });
    call(rider, 'POST', '/v1/rider/deliveries/{id}/contact-attempt', {
      params: { id: orderId },
      expect: 201,
    });
    call(rider, 'POST', '/v1/rider/deliveries/{id}/incident', {
      params: { id: orderId },
      body: { kind: 'other' },
      expect: 201,
    });
    const wrong = call(rider, 'POST', '/v1/rider/deliveries/{id}/handover', {
      params: { id: orderId },
      body: { code: '000000' },
      expect: 422,
    });
    expect(wrong.error.code).toBe('invalid_handover_code');
    call(buyer, 'POST', '/v1/orders/{id}/handover-code', { params: { id: orderId }, expect: 202 });
    const code = lastCode('+242066123498', 'buyer_handover_code');
    call(rider, 'POST', '/v1/rider/deliveries/{id}/handover', {
      params: { id: orderId },
      body: { code },
    });

    const order = call(buyer, 'GET', '/v1/orders/{id}', { params: { id: orderId } });
    expect(order.history.map((h: any) => h.status)).toEqual([
      'pending_payment',
      'paid',
      'preparing',
      'ready_for_pickup',
      'in_delivery',
      'delivered',
    ]);
    call(buyer, 'POST', '/v1/orders/{id}/confirm-receipt', { params: { id: orderId } });
    call(buyer, 'POST', '/v1/order-items/{id}/review', {
      params: { id: order.items[0].itemId },
      body: { rating: 5, tags: ['conforme'] },
      expect: 201,
    });

    const reviews = call(seller, 'GET', '/v1/seller/reviews');
    call(seller, 'POST', '/v1/seller/reviews/{id}/reply', {
      params: { id: reviews.items[0].id },
      body: { text: 'Merci !' },
    });
    const balance = call(seller, 'GET', '/v1/seller/balance');
    // Ventilateur 35 000 (maison, 10 %) : 31 500 reversés.
    expect(balance.payouts[0].amount).toBe(31_500);
    call(seller, 'GET', '/v1/seller/withdrawals');
    expect(call(rider, 'GET', '/v1/rider/history', { query: { period: '30d' } }).delivered).toBe(3);
    call(buyer, 'GET', '/v1/me/notifications');
    call(buyer, 'POST', '/v1/me/notifications/seen');
    expect(api.state.notifications.some((n) => n.template === 'buyer_delivered')).toBe(true);
  });

  it('vendeur : boutique, produits, photos, commission ; nouvelle boutique vérifiée', () => {
    const { api, call, login, advance } = demo();
    const seller = login(DEMO_ACCOUNTS.seller.phone);
    const shop = call(seller, 'GET', '/v1/seller/shop');
    call(seller, 'PATCH', '/v1/seller/shop', { body: { isOpen: false, defaultPrepMinutes: 30 } });
    expect(call(seller, 'GET', '/v1/seller/shop').isOpen).toBe(false);
    call(seller, 'GET', '/v1/seller/kyc');
    const preview = call(seller, 'GET', '/v1/seller/commission-preview', {
      query: { categoryId: '10000000-0000-4000-8000-000000000002', price: '10000' },
    });
    expect(preview).toEqual({ rateBps: 800, commission: 800, net: 9200 });
    const created = call(seller, 'POST', '/v1/seller/products', {
      body: {
        categoryId: '10000000-0000-4000-8000-000000000002',
        title: 'Chargeur rapide 25 W',
        price: 7000,
        stock: 12,
        publish: true,
      },
      expect: 201,
    });
    expect(created.status).toBe('published');
    const upload = call(seller, 'POST', '/v1/uploads', {
      body: { purpose: 'product_photo', contentType: 'image/jpeg', sizeBytes: 1000 },
      expect: 201,
    });
    api.state.uploads[upload.uploadId] = 'file:///photo.jpg';
    const photos = call(seller, 'POST', '/v1/seller/products/{id}/photos', {
      params: { id: created.id },
      body: { uploadId: upload.uploadId },
      expect: 201,
    });
    call(seller, 'DELETE', '/v1/seller/products/{id}/photos/{photoId}', {
      params: { id: created.id, photoId: photos.photos[0].id },
    });
    call(seller, 'PATCH', '/v1/seller/products/{id}', {
      params: { id: created.id },
      body: { stock: 1, status: 'archived' },
    });
    call(seller, 'GET', '/v1/seller/products/{id}', { params: { id: created.id } });
    expect(
      call(seller, 'GET', '/v1/seller/products', { query: { status: 'archived' } }).items,
    ).toHaveLength(1);
    expect(shop.verificationStatus).toBe('verified');

    // Une acheteuse ouvre sa boutique : pièces envoyées, vérification « d'office » en démonstration.
    const newcomer = login('+242065554433');
    call(newcomer, 'GET', '/v1/seller/shop', { expect: 404 });
    call(newcomer, 'POST', '/v1/seller/shop', {
      body: { shopName: 'Chez Nadia', city: 'Pointe-Noire', pickupZoneId: TIE_TIE },
      expect: 201,
    });
    expect(
      call(newcomer, 'POST', '/v1/seller/shop', {
        body: { shopName: 'Encore', city: 'Pointe-Noire', pickupZoneId: TIE_TIE },
        expect: 409,
      }).error.code,
    ).toBe('shop_exists');
    const draft = call(newcomer, 'POST', '/v1/seller/products', {
      body: {
        categoryId: '10000000-0000-4000-8000-000000000007',
        title: 'Gâteau de manioc',
        price: 2000,
        stock: 5,
        publish: true,
      },
      expect: 201,
    });
    expect(draft.status).toBe('pending_review');
    call(newcomer, 'POST', '/v1/seller/kyc-documents', {
      body: { uploadId: randomUUID(), type: 'national_id' },
      expect: 201,
    });
    expect(
      call(newcomer, 'POST', '/v1/seller/kyc-documents', {
        body: { uploadId: randomUUID(), type: 'selfie' },
        expect: 201,
      }).verificationStatus,
    ).toBe('pending_review');
    advance(20_000);
    expect(call(newcomer, 'GET', '/v1/seller/kyc').verificationStatus).toBe('verified');
    expect(
      call(newcomer, 'GET', '/v1/seller/products/{id}', { params: { id: draft.id } }).status,
    ).toBe('published');
  });

  it('écarts : refus, annulation, retour au vendeur, point relais, litige', () => {
    const { call, login, lastCode, advance } = demo();
    const buyer = login(DEMO_ACCOUNTS.buyer.phone);
    const seller = login(DEMO_ACCOUNTS.seller.phone);
    const rider = login(DEMO_ACCOUNTS.rider.phone);
    const products = call(null, 'GET', '/v1/products', { query: { q: 'fer' } });
    const buy = (d: Record<string, unknown> = delivery) => {
      const c = call(buyer, 'POST', '/v1/checkouts', {
        body: { items: [{ productId: products.items[0].id, quantity: 1 }], delivery: d },
        expect: 201,
      });
      call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
        params: { id: c.id },
        body: { operator: 'airtel', phone: '05 612 34 98' },
        expect: 201,
      });
      advance(AUTO_PIN_MS);
      return c.orders[0].id as string;
    };
    const ready = (id: string) => {
      call(seller, 'POST', '/v1/seller/orders/{id}/accept', { params: { id } });
      call(seller, 'POST', '/v1/seller/orders/{id}/ready', { params: { id } });
      const m = call(rider, 'GET', '/v1/rider/deliveries/{id}', { params: { id } });
      call(seller, 'POST', '/v1/seller/orders/{id}/rider-pickup', {
        params: { id },
        body: { code: m.pickupCode },
      });
      call(rider, 'POST', '/v1/rider/deliveries/{id}/pickup', { params: { id } });
    };

    expect(call(buyer, 'POST', '/v1/orders/{id}/cancel', { params: { id: buy() } }).status).toBe(
      'refunded',
    );
    expect(
      call(seller, 'POST', '/v1/seller/orders/{id}/reject', {
        params: { id: buy() },
        body: { reason: 'Rupture de stock' },
      }).status,
    ).toBe('refunded');

    const refused = buy();
    ready(refused);
    call(rider, 'POST', '/v1/rider/deliveries/{id}/arrived', { params: { id: refused } });
    const back = call(rider, 'POST', '/v1/rider/deliveries/{id}/return', {
      params: { id: refused },
      body: { reason: 'refused', note: 'mauvaise couleur' },
    });
    expect(back.failureReason).toBe('colis refusé (mauvaise couleur)');
    call(rider, 'POST', '/v1/rider/deliveries/{id}/returned', {
      params: { id: refused },
      expect: 409,
    });
    call(seller, 'POST', '/v1/seller/orders/{id}/rider-return', {
      params: { id: refused },
      body: { code: back.returnCode },
    });
    expect(
      call(rider, 'POST', '/v1/rider/deliveries/{id}/returned', { params: { id: refused } }).status,
    ).toBe('disputed');

    const relay = buy({
      ...delivery,
      mode: 'pickup_point',
      pickupPointId: PICKUP_POINTS[1].id,
      location: undefined,
    });
    ready(relay);
    expect(
      call(rider, 'POST', '/v1/rider/deliveries/{id}/arrived-at-pickup-point', {
        params: { id: relay },
      }).status,
    ).toBe('awaiting_collection');
    expect(
      call(buyer, 'POST', '/v1/orders/{id}/confirm-receipt', { params: { id: relay } }).status,
    ).toBe('completed');

    const disputed = buy();
    ready(disputed);
    const code = call(buyer, 'POST', '/v1/orders/{id}/disputes', {
      params: { id: disputed },
      body: { reason: 'damaged', description: 'Le fer ne chauffe pas du tout.' },
      expect: 201,
    });
    call(buyer, 'POST', '/v1/disputes/{id}/evidence', {
      params: { id: code.id },
      body: { uploadId: randomUUID() },
      expect: 201,
    });
    call(seller, 'POST', '/v1/seller/orders/{id}/dispute-evidence', {
      params: { id: disputed },
      body: { uploadId: randomUUID() },
      expect: 201,
    });
    const answer = call(seller, 'POST', '/v1/seller/orders/{id}/dispute-response', {
      params: { id: disputed },
      body: { choice: 'exchange', message: 'Je vous l’échange.' },
    });
    expect(answer.sellerChoice).toBe('exchange');

    // Messagerie de la commande : l'acheteur écrit, le vendeur voit un message non lu.
    call(buyer, 'POST', '/v1/orders/{id}/messages', {
      params: { id: disputed },
      body: { body: 'Pouvez-vous passer demain matin ?' },
      expect: 201,
    });
    expect(call(seller, 'GET', '/v1/me/conversations').totalUnread).toBe(1);
    const thread = call(seller, 'GET', '/v1/orders/{id}/messages', { params: { id: disputed } });
    expect(thread.items[0]).toMatchObject({ role: 'buyer', mine: false });
    expect(call(seller, 'GET', '/v1/me/conversations').totalUnread).toBe(0);

    // Numéro Mobile Money finissant par 99 : refusé, comme le simulateur de la recette.
    const c = call(buyer, 'POST', '/v1/checkouts', {
      body: { items: [{ productId: products.items[0].id, quantity: 1 }], delivery },
      expect: 201,
    });
    expect(
      call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
        params: { id: c.id },
        body: { operator: 'mtn', phone: '06 612 34 99' },
        expect: 201,
      }).status,
    ).toBe('failed');
    // Suppression de compte : refusée avec une commande en cours, possible pour un compte neuf.
    expect(call(buyer, 'GET', '/v1/me/deletion').possible).toBe(false);
    const fresh = login('+242064445566');
    expect(call(fresh, 'GET', '/v1/me/deletion').possible).toBe(true);
    const asked = call(fresh, 'POST', '/v1/me/deletion', { expect: 202 });
    call(fresh, 'POST', '/v1/me/deletion/confirm', {
      body: {
        challengeId: asked.challengeId,
        code: lastCode('+242064445566', 'account_deletion_code'),
      },
      expect: 204,
    });
    call(fresh, 'GET', '/v1/me', { expect: 401 });
    call(buyer, 'POST', '/v1/auth/logout');
    call(buyer, 'GET', '/v1/me', { expect: 401 });
  });

  it('restaurants, plats à options et envoi de colis, comme le serveur', () => {
    const { call, login, api, lastCode, advance } = demo();
    const buyer = login(DEMO_ACCOUNTS.buyer.phone);
    // 9 h à Pointe-Noire : le restaurant de démonstration est ouvert.
    const restaurants = call(null, 'GET', '/v1/restaurants', { query: { city: 'Pointe-Noire' } });
    expect(restaurants.items).toHaveLength(1);
    expect(restaurants.items[0]).toMatchObject({ shopName: 'Chez Maman Clarisse', openNow: true });
    const menu = call(null, 'GET', '/v1/products', {
      query: { sellerId: restaurants.items[0].id, limit: '50' },
    });
    const poulet = menu.items.find((p: any) => p.title === 'Poulet DG');
    const dish = call(null, 'GET', '/v1/products/{id}', { params: { id: poulet.id } });
    expect(dish).toMatchObject({ isDish: true });
    expect(dish.options.map((g: any) => g.name)).toEqual(['Taille', 'Accompagnement']);
    call(buyer, 'POST', '/v1/checkouts', {
      body: { items: [{ productId: poulet.id, quantity: 1 }], delivery },
      expect: 422,
    });
    const co = call(buyer, 'POST', '/v1/checkouts', {
      body: {
        items: [{ productId: poulet.id, quantity: 2, options: ['Grand', 'Frites'] }],
        delivery,
      },
      expect: 201,
    });
    expect(co.orders[0].items[0]).toMatchObject({
      title: 'Poulet DG (Grand, Frites)',
      unitPrice: 6000,
      lineTotal: 12000,
    });

    // Points fidélité : gagnés avec la commande terminée de la démonstration, utilisables.
    const card = call(buyer, 'GET', '/v1/me/loyalty');
    expect(card.points).toBeGreaterThan(0);
    expect(card.referralCode).toMatch(/^[A-Z0-9]{6,12}$/);
    call(buyer, 'GET', '/v1/me/loyalty/redeemable', { query: { itemsTotal: '12000' } });
    call(buyer, 'POST', '/v1/checkouts', {
      body: {
        items: [{ productId: poulet.id, quantity: 1, options: ['Normal', 'Riz'] }],
        delivery,
        usePoints: 100,
      },
      expect: 422,
    });
    const fresh = login('+242064440000');
    call(fresh, 'POST', '/v1/me/referral', { body: { code: card.referralCode } });
    expect(call(fresh, 'GET', '/v1/me/loyalty')).toMatchObject({
      referredBy: true,
      canEnterCode: false,
    });

    // Petites annonces : liste, détail, publication, conversation sans numéro.
    const annonces = call(null, 'GET', '/v1/listings', { query: { city: 'Pointe-Noire' } });
    expect(annonces.items.length).toBeGreaterThanOrEqual(4);
    const studio = annonces.items.find((l: { kind: string }) => l.kind === 'housing')!;
    expect(call(null, 'GET', '/v1/listings/{id}', { params: { id: studio.id } }).pricePeriod).toBe(
      'month',
    );
    call(buyer, 'POST', '/v1/listings/{id}/messages', {
      params: { id: studio.id },
      body: { body: 'Bonjour, encore libre ?' },
      expect: 201,
    });
    expect(
      call(buyer, 'GET', '/v1/listings/{id}/messages', { params: { id: studio.id } }).items,
    ).toHaveLength(1);
    expect(call(buyer, 'GET', '/v1/me/listing-conversations').items[0]!.asOwner).toBe(false);
    const mine = call(buyer, 'POST', '/v1/listings', {
      body: {
        kind: 'item',
        title: 'Table en bois massif',
        description: 'Table six places, très bon état, à venir chercher.',
        price: 35_000,
        zoneId: TIE_TIE,
      },
      expect: 201,
    });
    call(buyer, 'POST', '/v1/listings/{id}/close', {
      params: { id: mine.id },
      body: { reason: 'done' },
    });
    expect(call(buyer, 'GET', '/v1/me/listings').items[0]!.status).toBe('closed');

    // Pharmacies de garde : la pharmacie de garde ce soir en tête, 3 boîtes au plus.
    advance(10 * 3_600_000); // 19 h à Pointe-Noire
    const pharmacies = call(null, 'GET', '/v1/pharmacies', { query: { city: 'Pointe-Noire' } });
    expect(pharmacies.items).toHaveLength(2);
    expect(pharmacies.items[0]).toMatchObject({ onDuty: true, openNow: true });
    expect(pharmacies.items[1].onDuty).toBe(false);
    const box = call(null, 'GET', '/v1/products', {
      query: { sellerId: pharmacies.items[0].id, limit: '50' },
    }).items[0];
    call(buyer, 'POST', '/v1/checkouts', {
      body: { items: [{ productId: box.id, quantity: 4 }], delivery },
      expect: 422,
    });
    const pharmacist = login(DEMO_ACCOUNTS.pharmacy.phone);
    const duties = call(pharmacist, 'GET', '/v1/seller/pharmacy/duties').items;
    expect(duties.length).toBeGreaterThan(0);
    call(pharmacist, 'POST', '/v1/seller/pharmacy/duties', {
      body: { startsAt: '2026-11-15T07:00:00.000Z', endsAt: '2026-11-15T19:00:00.000Z' },
      expect: 201,
    });
    call(pharmacist, 'POST', '/v1/seller/pharmacy/duties', {
      body: { startsAt: duties[0].startsAt, endsAt: duties[0].endsAt },
      expect: 422,
    });
    advance(-10 * 3_600_000);

    // Billetterie : agenda, achat, QR codes, contrôle à l'entrée, événement tenu.
    const agenda = call<{ items: Array<Record<string, any>> }>(null, 'GET', '/v1/events', {
      query: { city: 'Pointe-Noire' },
    }).items;
    expect(agenda.length).toBeGreaterThan(0);
    const show = agenda[0]!;
    const eventsStart = advance(0);
    const eventOrder = call(buyer, 'POST', '/v1/events/{id}/orders', {
      params: { id: show.id },
      body: { items: [{ tierId: show.tiers[0].id, quantity: 2 }] },
      expect: 201,
    });
    expect(eventOrder.total).toBe(show.tiers[0].price * 2);
    call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: eventOrder.checkoutId },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 201,
    });
    advance(20_000);
    const myTickets = call(buyer, 'GET', '/v1/events/orders/{id}/tickets', {
      params: { id: eventOrder.orderId },
    }).items;
    expect(myTickets).toHaveLength(2);
    const host = login(DEMO_ACCOUNTS.events.phone);
    advance(Math.max(0, Date.parse(show.startsAt) - advance(0) - 3_600_000));
    const checkIn = (code: string, status?: number) =>
      call(host, 'POST', '/v1/seller/events/{id}/check-in', {
        params: { id: show.id },
        body: { code },
        expect: status,
      });
    expect(checkIn(myTickets[0].qr)).toMatchObject({ valid: true });
    expect(checkIn(myTickets[0].qr, 409).error.code).toBe('already_checked_in');
    expect(call(host, 'GET', '/v1/seller/events/{id}', { params: { id: show.id } })).toMatchObject({
      sold: 2,
      checkedIn: 1,
    });
    advance(8 * 3_600_000);
    expect(
      call(buyer, 'GET', '/v1/orders/{id}', { params: { id: eventOrder.orderId } }),
    ).toMatchObject({ kind: 'event', status: 'delivered' });
    advance(eventsStart - advance(0));

    // Hôtels : recherche aux dates, réservation, code d'arrivée, arrivée le jour J, hôte payé.
    const stayStart = advance(0);
    const congoDay = (days: number) =>
      new Date(stayStart + 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
    const dates = { checkIn: congoDay(2), checkOut: congoDay(4) };
    const hotels = call<{ items: Array<Record<string, any>> }>(null, 'GET', '/v1/hotels', {
      query: { city: 'Pointe-Noire', ...dates, guests: '2' },
    }).items;
    expect(hotels).toHaveLength(2);
    const manguiers = call(null, 'GET', '/v1/hotels/{id}', {
      params: { id: hotels.find((h) => h.kind === 'guesthouse')!.id },
      query: dates,
    });
    const double = manguiers.rooms[0];
    expect(double).toMatchObject({ price: 25_000, left: 4 });
    const stay = call(buyer, 'POST', '/v1/hotels/{id}/bookings', {
      params: { id: manguiers.id },
      body: { roomId: double.id, ...dates, rooms: 1, guests: 2 },
      expect: 201,
    });
    expect(stay).toMatchObject({ total: 50_000, nights: 2 });
    call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: stay.checkoutId },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 201,
    });
    advance(20_000);
    const hostess = login(DEMO_ACCOUNTS.hotel.phone); // l'appel fait avancer la démonstration
    const stayCode = lastCode('+242066123498', 'stay_code');
    expect(call(hostess, 'GET', '/v1/seller/stays').items[0]).toMatchObject({
      orderId: stay.orderId,
      nights: 2,
    });
    const arrive = (status?: number) =>
      call(hostess, 'POST', '/v1/seller/orders/{id}/job-done', {
        params: { id: stay.orderId },
        body: { code: stayCode },
        expect: status,
      });
    expect(arrive(409).error.code).toBe('arrival_closed');
    advance(2 * 86_400_000);
    expect(arrive()).toMatchObject({ status: 'delivered' });
    advance(49 * 3_600_000);
    expect(call(buyer, 'GET', '/v1/orders/{id}', { params: { id: stay.orderId } })).toMatchObject({
      kind: 'stay',
      status: 'completed',
    });
    advance(stayStart - advance(0));

    // Location de voitures : recherche aux dates, location avec chauffeur, retrait, retour.
    const rentStart = advance(0);
    const rentDay = (days: number) =>
      new Date(rentStart + 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
    const rentDates = { start: rentDay(1), end: rentDay(3) };
    const cars = call<{ items: Array<Record<string, any>> }>(null, 'GET', '/v1/rentals/vehicles', {
      query: { city: 'Pointe-Noire', ...rentDates, driver: 'true' },
    }).items;
    expect(cars.map((c) => c.name)).not.toContain('Pick-up double cabine');
    const berline = cars.find((c) => c.category === 'berline')!;
    expect(berline).toMatchObject({ price: 30_000, available: true, deposit: 100_000 });
    const rent = call(buyer, 'POST', '/v1/rentals/vehicles/{id}/bookings', {
      params: { id: berline.id },
      body: { ...rentDates, driver: true },
      expect: 201,
    });
    expect(rent).toMatchObject({ total: 80_000, days: 2 });
    call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: rent.checkoutId },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 201,
    });
    advance(20_000);
    const renter = login(DEMO_ACCOUNTS.rental.phone);
    const rentCode = lastCode('+242066123498', 'rental_code');
    expect(
      call(null, 'GET', '/v1/rentals/vehicles/{id}', {
        params: { id: berline.id },
        query: rentDates,
      }).available,
    ).toBe(false);
    const pickupCar = (status?: number) =>
      call(renter, 'POST', '/v1/seller/orders/{id}/job-done', {
        params: { id: rent.orderId },
        body: { code: rentCode },
        expect: status,
      });
    expect(pickupCar(409).error.code).toBe('arrival_closed');
    advance(86_400_000);
    expect(pickupCar()).toMatchObject({ status: 'preparing' });
    expect(call(renter, 'GET', '/v1/seller/rentals').items[0].pickedUpAt).toBeTruthy();
    advance(2 * 86_400_000);
    expect(
      call(renter, 'POST', '/v1/seller/rentals/{id}/return', { params: { id: rent.orderId } }),
    ).toMatchObject({ status: 'delivered' });
    advance(49 * 3_600_000);
    expect(call(buyer, 'GET', '/v1/orders/{id}', { params: { id: rent.orderId } })).toMatchObject({
      kind: 'rental',
      status: 'completed',
    });
    advance(rentStart - advance(0));

    // Cagnotte : don par Mobile Money, la page publique se met à jour ; nouvelle cagnotte close.
    const potStart = advance(0);
    const pot = call(null, 'GET', '/v1/pots/{code}', { params: { code: 'GRACE7' } });
    expect(pot).toMatchObject({ collected: 185_000, donors: 6, status: 'open', mine: false });
    const gift = call(buyer, 'POST', '/v1/pots/{code}/donations', {
      params: { code: 'GRACE7' },
      body: { amount: 15_000, message: 'Félicitations !' },
      expect: 201,
    });
    expect(
      call(buyer, 'GET', '/v1/checkouts/{id}', { params: { id: gift.checkoutId } }),
    ).toMatchObject({ amountToPay: 15_000, orders: [] });
    call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: gift.checkoutId },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 201,
    });
    advance(20_000);
    const afterGift = call(buyer, 'GET', '/v1/pots/{code}', { params: { code: 'GRACE7' } });
    expect(afterGift).toMatchObject({ collected: 200_000, donors: 7 });
    expect(afterGift.donations[0]).toMatchObject({ amount: 15_000, message: 'Félicitations !' });
    const myPot = call(buyer, 'POST', '/v1/pots', {
      body: {
        title: 'Anniversaire de Maman',
        purpose: 'anniversaire',
        deadline: new Date(advance(0) + 5 * 86_400_000).toISOString().slice(0, 10),
        payoutOperator: 'airtel',
      },
      expect: 201,
    });
    expect(call(buyer, 'GET', '/v1/pots').items[0]).toMatchObject({ id: myPot.id, mine: true });
    expect(call(buyer, 'POST', '/v1/pots/{id}/close', { params: { id: myPot.id } }).status).toBe(
      'closed',
    );
    expect(
      call(buyer, 'POST', '/v1/pots/{code}/donations', {
        params: { code: myPot.code },
        body: { amount: 1000 },
        expect: 409,
      }).error.code,
    ).toBe('pot_closed');

    // Tontine : l'acheteuse est la bénéficiaire du tour en cours ; elle confirme une part.
    const tontines = call(buyer, 'GET', '/v1/tontines').items;
    expect(tontines[0]).toMatchObject({ status: 'active', members: 4, amount: 10_000 });
    const tn = call(buyer, 'GET', '/v1/tontines/{id}', { params: { id: tontines[0].id } });
    expect(tn.currentRound).toBe(1);
    const myRound = tn.rounds[1];
    expect(myRound.beneficiaryId).toBe(tn.members.find((m: { isMe: boolean }) => m.isMe).userId);
    const toConfirm = myRound.payments.find((p: { declaredAt: string | null }) => p.declaredAt);
    const confirmed = call(buyer, 'POST', '/v1/tontines/{id}/rounds/{round}/confirm', {
      params: { id: tn.id, round: '1' },
      body: { payerId: toConfirm.payerId },
    });
    expect(
      confirmed.rounds[1].payments.find((p: { payerId: string }) => p.payerId === toConfirm.payerId)
        .confirmedAt,
    ).toBeTruthy();
    const declared = call(buyer, 'POST', '/v1/tontines/{id}/rounds/{round}/declare', {
      params: { id: tn.id, round: '2' },
      body: { reference: 'MP-9000' },
    });
    expect(
      declared.rounds[2].payments.find(
        (p: { payerId: string }) => p.payerId === myRound.beneficiaryId,
      ),
    ).toMatchObject({ reference: 'MP-9000' });
    expect(
      call(buyer, 'POST', '/v1/tontines/{id}/rounds/{round}/confirm', {
        params: { id: tn.id, round: '2' },
        body: { payerId: myRound.beneficiaryId },
        expect: 403,
      }).error.code,
    ).toBe('not_beneficiary');
    const newTontine = call(buyer, 'POST', '/v1/tontines', {
      body: { name: 'Tontine de la famille', amount: 5000, frequency: 'monthly', maxMembers: 5 },
      expect: 201,
    });
    expect(newTontine).toMatchObject({ status: 'forming', potAmount: 0 });
    expect(
      call(buyer, 'POST', '/v1/tontines/{id}/start', {
        params: { id: newTontine.id },
        body: { startDate: new Date(advance(0) + 86_400_000).toISOString().slice(0, 10) },
        expect: 409,
      }).error.code,
    ).toBe('not_enough_members');
    advance(potStart - advance(0));

    // Pressing : pièces, collecte, prêt, retour avec le code du client.
    const pressings = call(null, 'GET', '/v1/pressings', { query: { city: 'Pointe-Noire' } }).items;
    expect(pressings[0]).toMatchObject({ priceFrom: 700, minOrder: 3000 });
    const pieces = call(null, 'GET', '/v1/products', {
      query: { sellerId: pressings[0].id, limit: '50' },
    }).items;
    const at10 = new Date(advance(0) + 86_400_000).toISOString().slice(0, 10) + 'T09:00:00.000Z';
    const laundry = call(buyer, 'POST', '/v1/laundry/orders', {
      body: {
        sellerId: pressings[0].id,
        items: pieces.slice(0, 3).map((p: { id: string }) => ({ productId: p.id, quantity: 2 })),
        collectAt: at10,
        zoneId: TIE_TIE,
        landmark: "Tié-Tié, derrière l'école Saint-Pierre",
      },
      expect: 201,
    });
    call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: laundry.checkoutId },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 201,
    });
    advance(20_000);
    const presser = login(DEMO_ACCOUNTS.pressing.phone);
    call(presser, 'POST', '/v1/seller/laundry/{id}/ready', {
      params: { id: laundry.orderId },
      expect: 409,
    });
    call(presser, 'POST', '/v1/seller/laundry/{id}/collected', { params: { id: laundry.orderId } });
    call(presser, 'POST', '/v1/seller/laundry/{id}/ready', { params: { id: laundry.orderId } });
    const laundryCode = lastCode('+242066123498', 'laundry_code');
    const returned = call(presser, 'POST', '/v1/seller/orders/{id}/job-done', {
      params: { id: laundry.orderId },
      body: { code: laundryCode },
    });
    expect(returned.status).toBe('delivered');
    expect(
      call(buyer, 'GET', '/v1/orders/{id}', { params: { id: laundry.orderId } }).laundry,
    ).toMatchObject({ pieces: 6, readyAt: expect.any(String) });

    // Gaz et eau : bouteille en consigne, abonnement, rappel, recommande en un geste.
    const gasItems = call(null, 'GET', '/v1/products', {
      query: { categoryId: '10000000-0000-4000-8000-000000000013', limit: '50' },
    }).items;
    expect(gasItems).toHaveLength(2);
    const big = gasItems.find((p: { title: string }) => p.title.includes('12,5'));
    const { mode: _home, ...refillDelivery } = delivery;
    const sub = call(buyer, 'POST', '/v1/refills/subscriptions', {
      body: {
        productId: big.id,
        options: ['Consigne'],
        quantity: 1,
        everyDays: 14,
        firstAt: new Date(advance(0) + 3_600_000).toISOString(),
        delivery: refillDelivery,
      },
      expect: 201,
    });
    expect(sub).toMatchObject({ due: false, everyDays: 14 });
    advance(2 * 3_600_000);
    expect(call(buyer, 'GET', '/v1/refills/subscriptions').items[0].due).toBe(true);
    const refillCheckout = call(buyer, 'POST', '/v1/refills/subscriptions/{id}/order', {
      params: { id: sub.id },
      expect: 201,
    });
    expect(refillCheckout.orders[0].items[0].unitPrice).toBe(24_500);
    expect(call(buyer, 'GET', '/v1/refills/subscriptions').items[0].due).toBe(false);
    call(buyer, 'DELETE', '/v1/refills/subscriptions/{id}', { params: { id: sub.id } });
    advance(-2 * 3_600_000);

    // Billets de bus : recherche, deux places, paiement, codes, embarquement, départ.
    expect(call(null, 'GET', '/v1/bus/cities').items).toContain('Dolisie');
    const trips = call(null, 'GET', '/v1/bus/trips', {
      query: { from: 'Pointe-Noire', to: 'Brazzaville', date: '2026-10-30' },
    }).items;
    expect(trips).toHaveLength(2);
    const booked = call(buyer, 'POST', '/v1/bus/bookings', {
      body: {
        tripId: trips[0].id,
        passengers: [
          { name: 'Prisca Nkounkou', phone: '06 612 34 98' },
          { name: 'Grâce Nkounkou', phone: '05 300 11 22' },
        ],
      },
      expect: 201,
    });
    expect(booked.seats).toEqual([1, 2]);
    call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: booked.checkoutId },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 201,
    });
    advance(AUTO_PIN_MS + 1);
    expect(call(buyer, 'GET', '/v1/orders/{id}', { params: { id: booked.orderId } })).toMatchObject(
      { kind: 'ticket', status: 'preparing', total: 24_000 },
    );
    expect(
      call(buyer, 'GET', '/v1/bus/orders/{id}/tickets', { params: { id: booked.orderId } }).items,
    ).toHaveLength(2);
    const busCo = login(DEMO_ACCOUNTS.bus.phone);
    const code = lastCode('+242053001122', 'ticket_code');
    expect(
      call(busCo, 'POST', '/v1/seller/bus/trips/{id}/board', {
        params: { id: trips[0].id },
        body: { code },
      }).seat,
    ).toBe(2);
    expect(
      call(busCo, 'GET', '/v1/seller/bus/trips/{id}/passengers', { params: { id: trips[0].id } })
        .items,
    ).toHaveLength(2);
    expect(call(busCo, 'GET', '/v1/seller/bus/trips').items.length).toBeGreaterThan(0);
    call(busCo, 'POST', '/v1/seller/bus/trips', {
      body: {
        fromCity: 'Pointe-Noire',
        toCity: 'Nkayi',
        departsAt: '2026-10-31T06:00:00.000Z',
        durationMinutes: 300,
        fare: 7_000,
        seats: 18,
        departurePoint: 'Gare routière du Grand Marché',
      },
      expect: 201,
    });

    // Assurances : contrat santé de la démo (actif), moto souscrite et payée → attestation.
    const contrats = call(buyer, 'GET', '/v1/insurance/policies').items;
    expect(contrats[0]).toMatchObject({ plan: { id: 'sante-essentiel' }, state: 'active' });
    const moto = call(buyer, 'POST', '/v1/insurance/policies', {
      body: {
        planId: 'moto-tiers',
        insuredName: 'Prisca Nkounkou',
        insuredPhone: '06 612 34 98',
        detail: 'PN 4521 CD',
        months: 3,
      },
      expect: 201,
    });
    expect(moto.total).toBe(7_500);
    call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: moto.checkoutId },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 201,
    });
    advance(AUTO_PIN_MS + 1);
    const motoPolicy = call(buyer, 'GET', '/v1/insurance/policies').items.find(
      (p: { id: string }) => p.id === moto.policyId,
    );
    expect(motoPolicy.state).toBe('active');
    expect(motoPolicy.certificateNumber).toMatch(/^ZA-/);

    // Démarches : guide, dossier passeport de la démo (3/6 pièces), une pièce de plus.
    expect(call(null, 'GET', '/v1/procedures').items.length).toBe(9);
    const dossiers = call(buyer, 'GET', '/v1/me/procedures').items;
    expect(dossiers[0]).toMatchObject({ procedure: { id: 'passeport' }, ready: false });
    expect(
      call(buyer, 'PATCH', '/v1/me/procedures/{id}', {
        params: { id: dossiers[0].id },
        body: { piecesDone: [...dossiers[0].piecesDone, 'Certificat de nationalité'] },
      }).piecesDone,
    ).toHaveLength(4);

    // Covoiturage : recherche à part des cars, voiture de 3 places, 7 places au plus.
    const rides = call(null, 'GET', '/v1/bus/trips', {
      query: { from: 'Pointe-Noire', to: 'Dolisie', date: '2026-10-30', mode: 'carpool' },
    }).items;
    expect(rides).toHaveLength(1);
    expect(rides[0]).toMatchObject({ mode: 'carpool', seats: 3, company: { verified: true } });
    const carpooler = login(DEMO_ACCOUNTS.driver.phone);
    expect(
      call(carpooler, 'POST', '/v1/seller/bus/trips', {
        body: {
          fromCity: 'Pointe-Noire',
          toCity: 'Nkayi',
          departsAt: '2026-10-31T06:00:00.000Z',
          durationMinutes: 240,
          fare: 5_000,
          seats: 8,
          departurePoint: 'Rond-point Lumumba',
        },
        expect: 422,
      }).error.code,
    ).toBe('bad_seats');

    // Artisans : demande de devis, devis, paiement, travail terminé avec le code du client.
    const artisans = call(null, 'GET', '/v1/artisans', { query: { city: 'Pointe-Noire' } });
    expect(artisans.items[0].shopName).toBe('Malonga Services');
    const prestation = call(null, 'GET', '/v1/products', {
      query: { sellerId: artisans.items[0].id, limit: '50' },
    }).items[0];
    expect(
      call(null, 'GET', '/v1/products/{id}', { params: { id: prestation.id } }).isService,
    ).toBe(true);
    const asked = call(buyer, 'POST', '/v1/bookings', {
      body: {
        productId: prestation.id,
        description: 'Fuite sous l’évier',
        zoneId: TIE_TIE,
        landmark: 'École Saint-Pierre',
        wantedAt: new Date(Date.parse('2026-10-30T09:00:00Z')).toISOString(),
      },
      expect: 201,
    });
    const pro = login('+242061000005');
    call(pro, 'GET', '/v1/seller/bookings');
    call(pro, 'POST', '/v1/seller/bookings/{id}/quote', {
      params: { id: asked.id },
      body: { amount: 15_000, slotAt: '2026-10-30T10:00:00Z' },
    });
    const accepted = call(buyer, 'POST', '/v1/bookings/{id}/accept', {
      params: { id: asked.id },
      expect: 201,
    });
    const bookingPay = call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: accepted.checkoutId },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 201,
    });
    call(null, 'POST', '/dev/simulator/collections/{id}/{outcome}', {
      params: { id: bookingPay.id, outcome: 'approve' },
    });
    const bookingCode = lastCode('+242066123498', 'booking_code');
    expect(
      call(pro, 'POST', '/v1/seller/orders/{id}/job-done', {
        params: { id: accepted.orderId },
        body: { code: bookingCode },
      }).status,
    ).toBe('delivered');

    // Recharges et factures : catalogue, facture d'eau, électricité prépayée avec code.
    const catalog = call(null, 'GET', '/v1/services/catalog');
    expect(catalog.bundles.length).toBeGreaterThan(0);
    const bill = call(buyer, 'GET', '/v1/services/bills/lookup', {
      query: { billerId: 'lcde', reference: 'AB12345' },
    });
    expect(bill.amountDue).toBe(8_450);
    const power = call(buyer, 'POST', '/v1/services', {
      body: { type: 'bill', billerId: 'e2c-prepaid', reference: '12345678901', amount: 10_000 },
      expect: 201,
    });
    const powerPay = call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: power.checkoutId },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 201,
    });
    call(null, 'POST', '/dev/simulator/collections/{id}/{outcome}', {
      params: { id: powerPay.id, outcome: 'approve' },
    });
    const done = call(buyer, 'GET', '/v1/orders/{id}', { params: { id: power.orderId } });
    expect(done).toMatchObject({ kind: 'service', status: 'completed', total: 10_150 });
    expect(done.service.token).toMatch(/^\d{4}(-\d{4}){4}$/);

    // Moto-taxi : prix, course payée, visible dans les courses disponibles, acceptée.
    const from = { lat: -4.7761, lng: 11.8635 };
    const to = { lat: -4.7612, lng: 11.8735 };
    const rq = call(buyer, 'GET', '/v1/rides/quote', {
      query: {
        fromLat: String(from.lat),
        fromLng: String(from.lng),
        toLat: String(to.lat),
        toLng: String(to.lng),
      },
    });
    const zonesForRide = call<any[]>(null, 'GET', '/v1/delivery/zones');
    const ride = call(buyer, 'POST', '/v1/rides', {
      body: {
        pickup: { zoneId: zonesForRide[0].id, landmark: 'Rond-point', location: from },
        destination: { zoneId: TIE_TIE, landmark: 'École', location: to },
      },
      expect: 201,
    });
    expect(ride.total).toBe(rq.price);
    const ridePay = call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: ride.checkoutId },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 201,
    });
    call(null, 'POST', '/dev/simulator/collections/{id}/{outcome}', {
      params: { id: ridePay.id, outcome: 'approve' },
    });
    const driver = login(DEMO_ACCOUNTS.rider.phone);
    const offers = call(driver, 'GET', '/v1/rider/offers');
    expect(offers.items.map((o: any) => o.orderId)).toContain(ride.orderId);
    const taken = call(driver, 'POST', '/v1/rider/offers/{id}/accept', {
      params: { id: ride.orderId },
    });
    expect(taken).toMatchObject({ kind: 'ride', status: 'assigned' });
    call(buyer, 'POST', '/v1/rides/{id}/rider-pickup', {
      params: { id: ride.orderId },
      body: { code: taken.pickupCode },
    });
    expect(call(buyer, 'GET', '/v1/rides').items[0].trip.distanceMeters).toBeGreaterThan(0);

    // Envoi de colis : prix, création, paiement ; la course part au livreur de démonstration.
    const zones = call<any[]>(null, 'GET', '/v1/delivery/zones');
    const lumumba = zones.find((z) => z.name.startsWith('Lumumba')).id;
    const quote = call(buyer, 'GET', '/v1/parcels/quote', {
      query: { fromZoneId: lumumba, toZoneId: TIE_TIE, size: 'medium' },
    });
    const parcel = call(buyer, 'POST', '/v1/parcels', {
      body: {
        size: 'medium',
        description: 'Documents',
        pickup: {
          name: 'Prisca N.',
          zoneId: lumumba,
          phone: '06 612 34 98',
          landmark: 'Rond-point Lumumba',
        },
        recipient: {
          name: 'Grâce M.',
          zoneId: TIE_TIE,
          phone: '05 512 12 12',
          landmark: 'École Saint-Pierre',
        },
      },
      expect: 201,
    });
    expect(parcel.total).toBe(quote.price);
    const payment = call(buyer, 'POST', '/v1/checkouts/{id}/payments', {
      params: { id: parcel.checkoutId },
      body: { operator: 'mtn', phone: '06 612 34 98' },
      expect: 201,
    });
    call(null, 'POST', '/dev/simulator/collections/{id}/{outcome}', {
      params: { id: payment.id, outcome: 'approve' },
    });
    const sent = call(buyer, 'GET', '/v1/parcels');
    expect(sent.items[0]).toMatchObject({ kind: 'parcel', status: 'ready_for_pickup' });
    const tracking = call(buyer, 'GET', '/v1/orders/{id}/tracking', {
      params: { id: parcel.orderId },
    });
    expect(tracking).toMatchObject({ deliveryStatus: 'assigned', pickupConfirmed: false });
    expect(api.state.orders.find((o) => o.id === parcel.orderId)!.sellerId).toBeTruthy();
    expect(
      call(buyer, 'POST', '/v1/parcels/{id}/cancel', { params: { id: parcel.orderId } }),
    ).toMatchObject({
      status: 'refunded',
    });
    // Le car est parti : billets « remis » (48 h de réclamation).
    advance(2 * 86_400_000);
    expect(call(buyer, 'GET', '/v1/orders/{id}', { params: { id: booked.orderId } }).status).toBe(
      'delivered',
    );
  });
});

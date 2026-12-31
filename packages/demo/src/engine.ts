import type { components, paths } from '@zandu/api-client';
import {
  arrivalMinutes,
  distanceMeters,
  allocatePoints,
  DomainError,
  earnedPoints,
  rideQuote,
  airtimeAmount,
  BILLERS,
  billerById,
  billPrice,
  billReference,
  bundleById,
  DATA_BUNDLES,
  DIGITAL,
  topupPrice,
  assertBudget,
  ERRAND,
  errandSettlement,
  isInCongo,
  LOYALTY,
  maxRedeemable,
  redeemablePoints,
  isOpenAt,
  lineCommission,
  normalizeDishOptions,
  parseCongoMobile,
  resolveDishOptions,
  titleWithOptions,
  BUS,
  seatLabel,
  TRAIN,
  trainSeat,
  tripLimits,
  certificateNumber,
  checkClaim,
  extendPaidUntil,
  INSURANCE,
  INSURANCE_PLANS,
  insurancePrice,
  policyState,
  premiumReminderDue,
  normalizePieces,
  procedureReminderDue,
  PROCEDURE_LIMITS,
  PROCEDURES,
  checkDuty,
  currentDuty,
  nextDuty,
  PHARMACY,
  freeSeats,
  ticketCode,
  checkInOpen,
  codeFromQr,
  eventCancellable,
  EVENTS,
  ticketQr,
  nextRefillAt,
  REFILL,
  refillReminderDue,
  validFirstRefill,
  collectOverdue,
  LAUNDRY,
  validCollectSlot,
  arrivalOpen,
  congoDate,
  nightsOf,
  pickupOpen,
  appointmentCancellable,
  checkHarvestDate,
  normalizeCrops,
  normalizeMarketDays,
  appointmentDoneOpen,
  appointmentStart,
  appointmentUnconfirmed,
  daySlots,
  HEALTH,
  normalizeHours,
  reminderDue,
  lessonCancellable,
  lessonStart,
  lessonDoneOpen,
  lessonEnd,
  LESSONS,
  lessonSchedule,
  lessonUnconfirmed,
  normalizeSlots,
  rentalCancellable,
  rentalDatesError,
  rentalDays,
  rentalNoShow,
  RENTALS,
  rentalTotal,
  stayCancellable,
  stayDatesError,
  stayNights,
  stayNoShow,
  withDriver,
  STAYS,
  currentRound,
  drawOrder,
  POTS,
  potSettlement,
  PRESCRIPTIONS,
  WHOLESALE,
  quoteStillValid,
  quoteTotal,
  roundDueDate,
  shareCode,
  formatXaf,
  TONTINES,
} from '@zandu/domain';
import {
  CATEGORIES,
  commissionRateBps,
  COURIER_PARTNER,
  deliveryRate,
  PICKUP_POINTS,
  ZONES,
} from './reference.js';
import { DEMO_PHOTOS } from './photos.js';
import type { DCheckout, DemoState, DOrder, DProduct, DShop, DUser, OrderStatus } from './state.js';

/**
 * API de démonstration (docs/exploitation/demo-locale.md) : répond aux mêmes routes que l'API
 * Zandu, avec les mêmes formes de réponse, mais sur des données fictives gardées dans le
 * téléphone. Elle reprend les règles visibles du parcours (commission, frais de livraison, codes
 * de retrait et de remise, séquestre) sans serveur, base ni Mobile Money.
 *
 * Simplifications assumées : le support n'existe pas (la course est confiée d'office au livreur
 * de démonstration quand la commande est prête), le code de paiement Mobile Money est validé tout
 * seul au bout de quelques secondes, et les pièces d'identité sont acceptées d'office.
 */
type S = components['schemas'];
type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
/** Corps de réponse JSON d'une route, tel que le contrat le décrit. */
type Ok<P extends keyof paths, M extends Method, C extends number = 200> = paths[P][M] extends {
  responses: infer R;
}
  ? C extends keyof R
    ? R[C] extends { content: { 'application/json': infer T } }
      ? T
      : never
    : never
  : never;

export interface EngineDeps {
  now(): Date;
  newId(): string;
  random(): number;
}

export interface DemoRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  token: string | null;
  body: unknown;
}

export interface DemoResponse {
  status: number;
  body: unknown;
}

/** Démonstration : délai de l'assureur pour instruire un sinistre, puis pour le régler. */
const DEMO_CLAIM_STEP_MS = 2 * 60_000;
/** Ordonnances : la pharmacie de démonstration répond par un devis 2 minutes après l'envoi. */
const DEMO_RX_QUOTE_MS = 2 * 60_000;
/** Rayon « Santé et pharmacie » (produit interne des ordonnances). */
const RX_CATEGORY = '10000000-0000-4000-8000-000000000011';
const DEMO_RX_LINES: S['PrescriptionLine'][] = [
  { name: 'Amoxicilline 500 mg, boîte de 12', quantity: 1, unitPrice: 3_500 },
  { name: 'Paracétamol 500 mg', quantity: 2, unitPrice: 800, substitute: true },
];

export class DemoError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const notFound = (what: string) => new DemoError(404, 'not_found', `${what} introuvable`);
const conflict = (code: string, message: string) => new DemoError(409, code, message);

/** Délai avant que le « PIN Mobile Money » de démonstration soit validé tout seul. */
export const AUTO_PIN_MS = 5_000;
const PAYMENT_TTL_MS = 10 * 60_000;
const ACCEPT_HOURS = 24;
const DUTY_ERRORS: Record<string, string> = {
  invalid_period: 'La fin doit venir après le début',
  too_long: `Une garde dure au plus ${PHARMACY.maxDutyHours / 24} jours`,
  in_past: 'Cette garde est déjà terminée',
  too_far: `Gardes déclarées au plus ${PHARMACY.horizonDays} jours à l'avance`,
  overlap: 'Cette garde chevauche une garde déjà déclarée',
};
const TRANSPORT_CATEGORY = '10000000-0000-4000-8000-000000000010';
const DISPUTE_WINDOW_HOURS = 48;
const ABSENT_WAIT_MINUTES = 10;
const HANDOVER_MAX_ATTEMPTS = 5;
/** Le livreur de démonstration, à qui les courses sont confiées. */
export const DEMO_RIDER_PHONE = '+242068000000';
const ESCROW: OrderStatus[] = [
  'paid',
  'preparing',
  'ready_for_pickup',
  'in_delivery',
  'awaiting_collection',
  'delivered',
  'disputed',
];

type Handler = (r: Ctx) => unknown;
interface Ctx {
  params: Record<string, string>;
  query: URLSearchParams;
  body: Record<string, unknown>;
  token: string | null;
  user(): DUser;
}

/** Choix d'un plat (même règles que le serveur), erreurs en 422 comme l'API. */
function dishChoices(product: DProduct, chosen: string[] | undefined) {
  try {
    return resolveDishOptions(product.options ?? null, chosen);
  } catch (error) {
    if (error instanceof DomainError) throw new DemoError(422, error.code, error.message);
    throw error;
  }
}

/** Options saisies par le restaurant, vérifiées comme sur le serveur (400). */
function dishOptionsOf(value: unknown): S['DishOptions'] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  try {
    return normalizeDishOptions(value as S['DishOptions']);
  } catch (error) {
    if (error instanceof DomainError) throw new DemoError(400, error.code, error.message);
    throw error;
  }
}

export class DemoApi {
  private readonly routes: Array<{
    method: string;
    pattern: RegExp;
    keys: string[];
    run: Handler;
    status: number;
  }> = [];

  constructor(
    public state: DemoState,
    private readonly deps: EngineDeps,
  ) {
    this.register();
  }

  // ---------------------------------------------------------------- outils

  private now(): Date {
    return this.deps.now();
  }
  private iso(offsetMs = 0): string {
    return new Date(this.now().getTime() + offsetMs).toISOString();
  }
  private digits(n: number): string {
    let out = '';
    for (let i = 0; i < n; i++) out += Math.floor(this.deps.random() * 10);
    return out;
  }
  private publicRef(): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = 'ZD-';
    for (let i = 0; i < 8; i++) out += alphabet[Math.floor(this.deps.random() * alphabet.length)];
    return out;
  }

  private on(method: string, path: string, run: Handler, status = 200): void {
    const keys: string[] = [];
    const pattern = new RegExp(
      `^${path.replace(/\{(\w+)\}/g, (_m, key: string) => {
        keys.push(key);
        return '([^/]+)';
      })}$`,
    );
    this.routes.push({ method, pattern, keys, run, status });
  }

  /** Traite une requête comme le ferait l'API : réponse JSON ou erreur au format du contrat. */
  handle(request: DemoRequest): DemoResponse {
    this.tick();
    const route = this.routes.find(
      (r) => r.method === request.method.toUpperCase() && r.pattern.test(request.path),
    );
    if (!route)
      return error(
        new DemoError(404, 'not_found', `Pas disponible en démonstration : ${request.path}`),
      );
    const match = route.pattern.exec(request.path)!;
    const params = Object.fromEntries(
      route.keys.map((k, i) => [k, decodeURIComponent(match[i + 1]!)]),
    );
    const ctx: Ctx = {
      params,
      query: request.query,
      body: (request.body ?? {}) as Record<string, unknown>,
      token: request.token,
      user: () => {
        const userId = request.token ? this.state.sessions[request.token] : undefined;
        const user = this.state.users.find((u) => u.id === userId);
        if (!user) throw new DemoError(401, 'unauthorized', 'Connectez-vous pour continuer');
        return user;
      },
    };
    try {
      const body = route.run(ctx);
      return {
        status: body === undefined && route.status === 200 ? 204 : route.status,
        body: body ?? null,
      };
    } catch (e) {
      if (e instanceof DemoError) return error(e);
      if (e instanceof Error && 'code' in e)
        return error(new DemoError(422, String((e as { code: unknown }).code), e.message));
      throw e;
    }
  }

  // ------------------------------------------------------- temps qui passe

  /**
   * Ce qu'un vrai serveur ferait en arrière-plan, rattrapé à chaque appel : validation du PIN de
   * démonstration, paiements expirés, fin du délai de réclamation, vérification des pièces.
   */
  tick(): void {
    const now = this.now().getTime();
    for (const p of this.state.payments) {
      if (p.status !== 'pending') continue;
      if (now - Date.parse(p.createdAt) >= AUTO_PIN_MS) this.paymentSucceeded(p.id);
      else if (now > Date.parse(p.expiresAt)) p.status = 'expired';
    }
    for (const o of this.state.orders) {
      if (o.status === 'paid' && o.sellerAcceptDeadline && now > Date.parse(o.sellerAcceptDeadline))
        this.cancel(o, 'seller_timeout', 'Le vendeur n’a pas accepté à temps', true);
      if (
        o.status === 'delivered' &&
        o.disputeWindowEndsAt &&
        now > Date.parse(o.disputeWindowEndsAt)
      )
        this.complete(o, 'dispute_window_elapsed');
    }
    // Pressing : linge pas collecté 24 h après le créneau → annulé, remboursé.
    for (const o of this.state.orders) {
      if (o.kind !== 'laundry' || o.status !== 'preparing' || !o.laundry) continue;
      const collected = o.laundry.collectedAt ? new Date(o.laundry.collectedAt) : null;
      if (collectOverdue(new Date(o.laundry.collectAt), collected, new Date(now)))
        this.cancel(o, 'laundry_not_collected', 'laundry_not_collected : linge pas collecté', true);
    }
    // Hôtel : client jamais arrivé 24 h après l'heure d'arrivée → annulé, remboursé.
    for (const o of this.state.orders) {
      if (o.kind !== 'stay' || o.status !== 'preparing' || !o.stay) continue;
      if (stayNoShow(o.stay.checkIn, new Date(now)))
        this.cancel(o, 'stay_cancelled', 'stay_cancelled: no_show', true);
    }
    // Location : véhicule jamais retiré 24 h après l'heure de retrait → annulé, remboursé.
    for (const o of this.state.orders) {
      if (o.kind !== 'rental' || o.status !== 'preparing' || !o.rental || o.rental.pickedUpAt)
        continue;
      if (rentalNoShow(o.rental.start, new Date(now)))
        this.cancel(o, 'rental_cancelled', 'rental_cancelled: no_show', true);
    }
    // Ordonnances : la pharmacie de démonstration répond par un devis au bout de 2 minutes.
    for (const r of this.state.prescriptions ?? []) {
      if (r.status === 'requested' && now - Date.parse(r.createdAt) >= DEMO_RX_QUOTE_MS)
        this.quoteRx(
          r,
          DEMO_RX_LINES,
          'Générique proposé pour le paracétamol, même dosage (démonstration).',
        );
    }
    // Assurances : l'assureur de démonstration instruit chaque sinistre en 2 minutes (accepté
    // au montant déclaré), puis verse l'indemnité 2 minutes plus tard. En vrai : espace assureur.
    for (const p of this.state.insurancePolicies ?? []) {
      const plan = INSURANCE_PLANS.find((x) => x.id === p.planId);
      for (const c of p.claims) {
        const since = (at: string | null) => (at ? now - Date.parse(at) : 0);
        if (c.status === 'submitted' && since(c.createdAt) >= DEMO_CLAIM_STEP_MS) {
          c.status = 'accepted';
          c.approvedAmount = c.amount;
          c.decisionNote = 'Dossier complet, prise en charge acceptée (démonstration).';
          c.decidedAt = this.iso();
          this.notify(
            p.userId,
            'insurance_claim_accepted',
            'Sinistre accepté',
            `${plan?.name ?? 'Assurance'} : indemnité retenue ${formatXaf(c.amount)}, versée par Mobile Money.`,
            `/assurances/contrat/${p.id}`,
          );
        } else if (c.status === 'accepted' && since(c.decidedAt) >= DEMO_CLAIM_STEP_MS) {
          c.status = 'paid';
          c.paidAt = this.iso();
          c.payoutReference = `MP${this.digits(8)}`;
          this.notify(
            p.userId,
            'insurance_claim_paid',
            'Indemnité versée',
            `L'assureur vous a versé ${formatXaf(c.approvedAmount ?? c.amount)} (réf. ${c.payoutReference}).`,
            `/assurances/contrat/${p.id}`,
          );
        }
      }
    }
    // Assurances : rappel 3 jours avant l'échéance (une fois par échéance).
    for (const p of this.state.insurancePolicies ?? []) {
      if (p.cancelledAt || !p.paidUntil || p.remindedFor === p.paidUntil) continue;
      if (!premiumReminderDue(p.paidUntil, new Date(now))) continue;
      p.remindedFor = p.paidUntil;
      const plan = INSURANCE_PLANS.find((x) => x.id === p.planId);
      if (!plan) continue;
      const date = p.paidUntil.split('-').reverse().join('/');
      const vars = {
        plan: plan.name,
        date,
        amount: formatXaf(plan.monthly),
        grace: String(INSURANCE.graceDays),
      };
      this.sms(this.state.users.find((u) => u.id === p.userId)!.phone, 'insurance_due', vars);
      this.notify(
        p.userId,
        'insurance_due',
        'Échéance d’assurance',
        `${plan.name} : échéance le ${date}. Payez ${vars.amount} pour rester couvert.`,
        '/assurances',
      );
    }
    // Démarches : rappel la veille du rendez-vous au guichet.
    for (const d of this.state.procedures ?? []) {
      if (d.status !== 'open' || d.remindedAt || !d.appointmentAt) continue;
      if (!procedureReminderDue(new Date(d.appointmentAt), new Date(now))) continue;
      d.remindedAt = new Date(now).toISOString();
      const g = PROCEDURES.find((x) => x.id === d.procedureId);
      if (!g) continue;
      const vars = {
        title: g.title,
        when: this.whenLabel(d.appointmentAt),
        place: d.place,
        ready: `${d.piecesDone.length}/${g.pieces.length}`,
      };
      this.sms(this.state.users.find((u) => u.id === d.userId)!.phone, 'procedure_reminder', vars);
      this.notify(
        d.userId,
        'procedure_reminder',
        'Démarche demain',
        `Rappel : « ${g.title} », ${vars.when}${d.place ? `, ${d.place}` : ''}. Pièces réunies : ${vars.ready}.`,
        '/demarches',
      );
    }
    // Rendez-vous médecin : rappel la veille ; payé d'avance jamais marqué fait → remboursé.
    for (const a of this.state.appointments ?? []) {
      if (this.appointmentStatus(a) !== 'booked') continue;
      const at = new Date(a.startsAt);
      if (!a.remindedAt && reminderDue(at, new Date(now))) {
        a.remindedAt = new Date(now).toISOString();
        const c = this.state.clinics?.find((x) => x.sellerId === a.sellerId);
        this.sms(
          this.state.users.find((u) => u.id === a.patientId)!.phone,
          'appointment_reminder',
          {
            practitioner: c?.practitioner ?? '',
            when: this.whenLabel(a.startsAt),
            address: c?.address ?? '',
          },
        );
        this.notify(
          a.patientId,
          'appointment_reminder',
          'Rendez-vous demain',
          `Rappel : ${c?.practitioner ?? 'votre médecin'}, ${this.whenLabel(a.startsAt)}, ${c?.address ?? ''}.`,
          '/sante/rendez-vous',
        );
      }
      if (a.orderId && appointmentUnconfirmed(at, new Date(now))) {
        const o = this.state.orders.find((x) => x.id === a.orderId);
        if (o && o.status === 'preparing') {
          a.status = 'cancelled';
          this.cancel(o, 'appointment_cancelled', 'appointment_cancelled: not_confirmed', true);
        }
      }
    }
    // Cours : séance jamais marquée faite 48 h après sa fin → remboursée.
    for (const o of this.state.orders) {
      if (o.kind !== 'lesson' || o.status !== 'preparing' || !o.lesson) continue;
      if (lessonUnconfirmed(new Date(o.lesson.startsAt), o.lesson.minutes, new Date(now)))
        this.cancel(o, 'lesson_cancelled', 'lesson_cancelled: not_confirmed', true);
    }
    // Cagnottes : date limite passée → close, solde versé à l'organisatrice.
    const today = congoDate(new Date(now));
    for (const p of this.state.pots ?? [])
      if (p.status === 'open' && p.deadline < today) this.closePot(p, 'deadline');
    // Tontines : rappel la veille de l'échéance à qui n'a pas encore payé.
    for (const tn of this.state.tontines ?? []) {
      if (tn.status !== 'active' || !tn.startDate) continue;
      for (const pay of tn.payments) {
        if (pay.declaredAt || pay.remindedAt) continue;
        const due = roundDueDate(tn.startDate, tn.frequency, pay.round);
        if (Date.parse(`${due}T23:00:00Z`) - now > TONTINES.reminderHours * 3_600_000) continue;
        pay.remindedAt = this.iso();
        const beneficiary = tn.members.find((m) => m.position === pay.round);
        const name =
          shortName(this.state.users.find((u) => u.id === beneficiary?.userId)?.fullName ?? null) ??
          'le bénéficiaire';
        this.notify(
          pay.payerId,
          'tontine_reminder',
          'Tontine : échéance demain',
          `Pensez à payer ${formatXaf(tn.amount)} à ${name} avant le ${due}, puis déclarez-le.`,
          `/tontine/${tn.id}`,
        );
      }
    }
    // Gaz et eau : un rappel par échéance d'abonnement.
    for (const r of this.state.refillSubscriptions ?? []) {
      if (!r.active) continue;
      const due = new Date(r.nextAt);
      if (!refillReminderDue(due, r.remindedAt ? new Date(r.remindedAt) : null, new Date(now)))
        continue;
      r.remindedAt = r.nextAt;
      const p = this.state.products.find((x) => x.id === r.productId);
      this.notify(
        r.buyerId,
        'refill_due',
        'Gaz et eau : pensez à recommander',
        `C'est le moment de recommander « ${p?.title ?? 'votre recharge'} ». Touchez pour commander en un geste.`,
        `/gaz?due=${r.id}`,
      );
    }
    // Événements commencés depuis 6 h : « tenus », billets remis, 48 h de réclamation.
    for (const e of this.state.events ?? []) {
      if (e.status !== 'scheduled') continue;
      if (now < Date.parse(e.startsAt) + EVENTS.heldAfterHours * 3_600_000) continue;
      e.status = 'held';
      for (const o of this.state.orders) {
        if (o.kind !== 'event' || o.event?.eventId !== e.id || o.status !== 'preparing') continue;
        o.deliveredAt = this.iso();
        o.disputeWindowEndsAt = this.iso(DISPUTE_WINDOW_HOURS * 3_600_000);
        this.moveTo(o, 'delivered', 'event_held');
      }
    }
    // Cars partis (heure + 30 min) : billets « remis », 48 h de réclamation.
    for (const t of this.state.busTrips ?? []) {
      if (t.status !== 'scheduled') continue;
      if (now < Date.parse(t.departsAt) + BUS.departedAfterMinutes * 60_000) continue;
      t.status = 'departed';
      for (const o of this.state.orders) {
        if (o.kind !== 'ticket' || o.ticket?.tripId !== t.id || o.status !== 'preparing') continue;
        o.deliveredAt = this.iso();
        o.disputeWindowEndsAt = this.iso(DISPUTE_WINDOW_HOURS * 3_600_000);
        this.moveTo(o, 'delivered', 'trip_departed');
      }
    }
    for (const s of this.state.shops) {
      if (s.verificationStatus !== 'pending_review') continue;
      const last = s.kycDocuments.at(-1);
      if (last && now - Date.parse(last.createdAt) > 15_000) {
        s.verificationStatus = 'verified';
        for (const p of this.state.products)
          if (p.sellerId === s.id && p.status === 'pending_review') p.status = 'published';
      }
    }
  }

  // ---------------------------------------------------------- recherches

  private shopOf(user: DUser): DShop {
    const shop = this.state.shops.find((s) => s.userId === user.id);
    if (!shop) throw new DemoError(404, 'no_shop', "Vous n'avez pas encore de boutique");
    return shop;
  }
  private shop(id: string): DShop {
    return this.state.shops.find((s) => s.id === id)!;
  }
  private product(id: string): DProduct {
    const p = this.state.products.find((x) => x.id === id);
    if (!p) throw notFound('Produit');
    return p;
  }
  private userById(id: string): DUser | undefined {
    return this.state.users.find((u) => u.id === id);
  }
  private zone(id: string) {
    return ZONES.find((z) => z.id === id)!;
  }
  private userByPhone(phone: string, create = true): DUser {
    let user = this.state.users.find((u) => u.phone === phone);
    if (!user && create) {
      user = {
        id: this.deps.newId(),
        phone,
        fullName: null,
        roles: ['buyer'],
        notificationsSeenAt: null,
      };
      this.state.users.push(user);
    }
    return user!;
  }

  private notify(
    userId: string,
    template: string,
    title: string,
    body: string,
    url: string | null,
  ) {
    this.state.notifications.unshift({
      id: this.deps.newId(),
      userId,
      template,
      title,
      body,
      url,
      createdAt: this.iso(),
    });
  }
  private sms(recipient: string, template: string, variables: Record<string, string>) {
    this.state.messages.unshift({
      recipient,
      channel: 'sms',
      template,
      variables,
      sentAt: this.iso(),
    });
    this.state.messages.length = Math.min(this.state.messages.length, 60);
  }
  private moveTo(o: DOrder, status: OrderStatus, event: string) {
    o.status = status;
    o.history.push({ status, event, at: this.iso() });
  }

  // ------------------------------------------------------------- calculs

  /** Ordonnances : enregistre le devis (défini avec les routes, réutilisé par le temps qui passe). */
  private quoteRx: (
    r: NonNullable<DemoState['prescriptions']>[number],
    lines: S['PrescriptionLine'][],
    note: string | null,
  ) => void = () => undefined;
  private subtotal(o: DOrder): number {
    if (o.errand) return o.errand.budget; // courses au marché : le budget payé
    if (o.service) return o.serviceTotal ?? 0; // recharge ou facture : le montant payé
    if (o.ticket || o.event || o.stay || o.rental || o.lesson || o.appointment)
      return o.ticketTotal ?? 0; // billets, nuits, jours
    return o.items.reduce((n, i) => n + i.unitPrice * i.quantity, 0);
  }
  private commission(o: DOrder): number {
    if (o.service) return o.serviceMargin ?? 0;
    if (o.ticket || o.event || o.stay || o.rental || o.lesson || o.appointment)
      return o.ticketCommission ?? 0;
    return o.items.reduce((n, i) => n + i.commission, 0);
  }
  private sellerNet(o: DOrder): number {
    return this.subtotal(o) - this.commission(o);
  }
  private shopRating(shopId: string): { avg: number | null; count: number } {
    const reviews = this.state.reviews.filter((r) => r.sellerId === shopId);
    if (!reviews.length) return { avg: null, count: 0 };
    return {
      avg: round1(reviews.reduce((n, r) => n + r.rating, 0) / reviews.length),
      count: reviews.length,
    };
  }

  // --------------------------------------------------------------- vues

  private card(p: DProduct): S['ProductCard'] {
    const shop = this.shop(p.sellerId);
    const rating = this.shopRating(shop.id);
    return {
      id: p.id,
      condition: p.condition,
      title: p.title,
      price: p.price,
      compareAtPrice: p.compareAtPrice ?? null,
      stock: p.stock,
      city: p.city,
      categoryId: p.categoryId,
      unit: p.unit ?? null,
      harvestedAt: p.harvestedAt ?? null,
      packSize: p.packSize ?? null,
      minQuantity: p.minQuantity ?? 1,
      coverImage: p.photos[0] ? photoUrl(p.photos[0].url) : null,
      seller: {
        id: shop.id,
        shopName: shop.shopName,
        slug: shop.slug,
        verified: shop.verificationStatus === 'verified',
        open: shop.isOpen,
        ratingAvg: rating.avg,
        ratingCount: rating.count,
      },
    };
  }

  private core(o: DOrder): S['OrderCore'] {
    const itemsSubtotal = this.subtotal(o);
    return {
      discountTotal: 0,
      couponCode: null,
      pointsUsed: o.pointsUsed ?? 0,
      kind: o.kind ?? 'shop',
      pickupAddress: o.pickup
        ? {
            name: o.pickup.name,
            phone: o.pickup.phone,
            landmark: o.pickup.landmark,
            zone: this.zone(o.pickup.zoneId).name,
            ...(o.pickup.location ? { location: o.pickup.location } : {}),
          }
        : null,
      parcel: o.parcel ?? null,
      trip: o.trip ?? null,
      service: o.service ?? null,
      booking: o.booking ?? null,
      ticket: o.ticket ?? null,
      event: o.event ?? null,
      laundry: o.laundry ?? null,
      stay: o.stay ?? null,
      rental: o.rental ?? null,
      lesson: o.lesson ?? null,
      appointment: o.appointment ?? null,
      errand: o.errand
        ? {
            lines: o.errand.lines,
            budget: o.errand.budget,
            market: o.errand.market,
            note: o.errand.note,
            spent: o.errand.spent,
            hasReceipt: !!o.errand.receipt,
            purchasedAt: o.errand.purchasedAt,
          }
        : null,
      id: o.id,
      publicRef: o.publicRef,
      checkoutId: o.checkoutId,
      status: o.status,
      seller: { id: o.sellerId, shopName: this.shop(o.sellerId).shopName },
      items: o.items.map((i) => ({
        itemId: i.itemId,
        productId: i.productId,
        title: i.title,
        unitPrice: i.unitPrice,
        quantity: i.quantity,
        lineTotal: i.unitPrice * i.quantity,
        reviewed: i.reviewed,
        options: i.options ?? null,
      })),
      itemsSubtotal,
      deliveryFee: o.deliveryFee,
      total: itemsSubtotal + o.deliveryFee,
      refundedAmount: o.refundedAmount,
      currency: 'XAF',
      deliveryMode: o.deliveryMode,
      sellerAcceptDeadline: o.sellerAcceptDeadline,
      disputeWindowEndsAt: o.disputeWindowEndsAt,
      createdAt: o.createdAt,
      paidAt: o.paidAt,
      deliveredAt: o.deliveredAt,
      completedAt: o.completedAt,
      cancelledAt: o.cancelledAt,
      cancelReason: o.cancelReason,
    };
  }

  private orderView(o: DOrder): S['Order'] {
    return { ...this.core(o), shippingAddress: o.shippingAddress };
  }

  private sellerOrderView(o: DOrder): S['SellerOrder'] {
    const zone = this.zone(o.zoneId);
    return {
      ...this.core(o),
      readyPromisedAt: o.readyPromisedAt,
      commission: this.commission(o),
      sellerNet: this.sellerNet(o),
      destination: {
        city: zone.city,
        zone: zone.name,
        pickupPoint: PICKUP_POINTS.find((p) => p.id === o.pickupPointId)?.name ?? null,
      },
    };
  }

  private destinationPoint(o: DOrder): S['GeoPoint'] | null {
    if (o.pickupPointId) {
      const point = PICKUP_POINTS.find((p) => p.id === o.pickupPointId);
      return point ? { lat: point.lat, lng: point.lng } : null;
    }
    return o.shippingAddress.location ?? null;
  }

  private mission(o: DOrder): S['RiderMission'] {
    const d = o.delivery!;
    const shop = this.shop(o.sellerId);
    const seller = this.userById(shop.userId);
    const zone = this.zone(o.zoneId);
    const point = PICKUP_POINTS.find((p) => p.id === o.pickupPointId);
    return {
      orderId: o.id,
      status: d.status,
      orderStatus: o.status,
      publicRef: o.publicRef,
      deliveryMode: o.deliveryMode,
      recipient: o.shippingAddress,
      kind: o.kind ?? 'shop',
      parcel: o.parcel ?? null,
      trip: o.trip ?? null,
      errand: o.errand
        ? {
            lines: o.errand.lines,
            budget: o.errand.budget,
            market: o.errand.market,
            note: o.errand.note,
            spent: o.errand.spent,
            purchasedAt: o.errand.purchasedAt,
          }
        : null,
      pickup: o.pickup
        ? {
            shopName: o.pickup.name,
            phone: o.pickup.phone,
            city: this.zone(o.pickup.zoneId).city,
            zone: this.zone(o.pickup.zoneId).name,
            landmark: o.pickup.landmark,
            location: o.pickup.location ?? null,
          }
        : {
            shopName: shop.shopName,
            phone: seller?.phone ?? '',
            city: shop.city,
            zone: this.zone(shop.pickupZoneId).name,
          },
      destination: {
        city: zone.city,
        zone: zone.name,
        location: this.destinationPoint(o),
        pickupPoint: point ? { name: point.name, landmark: point.landmark } : null,
      },
      itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
      handoverAttemptsLeft: Math.max(0, HANDOVER_MAX_ATTEMPTS - d.handoverAttempts),
      assignedAt: d.assignedAt,
      pickedUpAt: d.pickedUpAt,
      items: o.items.map((i) => ({ title: i.title, quantity: i.quantity })),
      pickupCode: d.status === 'assigned' ? d.pickupCode : null,
      pickupConfirmedAt: d.pickupConfirmedAt,
      arrivedAt: d.arrivedAt,
      absentAllowedAt: d.arrivedAt
        ? new Date(Date.parse(d.arrivedAt) + ABSENT_WAIT_MINUTES * 60_000).toISOString()
        : null,
      returnCode: d.status === 'returning' ? d.returnCode : null,
      returnConfirmedAt: d.returnConfirmedAt,
      deliveredAt: d.deliveredAt,
      returnedAt: d.returnedAt,
      failureReason: d.failureReason,
      contacts: d.contacts,
    };
  }

  private checkoutView(c: DCheckout): S['Checkout'] {
    const orders = c.orderIds.map((id) => this.state.orders.find((o) => o.id === id)!);
    const itemsTotal = c.potId ? (c.amount ?? 0) : orders.reduce((n, o) => n + this.subtotal(o), 0);
    const deliveryTotal = orders.reduce((n, o) => n + o.deliveryFee, 0);
    return {
      id: c.id,
      status: c.paidAt
        ? 'paid'
        : this.now().getTime() > Date.parse(c.expiresAt)
          ? 'expired'
          : 'awaiting_payment',
      itemsTotal,
      deliveryTotal,
      grandTotal: itemsTotal + deliveryTotal,
      pointsUsed: c.pointsUsed ?? 0,
      amountToPay: itemsTotal + deliveryTotal - (c.pointsUsed ?? 0),
      currency: 'XAF',
      expiresAt: c.expiresAt,
      paidAt: c.paidAt,
      orders: orders.map((o) => this.orderView(o)),
    };
  }

  private paymentView(id: string): S['Payment'] {
    const p = this.state.payments.find((x) => x.id === id);
    if (!p) throw notFound('Paiement');
    return {
      id: p.id,
      checkoutId: p.checkoutId,
      status: p.status,
      operator: p.operator,
      msisdn: p.msisdn,
      amount: p.amount,
      currency: 'XAF',
      expiresAt: p.expiresAt,
      lateSuccess: false,
      failure:
        p.status === 'failed'
          ? { code: 'invalid_account', message: 'Compte Mobile Money introuvable pour ce numéro' }
          : p.status === 'expired'
            ? { code: 'expired', message: 'Délai de validation dépassé' }
            : null,
    };
  }

  private shopView(s: DShop): S['SellerShop'] {
    const rating = this.shopRating(s.id);
    return {
      id: s.id,
      shopName: s.shopName,
      slug: s.slug,
      kind: s.kind,
      city: s.city,
      pickupZoneId: s.pickupZoneId,
      pickupZoneName: this.zone(s.pickupZoneId).name,
      payoutPhone: s.payoutPhone,
      payoutOperator: s.payoutOperator,
      payoutAccountName: s.payoutAccountName,
      verificationStatus: s.verificationStatus,
      ratingAvg: rating.avg,
      ratingCount: rating.count,
      isOpen: s.isOpen,
      defaultPrepMinutes: s.defaultPrepMinutes,
      openingHours: s.openingHours,
      weeklyHours: s.weeklyHours,
      soldCategoryIds: s.soldCategoryIds,
      termsAccepted: s.termsAccepted,
      shopType: s.shopType ?? 'shop',
    };
  }

  private kycView(s: DShop): Ok<'/v1/seller/kyc', 'get'> {
    const types = new Set(s.kycDocuments.map((d) => d.type));
    const missing: S['KycDocumentType'][] = [];
    if (!types.has('national_id') && !types.has('passport')) missing.push('national_id');
    if (!types.has('selfie')) missing.push('selfie');
    if (s.kind === 'business') {
      if (!types.has('rccm')) missing.push('rccm');
      if (!types.has('niu')) missing.push('niu');
    }
    return {
      verificationStatus: s.verificationStatus,
      rejectionReason: null,
      documents: s.kycDocuments.map((d) => ({
        id: d.id,
        type: d.type,
        status: s.verificationStatus === 'verified' ? 'accepted' : 'pending',
        createdAt: d.createdAt,
      })),
      missing,
    };
  }

  private sellerProductView(p: DProduct): S['SellerProduct'] {
    return {
      options: p.options ?? null,
      unit: p.unit ?? null,
      harvestedAt: p.harvestedAt ?? null,
      packSize: p.packSize ?? null,
      minQuantity: p.minQuantity ?? 1,
      compareAtPrice: p.compareAtPrice ?? null,
      saleEndsAt: null,
      id: p.id,
      title: p.title,
      description: p.description,
      price: p.price,
      stock: p.stock,
      status: p.status,
      categoryId: p.categoryId,
      condition: p.condition,
      lowStockThreshold: p.lowStockThreshold,
      rejectionReason: null,
      updatedAt: p.updatedAt,
      photos: this.photoList(p).photos,
    };
  }

  private photoList(p: DProduct): Ok<'/v1/seller/products/{id}/photos', 'post', 201> {
    return {
      photos: p.photos.map((ph, position) => ({ id: ph.id, position, url: photoUrl(ph.url) })),
    };
  }

  // ------------------------------------------------- cycle d'une commande

  /** Don payé : crédité à la cagnotte si elle est ouverte, sinon rendu au donateur. */
  private potDonationPaid(checkout: DCheckout): void {
    const pot = (this.state.pots ?? []).find((p) => p.id === checkout.potId);
    const donation = pot?.donations.find((d) => d.checkoutId === checkout.id);
    if (!pot || !donation) return;
    if (pot.status !== 'open') {
      donation.status = 'refunded';
      this.notify(
        donation.donorId,
        'buyer_refunded',
        'Don remboursé',
        `La cagnotte « ${pot.title} » était close : vos ${formatXaf(donation.amount)} vous sont rendus.`,
        null,
      );
      return;
    }
    donation.status = 'paid';
    donation.paidAt = this.iso();
    pot.collected += donation.amount;
    pot.donors += 1;
    this.notify(
      pot.ownerId,
      'pot_donation',
      'Nouveau don',
      `Nouveau don de ${formatXaf(donation.amount)} pour « ${pot.title} ». Total : ${formatXaf(pot.collected)}.`,
      `/cagnotte/${pot.code}`,
    );
  }

  /** Clôture : le solde part à l'organisatrice, frais de service déduits une seule fois. */
  private closePot(pot: NonNullable<DemoState['pots']>[number], reason: 'owner' | 'deadline') {
    if (pot.status === 'open') {
      pot.status = 'closed';
      pot.closedAt = this.iso();
    }
    const balance = pot.collected - pot.feeTaken - pot.paidOut;
    if (balance <= 0) return;
    const fee = pot.feeTaken > 0 ? 0 : potSettlement(balance).fee;
    pot.feeTaken += fee;
    pot.paidOut += balance - fee;
    this.notify(
      pot.ownerId,
      'pot_closed',
      'Cagnotte versée',
      `${reason === 'deadline' ? 'Date limite atteinte : ' : ''}${formatXaf(balance - fee)} envoyés sur votre Mobile Money (frais de service ${formatXaf(fee)}).`,
      `/cagnotte/${pot.code}`,
    );
  }

  private paymentSucceeded(paymentId: string): void {
    const payment = this.state.payments.find((p) => p.id === paymentId)!;
    const checkout = this.state.checkouts.find((c) => c.id === payment.checkoutId)!;
    payment.status = 'succeeded';
    if (checkout.paidAt) return;
    checkout.paidAt = this.iso();
    if (checkout.potId) {
      this.potDonationPaid(checkout);
      return;
    }
    for (const id of checkout.orderIds) {
      const o = this.state.orders.find((x) => x.id === id)!;
      o.paidAt = this.iso();
      // Restaurant : 15 minutes pour accepter (comme sur le serveur).
      // Pharmacie de garde : 30 minutes, jour et nuit.
      const type = this.shop(o.sellerId).shopType;
      o.sellerAcceptDeadline = this.iso(
        type === 'restaurant'
          ? 15 * 60_000
          : type === 'pharmacy' && this.onDuty(o.sellerId)
            ? PHARMACY.acceptMinutesOnDuty * 60_000
            : ACCEPT_HOURS * 3_600_000,
      );
      for (const item of o.items) {
        const p = this.state.products.find((x) => x.id === item.productId);
        if (p) p.stock = Math.max(0, p.stock - item.quantity);
      }
      this.moveTo(o, 'paid', 'payment_succeeded');
      if (o.kind === 'service') {
        this.runService(o);
        continue;
      }
      if (o.kind === 'ticket') {
        this.ticketsPaid(o);
        continue;
      }
      if (o.kind === 'event') {
        // Billetterie : billets valables tout de suite ; codes de secours par SMS.
        o.sellerAcceptDeadline = null;
        this.moveTo(o, 'preparing', 'booking_confirmed');
        const codes = (this.state.eventTickets ?? [])
          .filter((t) => t.orderId === o.id)
          .map((t) => t.code);
        this.sms(o.shippingAddress.phone, 'event_paid', {
          ref: o.publicRef,
          event: o.event!.title,
          codes: codes.join(', '),
        });
        this.notify(
          o.buyerId,
          'event_paid',
          'Billets payés',
          `${codes.length} billet(s) pour « ${o.event!.title} ». Vos QR codes sont dans la commande.`,
          `/commande/${o.id}`,
        );
        this.notify(
          this.shop(o.sellerId).userId,
          'event_sold',
          'Billets vendus',
          `${codes.length} billet(s) vendu(s) pour « ${o.event!.title} ».`,
          '/vendeur/evenements',
        );
        continue;
      }
      if (o.kind === 'appointment' && o.appointment) {
        // Rendez-vous payé d'avance : confirmé, sans code.
        o.sellerAcceptDeadline = null;
        this.moveTo(o, 'preparing', 'booking_confirmed');
        this.appointmentBooked(o.appointment.appointmentId);
        continue;
      }
      if (o.kind === 'lesson' && o.lesson) {
        // Cours : séance confirmée, sans code ; un seul message pour tout le forfait.
        o.sellerAcceptDeadline = null;
        this.moveTo(o, 'preparing', 'booking_confirmed');
        if (o.lesson.session !== 1) continue;
        const l = o.lesson;
        const when = new Date(l.startsAt).toLocaleString('fr-FR', {
          timeZone: 'Africa/Brazzaville',
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          hour: '2-digit',
          minute: '2-digit',
        });
        this.notify(
          o.buyerId,
          'lesson_paid',
          'Cours réservé',
          `« ${l.title} » avec ${l.tutor} pour ${l.student} : ${l.sessions} séance(s), première le ${when}. Le professeur n'est payé qu'après chaque séance.`,
          `/commande/${o.id}`,
        );
        this.notify(
          this.shop(o.sellerId).userId,
          'lesson_new',
          'Nouvel élève',
          `${l.student} — « ${l.title} », ${l.sessions} séance(s) dès le ${when}. Lieu : ${l.place}.`,
          '/vendeur/cours',
        );
        continue;
      }
      if (o.kind === 'rental' && o.rental) {
        // Location : confirmée ; code de retrait par SMS, à donner au loueur contre les clés.
        o.sellerAcceptDeadline = null;
        this.moveTo(o, 'preparing', 'booking_confirmed');
        o.handoverCode = this.digits(6);
        this.sms(o.shippingAddress.phone, 'rental_code', {
          code: o.handoverCode,
          ref: o.publicRef,
          agency: o.rental.agency,
          address: o.rental.address,
        });
        this.notify(
          o.buyerId,
          'rental_paid',
          'Location payée',
          `${o.rental.vehicle} chez ${o.rental.agency}, ${o.rental.days} jour(s). Code de retrait : ${o.handoverCode}, à donner au loueur contre les clés.${o.rental.deposit ? ` Caution sur place : ${o.rental.deposit.toLocaleString('fr-FR')} FCFA.` : ''}`,
          `/commande/${o.id}`,
        );
        this.notify(
          this.shop(o.sellerId).userId,
          'rental_new',
          'Nouvelle location',
          `${o.rental.vehicle}${o.rental.withDriver ? ' avec chauffeur' : ''}, ${o.rental.days} jour(s) à partir du ${o.rental.start.slice(8, 10)}/${o.rental.start.slice(5, 7)}. Au retrait, demandez le code du client.`,
          '/vendeur/location',
        );
        continue;
      }
      if (o.kind === 'stay' && o.stay) {
        // Hôtel : réservation confirmée ; code d'arrivée par SMS, à donner à la réception.
        o.sellerAcceptDeadline = null;
        this.moveTo(o, 'preparing', 'booking_confirmed');
        o.handoverCode = this.digits(6);
        this.sms(o.shippingAddress.phone, 'stay_code', {
          code: o.handoverCode,
          ref: o.publicRef,
          hotel: o.stay.hotel,
        });
        this.notify(
          o.buyerId,
          'stay_paid',
          'Réservation payée',
          `${o.stay.hotel} : ${o.stay.nights} nuit(s). Code d'arrivée : ${o.handoverCode}, à donner à la réception contre la clé.`,
          `/commande/${o.id}`,
        );
        this.notify(
          this.shop(o.sellerId).userId,
          'stay_new',
          'Nouvelle réservation',
          `${o.stay.room}, ${o.stay.nights} nuit(s) à partir du ${o.stay.checkIn.slice(8, 10)}/${o.stay.checkIn.slice(5, 7)}. À l'arrivée, demandez le code du client.`,
          '/vendeur/hotel',
        );
        continue;
      }
      if (o.kind === 'laundry') {
        // Pressing : collecte confirmée ; code de retour du linge par SMS.
        o.sellerAcceptDeadline = null;
        this.moveTo(o, 'preparing', 'booking_confirmed');
        o.handoverCode = this.digits(6);
        this.sms(o.shippingAddress.phone, 'laundry_code', {
          code: o.handoverCode,
          ref: o.publicRef,
        });
        this.notify(
          o.buyerId,
          'laundry_paid',
          'Pressing payé',
          `Pressing ${o.publicRef} payé. Code de retour du linge : ${o.handoverCode}. Donnez-le au coursier quand vous avez vérifié votre linge.`,
          `/commande/${o.id}`,
        );
        this.notify(
          this.shop(o.sellerId).userId,
          'laundry_new',
          'Nouvelle commande de pressing',
          `Commande ${o.publicRef} : collecte au créneau choisi par le client.`,
          `/vendeur/commande/${o.id}`,
        );
        continue;
      }
      if (o.kind === 'booking') {
        // Artisan : devis accepté, rendez-vous confirmé ; code de fin de travail par SMS.
        o.sellerAcceptDeadline = null;
        this.moveTo(o, 'preparing', 'booking_confirmed');
        o.handoverCode = this.digits(6);
        this.sms(o.shippingAddress.phone, 'booking_code', {
          code: o.handoverCode,
          ref: o.publicRef,
        });
        this.notify(
          o.buyerId,
          'booking_code',
          'Code de fin de travail',
          `Code de fin de travail ${o.publicRef} : ${o.handoverCode}. Donnez-le à l’artisan quand le travail est fini.`,
          `/commande/${o.id}`,
        );
        this.notify(
          this.shop(o.sellerId).userId,
          'booking_confirmed',
          'Rendez-vous confirmé',
          `Rendez-vous ${o.publicRef} payé : le travail fini, saisissez le code du client.`,
          `/vendeur/commande/${o.id}`,
        );
        continue;
      }
      if (o.kind === 'parcel' || o.kind === 'ride' || o.kind === 'errand') {
        this.parcelPaid(o);
        continue;
      }
      const buyer = this.userById(o.buyerId)!;
      this.notify(
        buyer.id,
        'buyer_payment_confirmed',
        'Paiement reçu',
        `Votre paiement pour la commande ${o.publicRef} est bloqué en sécurité jusqu’à la livraison.`,
        `/commande/${o.id}`,
      );
      const shop = this.shop(o.sellerId);
      this.notify(
        shop.userId,
        'seller_new_order',
        'Nouvelle commande',
        `Commande ${o.publicRef} payée : acceptez-la avant 24 h.`,
        `/vendeur/commande/${o.id}`,
      );
    }
  }

  // ------------------------------------------------------------ fidélité

  /** Solde : les points d'un panier expiré sans paiement reviennent (comme sur le serveur). */
  private points(userId: string): number {
    return (this.state.loyalty ?? [])
      .filter((e) => e.userId === userId)
      .filter((e) => {
        if (e.kind !== 'redeemed' || !e.checkoutId) return true;
        const c = this.state.checkouts.find((x) => x.id === e.checkoutId);
        return !c || !!c.paidAt || this.now().getTime() <= Date.parse(c.expiresAt);
      })
      .reduce((n, e) => n + e.points, 0);
  }
  private addPoints(
    userId: string,
    points: number,
    kind: NonNullable<DemoState['loyalty']>[number]['kind'],
    refs: { orderId?: string; checkoutId?: string } = {},
  ): void {
    if (points === 0) return;
    (this.state.loyalty ??= []).unshift({
      id: this.deps.newId(),
      userId,
      points,
      kind,
      orderId: refs.orderId ?? null,
      checkoutId: refs.checkoutId ?? null,
      at: this.iso(),
    });
  }
  private referralCodeOf(user: DUser): string {
    if (!user.referralCode) {
      const letters = (user.fullName ?? '')
        .normalize('NFD')
        .replace(/[^A-Za-z]/g, '')
        .toUpperCase()
        .slice(0, 6);
      user.referralCode = `${letters.length >= 3 ? letters : 'ZANDU'}${this.digits(3)}`;
    }
    return user.referralCode;
  }
  /** Fin de commande : points sur l'argent payé et gardé, bonus de parrainage la 1re fois. */
  private rewardOrder(o: DOrder): void {
    const cash = this.subtotal(o) + o.deliveryFee - (o.pointsUsed ?? 0) - o.refundedAmount;
    const earned = earnedPoints(cash);
    if (earned > 0) {
      this.addPoints(o.buyerId, earned, 'earned', { orderId: o.id });
      this.notify(
        o.buyerId,
        'loyalty_earned',
        'Points gagnés',
        `+${earned} points fidélité pour la commande ${o.publicRef}.`,
        '/fidelite',
      );
    }
    const buyer = this.userById(o.buyerId);
    const completed = this.state.orders.filter(
      (x) => x.buyerId === o.buyerId && x.status === 'completed',
    ).length;
    if (buyer?.referredBy && completed === 1 && cash >= LOYALTY.referralMinOrder) {
      this.addPoints(buyer.referredBy, LOYALTY.referralBonus, 'referral_bonus', { orderId: o.id });
      this.addPoints(buyer.id, LOYALTY.referralBonus, 'referral_bonus', { orderId: o.id });
    }
  }

  /** Commande de service à payer (recharge, facture, mensualité d'assurance). */
  private serviceOrder(
    me: DUser,
    service: S['ServiceView'],
    total: number,
    margin: number,
    insurance?: { policyId: string; months: number },
  ): { checkoutId: string; orderId: string; total: number } {
    const zone = ZONES[0]!;
    const checkout: DCheckout = {
      id: this.deps.newId(),
      buyerId: me.id,
      orderIds: [],
      expiresAt: this.iso(PAYMENT_TTL_MS),
      paidAt: null,
      createdAt: this.iso(),
    };
    const order: DOrder = {
      id: this.deps.newId(),
      publicRef: this.publicRef(),
      checkoutId: checkout.id,
      buyerId: me.id,
      sellerId: this.platformShopId(zone.id),
      status: 'pending_payment',
      items: [],
      deliveryFee: 0,
      courierShare: 0,
      refundedAmount: 0,
      deliveryMode: 'home',
      zoneId: zone.id,
      pickupPointId: null,
      shippingAddress: {
        recipientName: service.customerName ?? 'Client Zandu',
        phone: service.phone ?? me.phone,
        landmark: service.label,
      },
      handoverCode: '',
      sellerAcceptDeadline: null,
      readyPromisedAt: null,
      disputeWindowEndsAt: null,
      createdAt: this.iso(),
      paidAt: null,
      deliveredAt: null,
      completedAt: null,
      cancelledAt: null,
      cancelReason: null,
      history: [{ status: 'pending_payment', event: 'service_created', at: this.iso() }],
      delivery: null,
      dispute: null,
      kind: 'service',
      pickup: null,
      parcel: null,
      service,
      serviceTotal: total,
      serviceMargin: margin,
    };
    checkout.orderIds = [order.id];
    this.state.orders.unshift(order);
    this.state.checkouts.unshift(checkout);
    if (insurance) order.insurance = insurance;
    return { checkoutId: checkout.id, orderId: order.id, total };
  }

  /** Recharge ou facture payée : le fournisseur simulé répond aussitôt (comme le serveur). */
  private runService(o: DOrder): void {
    const s = o.service!;
    if (s.phone?.endsWith('99') || s.reference?.endsWith('000')) {
      s.failure = s.phone?.endsWith('99')
        ? 'Numéro refusé par l’opérateur'
        : 'Référence inconnue du facturier';
      this.cancel(o, 'service_failed', `service_failed: ${s.failure}`, true);
      return;
    }
    s.providerRef = `SIM-${o.id.slice(0, 8).toUpperCase()}`;
    if (s.label.startsWith('E²C'))
      s.token = Array.from({ length: 5 }, () => this.digits(4)).join('-');
    // Mensualité d'assurance : échéance prolongée ; premier paiement → attestation.
    if (o.insurance) {
      const p = this.state.insurancePolicies?.find((x) => x.id === o.insurance!.policyId);
      if (p) {
        p.paidUntil = extendPaidUntil(p.paidUntil, o.insurance.months, this.now());
        p.coveredFrom ??= congoDate(this.now());
        p.certificateNo ??= certificateNumber((n) => Number(this.digits(2)) % n);
        p.remindedFor = null;
      }
    }
    o.completedAt = this.iso();
    this.moveTo(o, 'completed', 'service_delivered');
    this.rewardOrder(o);
    this.sms(o.shippingAddress.phone, 'service_done', {
      ref: o.publicRef,
      label: s.label,
      token: s.token ?? '',
    });
    this.notify(
      o.buyerId,
      'service_done',
      'Recharge faite',
      `${s.label} réglé (${o.publicRef}).${s.token ? ` Code du compteur : ${s.token}` : ''}`,
      `/commande/${o.id}`,
    );
  }

  /** Envoi payé : prêt à enlever, la course part au livreur de démonstration. */
  /** Billets payés : places confirmées, un code par passager (SMS), compagnie prévenue. */
  private ticketsPaid(o: DOrder): void {
    o.sellerAcceptDeadline = null;
    this.moveTo(o, 'preparing', 'booking_confirmed');
    const tickets = (this.state.busTickets ?? []).filter((t) => t.orderId === o.id);
    const t = o.ticket!;
    const when = new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Africa/Brazzaville',
    }).format(new Date(t.departsAt));
    for (const x of tickets)
      this.sms(x.phone, 'ticket_code', {
        name: x.name,
        trip: `${t.fromCity} → ${t.toCity}, ${when}`,
        seat: seatLabel(x.seat, t.travelClass),
        code: x.code,
      });
    this.notify(
      o.buyerId,
      'ticket_paid',
      'Billets payés',
      `${tickets.length} billet(s) ${t.fromCity} → ${t.toCity} payé(s). Codes : ${tickets.map((x) => `${seatLabel(x.seat, t.travelClass)} ${x.code}`).join(', ')}.`,
      `/commande/${o.id}`,
    );
    this.notify(
      this.shop(o.sellerId).userId,
      'ticket_sold',
      'Billets vendus',
      `Billets ${o.publicRef} vendus (${this.subtotal(o)} FCFA).`,
      '/vendeur/bus',
    );
  }

  /** Relais de nuit de la démonstration : chaque soir 19 h → 8 h, à tour de rôle. */
  private ensurePharmacyRotation(): void {
    const rotation = this.state.pharmacyRotation ?? [];
    if (!rotation.length) return;
    const duties = (this.state.pharmacyDuties ??= []);
    const today = Math.floor((this.now().getTime() + 3_600_000) / 86_400_000);
    for (let day = today - 1; day <= today + 6; day++) {
      const date = new Date(day * 86_400_000).toISOString().slice(0, 10);
      const startsAt = new Date(`${date}T19:00:00+01:00`).toISOString();
      const sellerId = rotation[((day % rotation.length) + rotation.length) % rotation.length]!;
      if (duties.some((d) => d.sellerId === sellerId && d.startsAt === startsAt)) continue;
      // Une garde déclarée à la main sur ce créneau prime sur le relais.
      const endsAt = new Date(Date.parse(startsAt) + 13 * 3_600_000).toISOString();
      if (duties.some((d) => d.sellerId === sellerId && d.startsAt < endsAt && startsAt < d.endsAt))
        continue;
      duties.push({ id: this.deps.newId(), sellerId, startsAt, endsAt, note: 'Garde de nuit' });
    }
  }
  private onDuty(sellerId: string): boolean {
    this.ensurePharmacyRotation();
    const now = this.now().getTime();
    return (this.state.pharmacyDuties ?? []).some(
      (d) => d.sellerId === sellerId && Date.parse(d.startsAt) <= now && now < Date.parse(d.endsAt),
    );
  }

  private parcelPaid(o: DOrder): void {
    o.sellerAcceptDeadline = null;
    this.moveTo(o, 'ready_for_pickup', 'parcel_confirmed');
    if (o.kind === 'errand') {
      // Courses au marché : elles attendent un livreur ; le code de remise arrive par SMS.
      this.sendHandoverCode(o);
      this.notify(
        o.buyerId,
        'errand_paid',
        'Courses payées',
        `Courses ${o.publicRef} payées : un livreur va aller au marché.`,
        `/commande/${o.id}`,
      );
      return;
    }
    if (o.kind === 'ride') {
      // Course : elle attend dans les courses disponibles ; le code de fin arrive par SMS.
      this.sendHandoverCode(o);
      this.notify(
        o.buyerId,
        'ride_paid',
        'Course payée',
        `Course ${o.publicRef} payée : un conducteur Zandu va l’accepter.`,
        `/commande/${o.id}`,
      );
      return;
    }
    this.notify(
      o.buyerId,
      'parcel_paid',
      'Envoi payé',
      `Envoi ${o.publicRef} payé : un livreur va venir chercher le colis.`,
      `/commande/${o.id}`,
    );
    this.assignRider(o);
    this.notify(
      this.userByPhone(DEMO_RIDER_PHONE).id,
      'rider_new_mission',
      'Nouvelle course',
      `Course ${o.publicRef} : colis à récupérer chez ${o.pickup?.name ?? 'le client'}.`,
      `/livreur/${o.id}`,
    );
  }

  /** Boutique « Zandu Envois » qui porte les envois (comme sur le serveur). */
  private platformShopId(zoneId: string): string {
    const found = this.state.shops.find((x) => x.slug === 'zandu-envois');
    if (found) return found.id;
    const zone = this.zone(zoneId);
    const shop: DShop = {
      id: this.deps.newId(),
      userId: 'zandu-envois',
      shopName: 'Zandu Envois',
      slug: 'zandu-envois',
      kind: 'business',
      city: zone.city,
      pickupZoneId: zoneId,
      payoutPhone: '+242000000001',
      payoutOperator: 'mtn',
      payoutAccountName: null,
      verificationStatus: 'verified',
      isOpen: true,
      defaultPrepMinutes: 30,
      openingHours: null,
      weeklyHours: null,
      soldCategoryIds: [],
      termsAccepted: true,
      kycDocuments: [],
    };
    this.state.shops.push(shop);
    return shop.id;
  }

  private cancel(o: DOrder, event: string, reason: string, refund: boolean): void {
    o.cancelledAt = this.iso();
    o.cancelReason = reason;
    for (const item of o.items) {
      const p = this.state.products.find((x) => x.id === item.productId);
      if (p) p.stock += item.quantity;
    }
    this.moveTo(o, 'cancelled', event);
    if (refund && o.paidAt) {
      o.refundedAmount = this.subtotal(o) + o.deliveryFee;
      if (o.pointsUsed) this.addPoints(o.buyerId, o.pointsUsed, 'restored', { orderId: o.id });
      this.moveTo(o, 'refunded', 'refund_succeeded');
      this.notify(
        o.buyerId,
        'buyer_refunded',
        'Remboursement envoyé',
        `Commande ${o.publicRef} : ${o.refundedAmount - (o.pointsUsed ?? 0)} FCFA renvoyés sur votre compte Mobile Money${o.pointsUsed ? `, ${o.pointsUsed} points recrédités` : ''}.`,
        `/commande/${o.id}`,
      );
    }
  }

  private complete(o: DOrder, event: string): void {
    o.completedAt = this.iso();
    this.moveTo(o, 'completed', event);
    this.rewardOrder(o);
    if (
      o.kind &&
      o.kind !== 'shop' &&
      o.kind !== 'booking' &&
      o.kind !== 'ticket' &&
      o.kind !== 'laundry' &&
      o.kind !== 'event' &&
      o.kind !== 'stay' &&
      o.kind !== 'rental' &&
      o.kind !== 'lesson' &&
      o.kind !== 'appointment'
    )
      return; // pas de vendeur
    const amount = this.sellerNet(o);
    this.state.payouts.unshift({
      id: this.deps.newId(),
      sellerId: o.sellerId,
      orderId: o.id,
      amount,
      createdAt: this.iso(),
    });
    const shop = this.shop(o.sellerId);
    this.notify(
      shop.userId,
      'seller_order_completed',
      'Argent crédité',
      `Commande ${o.publicRef} : ${amount} FCFA envoyés sur votre compte Mobile Money.`,
      `/vendeur/commande/${o.id}`,
    );
  }

  private sendHandoverCode(o: DOrder): void {
    o.handoverCode = this.digits(6);
    if (o.kind === 'ride') {
      this.sms(o.shippingAddress.phone, 'ride_code', { code: o.handoverCode, ref: o.publicRef });
      this.notify(
        o.buyerId,
        'ride_code',
        'Code de fin de course',
        `Code de fin de course ${o.publicRef} : ${o.handoverCode}. Donnez-le au conducteur à l’arrivée.`,
        `/commande/${o.id}`,
      );
      return;
    }
    if (o.kind === 'parcel') {
      // Le destinataire n'a pas forcément l'application : son code arrive par SMS.
      this.sms(o.shippingAddress.phone, 'parcel_recipient_code', {
        code: o.handoverCode,
        ref: o.publicRef,
        sender: o.pickup?.name ?? 'un client Zandu',
      });
      return;
    }
    const buyer = this.userById(o.buyerId)!;
    this.sms(buyer.phone, 'buyer_handover_code', { code: o.handoverCode, ref: o.publicRef });
    this.notify(
      buyer.id,
      'buyer_handover_code',
      'Votre code de remise',
      `Code de remise de la commande ${o.publicRef} : ${o.handoverCode}. Donnez-le au livreur seulement quand vous avez le colis.`,
      `/commande/${o.id}`,
    );
  }

  private assignRider(o: DOrder): void {
    const rider = this.userByPhone(DEMO_RIDER_PHONE);
    o.delivery = {
      status: 'assigned',
      riderUserId: rider.id,
      pickupCode: this.digits(4),
      assignedAt: this.iso(),
      pickupConfirmedAt: null,
      pickedUpAt: null,
      arrivedAt: null,
      returnCode: null,
      returnConfirmedAt: null,
      returnedAt: null,
      deliveredAt: null,
      failureReason: null,
      handoverAttempts: 0,
      contacts: [],
      position: null,
    };
  }

  // --------------------------------------------------- appels internes

  /** Commande complète passée et payée, pour les données de départ et les tests. */
  placeOrder(
    buyerPhone: string,
    lines: Array<{ productId: string; quantity: number }>,
    delivery: Record<string, unknown>,
  ): string {
    const user = this.userByPhone(buyerPhone);
    const token = this.signIn(user);
    const checkout = this.handle({
      method: 'POST',
      path: '/v1/checkouts',
      query: new URLSearchParams(),
      token,
      body: { items: lines, delivery },
    });
    if (checkout.status !== 201) throw new Error(JSON.stringify(checkout.body));
    const c = checkout.body as S['Checkout'];
    const pay = this.handle({
      method: 'POST',
      path: `/v1/checkouts/${c.id}/payments`,
      query: new URLSearchParams(),
      token,
      body: { operator: 'mtn', phone: buyerPhone },
    });
    this.paymentSucceeded((pay.body as S['Payment']).id);
    return c.orders[0]!.id;
  }

  /** Date de récolte d'un produit : vérifiée comme sur le serveur (erreur 400). */
  private farmHarvest(value: unknown): string | null | undefined {
    if (value === undefined || value === null) return value;
    try {
      return checkHarvestDate(String(value), this.now());
    } catch (error) {
      if (error instanceof DomainError) throw new DemoError(400, error.code, error.message);
      throw error;
    }
  }

  /** Date et heure lisibles (heure de Brazzaville). */
  private whenLabel(iso: string): string {
    return new Date(iso).toLocaleString('fr-FR', {
      timeZone: 'Africa/Brazzaville',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  /** État d'un rendez-vous : celui de sa commande s'il est payé d'avance. */
  private appointmentStatus(
    a: NonNullable<DemoState['appointments']>[number],
  ): S['Appointment']['status'] {
    if (!a.orderId) return a.status;
    const o = this.state.orders.find((x) => x.id === a.orderId);
    if (!o) return 'cancelled';
    if (o.status === 'pending_payment') {
      const c = this.state.checkouts.find((x) => x.id === o.checkoutId);
      return c && c.expiresAt > this.iso() ? 'pending_payment' : 'cancelled';
    }
    if (o.status === 'preparing') return 'booked';
    if (['delivered', 'completed', 'disputed'].includes(o.status)) return 'done';
    return 'cancelled';
  }

  /** Rendez-vous confirmé : messages au patient et au cabinet. */
  private appointmentBooked(id: string): void {
    const a = this.state.appointments?.find((x) => x.id === id);
    const c = a && this.state.clinics?.find((x) => x.sellerId === a.sellerId);
    if (!a || !c) return;
    const service = c.services.find((s) => s.id === a.serviceId)!;
    const when = this.whenLabel(a.startsAt);
    this.notify(
      a.patientId,
      'appointment_booked',
      'Rendez-vous confirmé',
      `${c.practitioner}, ${when}, ${c.address}. ${a.pay === 'online' ? 'Consultation payée.' : `À régler sur place : ${formatXaf(service.price)}.`} Annulation possible jusqu'à 2 h avant.`,
      '/sante/rendez-vous',
    );
    this.notify(
      this.shop(a.sellerId).userId,
      'appointment_new',
      'Nouveau rendez-vous',
      `${a.patientName} — ${service.title}, ${when}.`,
      '/vendeur/agenda',
    );
  }

  /** Données de départ : un paiement validé sans attendre le code PIN. */
  settlePayment(paymentId: string): void {
    this.paymentSucceeded(paymentId);
  }

  /** Ouvre une session sans code (sélecteur de rôle de la démonstration). */
  signIn(user: DUser): string {
    const token = `demo-${this.deps.newId()}`;
    this.state.sessions[token] = user.id;
    return token;
  }

  userView(user: DUser): S['User'] {
    return { id: user.id, phone: user.phone, fullName: user.fullName, roles: user.roles };
  }

  // ------------------------------------------------------------- routes

  private register(): void {
    this.on('GET', '/health', () => ({ status: 'ok' }));
    // Catalogue -----------------------------------------------------------
    this.on('GET', '/v1/categories', (): Ok<'/v1/categories', 'get'> =>
      CATEGORIES.map(({ id, parentId, slug, name }) => ({ id, parentId, slug, name })),
    );
    this.on('GET', '/v1/delivery/zones', (): Ok<'/v1/delivery/zones', 'get'> =>
      ZONES.map((z) => ({
        id: z.id,
        city: z.city,
        name: z.name,
        pickupPoints: PICKUP_POINTS.filter((p) => p.zoneId === z.id).map(
          ({ id, name, landmark }) => ({ id, name, landmark }),
        ),
      })),
    );
    this.on('GET', '/v1/products', ({ query }): Ok<'/v1/products', 'get'> => {
      const q = normalize(query.get('q') ?? '');
      const categoryId = query.get('categoryId');
      const city = query.get('city');
      const sellerId = query.get('sellerId');
      const min = Number(query.get('minPrice') ?? 0);
      const max = Number(query.get('maxPrice') ?? Infinity);
      const verified = query.get('verified') === 'true';
      let items = this.state.products.filter((p) => {
        const shop = this.shop(p.sellerId);
        const category = CATEGORIES.find((c) => c.id === p.categoryId);
        return (
          p.status === 'published' &&
          (!q || normalize(`${p.title} ${p.description} ${shop.shopName}`).includes(q)) &&
          (!categoryId || p.categoryId === categoryId || category?.parentId === categoryId) &&
          (!city || p.city === city) &&
          (!sellerId || p.sellerId === sellerId) &&
          p.price >= min &&
          p.price <= max &&
          (!verified || shop.verificationStatus === 'verified')
        );
      });
      const sort = query.get('sort') ?? 'relevance';
      items = [...items].sort((a, b) =>
        sort === 'price_asc'
          ? a.price - b.price
          : sort === 'price_desc'
            ? b.price - a.price
            : b.createdAt.localeCompare(a.createdAt),
      );
      const offset = Number(query.get('offset') ?? 0);
      const limit = Number(query.get('limit') ?? 20);
      return { items: items.slice(offset, offset + limit).map((p) => this.card(p)) };
    });
    this.on('GET', '/v1/restaurants', ({ query }): Ok<'/v1/restaurants', 'get'> => {
      const city = query.get('city');
      const now = this.now();
      const items = this.state.shops
        .filter((s) => s.shopType === 'restaurant' && s.isOpen && (!city || s.city === city))
        .map((s) => {
          const dishes = this.state.products.filter(
            (p) => p.sellerId === s.id && p.status === 'published' && p.stock > 0,
          );
          const rating = this.shopRating(s.id);
          return {
            id: s.id,
            shopName: s.shopName,
            slug: s.slug,
            city: s.city,
            zone: this.zone(s.pickupZoneId).name,
            verified: s.verificationStatus === 'verified',
            ratingAvg: rating.avg,
            ratingCount: rating.count,
            prepMinutes: s.defaultPrepMinutes,
            openingHours: s.openingHours,
            dishCount: dishes.length,
            coverImage: dishes[0]?.photos[0] ? photoUrl(dishes[0].photos[0].url) : null,
            openNow: isOpenAt(s.weeklyHours, now),
          };
        })
        .filter((r) => r.dishCount > 0)
        .sort((a, b) => Number(b.openNow) - Number(a.openNow));
      return { items };
    });
    this.on('GET', '/v1/products/{id}', ({ params }): Ok<'/v1/products/{id}', 'get'> => {
      const p = this.product(params.id!);
      if (p.status !== 'published') throw notFound('Produit');
      const reviews = this.state.reviews.filter((r) => r.productId === p.id);
      return {
        ...this.card(p),
        description: p.description,
        options: p.options ?? null,
        isDish: this.shop(p.sellerId).shopType === 'restaurant',
        isService: this.shop(p.sellerId).shopType === 'artisan',
        farm: (() => {
          const f =
            this.shop(p.sellerId).shopType === 'farm'
              ? this.state.farms?.find((x) => x.sellerId === p.sellerId)
              : undefined;
          return f
            ? {
                village: f.village,
                department: f.department,
                market: f.market,
                marketDays: f.marketDays,
              }
            : null;
        })(),
        media: p.photos.map((ph) => ({ url: photoUrl(ph.url), width: 600, height: 600 })),
        shareImage: null,
        reviews: {
          average: reviews.length
            ? round1(reviews.reduce((n, r) => n + r.rating, 0) / reviews.length)
            : null,
          count: reviews.length,
        },
      };
    });
    this.on(
      'GET',
      '/v1/products/{id}/reviews',
      ({ params }): Ok<'/v1/products/{id}/reviews', 'get'> => ({
        items: this.state.reviews
          .filter((r) => r.productId === params.id)
          .map((r) => ({
            id: r.id,
            rating: r.rating,
            comment: r.comment,
            tags: r.tags,
            createdAt: r.createdAt,
            authorName: r.authorName,
            sellerReply: r.reply,
          })),
      }),
    );

    // Connexion -----------------------------------------------------------
    this.on(
      'POST',
      '/v1/auth/otp/request',
      ({ body }): Ok<'/v1/auth/otp/request', 'post', 202> => {
        const phone = parseCongoMobile(String(body.phone ?? '')).e164;
        const code = this.digits(6);
        const id = this.deps.newId();
        this.state.challenges.unshift({ id, phone, code, createdAt: this.iso() });
        this.state.challenges.length = Math.min(this.state.challenges.length, 20);
        this.sms(phone, 'otp_code', { code });
        return { challengeId: id, expiresInSeconds: 300, resendAfterSeconds: 60 };
      },
      202,
    );
    this.on('POST', '/v1/auth/otp/verify', ({ body }): Ok<'/v1/auth/otp/verify', 'post'> => {
      const challenge = this.state.challenges.find((c) => c.id === body.challengeId);
      if (!challenge || challenge.code !== body.code)
        throw new DemoError(401, 'otp_invalid', 'Code incorrect ou expiré');
      this.state.challenges = this.state.challenges.filter((c) => c.id !== challenge.id);
      const user = this.userByPhone(challenge.phone);
      return {
        token: this.signIn(user),
        expiresAt: this.iso(30 * 86_400_000),
        user: this.userView(user),
      };
    });
    this.on('POST', '/v1/auth/logout', ({ token }) => {
      if (token) delete this.state.sessions[token];
      return undefined;
    });
    this.on('GET', '/v1/me', ({ user }): Ok<'/v1/me', 'get'> => this.userView(user()));
    this.on('PUT', '/v1/me/devices', ({ user }) => (user(), undefined));
    this.on('POST', '/v1/devices/unregister', () => undefined);
    this.on('GET', '/v1/me/notifications', ({ user }): Ok<'/v1/me/notifications', 'get'> => {
      const me = user();
      const items = this.state.notifications
        .filter((n) => n.userId === me.id)
        .slice(0, 50)
        .map((n) => ({
          id: n.id,
          template: n.template,
          title: n.title,
          body: n.body,
          url: n.url,
          createdAt: n.createdAt,
          unread: !me.notificationsSeenAt || n.createdAt > me.notificationsSeenAt,
        }));
      return { items, unread: items.filter((i) => i.unread).length };
    });
    this.on('POST', '/v1/me/notifications/seen', ({ user }) => {
      user().notificationsSeenAt = this.iso();
      return undefined;
    });

    // Messagerie de la commande -------------------------------------------
    const talk = (orderId: string, me: DUser) => {
      const o = this.state.orders.find((x) => x.id === orderId);
      if (!o) throw new DemoError(404, 'not_found', 'Commande introuvable');
      const shop = this.state.shops.find((x) => x.id === o.sellerId)!;
      const name = (id: string) => this.state.users.find((u) => u.id === id)?.fullName ?? null;
      const people = [
        { role: 'buyer' as const, userId: o.buyerId, name: shortName(name(o.buyerId)) ?? 'Client' },
        ...(o.kind && o.kind !== 'shop'
          ? []
          : [{ role: 'seller' as const, userId: shop.userId, name: shop.shopName }]),
        ...(o.delivery
          ? [
              {
                role: 'rider' as const,
                userId: o.delivery.riderUserId,
                name: shortName(name(o.delivery.riderUserId)) ?? 'Livreur Zandu',
              },
            ]
          : []),
      ];
      const mine = people.find((p) => p.userId === me.id);
      if (!mine) throw new DemoError(404, 'not_found', 'Commande introuvable');
      const open = !['pending_payment', 'completed', 'cancelled', 'refunded'].includes(o.status);
      return { o, people, mine, open };
    };
    const chatView =
      (people: Array<{ userId: string; role: string; name: string }>, me: DUser) =>
      (m: NonNullable<DemoState['chats']>[number]) => ({
        id: m.id,
        role: m.role,
        name: people.find((p) => p.userId === m.authorId)?.name ?? 'Zandu',
        kind: 'message' as const,
        mine: m.authorId === me.id,
        body: m.body,
        photoUrl: m.photo ? photoUrl(m.photo) : null,
        seen: people.some(
          (p) =>
            p.userId !== m.authorId &&
            (this.state.chatReads?.[`${m.orderId}:${p.userId}`] ?? '') >= m.createdAt,
        ),
        call: null,
        createdAt: m.createdAt,
      });
    this.on(
      'GET',
      '/v1/orders/{id}/messages',
      ({ user, params }): Ok<'/v1/orders/{id}/messages', 'get'> => {
        const me = user();
        const { o, people, mine, open } = talk(params.id!, me);
        (this.state.chatReads ??= {})[`${o.id}:${me.id}`] = this.iso();
        return {
          orderId: o.id,
          publicRef: o.publicRef,
          me: mine.role,
          canWrite: open,
          participants: people
            .filter((p) => p.userId !== me.id)
            .map(({ role, name }) => ({ role, name })),
          items: (this.state.chats ?? [])
            .filter((m) => m.orderId === o.id)
            .map(chatView(people, me)),
        };
      },
    );
    this.on(
      'POST',
      '/v1/orders/{id}/messages',
      ({ user, params, body }): Ok<'/v1/orders/{id}/messages', 'post', 201> => {
        const me = user();
        const { o, people, mine, open } = talk(params.id!, me);
        if (!open) throw conflict('conversation_closed', 'Cette commande est terminée');
        const text = String(body.body ?? '').trim();
        const photo = body.photoUploadId
          ? this.state.uploads[String(body.photoUploadId)]
          : undefined;
        if (!text && !photo) throw new DemoError(422, 'validation_error', 'Message vide');
        const m = {
          id: this.deps.newId(),
          orderId: o.id,
          authorId: me.id,
          role: mine.role,
          body: text.slice(0, 1000),
          ...(photo ? { photo } : {}),
          createdAt: this.iso(),
        };
        (this.state.chats ??= []).push(m);
        (this.state.chatReads ??= {})[`${o.id}:${me.id}`] = m.createdAt;
        return chatView(people, me)(m);
      },
      201,
    );
    this.on('GET', '/v1/me/conversations', ({ user }): Ok<'/v1/me/conversations', 'get'> => {
      const me = user();
      const byOrder = new Map<string, { unread: number; last: string }>();
      for (const m of this.state.chats ?? []) {
        if (m.authorId === me.id) continue;
        try {
          talk(m.orderId, me);
        } catch {
          continue;
        }
        const read = this.state.chatReads?.[`${m.orderId}:${me.id}`] ?? '';
        if (m.createdAt <= read) continue;
        const entry = byOrder.get(m.orderId) ?? { unread: 0, last: m.createdAt };
        entry.unread++;
        entry.last = m.createdAt > entry.last ? m.createdAt : entry.last;
        byOrder.set(m.orderId, entry);
      }
      const items = [...byOrder].map(([orderId, e]) => ({
        orderId,
        publicRef: this.state.orders.find((o) => o.id === orderId)!.publicRef,
        unread: e.unread,
        lastMessageAt: e.last,
      }));
      return { totalUnread: items.reduce((n, i) => n + i.unread, 0), items };
    });

    this.on(
      'POST',
      '/v1/products/{id}/view',
      ({ params }) => {
        (this.state.productViews ??= {})[params.id!] =
          (this.state.productViews?.[params.id!] ?? 0) + 1;
        return undefined;
      },
      204,
    );

    // Fidélité ---------------------------------------------------------------
    this.on('GET', '/v1/me/loyalty', ({ user }): Ok<'/v1/me/loyalty', 'get'> => {
      const me = user();
      return {
        points: this.points(me.id),
        referralCode: this.referralCodeOf(me),
        referralCount: this.state.users.filter((u) => u.referredBy === me.id).length,
        referredBy: !!me.referredBy,
        canEnterCode:
          !me.referredBy && !this.state.orders.some((o) => o.buyerId === me.id && o.paidAt),
        history: (this.state.loyalty ?? [])
          .filter((e) => e.userId === me.id)
          .slice(0, 30)
          .map((e) => ({
            id: e.id,
            points: e.points,
            kind: e.kind,
            at: e.at,
            orderRef: this.state.orders.find((o) => o.id === e.orderId)?.publicRef ?? null,
          })),
        rules: {
          fcfaPerPoint: LOYALTY.fcfaPerPoint,
          referralBonus: LOYALTY.referralBonus,
          referralMinOrder: LOYALTY.referralMinOrder,
          minRedeem: LOYALTY.minRedeem,
          maxSharePercent: LOYALTY.maxSharePercent,
        },
      };
    });
    this.on(
      'GET',
      '/v1/me/loyalty/redeemable',
      ({ user, query }): Ok<'/v1/me/loyalty/redeemable', 'get'> => {
        const points = this.points(user().id);
        const max = maxRedeemable(points, Number(query.get('itemsTotal') ?? 0));
        return { points, max: max >= LOYALTY.minRedeem ? max : 0, minRedeem: LOYALTY.minRedeem };
      },
    );
    this.on('POST', '/v1/me/referral', ({ user, body }): Ok<'/v1/me/referral', 'post'> => {
      const me = user();
      const code = String(body.code ?? '')
        .trim()
        .toUpperCase();
      if (me.referredBy)
        throw conflict('already_referred', 'Vous avez déjà saisi un code de parrainage');
      if (this.state.orders.some((o) => o.buyerId === me.id && o.paidAt))
        throw conflict(
          'referral_closed',
          'Le code de parrainage se saisit avant la première commande',
        );
      const sponsor = this.state.users.find((u) => u.referralCode === code);
      if (!sponsor) throw new DemoError(422, 'referral_unknown', 'Code de parrainage inconnu');
      if (sponsor.id === me.id)
        throw new DemoError(422, 'referral_self', 'Vous ne pouvez pas utiliser votre propre code');
      me.referredBy = sponsor.id;
      return { referred: true };
    });
    this.on('GET', '/v1/coupons/{code}', () => {
      throw new DemoError(422, 'coupon_invalid', 'Codes promo : pas disponibles en démonstration');
    });

    // Avis sur le livreur ------------------------------------------------
    const riderReviewOf = (orderId: string, me: DUser) => {
      const o = this.state.orders.find((x) => x.id === orderId && x.buyerId === me.id);
      if (!o) throw new DemoError(404, 'not_found', 'Commande introuvable');
      const review = (this.state.riderReviews ?? []).find((r) => r.orderId === o.id) ?? null;
      const delivered = o.delivery?.status === 'delivered' && o.deliveryMode === 'home';
      return { o, review, delivered };
    };
    this.on(
      'GET',
      '/v1/orders/{id}/rider-review',
      ({ user, params }): Ok<'/v1/orders/{id}/rider-review', 'get'> => {
        const { o, review, delivered } = riderReviewOf(params.id!, user());
        const rider = o.delivery
          ? this.state.users.find((u) => u.id === o.delivery!.riderUserId)
          : undefined;
        return {
          canRate: delivered && !review,
          rider: o.delivery
            ? { name: shortName(rider?.fullName ?? null) ?? 'Livreur Zandu' }
            : null,
          review: review
            ? {
                rating: review.rating,
                tags: review.tags as never,
                comment: review.comment,
                createdAt: review.createdAt,
              }
            : null,
        };
      },
    );
    this.on(
      'POST',
      '/v1/orders/{id}/rider-review',
      ({ user, params, body }): Ok<'/v1/orders/{id}/rider-review', 'post', 201> => {
        const { o, review, delivered } = riderReviewOf(params.id!, user());
        if (!delivered)
          throw conflict('not_delivered', 'Vous pourrez noter le livreur après la remise');
        if (review) throw conflict('already_reviewed', 'Vous avez déjà noté ce livreur');
        (this.state.riderReviews ??= []).push({
          orderId: o.id,
          riderUserId: o.delivery!.riderUserId,
          rating: Number(body.rating),
          tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
          comment: body.comment ? String(body.comment) : null,
          createdAt: this.iso(),
        });
        return { recorded: true };
      },
      201,
    );

    // Appels : ils passent par un serveur d'appels, absent de la démonstration.
    this.on('POST', '/v1/orders/{id}/calls', () => {
      throw new DemoError(
        503,
        'calls_unavailable',
        'Les appels ne marchent pas en démonstration : ils passent par le serveur de Zandu.',
      );
    });

    // Suppression de compte (exigence des stores) -------------------------
    const deletionBlockers = (me: DUser) => {
      const blockers: Array<{
        code: 'orders_in_progress' | 'shop_orders_in_progress' | 'rider_account';
        message: string;
      }> = [];
      const active = (o: DOrder) => ESCROW.includes(o.status);
      if (me.roles.includes('rider'))
        blockers.push({
          code: 'rider_account',
          message:
            'Les comptes livreurs sont fermés par votre société de livraison avec le support.',
        });
      if (this.state.orders.some((o) => o.buyerId === me.id && active(o)))
        blockers.push({
          code: 'orders_in_progress',
          message: 'Une de vos commandes est encore en cours ou en litige.',
        });
      const shop = this.state.shops.find((x) => x.userId === me.id);
      if (shop && this.state.orders.some((o) => o.sellerId === shop.id && active(o)))
        blockers.push({
          code: 'shop_orders_in_progress',
          message: 'Votre boutique a des commandes en cours.',
        });
      return blockers;
    };
    this.on('GET', '/v1/me/deletion', ({ user }): Ok<'/v1/me/deletion', 'get'> => {
      const blockers = deletionBlockers(user());
      return { possible: blockers.length === 0, blockers };
    });
    this.on(
      'POST',
      '/v1/me/deletion',
      ({ user }): Ok<'/v1/me/deletion', 'post', 202> => {
        const me = user();
        const blockers = deletionBlockers(me);
        if (blockers.length) throw conflict('deletion_blocked', blockers[0]!.message);
        const id = this.deps.newId();
        const code = this.digits(6);
        this.state.challenges.unshift({ id, phone: me.phone, code, createdAt: this.iso() });
        this.sms(me.phone, 'account_deletion_code', { code });
        return { challengeId: id, expiresInSeconds: 300 };
      },
      202,
    );
    this.on('POST', '/v1/me/deletion/confirm', ({ user, body }) => {
      const me = user();
      const challenge = this.state.challenges.find(
        (c) => c.id === body.challengeId && c.phone === me.phone,
      );
      if (!challenge || challenge.code !== body.code)
        throw new DemoError(422, 'otp_invalid', 'Code incorrect ou expiré');
      for (const [token, userId] of Object.entries(this.state.sessions))
        if (userId === me.id) delete this.state.sessions[token];
      me.phone = `+999${this.digits(11)}`;
      me.fullName = null;
      me.roles = ['buyer'];
      for (const o of this.state.orders)
        if (o.buyerId === me.id)
          o.shippingAddress = { recipientName: 'Compte supprimé', phone: '', landmark: '' };
      const shop = this.state.shops.find((x) => x.userId === me.id);
      if (shop) {
        shop.isOpen = false;
        for (const p of this.state.products) if (p.sellerId === shop.id) p.status = 'archived';
      }
      return undefined;
    });

    // Achat ---------------------------------------------------------------
    this.on(
      'POST',
      '/v1/checkouts',
      ({ user, body }): Ok<'/v1/checkouts', 'post', 201> => {
        const buyer = user();
        const lines =
          (body.items as Array<{ productId: string; quantity: number; options?: string[] }>) ?? [];
        const d = (body.delivery ?? {}) as {
          mode: 'home' | 'pickup_point';
          zoneId: string;
          pickupPointId?: string;
          recipientName: string;
          phone: string;
          landmark: string;
          location?: S['GeoPoint'];
        };
        if (!lines.length) throw new DemoError(400, 'validation_error', 'Panier vide');
        const recipientPhone = parseCongoMobile(d.phone).e164;
        if (d.mode === 'home' && d.location && !isInCongo(d.location))
          throw new DemoError(
            422,
            'location_out_of_area',
            'Le repère sur la carte est hors du Congo',
          );
        if (
          d.mode === 'pickup_point' &&
          !PICKUP_POINTS.some((p) => p.id === d.pickupPointId && p.zoneId === d.zoneId)
        )
          throw new DemoError(
            422,
            'pickup_point_invalid',
            'Point relais introuvable dans ce quartier',
          );
        const bySeller = new Map<
          string,
          Array<{ product: DProduct; quantity: number; options: string[] | undefined }>
        >();
        for (const line of lines) {
          const product = this.product(line.productId);
          const shop = this.shop(product.sellerId);
          if (product.status !== 'published')
            throw conflict('product_unavailable', `« ${product.title} » n’est plus en vente`);
          if (shop.shopType === 'artisan')
            throw conflict('quote_required', 'Une prestation se réserve sur devis');
          if (
            shop.shopType === 'pharmacy' &&
            lines
              .filter((l) => l.productId === product.id)
              .reduce((n, l) => n + Number(l.quantity), 0) > PHARMACY.maxQuantityPerLine
          )
            throw new DemoError(
              422,
              'pharmacy_quantity_limit',
              `Pharmacie : ${PHARMACY.maxQuantityPerLine} boîtes au plus par produit`,
              { productId: product.id, max: PHARMACY.maxQuantityPerLine },
            );
          if (!shop.isOpen) throw conflict('shop_closed', 'Cette boutique est en congé');
          if (shop.userId === buyer.id)
            throw conflict('own_product', 'Vous ne pouvez pas acheter vos propres produits');
          if (product.stock < line.quantity) throw conflict('out_of_stock', 'Stock insuffisant');
          const min = product.minQuantity ?? 1;
          if (
            lines
              .filter((l) => l.productId === product.id)
              .reduce((n, l) => n + Number(l.quantity), 0) < min
          )
            throw new DemoError(
              422,
              'below_minimum',
              `Minimum ${min} cartons pour « ${product.title} »`,
              { productId: product.id, minQuantity: min },
            );
          bySeller.set(product.sellerId, [
            ...(bySeller.get(product.sellerId) ?? []),
            { product, quantity: line.quantity, options: line.options },
          ]);
        }
        const checkout: DCheckout = {
          id: this.deps.newId(),
          buyerId: buyer.id,
          orderIds: [],
          expiresAt: this.iso(PAYMENT_TTL_MS),
          paidAt: null,
          createdAt: this.iso(),
        };
        const address: S['ShippingAddress'] = {
          recipientName: d.recipientName.trim(),
          phone: recipientPhone,
          landmark: d.landmark.trim(),
          ...(d.mode === 'home' && d.location
            ? {
                location: {
                  lat: d.location.lat,
                  lng: d.location.lng,
                  ...(d.location.accuracy !== undefined
                    ? { accuracy: Math.round(d.location.accuracy) }
                    : {}),
                },
              }
            : {}),
        };
        const orders: DOrder[] = [];
        for (const [sellerId, sellerLines] of bySeller) {
          const shop = this.shop(sellerId);
          const rate = deliveryRate(shop.pickupZoneId, d.zoneId, d.mode);
          if (!rate)
            throw new DemoError(422, 'delivery_unavailable', 'Zone de livraison non desservie');
          orders.push({
            id: this.deps.newId(),
            publicRef: this.publicRef(),
            checkoutId: checkout.id,
            buyerId: buyer.id,
            sellerId,
            status: 'pending_payment',
            items: sellerLines.map(({ product, quantity, options }) => {
              const chosen = dishChoices(product, options);
              const unitPrice = product.price + chosen.extra;
              return {
                itemId: this.deps.newId(),
                productId: product.id,
                title: titleWithOptions(product.title, chosen.options),
                categoryId: product.categoryId,
                unitPrice,
                quantity,
                commission: lineCommission(
                  unitPrice * quantity,
                  commissionRateBps(product.categoryId),
                ),
                reviewed: false,
                options: chosen.options.length ? chosen.options : null,
              };
            }),
            deliveryFee: rate.price,
            courierShare: rate.courierShare,
            refundedAmount: 0,
            deliveryMode: d.mode,
            zoneId: d.zoneId,
            pickupPointId: d.mode === 'pickup_point' ? d.pickupPointId! : null,
            shippingAddress: address,
            handoverCode: '',
            sellerAcceptDeadline: null,
            readyPromisedAt: null,
            disputeWindowEndsAt: null,
            createdAt: this.iso(),
            paidAt: null,
            deliveredAt: null,
            completedAt: null,
            cancelledAt: null,
            cancelReason: null,
            history: [{ status: 'pending_payment', event: 'checkout_created', at: this.iso() }],
            delivery: null,
            dispute: null,
          });
        }
        // Points fidélité : mis de côté, répartis entre les commandes au prorata des articles.
        if (body.usePoints) {
          const itemsTotal = orders.reduce((n, o) => n + this.subtotal(o), 0);
          let points: number;
          try {
            points = redeemablePoints(Number(body.usePoints), this.points(buyer.id), itemsTotal);
          } catch (error) {
            if (error instanceof DomainError) throw new DemoError(422, error.code, error.message);
            throw error;
          }
          if (points > 0) {
            const shares = allocatePoints(
              points,
              orders.map((o) => this.subtotal(o)),
            );
            orders.forEach((o, i) => (o.pointsUsed = shares[i]));
            checkout.pointsUsed = points;
            this.addPoints(buyer.id, -points, 'redeemed', { checkoutId: checkout.id });
          }
        }
        checkout.orderIds = orders.map((o) => o.id);
        this.state.orders.unshift(...orders);
        this.state.checkouts.unshift(checkout);
        return this.checkoutView(checkout);
      },
      201,
    );
    this.on('GET', '/v1/checkouts/{id}', ({ user, params }): Ok<'/v1/checkouts/{id}', 'get'> => {
      const c = this.state.checkouts.find((x) => x.id === params.id && x.buyerId === user().id);
      if (!c) throw notFound('Commande');
      return this.checkoutView(c);
    });
    this.on(
      'POST',
      '/v1/checkouts/{id}/payments',
      ({ user, params, body }): Ok<'/v1/checkouts/{id}/payments', 'post', 201> => {
        const c = this.state.checkouts.find((x) => x.id === params.id && x.buyerId === user().id);
        if (!c) throw notFound('Commande');
        const view = this.checkoutView(c);
        if (view.status !== 'awaiting_payment')
          throw conflict('checkout_not_payable', 'Cette commande ne peut plus être payée');
        const pending = this.state.payments.find(
          (p) => p.checkoutId === c.id && p.status === 'pending',
        );
        if (pending)
          throw new DemoError(409, 'payment_in_progress', 'Un paiement est déjà en cours', {
            paymentId: pending.id,
          });
        const msisdn = parseCongoMobile(String(body.phone ?? '')).e164;
        const id = this.deps.newId();
        this.state.payments.unshift({
          id,
          checkoutId: c.id,
          operator: body.operator === 'airtel' ? 'airtel' : 'mtn',
          msisdn,
          amount: view.amountToPay,
          // Comme le simulateur de la recette : un numéro finissant par 99 est refusé.
          status: msisdn.endsWith('99') ? 'failed' : 'pending',
          createdAt: this.iso(),
          expiresAt: this.iso(PAYMENT_TTL_MS),
        });
        return this.paymentView(id);
      },
      201,
    );
    // Envois de colis ------------------------------------------------------
    const SIZES = { small: [0, 0], medium: [500, 400], large: [1500, 1200] } as const;
    const quote = (from: string, to: string, size: string) => {
      const rate = deliveryRate(from, to, 'home');
      const extra = SIZES[size as keyof typeof SIZES];
      if (!rate || !extra)
        throw new DemoError(
          422,
          'delivery_unavailable',
          'Zandu ne livre pas encore entre ces quartiers',
        );
      return { price: rate.price + extra[0], courierShare: rate.courierShare + extra[1] };
    };
    const myErrand = (ctx: Ctx, kind: 'parcel' | 'ride' | 'errand'): DOrder => {
      const me = ctx.user();
      const o = this.state.orders.find(
        (x) => x.id === ctx.params.id && x.buyerId === me.id && x.kind === kind,
      );
      if (!o) throw notFound(kind === 'parcel' ? 'Envoi' : 'Course');
      return o;
    };
    this.on('GET', '/v1/parcels/quote', ({ user, query }): Ok<'/v1/parcels/quote', 'get'> => {
      user();
      const size = (query.get('size') ?? 'small') as S['ParcelSize'];
      const q = quote(query.get('fromZoneId') ?? '', query.get('toZoneId') ?? '', size);
      return { price: q.price, currency: 'XAF', size };
    });
    this.on('GET', '/v1/parcels', ({ user }): Ok<'/v1/parcels', 'get'> => {
      const me = user();
      return {
        items: this.state.orders
          .filter((o) => o.buyerId === me.id && o.kind === 'parcel')
          .map((o) => this.orderView(o)),
      };
    });
    this.on(
      'POST',
      '/v1/parcels',
      ({ user, body }): Ok<'/v1/parcels', 'post', 201> => {
        const sender = user();
        type Place = {
          name: string;
          zoneId: string;
          phone: string;
          landmark: string;
          location?: S['GeoPoint'];
        };
        const pickup = body.pickup as Place;
        const recipient = body.recipient as Place;
        const size = body.size as S['ParcelSize'];
        const pickupPhone = parseCongoMobile(pickup.phone).e164;
        const recipientPhone = parseCongoMobile(recipient.phone).e164;
        if (pickupPhone === recipientPhone)
          throw new DemoError(
            422,
            'same_phone',
            "Le destinataire doit avoir un autre numéro que l'expéditeur",
          );
        for (const place of [pickup, recipient])
          if (place.location && !isInCongo(place.location))
            throw new DemoError(
              422,
              'location_out_of_area',
              'Le repère sur la carte est hors du Congo',
            );
        const q = quote(pickup.zoneId, recipient.zoneId, size);
        const checkout: DCheckout = {
          id: this.deps.newId(),
          buyerId: sender.id,
          orderIds: [],
          expiresAt: this.iso(PAYMENT_TTL_MS),
          paidAt: null,
          createdAt: this.iso(),
        };
        const order: DOrder = {
          id: this.deps.newId(),
          publicRef: this.publicRef(),
          checkoutId: checkout.id,
          buyerId: sender.id,
          sellerId: this.platformShopId(pickup.zoneId),
          status: 'pending_payment',
          items: [],
          deliveryFee: q.price,
          courierShare: q.courierShare,
          refundedAmount: 0,
          deliveryMode: 'home',
          zoneId: recipient.zoneId,
          pickupPointId: null,
          shippingAddress: {
            recipientName: recipient.name.trim(),
            phone: recipientPhone,
            landmark: recipient.landmark.trim(),
            ...(recipient.location ? { location: recipient.location } : {}),
          },
          handoverCode: '',
          sellerAcceptDeadline: null,
          readyPromisedAt: null,
          disputeWindowEndsAt: null,
          createdAt: this.iso(),
          paidAt: null,
          deliveredAt: null,
          completedAt: null,
          cancelledAt: null,
          cancelReason: null,
          history: [{ status: 'pending_payment', event: 'parcel_created', at: this.iso() }],
          delivery: null,
          dispute: null,
          kind: 'parcel',
          pickup: {
            name: pickup.name.trim(),
            phone: pickupPhone,
            landmark: pickup.landmark.trim(),
            zoneId: pickup.zoneId,
            ...(pickup.location ? { location: pickup.location } : {}),
          },
          parcel: { size, description: String(body.description ?? '').trim() },
        };
        checkout.orderIds = [order.id];
        this.state.orders.unshift(order);
        this.state.checkouts.unshift(checkout);
        return { checkoutId: checkout.id, orderId: order.id, total: q.price };
      },
      201,
    );
    // Actions du client sur un envoi ou une course (comme errandActions sur le serveur).
    for (const [prefix, kind] of [
      ['/v1/parcels', 'parcel'],
      ['/v1/rides', 'ride'],
      ['/v1/errands', 'errand'],
    ] as const) {
      this.on('POST', `${prefix}/{id}/rider-pickup`, (ctx) => {
        const o = myErrand(ctx, kind);
        const d = o.delivery;
        if (!d || d.status !== 'assigned')
          throw conflict('no_rider_expected', 'Aucun livreur attendu');
        if (ctx.body.code !== d.pickupCode)
          throw new DemoError(422, 'invalid_pickup_code', 'Code de retrait incorrect');
        d.pickupConfirmedAt ??= this.iso();
        return { orderId: o.id, pickupConfirmedAt: d.pickupConfirmedAt };
      });
      this.on('POST', `${prefix}/{id}/rider-return`, (ctx) => {
        const o = myErrand(ctx, kind);
        const d = o.delivery;
        if (!d || d.status !== 'returning')
          throw conflict('no_return_expected', 'Aucun retour en cours');
        if (ctx.body.code !== d.returnCode)
          throw new DemoError(422, 'invalid_return_code', 'Code de retour incorrect');
        d.returnConfirmedAt ??= this.iso();
        return { orderId: o.id, returnConfirmedAt: d.returnConfirmedAt };
      });
      this.on('POST', `${prefix}/{id}/cancel`, (ctx) => {
        const o = myErrand(ctx, kind);
        if (o.status !== 'ready_for_pickup' || o.delivery?.pickupConfirmedAt)
          throw conflict('invalid_transition', 'Le livreur a déjà le colis ou le passager');
        if (o.delivery) o.delivery.status = 'cancelled';
        this.cancel(o, 'sender_cancelled', 'sender_cancelled', true);
        return { id: o.id, status: o.status };
      });
    }

    // Petites annonces -----------------------------------------------------------
    type DListing = NonNullable<DemoState['listings']>[number];
    const LIFETIME = 30 * 24 * 3_600_000;
    const firstName = (full: string | null | undefined) =>
      (full ?? 'Particulier').trim().split(/\s+/)[0]!;
    const listingView = (l: DListing, forOwner = false) => {
      const zone = this.zone(l.zoneId);
      const owner = this.userById(l.userId);
      return {
        id: l.id,
        kind: l.kind,
        title: l.title,
        description: l.description,
        price: l.price,
        pricePeriod: l.pricePeriod,
        photos: l.photos.map(photoUrl),
        zone: zone.name,
        zoneId: zone.id,
        city: zone.city,
        owner: { name: firstName(owner?.fullName), since: l.createdAt },
        status: l.status,
        expiresAt: l.expiresAt,
        createdAt: l.createdAt,
        ...(forOwner ? { closeReason: l.closeReason, reportCount: l.reporters.length } : {}),
      };
    };
    const listings = () => (this.state.listings ??= []);
    const listingMessages = () => (this.state.listingMessages ??= []);
    const findListing = (id: string) => {
      const l = listings().find((x) => x.id === id);
      if (!l || l.status === 'removed') throw notFound('Annonce');
      return l;
    };
    this.on('GET', '/v1/listings', ({ query }): Ok<'/v1/listings', 'get'> => {
      const kind = query.get('kind');
      const city = query.get('city');
      const q = query.get('q')?.toLowerCase();
      const now = this.now().getTime();
      return {
        items: listings()
          .filter(
            (l) =>
              l.status === 'active' &&
              Date.parse(l.expiresAt) > now &&
              (!kind || l.kind === kind) &&
              (!city || this.zone(l.zoneId).city === city) &&
              (!q || `${l.title} ${l.description}`.toLowerCase().includes(q)),
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, Number(query.get('limit') ?? 30))
          .map((l) => listingView(l)),
      };
    });
    this.on('GET', '/v1/listings/{id}', ({ params }): Ok<'/v1/listings/{id}', 'get'> => {
      const l = findListing(params.id!);
      if (l.status === 'hidden') throw notFound('Annonce');
      return listingView(l);
    });
    this.on(
      'POST',
      '/v1/listings',
      ({ user, body }): Ok<'/v1/listings', 'post', 201> => {
        const me = user();
        const active = listings().filter(
          (l) => l.userId === me.id && (l.status === 'active' || l.status === 'hidden'),
        );
        if (active.length >= 10)
          throw conflict('too_many_listings', '10 annonces en ligne au plus : fermez-en une');
        const l: DListing = {
          id: this.deps.newId(),
          userId: me.id,
          kind: body.kind as DListing['kind'],
          title: String(body.title).trim(),
          description: String(body.description).trim(),
          price: body.price ? Number(body.price) : null,
          pricePeriod: body.pricePeriod === 'month' ? 'month' : 'once',
          zoneId: String(body.zoneId),
          photos: ((body.photoUploadIds as string[] | undefined) ?? [])
            .map((id) => this.state.uploads[id])
            .filter((u): u is string => !!u),
          status: 'active',
          closeReason: null,
          reporters: [],
          expiresAt: this.iso(LIFETIME),
          createdAt: this.iso(),
        };
        listings().unshift(l);
        return listingView(l, true);
      },
      201,
    );
    this.on('GET', '/v1/me/listings', ({ user }): Ok<'/v1/me/listings', 'get'> => {
      const me = user();
      return {
        items: listings()
          .filter((l) => l.userId === me.id && l.status !== 'removed')
          .map((l) => listingView(l, true)),
      };
    });
    const myListing = (ctx: Ctx) => {
      const l = findListing(ctx.params.id!);
      if (l.userId !== ctx.user().id) throw notFound('Annonce');
      return l;
    };
    this.on('POST', '/v1/listings/{id}/close', (ctx): Ok<'/v1/listings/{id}/close', 'post'> => {
      const l = myListing(ctx);
      l.status = 'closed';
      l.closeReason = ctx.body.reason === 'cancelled' ? 'cancelled' : 'done';
      return listingView(l, true);
    });
    this.on('POST', '/v1/listings/{id}/renew', (ctx): Ok<'/v1/listings/{id}/renew', 'post'> => {
      const l = myListing(ctx);
      if (l.status === 'hidden')
        throw conflict('listing_hidden', "Annonce en cours d'examen par le support");
      l.status = 'active';
      l.closeReason = null;
      l.expiresAt = this.iso(LIFETIME);
      return listingView(l, true);
    });
    this.on('POST', '/v1/listings/{id}/report', (ctx): Ok<'/v1/listings/{id}/report', 'post'> => {
      const me = ctx.user();
      const l = findListing(ctx.params.id!);
      if (l.status !== 'active') throw notFound('Annonce');
      if (l.userId === me.id)
        throw conflict('own_listing', 'Vous ne pouvez pas signaler votre annonce');
      if (!l.reporters.includes(me.id)) l.reporters.push(me.id);
      if (l.reporters.length >= 3) l.status = 'hidden';
      return { id: l.id, reported: true };
    });
    const thread = (ctx: Ctx, buyerId: string | null | undefined) => {
      const me = ctx.user();
      const l = findListing(ctx.params.id!);
      if (l.userId === me.id) {
        if (!buyerId) throw new DemoError(422, 'buyer_required', 'Précisez la conversation');
        return { l, me, buyerId, recipientId: buyerId };
      }
      return { l, me, buyerId: me.id, recipientId: l.userId };
    };
    this.on('GET', '/v1/listings/{id}/messages', (ctx): Ok<'/v1/listings/{id}/messages', 'get'> => {
      const th = thread(ctx, ctx.query.get('buyerId'));
      return {
        listing: listingView(th.l),
        with: { name: firstName(this.userById(th.recipientId)?.fullName) },
        items: listingMessages()
          .filter((m) => m.listingId === th.l.id && m.buyerId === th.buyerId)
          .map((m) => ({
            id: m.id,
            body: m.body,
            mine: m.senderId === th.me.id,
            createdAt: m.createdAt,
          })),
      };
    });
    this.on(
      'POST',
      '/v1/listings/{id}/messages',
      (ctx): Ok<'/v1/listings/{id}/messages', 'post', 201> => {
        const th = thread(ctx, ctx.body.buyerId as string | undefined);
        if (th.l.status !== 'active' && th.l.userId !== th.me.id)
          throw conflict('listing_closed', "L'annonce n'est plus en ligne");
        const m = {
          id: this.deps.newId(),
          listingId: th.l.id,
          buyerId: th.buyerId,
          senderId: th.me.id,
          body: String(ctx.body.body).trim(),
          createdAt: this.iso(),
        };
        listingMessages().push(m);
        this.notify(
          th.recipientId,
          'listing_message',
          'Message sur une annonce',
          `${firstName(th.me.fullName)} (« ${th.l.title} ») : ${m.body.slice(0, 120)}`,
          `/annonces/${th.l.id}/messages?buyerId=${th.buyerId}`,
        );
        return { id: m.id, body: m.body, mine: true, createdAt: m.createdAt };
      },
      201,
    );
    this.on(
      'GET',
      '/v1/me/listing-conversations',
      ({ user }): Ok<'/v1/me/listing-conversations', 'get'> => {
        const me = user();
        const last = new Map<string, NonNullable<DemoState['listingMessages']>[number]>();
        for (const m of listingMessages()) {
          const l = listings().find((x) => x.id === m.listingId);
          if (!l || l.status === 'removed' || (m.buyerId !== me.id && l.userId !== me.id)) continue;
          last.set(`${m.listingId}:${m.buyerId}`, m);
        }
        return {
          items: [...last.values()]
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .map((m) => {
              const l = listings().find((x) => x.id === m.listingId)!;
              const asOwner = l.userId === me.id;
              return {
                listingId: l.id,
                buyerId: m.buyerId,
                title: l.title,
                asOwner,
                withName: firstName(this.userById(asOwner ? m.buyerId : l.userId)?.fullName),
                lastMessage: m.body,
                lastAt: m.createdAt,
              };
            }),
        };
      },
    );

    // Ordonnances en pharmacie --------------------------------------------------
    type Rx = NonNullable<DemoState['prescriptions']>[number];
    const rxView = (r: Rx): S['Prescription'] => {
      const shop = this.shop(r.sellerId);
      const itemsTotal = (r.lines ?? []).reduce((n, l) => n + l.quantity * l.unitPrice, 0);
      const expired =
        r.status === 'quoted' && !!r.quotedAt && !quoteStillValid(new Date(r.quotedAt), this.now());
      return {
        id: r.id,
        pharmacy: {
          id: shop.id,
          shopName: shop.shopName,
          zone: this.zone(shop.pickupZoneId).name,
        },
        photos: r.photos,
        note: r.note,
        delivery: {
          zoneId: r.zoneId,
          zone: this.zone(r.zoneId).name,
          recipientName: r.recipientName,
          phone: r.phone,
          landmark: r.landmark,
        },
        status: expired ? 'expired' : r.status,
        quote: r.lines
          ? {
              lines: r.lines,
              itemsTotal,
              deliveryFee: r.deliveryFee,
              total: itemsTotal + r.deliveryFee,
              note: r.quoteNote,
              quotedAt: r.quotedAt!,
              validUntil: new Date(
                Date.parse(r.quotedAt!) + PRESCRIPTIONS.quoteValidHours * 3_600_000,
              ).toISOString(),
            }
          : null,
        declineReason: r.declineReason,
        orderId: r.orderId,
        createdAt: r.createdAt,
      };
    };
    this.on(
      'POST',
      '/v1/prescriptions',
      ({ user, body }): Ok<'/v1/prescriptions', 'post', 201> => {
        const me = user();
        const d = body.delivery as {
          zoneId: string;
          recipientName: string;
          phone: string;
          landmark: string;
        };
        const shop = this.state.shops.find((s) => s.id === body.pharmacyId);
        if (!shop || shop.shopType !== 'pharmacy') throw notFound('Pharmacie');
        if (!deliveryRate(shop.pickupZoneId, d.zoneId, 'home'))
          throw new DemoError(
            422,
            'delivery_unavailable',
            'Cette pharmacie ne livre pas votre zone',
          );
        const open = (this.state.prescriptions ?? []).filter(
          (r) => r.buyerId === me.id && (r.status === 'requested' || r.status === 'quoted'),
        );
        if (open.length >= PRESCRIPTIONS.maxOpen)
          throw conflict(
            'too_many_prescriptions',
            `${PRESCRIPTIONS.maxOpen} ordonnances en attente au plus`,
          );
        const photos = ((body.photoUploadIds as string[] | undefined) ?? [])
          .slice(0, PRESCRIPTIONS.maxPhotos)
          .map((id) => this.state.uploads[id])
          .filter((u): u is string => !!u);
        if (!photos.length)
          throw new DemoError(400, 'validation_error', 'Photographiez votre ordonnance');
        const r: Rx = {
          id: this.deps.newId(),
          buyerId: me.id,
          sellerId: shop.id,
          photos,
          note: (body.note as string | undefined)?.trim() || null,
          zoneId: d.zoneId,
          recipientName: d.recipientName.trim(),
          phone: parseCongoMobile(d.phone).e164,
          landmark: d.landmark.trim(),
          status: 'requested',
          lines: null,
          deliveryFee: 0,
          quoteNote: null,
          quotedAt: null,
          declineReason: null,
          orderId: null,
          createdAt: this.iso(),
        };
        (this.state.prescriptions ??= []).unshift(r);
        this.notify(
          shop.userId,
          'prescription_submitted',
          'Nouvelle ordonnance',
          'Nouvelle ordonnance reçue : envoyez le devis depuis « Ordonnances ».',
          '/vendeur/ordonnances',
        );
        return rxView(r);
      },
      201,
    );
    this.on('GET', '/v1/prescriptions', ({ user }): Ok<'/v1/prescriptions', 'get'> => {
      const me = user();
      return {
        items: (this.state.prescriptions ?? []).filter((r) => r.buyerId === me.id).map(rxView),
      };
    });
    const myRx = (ctx: Ctx) => {
      const r = (this.state.prescriptions ?? []).find(
        (x) => x.id === ctx.params.id && x.buyerId === ctx.user().id,
      );
      if (!r) throw notFound('Ordonnance');
      return r;
    };
    this.on(
      'POST',
      '/v1/prescriptions/{id}/cancel',
      (ctx): Ok<'/v1/prescriptions/{id}/cancel', 'post'> => {
        const r = myRx(ctx);
        if (r.status !== 'requested' && r.status !== 'quoted')
          throw conflict('not_cancellable', 'Demande déjà traitée');
        r.status = 'cancelled';
        return rxView(r);
      },
    );
    this.on(
      'POST',
      '/v1/prescriptions/{id}/accept',
      (ctx): Ok<'/v1/prescriptions/{id}/accept', 'post', 201> => {
        const r = myRx(ctx);
        if (r.status !== 'quoted' || !r.lines)
          throw conflict('no_quote', "La pharmacie n'a pas encore envoyé de devis");
        if (!quoteStillValid(new Date(r.quotedAt!), this.now()))
          throw conflict('quote_expired', 'Devis expiré : demandez-en un nouveau');
        const shop = this.shop(r.sellerId);
        const rate = deliveryRate(shop.pickupZoneId, r.zoneId, 'home');
        if (!rate)
          throw new DemoError(
            422,
            'delivery_unavailable',
            'Cette pharmacie ne livre plus votre zone',
          );
        let internal = this.state.products.find((p) => p.sellerId === shop.id && p.internal);
        if (!internal) {
          internal = {
            id: this.deps.newId(),
            sellerId: shop.id,
            categoryId: RX_CATEGORY,
            title: 'Médicaments sur ordonnance',
            description: '',
            price: 1,
            stock: 0,
            condition: 'new',
            lowStockThreshold: 0,
            status: 'archived',
            city: shop.city,
            photos: [],
            createdAt: this.iso(),
            updatedAt: this.iso(),
            internal: true,
          };
          this.state.products.push(internal);
        }
        const checkout: DCheckout = {
          id: this.deps.newId(),
          buyerId: r.buyerId,
          orderIds: [],
          expiresAt: this.iso(PAYMENT_TTL_MS),
          paidAt: null,
          createdAt: this.iso(),
        };
        const order: DOrder = {
          id: this.deps.newId(),
          publicRef: this.publicRef(),
          checkoutId: checkout.id,
          buyerId: r.buyerId,
          sellerId: shop.id,
          status: 'pending_payment',
          items: r.lines.map((l) => ({
            itemId: this.deps.newId(),
            productId: internal.id,
            title: l.substitute ? `${l.name} (équivalent)` : l.name,
            categoryId: RX_CATEGORY,
            unitPrice: l.unitPrice,
            quantity: l.quantity,
            commission: lineCommission(l.unitPrice * l.quantity, commissionRateBps(RX_CATEGORY)),
            reviewed: false,
          })),
          deliveryFee: rate.price,
          courierShare: rate.courierShare,
          refundedAmount: 0,
          deliveryMode: 'home',
          zoneId: r.zoneId,
          pickupPointId: null,
          shippingAddress: {
            recipientName: r.recipientName,
            phone: r.phone,
            landmark: r.landmark,
          },
          handoverCode: '',
          sellerAcceptDeadline: null,
          readyPromisedAt: null,
          disputeWindowEndsAt: null,
          createdAt: this.iso(),
          paidAt: null,
          deliveredAt: null,
          completedAt: null,
          cancelledAt: null,
          cancelReason: null,
          history: [{ status: 'pending_payment', event: 'prescription_accepted', at: this.iso() }],
          delivery: null,
          dispute: null,
        };
        checkout.orderIds = [order.id];
        this.state.orders.unshift(order);
        this.state.checkouts.unshift(checkout);
        r.status = 'accepted';
        r.orderId = order.id;
        return {
          checkoutId: checkout.id,
          orderId: order.id,
          total: this.subtotal(order) + rate.price,
        };
      },
      201,
    );
    const pharmacyRx = (ctx: Ctx) => {
      const shop = this.shopOf(ctx.user());
      if (shop.shopType !== 'pharmacy')
        throw new DemoError(403, 'not_a_pharmacy', 'Réservé aux pharmacies');
      return shop;
    };
    const sellerRx = (ctx: Ctx) => {
      const shop = pharmacyRx(ctx);
      const r = (this.state.prescriptions ?? []).find(
        (x) => x.id === ctx.params.id && x.sellerId === shop.id,
      );
      if (!r) throw notFound('Ordonnance');
      return r;
    };
    this.on('GET', '/v1/seller/prescriptions', (ctx): Ok<'/v1/seller/prescriptions', 'get'> => {
      const shop = pharmacyRx(ctx);
      return {
        items: (this.state.prescriptions ?? []).filter((r) => r.sellerId === shop.id).map(rxView),
      };
    });
    this.quoteRx = (r, lines, note) => {
      let quote: ReturnType<typeof quoteTotal>;
      try {
        quote = quoteTotal(lines);
      } catch (error) {
        if (error instanceof DomainError) throw new DemoError(422, error.code, error.message);
        throw error;
      }
      const shop = this.shop(r.sellerId);
      r.status = 'quoted';
      r.lines = quote.lines;
      r.deliveryFee = deliveryRate(shop.pickupZoneId, r.zoneId, 'home')?.price ?? 0;
      r.quoteNote = note;
      r.quotedAt = this.iso();
      this.notify(
        r.buyerId,
        'prescription_quoted',
        'Devis de la pharmacie',
        `${shop.shopName} a répondu : ${formatXaf(quote.total + r.deliveryFee)} livraison comprise, devis valable 24 h.`,
        '/ordonnances',
      );
    };
    this.on(
      'POST',
      '/v1/seller/prescriptions/{id}/quote',
      (ctx): Ok<'/v1/seller/prescriptions/{id}/quote', 'post'> => {
        const r = sellerRx(ctx);
        if (r.status !== 'requested' && r.status !== 'quoted')
          throw conflict('not_quotable', 'Demande déjà traitée');
        this.quoteRx(
          r,
          (ctx.body.lines as S['PrescriptionLine'][] | undefined) ?? [],
          (ctx.body.note as string | undefined)?.trim() || null,
        );
        return rxView(r);
      },
    );
    this.on(
      'POST',
      '/v1/seller/prescriptions/{id}/decline',
      (ctx): Ok<'/v1/seller/prescriptions/{id}/decline', 'post'> => {
        const r = sellerRx(ctx);
        if (r.status !== 'requested' && r.status !== 'quoted')
          throw conflict('not_declinable', 'Demande déjà traitée');
        const reason = String(ctx.body.reason ?? '').trim();
        if (reason.length < 3) throw new DemoError(400, 'validation_error', 'Donnez le motif');
        r.status = 'declined';
        r.declineReason = reason;
        this.notify(
          r.buyerId,
          'prescription_declined',
          'Ordonnance non servie',
          `${this.shop(r.sellerId).shopName} ne peut pas servir votre ordonnance. Motif : ${reason}`,
          '/ordonnances',
        );
        return rxView(r);
      },
    );

    // Artisans à domicile -------------------------------------------------------
    const bookingView = (b: NonNullable<DemoState['bookings']>[number], forSeller: boolean) => {
      const p = this.product(b.productId);
      const zone = this.zone(b.zoneId);
      const client = this.userById(b.buyerId);
      return {
        id: b.id,
        status: b.status,
        description: b.description,
        wantedAt: b.wantedAt,
        createdAt: b.createdAt,
        quoteAmount: b.quoteAmount,
        quoteNote: b.quoteNote,
        slotAt: b.slotAt,
        quotedAt: b.quotedAt,
        declineReason: b.declineReason,
        orderId: b.orderId,
        product: { id: p.id, title: p.title, price: p.price },
        artisan: { id: p.sellerId, shopName: this.shop(p.sellerId).shopName },
        zone: zone.name,
        city: zone.city,
        landmark: b.landmark,
        clientName: forSeller ? (client?.fullName?.split(' ')[0] ?? 'Client') : null,
        orderStatus: this.state.orders.find((o) => o.id === b.orderId)?.status ?? null,
      };
    };
    this.on('GET', '/v1/artisans', ({ query }): Ok<'/v1/artisans', 'get'> => {
      const city = query.get('city');
      return {
        items: this.state.shops
          .filter((s) => s.shopType === 'artisan' && s.isOpen && (!city || s.city === city))
          .map((s) => {
            const prestations = this.state.products.filter(
              (p) => p.sellerId === s.id && p.status === 'published',
            );
            const rating = this.shopRating(s.id);
            return {
              id: s.id,
              shopName: s.shopName,
              slug: s.slug,
              city: s.city,
              zone: this.zone(s.pickupZoneId).name,
              verified: s.verificationStatus === 'verified',
              ratingAvg: rating.avg,
              ratingCount: rating.count,
              openingHours: s.openingHours,
              prestations: prestations.map((p) => p.title),
              coverImage: prestations[0]?.photos[0] ? photoUrl(prestations[0].photos[0].url) : null,
            };
          })
          .filter((a) => a.prestations.length > 0),
      };
    });
    this.on(
      'POST',
      '/v1/bookings',
      ({ user, body }): Ok<'/v1/bookings', 'post', 201> => {
        const me = user();
        const p = this.product(String(body.productId));
        if (this.shop(p.sellerId).shopType !== 'artisan' || p.status !== 'published')
          throw conflict('product_unavailable', 'Prestation indisponible');
        const wantedAt = String(body.wantedAt);
        if (Date.parse(wantedAt) < this.now().getTime() - 3_600_000)
          throw new DemoError(422, 'date_in_past', 'Choisissez une date à venir');
        const b = {
          id: this.deps.newId(),
          buyerId: me.id,
          sellerId: p.sellerId,
          productId: p.id,
          description: String(body.description),
          zoneId: String(body.zoneId),
          landmark: String(body.landmark),
          wantedAt,
          status: 'requested' as const,
          quoteAmount: null,
          quoteNote: null,
          slotAt: null,
          quotedAt: null,
          declineReason: null,
          orderId: null,
          createdAt: this.iso(),
        };
        (this.state.bookings ??= []).unshift(b);
        this.notify(
          this.shop(p.sellerId).userId,
          'booking_requested',
          'Demande de devis',
          `Nouvelle demande de devis pour « ${p.title} ».`,
          '/vendeur/devis',
        );
        return bookingView(b, false);
      },
      201,
    );
    this.on('GET', '/v1/bookings', ({ user }): Ok<'/v1/bookings', 'get'> => {
      const me = user();
      return {
        items: (this.state.bookings ?? [])
          .filter((b) => b.buyerId === me.id)
          .map((b) => bookingView(b, false)),
      };
    });
    const myBooking = (ctx: Ctx) => {
      const b = (this.state.bookings ?? []).find(
        (x) => x.id === ctx.params.id && x.buyerId === ctx.user().id,
      );
      if (!b) throw notFound('Demande');
      return b;
    };
    this.on('POST', '/v1/bookings/{id}/cancel', (ctx): Ok<'/v1/bookings/{id}/cancel', 'post'> => {
      const b = myBooking(ctx);
      if (b.status !== 'requested' && b.status !== 'quoted')
        throw conflict('not_cancellable', 'Demande déjà traitée');
      b.status = 'cancelled';
      return { id: b.id, status: 'cancelled' };
    });
    this.on(
      'POST',
      '/v1/bookings/{id}/accept',
      (ctx): Ok<'/v1/bookings/{id}/accept', 'post', 201> => {
        const b = myBooking(ctx);
        if (b.status !== 'quoted' || !b.quoteAmount)
          throw conflict('no_quote', "L'artisan n'a pas encore envoyé de devis");
        const me = ctx.user();
        const p = this.product(b.productId);
        const checkout: DCheckout = {
          id: this.deps.newId(),
          buyerId: me.id,
          orderIds: [],
          expiresAt: this.iso(PAYMENT_TTL_MS),
          paidAt: null,
          createdAt: this.iso(),
        };
        const order: DOrder = {
          id: this.deps.newId(),
          publicRef: this.publicRef(),
          checkoutId: checkout.id,
          buyerId: me.id,
          sellerId: b.sellerId,
          status: 'pending_payment',
          items: [
            {
              itemId: this.deps.newId(),
              productId: p.id,
              title: p.title,
              categoryId: p.categoryId,
              unitPrice: b.quoteAmount,
              quantity: 1,
              commission: lineCommission(b.quoteAmount, commissionRateBps(p.categoryId)),
              reviewed: false,
            },
          ],
          deliveryFee: 0,
          courierShare: 0,
          refundedAmount: 0,
          deliveryMode: 'home',
          zoneId: b.zoneId,
          pickupPointId: null,
          shippingAddress: {
            recipientName: me.fullName ?? 'Client Zandu',
            phone: me.phone,
            landmark: b.landmark,
          },
          handoverCode: '',
          sellerAcceptDeadline: null,
          readyPromisedAt: null,
          disputeWindowEndsAt: null,
          createdAt: this.iso(),
          paidAt: null,
          deliveredAt: null,
          completedAt: null,
          cancelledAt: null,
          cancelReason: null,
          history: [{ status: 'pending_payment', event: 'booking_accepted', at: this.iso() }],
          delivery: null,
          dispute: null,
          kind: 'booking',
          booking: {
            requestId: b.id,
            slotAt: b.slotAt!,
            description: b.description,
            landmark: b.landmark,
          },
        };
        checkout.orderIds = [order.id];
        this.state.orders.unshift(order);
        this.state.checkouts.unshift(checkout);
        b.status = 'accepted';
        b.orderId = order.id;
        return { checkoutId: checkout.id, orderId: order.id, total: b.quoteAmount };
      },
      201,
    );
    const sellerBooking = (ctx: Ctx) => {
      const shop = this.shopOf(ctx.user());
      const b = (this.state.bookings ?? []).find(
        (x) => x.id === ctx.params.id && x.sellerId === shop.id,
      );
      if (!b) throw notFound('Demande');
      return b;
    };
    this.on('GET', '/v1/seller/bookings', ({ user }): Ok<'/v1/seller/bookings', 'get'> => {
      const shop = this.shopOf(user());
      return {
        items: (this.state.bookings ?? [])
          .filter((b) => b.sellerId === shop.id)
          .map((b) => bookingView(b, true)),
      };
    });
    this.on(
      'POST',
      '/v1/seller/bookings/{id}/quote',
      (ctx): Ok<'/v1/seller/bookings/{id}/quote', 'post'> => {
        const b = sellerBooking(ctx);
        if (b.status !== 'requested' && b.status !== 'quoted')
          throw conflict('not_quotable', 'Demande déjà traitée');
        b.status = 'quoted';
        b.quoteAmount = Number(ctx.body.amount);
        b.slotAt = String(ctx.body.slotAt);
        b.quoteNote = (ctx.body.note as string) || null;
        b.quotedAt = this.iso();
        this.notify(
          b.buyerId,
          'booking_quoted',
          'Devis reçu',
          `Devis reçu : ${b.quoteAmount} FCFA. Acceptez et payez dans l’application.`,
          '/devis',
        );
        return bookingView(b, true);
      },
    );
    this.on(
      'POST',
      '/v1/seller/bookings/{id}/decline',
      (ctx): Ok<'/v1/seller/bookings/{id}/decline', 'post'> => {
        const b = sellerBooking(ctx);
        if (b.status !== 'requested' && b.status !== 'quoted')
          throw conflict('not_declinable', 'Demande déjà traitée');
        b.status = 'declined';
        b.declineReason = String(ctx.body.reason ?? '');
        return { id: b.id, status: 'declined' };
      },
    );
    this.on(
      'POST',
      '/v1/seller/orders/{id}/job-done',
      (ctx): Ok<'/v1/seller/orders/{id}/job-done', 'post'> => {
        const shop = this.shopOf(ctx.user());
        const o = this.state.orders.find(
          (x) =>
            x.id === ctx.params.id &&
            x.sellerId === shop.id &&
            (x.kind === 'booking' ||
              x.kind === 'laundry' ||
              x.kind === 'stay' ||
              x.kind === 'rental'),
        );
        if (!o) throw notFound('Commande');
        if (o.status !== 'preparing')
          throw conflict('invalid_transition', 'Rendez-vous pas en cours');
        if (o.kind === 'rental' && o.rental) {
          // Location : les clés contre le code, le jour du retrait ; le retour se confirme ensuite.
          if (o.rental.pickedUpAt) throw conflict('already_picked_up', 'Véhicule déjà retiré');
          if (!pickupOpen(o.rental.start, this.now()))
            throw conflict('arrival_closed', 'La remise des clés se confirme le jour du retrait');
          if (ctx.body.code !== o.handoverCode)
            throw new DemoError(422, 'invalid_handover_code', 'Code du client incorrect');
          o.rental = { ...o.rental, pickedUpAt: this.iso() };
          this.notify(
            o.buyerId,
            'rental_picked',
            'Clés remises',
            `Bonne route ! Retour du ${o.rental.vehicle} prévu le ${o.rental.end.slice(8, 10)}/${o.rental.end.slice(5, 7)}.`,
            `/commande/${o.id}`,
          );
          return { id: o.id, status: o.status };
        }
        if (o.kind === 'stay' && o.stay) {
          // Hôtel : la clé contre le code, à partir du jour d'arrivée seulement.
          if (!arrivalOpen(o.stay.checkIn, this.now()))
            throw conflict('arrival_closed', 'L’arrivée se confirme le jour d’arrivée');
          if (ctx.body.code !== o.handoverCode)
            throw new DemoError(422, 'invalid_handover_code', 'Code du client incorrect');
          o.deliveredAt = this.iso();
          o.disputeWindowEndsAt = this.iso(DISPUTE_WINDOW_HOURS * 3_600_000);
          this.moveTo(o, 'delivered', 'job_done');
          this.notify(
            o.buyerId,
            'stay_arrived',
            'Arrivée confirmée',
            `Bienvenue chez ${o.stay.hotel}. Un problème avec la chambre ? Signalez-le sous 48 h.`,
            `/commande/${o.id}`,
          );
          return { id: o.id, status: o.status };
        }
        if (o.kind === 'laundry') {
          if (ctx.body.code !== o.handoverCode)
            throw new DemoError(422, 'invalid_handover_code', 'Code du client incorrect');
          o.deliveredAt = this.iso();
          o.disputeWindowEndsAt = this.iso(48 * 3_600_000);
          this.moveTo(o, 'delivered', 'job_done');
          this.notify(
            o.buyerId,
            'laundry_returned',
            'Linge rendu',
            `Linge ${o.publicRef} rendu. Une pièce abîmée ou manquante ? Signalez-le sous 48 h.`,
            `/commande/${o.id}`,
          );
          return { id: o.id, status: o.status };
        }
        if (ctx.body.code !== o.handoverCode)
          throw new DemoError(422, 'invalid_handover_code', 'Code du client incorrect');
        o.deliveredAt = this.iso();
        o.disputeWindowEndsAt = this.iso(48 * 3_600_000);
        this.moveTo(o, 'delivered', 'job_done');
        this.notify(
          o.buyerId,
          'booking_done',
          'Travail terminé',
          `Travail ${o.publicRef} terminé. Confirmez ou signalez un problème sous 48 h.`,
          `/commande/${o.id}`,
        );
        return { id: o.id, status: o.status };
      },
    );

    // Pressing à domicile ------------------------------------------------------------
    const PRESSING = '10000000-0000-4000-8000-000000000015';
    this.on('GET', '/v1/pressings', ({ query }): Ok<'/v1/pressings', 'get'> => {
      const city = query.get('city');
      const now = this.now();
      const items = this.state.shops
        .filter(
          (s) =>
            s.shopType === 'pressing' &&
            s.isOpen &&
            s.verificationStatus !== 'suspended' &&
            (!city || s.city === city),
        )
        .map((s) => {
          const pieces = this.state.products.filter(
            (p) => p.sellerId === s.id && p.status === 'published',
          );
          const rating = this.shopRating(s.id);
          return {
            id: s.id,
            shopName: s.shopName,
            slug: s.slug,
            city: s.city,
            zone: this.zone(s.pickupZoneId).name,
            verified: s.verificationStatus === 'verified',
            ratingAvg: rating.avg,
            ratingCount: rating.count,
            openingHours: s.openingHours ?? null,
            openNow: isOpenAt(s.weeklyHours ?? null, now),
            priceFrom: Math.min(...pieces.map((p) => p.price)),
            minOrder: LAUNDRY.minOrder,
            turnaroundHours: LAUNDRY.turnaroundHours,
            coverImage: pieces[0]?.photos[0] ? photoUrl(pieces[0].photos[0].url) : null,
            count: pieces.length,
          };
        })
        .filter((x) => x.count > 0)
        .map(({ count: _count, ...x }) => x);
      return { items };
    });
    this.on(
      'POST',
      '/v1/laundry/orders',
      (ctx): Ok<'/v1/laundry/orders', 'post', 201> => {
        const me = ctx.user();
        const b = ctx.body as {
          sellerId: string;
          items: Array<{ productId: string; quantity: number }>;
          collectAt: string;
          zoneId: string;
          landmark: string;
          location?: S['GeoPoint'];
          note?: string;
        };
        const collectAt = new Date(b.collectAt);
        if (!validCollectSlot(collectAt, this.now()))
          throw new DemoError(
            422,
            'laundry_slot',
            'Collecte entre 7 h et 19 h, dans les 7 prochains jours',
          );
        const shop = this.state.shops.find((s) => s.id === b.sellerId && s.shopType === 'pressing');
        if (!shop) throw notFound('Pressing');
        if (!b.items?.length) throw new DemoError(400, 'validation_error', 'Aucune pièce');
        const lines = b.items.map((i) => {
          const p = this.state.products.find(
            (x) =>
              x.id === i.productId &&
              x.sellerId === shop.id &&
              x.status === 'published' &&
              x.categoryId === PRESSING,
          );
          if (!p) throw new DemoError(422, 'product_unavailable', 'Une pièce n’est plus proposée');
          if (!(i.quantity >= 1 && i.quantity <= LAUNDRY.maxPiecesPerLine))
            throw new DemoError(400, 'validation_error', 'Quantité incorrecte');
          return {
            itemId: this.deps.newId(),
            productId: p.id,
            title: p.title,
            categoryId: p.categoryId,
            unitPrice: p.price,
            quantity: i.quantity,
            commission: lineCommission(p.price * i.quantity, commissionRateBps(p.categoryId)),
            reviewed: false,
          };
        });
        const total = lines.reduce((n, l) => n + l.unitPrice * l.quantity, 0);
        if (total < LAUNDRY.minOrder)
          throw new DemoError(
            422,
            'laundry_min_order',
            `Commande minimale : ${LAUNDRY.minOrder.toLocaleString('fr-FR')} FCFA`,
          );
        const checkout: DCheckout = {
          id: this.deps.newId(),
          buyerId: me.id,
          orderIds: [],
          expiresAt: this.iso(PAYMENT_TTL_MS),
          paidAt: null,
          createdAt: this.iso(),
        };
        const order: DOrder = {
          id: this.deps.newId(),
          publicRef: this.publicRef(),
          checkoutId: checkout.id,
          buyerId: me.id,
          sellerId: shop.id,
          status: 'pending_payment',
          items: lines,
          deliveryFee: 0,
          courierShare: 0,
          refundedAmount: 0,
          deliveryMode: 'home',
          zoneId: b.zoneId,
          pickupPointId: null,
          shippingAddress: {
            recipientName: me.fullName ?? 'Client Zandu',
            phone: me.phone,
            landmark: b.landmark,
            ...(b.location ? { location: b.location } : {}),
          },
          handoverCode: '',
          sellerAcceptDeadline: null,
          readyPromisedAt: null,
          disputeWindowEndsAt: null,
          createdAt: this.iso(),
          paidAt: null,
          deliveredAt: null,
          completedAt: null,
          cancelledAt: null,
          cancelReason: null,
          history: [{ status: 'pending_payment', event: 'laundry_ordered', at: this.iso() }],
          delivery: null,
          dispute: null,
          kind: 'laundry',
          laundry: {
            collectAt: collectAt.toISOString(),
            landmark: b.landmark,
            note: b.note?.trim() || null,
            pieces: lines.reduce((n, l) => n + l.quantity, 0),
            collectedAt: null,
            readyAt: null,
          },
        };
        checkout.orderIds = [order.id];
        this.state.orders.unshift(order);
        this.state.checkouts.unshift(checkout);
        return { checkoutId: checkout.id, orderId: order.id, total };
      },
      201,
    );
    const laundryStep = (ctx: Ctx, field: 'collectedAt' | 'readyAt') => {
      const shop = this.shopOf(ctx.user());
      const o = this.state.orders.find(
        (x) => x.id === ctx.params.id && x.sellerId === shop.id && x.kind === 'laundry',
      );
      if (!o || !o.laundry) throw notFound('Commande');
      if (o.status !== 'preparing') throw conflict('not_in_progress', 'Commande pas en cours');
      if (field === 'collectedAt' && o.laundry.collectedAt)
        throw conflict('already_collected', 'Linge déjà collecté');
      if (field === 'readyAt' && (!o.laundry.collectedAt || o.laundry.readyAt))
        throw conflict('not_collected', 'Linge pas encore collecté');
      o.laundry = { ...o.laundry, [field]: this.iso() };
      this.notify(
        o.buyerId,
        field === 'collectedAt' ? 'laundry_collected' : 'laundry_ready',
        field === 'collectedAt' ? 'Linge au pressing' : 'Votre linge revient',
        field === 'collectedAt'
          ? `Votre linge (${o.publicRef}) est au pressing.`
          : `Votre linge (${o.publicRef}) est prêt, il revient chez vous. Préparez votre code.`,
        `/commande/${o.id}`,
      );
      return { id: o.id, status: o.status, laundry: o.laundry };
    };
    this.on(
      'POST',
      '/v1/seller/laundry/{id}/collected',
      (ctx): Ok<'/v1/seller/laundry/{id}/collected', 'post'> => laundryStep(ctx, 'collectedAt'),
    );
    this.on(
      'POST',
      '/v1/seller/laundry/{id}/ready',
      (ctx): Ok<'/v1/seller/laundry/{id}/ready', 'post'> => laundryStep(ctx, 'readyAt'),
    );

    // Hôtels et maisons d'hôtes --------------------------------------------------------
    const HOTELS_CATEGORY = '10000000-0000-4000-8000-000000000017';
    const hotels = () => (this.state.hotels ??= []);
    type Hot = NonNullable<DemoState['hotels']>[number];
    type Room = Hot['rooms'][number];
    const liveStays = (roomId: string) =>
      this.state.orders.filter(
        (o) =>
          o.kind === 'stay' &&
          o.stay?.roomId === roomId &&
          o.status !== 'cancelled' &&
          o.status !== 'refunded',
      );
    /** Chambres libres sur toutes les nuits [arrivée, départ) : la nuit la plus remplie compte. */
    const roomLeft = (r: Room, dates: { checkIn: string; checkOut: string } | null) => {
      if (!dates) return r.quantity;
      const used = nightsOf(dates.checkIn, dates.checkOut).map((night) =>
        liveStays(r.id)
          .filter((o) => o.stay!.checkIn <= night && o.stay!.checkOut > night)
          .reduce((n, o) => n + o.stay!.rooms, 0),
      );
      return Math.max(0, r.quantity - Math.max(0, ...used));
    };
    const roomView = (r: Room, dates: { checkIn: string; checkOut: string } | null) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      guests: r.guests,
      price: r.price,
      quantity: r.quantity,
      left: roomLeft(r, dates),
      active: r.active,
      photo: r.photo ? photoUrl(r.photo) : null,
    });
    const hotelView = (h: Hot, dates: { checkIn: string; checkOut: string } | null, guests = 0) => {
      const shop = this.shop(h.sellerId);
      const rating = this.shopRating(shop.id);
      const rooms = h.rooms
        .filter((r) => r.active && r.guests >= guests)
        .map((r) => roomView(r, dates));
      const photo = h.rooms.find((r) => r.photo)?.photo ?? null;
      return {
        id: shop.id,
        name: shop.shopName,
        slug: shop.slug,
        kind: h.kind,
        city: shop.city,
        zone: this.zone(shop.pickupZoneId).name,
        address: h.address,
        landmark: h.landmark,
        description: h.description,
        amenities: h.amenities,
        verified: shop.verificationStatus === 'verified',
        ratingAvg: rating.avg,
        ratingCount: rating.count,
        priceFrom: rooms.length ? Math.min(...rooms.map((r) => r.price)) : 0,
        available: rooms.some((r) => r.left > 0),
        photo: photo ? photoUrl(photo) : null,
        rooms,
      };
    };
    const stayDates = (query: URLSearchParams | Record<string, unknown>) => {
      const get = (k: string) =>
        query instanceof URLSearchParams ? query.get(k) : (query[k] as string | undefined);
      const checkIn = get('checkIn');
      const checkOut = get('checkOut');
      if (!checkIn && !checkOut) return null;
      if (!checkIn || !checkOut)
        throw new DemoError(400, 'validation_error', 'checkIn et checkOut vont ensemble');
      const error = stayDatesError(checkIn, checkOut, this.now());
      if (error)
        throw new DemoError(
          422,
          error,
          {
            bad_dates: 'Le départ doit suivre l’arrivée',
            in_past: 'Choisissez une arrivée à partir d’aujourd’hui',
            too_long: `${STAYS.maxNights} nuits au plus`,
            too_far: `Réservation jusqu’à ${STAYS.maxAdvanceDays} jours à l’avance`,
          }[error],
        );
      return { checkIn, checkOut };
    };
    const host = (user: DUser) => {
      const shop = this.shopOf(user);
      if (shop.shopType !== 'hotel')
        throw new DemoError(403, 'not_a_hotel', 'Réservé aux hôtels et maisons d’hôtes');
      return shop;
    };
    const hostView = (sellerId: string): S['SellerHotel'] => {
      const h = hotels().find((x) => x.sellerId === sellerId);
      return {
        profile: h
          ? {
              kind: h.kind,
              address: h.address,
              landmark: h.landmark,
              description: h.description,
              amenities: h.amenities,
            }
          : null,
        rooms: (h?.rooms ?? []).map((r) => roomView(r, null)),
      };
    };

    this.on('GET', '/v1/hotels', ({ query }): Ok<'/v1/hotels', 'get'> => {
      const city = query.get('city');
      const guests = Number(query.get('guests') ?? 0);
      const dates = stayDates(query);
      return {
        items: hotels()
          .filter((h) => {
            const shop = this.shop(h.sellerId);
            return shop.isOpen && (!city || shop.city === city);
          })
          .map((h) => hotelView(h, dates, guests))
          .filter((h) => h.rooms.length > 0)
          .map(({ rooms: _rooms, ...h }) => h),
      };
    });
    this.on('GET', '/v1/hotels/{id}', ({ params, query }): Ok<'/v1/hotels/{id}', 'get'> => {
      const h = hotels().find((x) => x.sellerId === params.id);
      if (!h) throw notFound('Établissement');
      return hotelView(h, stayDates(query));
    });
    this.on(
      'POST',
      '/v1/hotels/{id}/bookings',
      (ctx): Ok<'/v1/hotels/{id}/bookings', 'post', 201> => {
        const me = ctx.user();
        const h = hotels().find((x) => x.sellerId === ctx.params.id);
        const r = h?.rooms.find((x) => x.id === ctx.body.roomId && x.active);
        if (!h || !r) throw notFound('Chambre');
        const shop = this.shop(h.sellerId);
        if (!shop.isOpen)
          throw conflict('hotel_unavailable', 'Cet établissement ne prend pas de réservation');
        if (shop.userId === me.id)
          throw conflict('own_hotel', 'Vous ne pouvez pas réserver chez vous');
        const dates = stayDates(ctx.body)!;
        if (!dates) throw new DemoError(400, 'validation_error', 'Dates manquantes');
        const rooms = Number(ctx.body.rooms ?? 1);
        const guests = Number(ctx.body.guests ?? 1);
        if (guests > r.guests * rooms)
          throw new DemoError(
            422,
            'too_many_guests',
            `${r.guests} personne${r.guests > 1 ? 's' : ''} par chambre au plus`,
          );
        const left = roomLeft(r, dates);
        if (left < rooms)
          throw new DemoError(409, 'no_vacancy', 'Plus assez de chambres libres à ces dates', {
            left,
          });
        const nights = stayNights(dates.checkIn, dates.checkOut);
        const total = r.price * nights * rooms;
        const checkout: DCheckout = {
          id: this.deps.newId(),
          buyerId: me.id,
          orderIds: [],
          expiresAt: this.iso(PAYMENT_TTL_MS),
          paidAt: null,
          createdAt: this.iso(),
        };
        const order: DOrder = {
          id: this.deps.newId(),
          publicRef: this.publicRef(),
          checkoutId: checkout.id,
          buyerId: me.id,
          sellerId: shop.id,
          status: 'pending_payment',
          items: [],
          deliveryFee: 0,
          courierShare: 0,
          refundedAmount: 0,
          deliveryMode: 'home',
          zoneId: shop.pickupZoneId,
          pickupPointId: null,
          shippingAddress: {
            recipientName: String(ctx.body.guestName ?? '').trim() || me.fullName || 'Client Zandu',
            phone: me.phone,
            landmark: h.address,
          },
          handoverCode: '',
          sellerAcceptDeadline: null,
          readyPromisedAt: null,
          disputeWindowEndsAt: null,
          createdAt: this.iso(),
          paidAt: null,
          deliveredAt: null,
          completedAt: null,
          cancelledAt: null,
          cancelReason: null,
          history: [{ status: 'pending_payment', event: 'stay_booked', at: this.iso() }],
          delivery: null,
          dispute: null,
          kind: 'stay',
          stay: {
            hotelId: shop.id,
            hotel: shop.shopName,
            hotelKind: h.kind,
            address: h.address,
            city: shop.city,
            roomId: r.id,
            room: r.name,
            checkIn: dates.checkIn,
            checkOut: dates.checkOut,
            nights,
            rooms,
            guests,
            pricePerNight: r.price,
            note: String(ctx.body.note ?? '').trim() || null,
          },
          ticketTotal: total,
          ticketCommission: lineCommission(total, commissionRateBps(HOTELS_CATEGORY)),
        };
        checkout.orderIds = [order.id];
        this.state.orders.unshift(order);
        this.state.checkouts.unshift(checkout);
        return { checkoutId: checkout.id, orderId: order.id, total, nights };
      },
      201,
    );
    this.on(
      'POST',
      '/v1/stays/orders/{id}/cancel',
      ({ params, user }): Ok<'/v1/stays/orders/{id}/cancel', 'post'> => {
        const me = user();
        const o = this.state.orders.find(
          (x) => x.id === params.id && x.buyerId === me.id && x.kind === 'stay',
        );
        if (!o || !o.stay) throw notFound('Commande');
        if (o.status !== 'preparing' || !stayCancellable(o.stay.checkIn, this.now()))
          throw conflict(
            'too_late_to_cancel',
            `Annulation possible jusqu'à ${STAYS.cancelUntilHours} h avant l'arrivée`,
          );
        this.cancel(o, 'stay_cancelled', 'stay_cancelled: client', true);
        return { id: o.id, status: o.status };
      },
    );
    this.on('GET', '/v1/seller/hotel', ({ user }): Ok<'/v1/seller/hotel', 'get'> =>
      hostView(host(user()).id),
    );
    this.on('PUT', '/v1/seller/hotel', ({ user, body }): Ok<'/v1/seller/hotel', 'put'> => {
      const shop = host(user());
      const address = String(body.address ?? '').trim();
      if (address.length < 3) throw new DemoError(400, 'validation_error', 'Adresse trop courte');
      const amenities = [...new Set((body.amenities ?? []) as S['HotelAmenity'][])].filter((a) =>
        (STAYS.amenities as readonly string[]).includes(a),
      );
      const fields = {
        kind: (body.kind === 'hotel' ? 'hotel' : 'guesthouse') as Hot['kind'],
        address,
        landmark: String(body.landmark ?? '').trim(),
        description: String(body.description ?? '').trim(),
        amenities,
      };
      const h = hotels().find((x) => x.sellerId === shop.id);
      if (h) Object.assign(h, fields);
      else hotels().push({ sellerId: shop.id, ...fields, rooms: [] });
      return hostView(shop.id);
    });
    this.on(
      'POST',
      '/v1/seller/hotel/rooms',
      ({ user, body }): Ok<'/v1/seller/hotel/rooms', 'post', 201> => {
        const shop = host(user());
        const h = hotels().find((x) => x.sellerId === shop.id);
        if (!h) throw conflict('hotel_profile_missing', 'Renseignez d’abord l’adresse');
        const price = Number(body.price);
        const quantity = Number(body.quantity);
        const guests = Number(body.guests);
        if (
          String(body.name ?? '').trim().length < 2 ||
          !(price >= STAYS.minPrice && price <= STAYS.maxPrice) ||
          !(quantity >= 1 && quantity <= STAYS.maxQuantity) ||
          !(guests >= 1 && guests <= STAYS.maxGuests)
        )
          throw new DemoError(400, 'validation_error', 'Chambre incomplète');
        h.rooms.push({
          id: this.deps.newId(),
          name: String(body.name).trim(),
          description: String(body.description ?? '').trim(),
          guests,
          price,
          quantity,
          photo: null,
          active: true,
        });
        return hostView(shop.id);
      },
      201,
    );
    this.on(
      'PATCH',
      '/v1/seller/hotel/rooms/{id}',
      ({ user, params, body }): Ok<'/v1/seller/hotel/rooms/{id}', 'patch'> => {
        const shop = host(user());
        const r = hotels()
          .find((x) => x.sellerId === shop.id)
          ?.rooms.find((x) => x.id === params.id);
        if (!r) throw notFound('Chambre');
        if (body.price !== undefined) r.price = Number(body.price);
        if (body.quantity !== undefined) r.quantity = Number(body.quantity);
        if (body.active !== undefined) r.active = Boolean(body.active);
        return hostView(shop.id);
      },
    );
    this.on('GET', '/v1/seller/stays', ({ user }): Ok<'/v1/seller/stays', 'get'> => {
      const shop = host(user());
      const weekAgo = congoDate(new Date(this.now().getTime() - 7 * 86_400_000));
      return {
        items: this.state.orders
          .filter(
            (o) =>
              o.kind === 'stay' &&
              o.sellerId === shop.id &&
              o.stay &&
              ['preparing', 'delivered', 'completed', 'disputed'].includes(o.status) &&
              o.stay.checkOut >= weekAgo,
          )
          .sort((a, b) => a.stay!.checkIn.localeCompare(b.stay!.checkIn))
          .map((o) => ({
            orderId: o.id,
            ref: o.publicRef,
            status: o.status,
            guest: o.shippingAddress.recipientName,
            phone: o.shippingAddress.phone,
            note: o.stay!.note,
            room: o.stay!.room,
            rooms: o.stay!.rooms,
            guests: o.stay!.guests,
            checkIn: o.stay!.checkIn,
            checkOut: o.stay!.checkOut,
            nights: o.stay!.nights,
            amount: o.ticketTotal ?? 0,
            arrivedAt: o.deliveredAt,
          })),
      };
    });
    this.on(
      'POST',
      '/v1/seller/stays/{id}/cancel',
      ({ user, params, body }): Ok<'/v1/seller/stays/{id}/cancel', 'post'> => {
        const shop = host(user());
        const o = this.state.orders.find(
          (x) => x.id === params.id && x.sellerId === shop.id && x.kind === 'stay',
        );
        if (!o) throw notFound('Commande');
        if (o.status !== 'preparing')
          throw conflict('invalid_transition', 'Réservation déjà commencée ou annulée');
        this.cancel(
          o,
          'stay_cancelled',
          `stay_cancelled: hôte : ${String(body.reason ?? '')}`,
          true,
        );
        return { id: o.id, status: o.status };
      },
    );

    // Location de voitures --------------------------------------------------------------
    const RENTALS_CATEGORY = '10000000-0000-4000-8000-000000000018';
    const agencies = () => (this.state.rentals ??= []);
    type Ag = NonNullable<DemoState['rentals']>[number];
    type Veh = Ag['vehicles'][number];
    const busy = (vehicleId: string, dates: { start: string; end: string } | null) =>
      !!dates &&
      this.state.orders.some(
        (o) =>
          o.kind === 'rental' &&
          o.rental?.vehicleId === vehicleId &&
          !['cancelled', 'refunded', 'completed', 'delivered'].includes(o.status) &&
          o.rental.start < dates.end &&
          dates.start < o.rental.end,
      );
    const vehicleView = (a: Ag, v: Veh, dates: { start: string; end: string } | null) => {
      const shop = this.shop(a.sellerId);
      return {
        id: v.id,
        agencyId: shop.id,
        agency: shop.shopName,
        city: shop.city,
        zone: this.zone(shop.pickupZoneId).name,
        verified: shop.verificationStatus === 'verified',
        address: a.address,
        landmark: a.landmark,
        conditions: a.conditions,
        name: v.name,
        category: v.category,
        seats: v.seats,
        automatic: v.automatic,
        airCon: v.airCon,
        description: v.description,
        price: v.price,
        driver: v.driver,
        driverPrice: v.driverPrice,
        deposit: v.deposit,
        active: v.active,
        available: v.active && !busy(v.id, dates),
        photo: v.photo ? photoUrl(v.photo) : null,
      };
    };
    const findVehicle = (id: string) => {
      for (const a of agencies()) {
        const v = a.vehicles.find((x) => x.id === id);
        if (v) return { a, v };
      }
      return null;
    };
    const rentalDates = (query: URLSearchParams | Record<string, unknown>) => {
      const get = (k: string) =>
        query instanceof URLSearchParams ? query.get(k) : (query[k] as string | undefined);
      const start = get('start');
      const end = get('end');
      if (!start && !end) return null;
      if (!start || !end)
        throw new DemoError(400, 'validation_error', 'start et end vont ensemble');
      const error = rentalDatesError(start, end, this.now());
      if (error)
        throw new DemoError(
          422,
          error,
          {
            bad_dates: 'Le retour doit suivre le retrait',
            in_past: 'Choisissez un retrait à partir d’aujourd’hui',
            too_long: `${RENTALS.maxDays} jours au plus`,
            too_far: `Réservation jusqu’à ${RENTALS.maxAdvanceDays} jours à l’avance`,
          }[error],
        );
      return { start, end };
    };
    const agencyOf = (user: DUser) => {
      const shop = this.shopOf(user);
      if (shop.shopType !== 'rental')
        throw new DemoError(403, 'not_a_rental', 'Réservé aux loueurs de véhicules');
      return shop;
    };
    const agencyView = (sellerId: string): S['SellerRental'] => {
      const a = agencies().find((x) => x.sellerId === sellerId);
      return {
        profile: a ? { address: a.address, landmark: a.landmark, conditions: a.conditions } : null,
        vehicles: a ? a.vehicles.map((v) => vehicleView(a, v, null)) : [],
      };
    };

    this.on('GET', '/v1/rentals/vehicles', ({ query }): Ok<'/v1/rentals/vehicles', 'get'> => {
      const city = query.get('city');
      const category = query.get('category');
      const driver = query.get('driver');
      const dates = rentalDates(query);
      return {
        items: agencies()
          .filter((a) => {
            const shop = this.shop(a.sellerId);
            return shop.isOpen && (!city || shop.city === city);
          })
          .flatMap((a) =>
            a.vehicles
              .filter((v) => v.active && (!category || v.category === category))
              .filter((v) =>
                driver === 'true'
                  ? v.driver !== 'no'
                  : driver === 'false'
                    ? v.driver !== 'always'
                    : true,
              )
              .map((v) => vehicleView(a, v, dates)),
          )
          .sort((x, y) => x.price - y.price),
      };
    });
    this.on(
      'GET',
      '/v1/rentals/vehicles/{id}',
      ({ params, query }): Ok<'/v1/rentals/vehicles/{id}', 'get'> => {
        const found = findVehicle(String(params.id));
        if (!found) throw notFound('Véhicule');
        return vehicleView(found.a, found.v, rentalDates(query));
      },
    );
    this.on(
      'POST',
      '/v1/rentals/vehicles/{id}/bookings',
      (ctx): Ok<'/v1/rentals/vehicles/{id}/bookings', 'post', 201> => {
        const me = ctx.user();
        const found = findVehicle(String(ctx.params.id));
        if (!found || !found.v.active) throw notFound('Véhicule');
        const { a, v } = found;
        const shop = this.shop(a.sellerId);
        if (!shop.isOpen)
          throw conflict('agency_unavailable', 'Ce loueur ne prend pas de réservation');
        if (shop.userId === me.id)
          throw conflict('own_vehicle', 'Vous ne pouvez pas louer votre véhicule');
        const dates = rentalDates(ctx.body);
        if (!dates) throw new DemoError(400, 'validation_error', 'Dates manquantes');
        if (busy(v.id, dates))
          throw conflict('vehicle_busy', 'Ce véhicule est déjà loué à ces dates');
        const driver = withDriver(v.driver, Boolean(ctx.body.driver));
        if (driver === null)
          throw new DemoError(422, 'driver_unavailable', 'Ce véhicule se loue sans chauffeur');
        const days = rentalDays(dates.start, dates.end);
        const total = rentalTotal(days, v.price, v.driverPrice, driver);
        const checkout: DCheckout = {
          id: this.deps.newId(),
          buyerId: me.id,
          orderIds: [],
          expiresAt: this.iso(PAYMENT_TTL_MS),
          paidAt: null,
          createdAt: this.iso(),
        };
        const order: DOrder = {
          id: this.deps.newId(),
          publicRef: this.publicRef(),
          checkoutId: checkout.id,
          buyerId: me.id,
          sellerId: shop.id,
          status: 'pending_payment',
          items: [],
          deliveryFee: 0,
          courierShare: 0,
          refundedAmount: 0,
          deliveryMode: 'home',
          zoneId: shop.pickupZoneId,
          pickupPointId: null,
          shippingAddress: {
            recipientName: me.fullName || 'Client Zandu',
            phone: me.phone,
            landmark: a.address,
          },
          handoverCode: '',
          sellerAcceptDeadline: null,
          readyPromisedAt: null,
          disputeWindowEndsAt: null,
          createdAt: this.iso(),
          paidAt: null,
          deliveredAt: null,
          completedAt: null,
          cancelledAt: null,
          cancelReason: null,
          history: [{ status: 'pending_payment', event: 'rental_booked', at: this.iso() }],
          delivery: null,
          dispute: null,
          kind: 'rental',
          rental: {
            agencyId: shop.id,
            agency: shop.shopName,
            address: a.address,
            landmark: a.landmark,
            city: shop.city,
            vehicleId: v.id,
            vehicle: v.name,
            category: v.category,
            start: dates.start,
            end: dates.end,
            days,
            withDriver: driver,
            pricePerDay: v.price,
            driverPrice: driver ? v.driverPrice : 0,
            deposit: v.deposit,
            note: String(ctx.body.note ?? '').trim() || null,
            pickedUpAt: null,
          },
          ticketTotal: total,
          ticketCommission: lineCommission(total, commissionRateBps(RENTALS_CATEGORY)),
        };
        checkout.orderIds = [order.id];
        this.state.orders.unshift(order);
        this.state.checkouts.unshift(checkout);
        return { checkoutId: checkout.id, orderId: order.id, total, days };
      },
      201,
    );
    this.on(
      'POST',
      '/v1/rentals/orders/{id}/cancel',
      ({ params, user }): Ok<'/v1/rentals/orders/{id}/cancel', 'post'> => {
        const me = user();
        const o = this.state.orders.find(
          (x) => x.id === params.id && x.buyerId === me.id && x.kind === 'rental',
        );
        if (!o || !o.rental) throw notFound('Commande');
        if (
          o.status !== 'preparing' ||
          o.rental.pickedUpAt ||
          !rentalCancellable(o.rental.start, this.now())
        )
          throw conflict(
            'too_late_to_cancel',
            `Annulation possible jusqu'à ${RENTALS.cancelUntilHours} h avant le retrait`,
          );
        this.cancel(o, 'rental_cancelled', 'rental_cancelled: client', true);
        return { id: o.id, status: o.status };
      },
    );
    this.on('GET', '/v1/seller/rental', ({ user }): Ok<'/v1/seller/rental', 'get'> =>
      agencyView(agencyOf(user()).id),
    );
    this.on('PUT', '/v1/seller/rental', ({ user, body }): Ok<'/v1/seller/rental', 'put'> => {
      const shop = agencyOf(user());
      const address = String(body.address ?? '').trim();
      if (address.length < 3) throw new DemoError(400, 'validation_error', 'Adresse trop courte');
      const fields = {
        address,
        landmark: String(body.landmark ?? '').trim(),
        conditions: String(body.conditions ?? '').trim(),
      };
      const a = agencies().find((x) => x.sellerId === shop.id);
      if (a) Object.assign(a, fields);
      else agencies().push({ sellerId: shop.id, ...fields, vehicles: [] });
      return agencyView(shop.id);
    });
    this.on(
      'POST',
      '/v1/seller/rental/vehicles',
      ({ user, body }): Ok<'/v1/seller/rental/vehicles', 'post', 201> => {
        const shop = agencyOf(user());
        const a = agencies().find((x) => x.sellerId === shop.id);
        if (!a) throw conflict('rental_profile_missing', 'Renseignez d’abord l’adresse');
        const price = Number(body.price);
        const seats = Number(body.seats);
        const category = String(body.category) as S['VehicleCategory'];
        const driver = (body.driver ?? 'optional') as S['DriverOption'];
        if (
          String(body.name ?? '').trim().length < 2 ||
          !(price >= RENTALS.minPrice && price <= RENTALS.maxPrice) ||
          !(seats >= 2 && seats <= 30) ||
          !(RENTALS.categories as readonly string[]).includes(category) ||
          !['no', 'optional', 'always'].includes(driver)
        )
          throw new DemoError(400, 'validation_error', 'Véhicule incomplet');
        a.vehicles.push({
          id: this.deps.newId(),
          name: String(body.name).trim(),
          category,
          seats,
          automatic: Boolean(body.automatic),
          airCon: body.airCon === undefined ? true : Boolean(body.airCon),
          description: String(body.description ?? '').trim(),
          price,
          driver,
          driverPrice: driver === 'no' ? 0 : Number(body.driverPrice ?? 0),
          deposit: Number(body.deposit ?? 0),
          photo: null,
          active: true,
        });
        return agencyView(shop.id);
      },
      201,
    );
    this.on(
      'PATCH',
      '/v1/seller/rental/vehicles/{id}',
      ({ user, params, body }): Ok<'/v1/seller/rental/vehicles/{id}', 'patch'> => {
        const shop = agencyOf(user());
        const v = agencies()
          .find((x) => x.sellerId === shop.id)
          ?.vehicles.find((x) => x.id === params.id);
        if (!v) throw notFound('Véhicule');
        if (body.price !== undefined) v.price = Number(body.price);
        if (body.driverPrice !== undefined) v.driverPrice = Number(body.driverPrice);
        if (body.deposit !== undefined) v.deposit = Number(body.deposit);
        if (body.active !== undefined) v.active = Boolean(body.active);
        return agencyView(shop.id);
      },
    );
    this.on('GET', '/v1/seller/rentals', ({ user }): Ok<'/v1/seller/rentals', 'get'> => {
      const shop = agencyOf(user());
      const weekAgo = congoDate(new Date(this.now().getTime() - 7 * 86_400_000));
      return {
        items: this.state.orders
          .filter(
            (o) =>
              o.kind === 'rental' &&
              o.sellerId === shop.id &&
              o.rental &&
              ['preparing', 'delivered', 'completed', 'disputed'].includes(o.status) &&
              o.rental.end >= weekAgo,
          )
          .sort((x, y) => x.rental!.start.localeCompare(y.rental!.start))
          .map((o) => ({
            orderId: o.id,
            ref: o.publicRef,
            status: o.status,
            customer: o.shippingAddress.recipientName,
            phone: o.shippingAddress.phone,
            note: o.rental!.note,
            vehicle: o.rental!.vehicle,
            start: o.rental!.start,
            end: o.rental!.end,
            days: o.rental!.days,
            withDriver: o.rental!.withDriver,
            deposit: o.rental!.deposit,
            amount: o.ticketTotal ?? 0,
            pickedUpAt: o.rental!.pickedUpAt,
            returnedAt: o.deliveredAt,
          })),
      };
    });
    this.on(
      'POST',
      '/v1/seller/rentals/{id}/return',
      ({ user, params }): Ok<'/v1/seller/rentals/{id}/return', 'post'> => {
        const shop = agencyOf(user());
        const o = this.state.orders.find(
          (x) => x.id === params.id && x.sellerId === shop.id && x.kind === 'rental',
        );
        if (!o || !o.rental) throw notFound('Commande');
        if (!o.rental.pickedUpAt)
          throw conflict('not_picked_up', 'Le client n’a pas encore retiré le véhicule');
        if (o.status !== 'preparing') throw conflict('invalid_transition', 'Location terminée');
        o.deliveredAt = this.iso();
        o.disputeWindowEndsAt = this.iso(DISPUTE_WINDOW_HOURS * 3_600_000);
        this.moveTo(o, 'delivered', 'job_done');
        this.notify(
          o.buyerId,
          'rental_returned',
          'Véhicule rendu',
          `Retour du ${o.rental.vehicle} confirmé. Un problème ? Signalez-le sous 48 h.`,
          `/commande/${o.id}`,
        );
        return { id: o.id, status: o.status };
      },
    );
    this.on(
      'POST',
      '/v1/seller/rentals/{id}/cancel',
      ({ user, params, body }): Ok<'/v1/seller/rentals/{id}/cancel', 'post'> => {
        const shop = agencyOf(user());
        const o = this.state.orders.find(
          (x) => x.id === params.id && x.sellerId === shop.id && x.kind === 'rental',
        );
        if (!o || !o.rental) throw notFound('Commande');
        if (o.rental.pickedUpAt) throw conflict('already_picked_up', 'Véhicule déjà retiré');
        if (o.status !== 'preparing')
          throw conflict('invalid_transition', 'Location déjà terminée ou annulée');
        this.cancel(
          o,
          'rental_cancelled',
          `rental_cancelled: loueur : ${String(body.reason ?? '')}`,
          true,
        );
        return { id: o.id, status: o.status };
      },
    );

    // Vente directe agricole --------------------------------------------------------------
    const farms = () => (this.state.farms ??= []);
    const farmView = (f: NonNullable<DemoState['farms']>[number]): S['Farm'] => {
      const shop = this.shop(f.sellerId);
      const rating = this.shopRating(shop.id);
      const products = this.state.products
        .filter((p) => p.sellerId === shop.id && p.status === 'published' && p.stock > 0)
        .sort((a, b) => (b.harvestedAt ?? '').localeCompare(a.harvestedAt ?? ''));
      return {
        id: shop.id,
        shopName: shop.shopName,
        slug: shop.slug,
        city: shop.city,
        zone: this.zone(shop.pickupZoneId).name,
        verified: shop.verificationStatus === 'verified',
        ratingAvg: rating.avg,
        ratingCount: rating.count,
        open: shop.isOpen,
        village: f.village,
        department: f.department,
        crops: f.crops,
        market: f.market,
        marketDays: f.marketDays,
        about: f.about,
        productCount: products.length,
        minPrice: products.length ? Math.min(...products.map((p) => p.price)) : null,
        coverImage: products[0]?.photos[0] ? photoUrl(products[0].photos[0].url) : null,
      };
    };
    const farmOf = (id: string) => {
      const f = farms().find((x) => x.sellerId === id);
      const shop = f && this.shop(f.sellerId);
      if (!f || shop!.shopType !== 'farm' || shop!.verificationStatus === 'suspended')
        throw notFound('Producteur');
      return f;
    };
    // Réassort chez les grossistes ------------------------------------------------
    this.on('GET', '/v1/wholesalers', ({ query }): Ok<'/v1/wholesalers', 'get'> => {
      const city = query.get('city');
      return {
        items: this.state.shops
          .filter((s) => s.shopType === 'wholesale' && s.isOpen && (!city || s.city === city))
          .map((s) => {
            const products = this.state.products.filter(
              (p) => p.sellerId === s.id && p.status === 'published' && p.stock > 0,
            );
            const rating = this.shopRating(s.id);
            const cover = products.find((p) => p.photos[0]);
            return {
              id: s.id,
              shopName: s.shopName,
              slug: s.slug,
              city: s.city,
              zone: this.zone(s.pickupZoneId).name,
              verified: s.verificationStatus === 'verified',
              ratingAvg: rating.avg,
              ratingCount: rating.count,
              openingHours: s.openingHours,
              productCount: products.length,
              categories: [
                ...new Set(
                  products.flatMap((p) => {
                    const name: string | undefined = CATEGORIES.find(
                      (c) => c.id === p.categoryId,
                    )?.name;
                    return name ? [name] : [];
                  }),
                ),
              ].sort(),
              minPrice: products.length ? Math.min(...products.map((p) => p.price)) : null,
              coverImage: cover ? photoUrl(cover.photos[0]!.url) : null,
            };
          })
          .filter((w) => w.productCount > 0),
      };
    });
    this.on('GET', '/v1/farms', ({ query }): Ok<'/v1/farms', 'get'> => {
      const city = query.get('city');
      const crop = query.get('crop');
      return {
        items: farms()
          .filter((f) => {
            const shop = this.shop(f.sellerId);
            return (
              shop.shopType === 'farm' &&
              shop.isOpen &&
              shop.verificationStatus !== 'suspended' &&
              (!city || shop.city === city) &&
              (!crop || (f.crops as string[]).includes(crop))
            );
          })
          .map(farmView)
          .filter((f) => f.productCount > 0)
          .sort(
            (a, b) =>
              Number(b.verified) - Number(a.verified) ||
              (b.ratingAvg ?? 0) - (a.ratingAvg ?? 0) ||
              a.shopName.localeCompare(b.shopName, 'fr'),
          ),
      };
    });
    this.on('GET', '/v1/farms/{id}', ({ params }): Ok<'/v1/farms/{id}', 'get'> => {
      const f = farmOf(String(params.id));
      return {
        ...farmView(f),
        products: this.state.products
          .filter((p) => p.sellerId === f.sellerId && p.status === 'published' && p.stock > 0)
          .sort((a, b) => (b.harvestedAt ?? '').localeCompare(a.harvestedAt ?? ''))
          .map((p) => this.card(p)),
      };
    });
    const myFarm = (u: DUser) => {
      const shop = this.shopOf(u);
      if (shop.shopType !== 'farm')
        throw new DemoError(403, 'not_a_farm', 'Réservé aux producteurs');
      return shop;
    };
    const farmProfile = (sellerId: string): S['FarmProfile'] | null => {
      const f = farms().find((x) => x.sellerId === sellerId);
      if (!f) return null;
      const { sellerId: _, ...profile } = f;
      return profile;
    };
    this.on('GET', '/v1/seller/farm', ({ user }): Ok<'/v1/seller/farm', 'get'> => ({
      profile: farmProfile(myFarm(user()).id),
    }));
    this.on('PUT', '/v1/seller/farm', ({ user, body }): Ok<'/v1/seller/farm', 'put'> => {
      const shop = myFarm(user());
      const village = String(body.village ?? '').trim();
      if (village.length < 2) throw new DemoError(400, 'validation_error', 'Village');
      const profile = domainFarm(() => ({
        village,
        department: String(body.department ?? '').trim(),
        crops: normalizeCrops((body.crops ?? []) as string[]),
        market: String(body.market ?? '').trim(),
        marketDays: normalizeMarketDays((body.marketDays ?? []) as number[]),
        about: String(body.about ?? '').trim(),
      }));
      const f = farms().find((x) => x.sellerId === shop.id);
      if (f) Object.assign(f, profile);
      else farms().push({ sellerId: shop.id, ...profile });
      return { profile: farmProfile(shop.id) };
    });
    const domainFarm = <T>(run: () => T): T => {
      try {
        return run();
      } catch (error) {
        if (error instanceof DomainError) throw new DemoError(400, error.code, error.message);
        throw error;
      }
    };

    // Santé : rendez-vous médecin ------------------------------------------------------
    const HEALTH_CATEGORY = '10000000-0000-4000-8000-000000000020';
    const clinics = () => (this.state.clinics ??= []);
    const appointments = () => (this.state.appointments ??= []);
    type Cl = NonNullable<DemoState['clinics']>[number];
    type Ap = NonNullable<DemoState['appointments']>[number];
    const profileView = (c: Cl): S['ClinicProfile'] => {
      const shop = this.shop(c.sellerId);
      return {
        id: shop.id,
        clinic: shop.shopName,
        city: shop.city,
        zone: this.zone(shop.pickupZoneId).name,
        verified: shop.verificationStatus === 'verified',
        practitioner: c.practitioner,
        specialty: c.specialty,
        address: c.address,
        landmark: c.landmark,
        about: c.about,
        payment: c.payment,
        hours: c.hours,
      };
    };
    const clinicView = (c: Cl): S['Clinic'] => ({
      ...profileView(c),
      services: c.services.filter((s) => s.active),
    });
    const findClinic = (id: string) => {
      const c = clinics().find((x) => x.sellerId === id);
      if (!c || this.shop(c.sellerId).shopType !== 'clinic') throw notFound('Cabinet');
      return c;
    };
    const holds = (sellerId: string) =>
      appointments().filter(
        (a) => a.sellerId === sellerId && this.appointmentStatus(a) !== 'cancelled',
      );
    const apView = (a: Ap): S['Appointment'] => {
      const c = clinics().find((x) => x.sellerId === a.sellerId)!;
      const service = c.services.find((s) => s.id === a.serviceId)!;
      const o = a.orderId ? this.state.orders.find((x) => x.id === a.orderId) : null;
      return {
        id: a.id,
        clinicId: a.sellerId,
        clinic: this.shop(a.sellerId).shopName,
        practitioner: c.practitioner,
        address: c.address,
        service: service.title,
        minutes: service.minutes,
        price: service.price,
        patient: a.patientName,
        phone: this.state.users.find((u) => u.id === a.patientId)?.phone ?? '',
        reason: a.reason,
        startsAt: a.startsAt,
        pay: a.pay,
        orderId: a.orderId,
        status: this.appointmentStatus(a),
        doneAt: a.doneAt ?? o?.deliveredAt ?? null,
      };
    };
    const domainHealth = <T>(run: () => T): T => {
      try {
        return run();
      } catch (error) {
        if (error instanceof DomainError) throw new DemoError(422, error.code, error.message);
        throw error;
      }
    };
    const cancelAp = (a: Ap, reason: string) => {
      a.status = 'cancelled';
      const o = a.orderId ? this.state.orders.find((x) => x.id === a.orderId) : null;
      if (o) this.cancel(o, 'appointment_cancelled', `appointment_cancelled: ${reason}`, true);
      const c = clinics().find((x) => x.sellerId === a.sellerId)!;
      this.notify(
        a.patientId,
        'appointment_cancelled',
        'Rendez-vous annulé',
        `Rendez-vous avec ${c.practitioner} du ${this.whenLabel(a.startsAt)} annulé.${o?.refundedAmount ? ` ${formatXaf(o.refundedAmount)} vous sont remboursés.` : ''}`,
        '/sante/rendez-vous',
      );
    };

    this.on('GET', '/v1/health/clinics', ({ query }): Ok<'/v1/health/clinics', 'get'> => {
      const city = query.get('city');
      const specialty = query.get('specialty');
      return {
        items: clinics()
          .filter((c) => {
            const shop = this.shop(c.sellerId);
            return (
              shop.shopType === 'clinic' &&
              shop.isOpen &&
              shop.verificationStatus !== 'suspended' &&
              (!city || shop.city === city) &&
              (!specialty || c.specialty === specialty) &&
              c.services.some((s) => s.active)
            );
          })
          .map(clinicView),
      };
    });
    this.on('GET', '/v1/health/clinics/{id}', ({ params }): Ok<'/v1/health/clinics/{id}', 'get'> =>
      clinicView(findClinic(String(params.id))),
    );
    this.on(
      'GET',
      '/v1/health/clinics/{id}/slots',
      ({ params, query }): Ok<'/v1/health/clinics/{id}/slots', 'get'> => {
        const c = findClinic(String(params.id));
        const date = String(query.get('date') ?? '');
        const service = c.services.find((s) => s.id === query.get('serviceId') && s.active);
        if (!service || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw notFound('Cabinet');
        const busy = holds(c.sellerId);
        const soon = this.now().getTime() + 30 * 60_000;
        return {
          date,
          slots: daySlots(date, c.hours, service.minutes)
            .map((time) => {
              const start = lessonStart(date, time).getTime();
              const end = start + service.minutes * 60_000;
              return {
                time,
                start,
                free: !busy.some(
                  (b) => Date.parse(b.startsAt) < end && start < Date.parse(b.endsAt),
                ),
              };
            })
            .filter((s) => s.start >= soon)
            .map(({ time, free }) => ({ time, free })),
        };
      },
    );
    this.on(
      'POST',
      '/v1/health/clinics/{id}/appointments',
      (ctx): Ok<'/v1/health/clinics/{id}/appointments', 'post', 201> => {
        const me = ctx.user();
        const c = findClinic(String(ctx.params.id));
        const shop = this.shop(c.sellerId);
        const service = c.services.find((s) => s.id === ctx.body.serviceId && s.active);
        if (!service) throw notFound('Cabinet');
        if (!shop.isOpen)
          throw conflict('clinic_unavailable', 'Ce cabinet ne prend pas de rendez-vous');
        if (shop.userId === me.id)
          throw conflict('own_clinic', 'Vous ne pouvez pas prendre rendez-vous chez vous');
        const pay = ctx.body.pay === 'online' ? 'online' : 'onsite';
        const patient = String(ctx.body.patient ?? '').trim();
        if (patient.length < 2) throw new DemoError(400, 'validation_error', 'Nom du patient');
        if (c.payment !== 'both' && c.payment !== pay)
          throw new DemoError(
            422,
            'payment_unavailable',
            c.payment === 'online'
              ? 'Ce cabinet demande le paiement à la réservation'
              : 'Ce cabinet se règle sur place',
          );
        const date = String(ctx.body.date);
        const start = domainHealth(() =>
          appointmentStart(date, String(ctx.body.time), c.hours, service.minutes, this.now()),
        );
        const end = new Date(start.getTime() + service.minutes * 60_000);
        const mine = holds(c.sellerId);
        if (
          mine.some(
            (b) => Date.parse(b.startsAt) < end.getTime() && start.getTime() < Date.parse(b.endsAt),
          )
        )
          throw conflict('slot_taken', 'Ce créneau vient d’être pris');
        if (
          mine.some(
            (b) =>
              b.patientId === me.id &&
              b.startsAt > this.iso() &&
              congoDate(new Date(b.startsAt)) === date,
          )
        )
          throw conflict('already_booked', 'Vous avez déjà un rendez-vous ce jour-là ici');
        const a: Ap = {
          id: this.deps.newId(),
          sellerId: c.sellerId,
          serviceId: service.id,
          patientId: me.id,
          patientName: patient,
          reason: String(ctx.body.reason ?? '').trim() || null,
          startsAt: start.toISOString(),
          endsAt: end.toISOString(),
          pay,
          orderId: null,
          status: 'booked',
          remindedAt: null,
          doneAt: null,
          createdAt: this.iso(),
        };
        appointments().unshift(a);
        if (pay === 'onsite') {
          this.appointmentBooked(a.id);
          return { appointmentId: a.id, checkoutId: null, orderId: null, total: service.price };
        }
        const checkout: DCheckout = {
          id: this.deps.newId(),
          buyerId: me.id,
          orderIds: [],
          expiresAt: this.iso(PAYMENT_TTL_MS),
          paidAt: null,
          createdAt: this.iso(),
        };
        const order: DOrder = {
          id: this.deps.newId(),
          publicRef: this.publicRef(),
          checkoutId: checkout.id,
          buyerId: me.id,
          sellerId: shop.id,
          status: 'pending_payment',
          items: [],
          deliveryFee: 0,
          courierShare: 0,
          refundedAmount: 0,
          deliveryMode: 'home',
          zoneId: shop.pickupZoneId,
          pickupPointId: null,
          shippingAddress: {
            recipientName: me.fullName || 'Client Zandu',
            phone: me.phone,
            landmark: c.address,
          },
          handoverCode: '',
          sellerAcceptDeadline: null,
          readyPromisedAt: null,
          disputeWindowEndsAt: null,
          createdAt: this.iso(),
          paidAt: null,
          deliveredAt: null,
          completedAt: null,
          cancelledAt: null,
          cancelReason: null,
          history: [{ status: 'pending_payment', event: 'appointment_booked', at: this.iso() }],
          delivery: null,
          dispute: null,
          kind: 'appointment',
          appointment: {
            appointmentId: a.id,
            clinicId: shop.id,
            clinic: shop.shopName,
            practitioner: c.practitioner,
            specialty: c.specialty,
            address: c.address,
            landmark: c.landmark,
            serviceId: service.id,
            service: service.title,
            minutes: service.minutes,
            price: service.price,
            patient,
            startsAt: a.startsAt,
            reason: a.reason,
          },
          ticketTotal: service.price,
          ticketCommission: lineCommission(service.price, commissionRateBps(HEALTH_CATEGORY)),
        };
        checkout.orderIds = [order.id];
        a.orderId = order.id;
        this.state.orders.unshift(order);
        this.state.checkouts.unshift(checkout);
        return {
          appointmentId: a.id,
          checkoutId: checkout.id,
          orderId: order.id,
          total: service.price,
        };
      },
      201,
    );
    this.on('GET', '/v1/health/appointments', ({ user }): Ok<'/v1/health/appointments', 'get'> => {
      const me = user();
      return {
        items: appointments()
          .filter((a) => a.patientId === me.id)
          .sort((x, y) => y.startsAt.localeCompare(x.startsAt))
          .map(apView),
      };
    });
    this.on(
      'POST',
      '/v1/health/appointments/{id}/cancel',
      ({ user, params }): Ok<'/v1/health/appointments/{id}/cancel', 'post'> => {
        const me = user();
        const a = appointments().find((x) => x.id === params.id && x.patientId === me.id);
        if (!a) throw notFound('Rendez-vous');
        const status = this.appointmentStatus(a);
        if (status !== 'booked' && status !== 'pending_payment')
          throw conflict('not_cancellable', 'Ce rendez-vous n’est plus à venir');
        if (!appointmentCancellable(new Date(a.startsAt), this.now()))
          throw conflict(
            'too_late_to_cancel',
            `Annulation possible jusqu'à ${HEALTH.cancelUntilHours} h avant`,
          );
        cancelAp(a, 'patient');
        return apView(a);
      },
    );
    const clinicOf = (u: DUser) => {
      const shop = this.shopOf(u);
      if (shop.shopType !== 'clinic')
        throw new DemoError(403, 'not_a_clinic', 'Réservé aux cabinets médicaux');
      return shop;
    };
    const sellerClinic = (sellerId: string): S['SellerClinic'] => {
      const c = clinics().find((x) => x.sellerId === sellerId);
      return { profile: c ? profileView(c) : null, services: c ? c.services : [] };
    };
    this.on('GET', '/v1/seller/clinic', ({ user }): Ok<'/v1/seller/clinic', 'get'> =>
      sellerClinic(clinicOf(user()).id),
    );
    this.on('PUT', '/v1/seller/clinic', ({ user, body }): Ok<'/v1/seller/clinic', 'put'> => {
      const shop = clinicOf(user());
      const hours = domainHealth(() => normalizeHours((body.hours ?? []) as S['ClinicHours'][]));
      const practitioner = String(body.practitioner ?? '').trim();
      const address = String(body.address ?? '').trim();
      if (
        practitioner.length < 3 ||
        address.length < 3 ||
        !(HEALTH.specialties as readonly string[]).includes(String(body.specialty))
      )
        throw new DemoError(400, 'validation_error', 'Fiche incomplète');
      const fields = {
        practitioner,
        specialty: body.specialty as S['Specialty'],
        address,
        landmark: String(body.landmark ?? '').trim(),
        about: String(body.about ?? '').trim(),
        payment: ((HEALTH.payments as readonly string[]).includes(String(body.payment))
          ? body.payment
          : 'both') as S['ClinicPayment'],
        hours,
      };
      const c = clinics().find((x) => x.sellerId === shop.id);
      if (c) Object.assign(c, fields);
      else clinics().push({ sellerId: shop.id, services: [], ...fields });
      return sellerClinic(shop.id);
    });
    this.on(
      'POST',
      '/v1/seller/clinic/services',
      ({ user, body }): Ok<'/v1/seller/clinic/services', 'post', 201> => {
        const shop = clinicOf(user());
        const c = clinics().find((x) => x.sellerId === shop.id);
        if (!c) throw conflict('clinic_profile_missing', 'Renseignez d’abord la fiche du cabinet');
        const minutes = Number(body.minutes);
        const price = Number(body.price);
        const title = String(body.title ?? '').trim();
        if (
          title.length < 3 ||
          !(HEALTH.durations as readonly number[]).includes(minutes) ||
          !(price >= HEALTH.minPrice && price <= HEALTH.maxPrice)
        )
          throw new DemoError(400, 'validation_error', 'Acte incomplet');
        c.services.push({ id: this.deps.newId(), title, minutes, price, active: true });
        return sellerClinic(shop.id);
      },
      201,
    );
    this.on(
      'PATCH',
      '/v1/seller/clinic/services/{id}',
      ({ user, params, body }): Ok<'/v1/seller/clinic/services/{id}', 'patch'> => {
        const shop = clinicOf(user());
        const s = clinics()
          .find((x) => x.sellerId === shop.id)
          ?.services.find((x) => x.id === params.id);
        if (!s) throw notFound('Acte');
        if (body.price !== undefined) s.price = Number(body.price);
        if (body.active !== undefined) s.active = Boolean(body.active);
        return sellerClinic(shop.id);
      },
    );
    this.on(
      'GET',
      '/v1/seller/appointments',
      ({ user, query }): Ok<'/v1/seller/appointments', 'get'> => {
        const shop = clinicOf(user());
        const date = query.get('date') ?? congoDate(this.now());
        return {
          items: appointments()
            .filter(
              (a) =>
                a.sellerId === shop.id &&
                congoDate(new Date(a.startsAt)) === date &&
                this.appointmentStatus(a) !== 'pending_payment',
            )
            .sort((x, y) => x.startsAt.localeCompare(y.startsAt))
            .map(apView),
        };
      },
    );
    const ownAp = (u: DUser, id: string) => {
      const shop = clinicOf(u);
      const a = appointments().find((x) => x.id === id && x.sellerId === shop.id);
      if (!a) throw notFound('Rendez-vous');
      if (this.appointmentStatus(a) !== 'booked')
        throw conflict('invalid_transition', 'Rendez-vous déjà traité ou annulé');
      return a;
    };
    this.on(
      'POST',
      '/v1/seller/appointments/{id}/done',
      ({ user, params }): Ok<'/v1/seller/appointments/{id}/done', 'post'> => {
        const a = ownAp(user(), String(params.id));
        if (!appointmentDoneOpen(new Date(a.startsAt), this.now()))
          throw conflict('not_started', 'Le rendez-vous n’a pas encore commencé');
        a.status = 'done';
        a.doneAt = this.iso();
        const o = a.orderId ? this.state.orders.find((x) => x.id === a.orderId) : null;
        if (o) {
          o.deliveredAt = this.iso();
          o.disputeWindowEndsAt = this.iso(DISPUTE_WINDOW_HOURS * 3_600_000);
          this.moveTo(o, 'delivered', 'job_done');
          this.notify(
            o.buyerId,
            'appointment_done',
            'Consultation faite',
            `Consultation chez ${o.appointment!.clinic} marquée faite. Un problème ? Signalez-le sous 48 h.`,
            `/commande/${o.id}`,
          );
        }
        return apView(a);
      },
    );
    this.on(
      'POST',
      '/v1/seller/appointments/{id}/no-show',
      ({ user, params }): Ok<'/v1/seller/appointments/{id}/no-show', 'post'> => {
        const a = ownAp(user(), String(params.id));
        if (a.pay !== 'onsite')
          throw conflict(
            'paid_online',
            'Payé d’avance : marquez la consultation faite ou annulez-la',
          );
        if (!appointmentDoneOpen(new Date(a.startsAt), this.now()))
          throw conflict('not_started', 'Le rendez-vous n’a pas encore commencé');
        a.status = 'no_show';
        return apView(a);
      },
    );
    this.on(
      'POST',
      '/v1/seller/appointments/{id}/cancel',
      ({ user, params, body }): Ok<'/v1/seller/appointments/{id}/cancel', 'post'> => {
        const a = ownAp(user(), String(params.id));
        if (a.startsAt <= this.iso())
          throw conflict('already_started', 'Le rendez-vous a déjà commencé');
        cancelAp(a, `cabinet : ${String(body.reason ?? '')}`);
        return apView(a);
      },
    );

    // Cours et soutien scolaire -----------------------------------------------------------
    const LESSONS_CATEGORY = '10000000-0000-4000-8000-000000000019';
    const tutors = () => (this.state.tutors ??= []);
    type Tu = NonNullable<DemoState['tutors']>[number];
    type Co = Tu['courses'][number];
    const courseView = (t: Tu, c: Co): S['LessonCourse'] => {
      const shop = this.shop(t.sellerId);
      return {
        id: c.id,
        tutorId: shop.id,
        tutor: shop.shopName,
        city: shop.city,
        zone: this.zone(shop.pickupZoneId).name,
        verified: shop.verificationStatus === 'verified',
        bio: t.bio,
        areas: t.areas,
        subject: c.subject,
        level: c.level,
        mode: c.mode,
        title: c.title,
        description: c.description,
        minutes: c.minutes,
        price: c.price,
        slots: c.slots,
        active: c.active,
      };
    };
    const findCourse = (id: string) => {
      for (const t of tutors()) {
        const c = t.courses.find((x) => x.id === id);
        if (c) return { t, c };
      }
      return null;
    };
    /** Séances non annulées d'un professeur. */
    const booked = (sellerId: string) =>
      this.state.orders.filter(
        (o) =>
          o.kind === 'lesson' &&
          o.sellerId === sellerId &&
          o.lesson &&
          !['cancelled', 'refunded'].includes(o.status) &&
          // un panier non payé et expiré ne tient plus le créneau
          (o.status !== 'pending_payment' ||
            (this.state.checkouts.find((c) => c.id === o.checkoutId)?.expiresAt ?? '') >
              this.iso()),
      );
    const tutorOf = (user: DUser) => {
      const shop = this.shopOf(user);
      if (shop.shopType !== 'tutoring')
        throw new DemoError(403, 'not_a_tutor', 'Réservé aux professeurs');
      return shop;
    };
    const tutorView = (sellerId: string): S['SellerTutoring'] => {
      const t = tutors().find((x) => x.sellerId === sellerId);
      return {
        profile: t ? { bio: t.bio, areas: t.areas } : null,
        courses: t ? t.courses.map((c) => courseView(t, c)) : [],
      };
    };
    const domain422 = <T>(run: () => T): T => {
      try {
        return run();
      } catch (error) {
        if (error instanceof DomainError) throw new DemoError(422, error.code, error.message);
        throw error;
      }
    };

    this.on('GET', '/v1/lessons/courses', ({ query }): Ok<'/v1/lessons/courses', 'get'> => {
      const f = (k: string) => query.get(k);
      const items: S['LessonCourse'][] = [];
      for (const t of tutors()) {
        const shop = this.shop(t.sellerId);
        if (!shop.isOpen || shop.verificationStatus === 'suspended') continue;
        if (f('city') && shop.city !== f('city')) continue;
        for (const c of t.courses) {
          if (!c.active) continue;
          if (f('subject') && c.subject !== f('subject')) continue;
          if (f('level') && c.level !== f('level')) continue;
          if (f('mode') && c.mode !== f('mode')) continue;
          items.push(courseView(t, c));
        }
      }
      return { items: items.sort((a, b) => a.price - b.price || a.title.localeCompare(b.title)) };
    });
    this.on(
      'GET',
      '/v1/lessons/courses/{id}',
      ({ params }): Ok<'/v1/lessons/courses/{id}', 'get'> => {
        const found = findCourse(String(params.id));
        if (!found) throw notFound('Cours');
        const now = this.iso();
        return {
          ...courseView(found.t, found.c),
          taken: booked(found.t.sellerId)
            .map((o) => o.lesson!.startsAt)
            .filter((s) => s >= now)
            .sort(),
        };
      },
    );
    this.on(
      'POST',
      '/v1/lessons/courses/{id}/bookings',
      (ctx): Ok<'/v1/lessons/courses/{id}/bookings', 'post', 201> => {
        const me = ctx.user();
        const found = findCourse(String(ctx.params.id));
        if (!found || !found.c.active) throw notFound('Cours');
        const { t, c } = found;
        const shop = this.shop(t.sellerId);
        if (!shop.isOpen) throw conflict('tutor_unavailable', 'Ce professeur ne prend pas d’élève');
        if (shop.userId === me.id)
          throw conflict('own_course', 'Vous ne pouvez pas réserver votre cours');
        const sessions = Number(ctx.body.sessions);
        const student = String(ctx.body.student ?? '').trim();
        if (![1, 4, 8].includes(sessions) || student.length < 2)
          throw new DemoError(400, 'validation_error', 'Réservation incomplète');
        const landmark = String(ctx.body.landmark ?? '').trim();
        if (c.mode === 'home' && landmark.length < 3)
          throw new DemoError(422, 'landmark_required', 'Indiquez où a lieu le cours (repère)');
        const starts = domain422(() =>
          lessonSchedule(
            String(ctx.body.date),
            String(ctx.body.time),
            sessions,
            c.slots,
            this.now(),
          ),
        );
        const taken = booked(t.sellerId);
        for (const start of starts) {
          const end = lessonEnd(start, c.minutes).getTime();
          const clash = taken.some((o) => {
            const s = Date.parse(o.lesson!.startsAt);
            return s < end && start.getTime() < s + o.lesson!.minutes * 60_000;
          });
          if (clash)
            throw conflict(
              'slot_taken',
              `Le créneau du ${start.toISOString().slice(0, 10)} est déjà pris`,
            );
        }
        const checkout: DCheckout = {
          id: this.deps.newId(),
          buyerId: me.id,
          orderIds: [],
          expiresAt: this.iso(PAYMENT_TTL_MS),
          paidAt: null,
          createdAt: this.iso(),
        };
        const place = c.mode === 'home' ? landmark : c.mode === 'online' ? 'En ligne' : t.areas;
        const rate = commissionRateBps(LESSONS_CATEGORY);
        const note = String(ctx.body.note ?? '').trim() || null;
        for (const [index, start] of starts.entries()) {
          const order: DOrder = {
            id: this.deps.newId(),
            publicRef: this.publicRef(),
            checkoutId: checkout.id,
            buyerId: me.id,
            sellerId: shop.id,
            status: 'pending_payment',
            items: [],
            deliveryFee: 0,
            courierShare: 0,
            refundedAmount: 0,
            deliveryMode: 'home',
            zoneId: shop.pickupZoneId,
            pickupPointId: null,
            shippingAddress: {
              recipientName: me.fullName || 'Client Zandu',
              phone: me.phone,
              landmark: place,
            },
            handoverCode: '',
            sellerAcceptDeadline: null,
            readyPromisedAt: null,
            disputeWindowEndsAt: null,
            createdAt: this.iso(),
            paidAt: null,
            deliveredAt: null,
            completedAt: null,
            cancelledAt: null,
            cancelReason: null,
            history: [{ status: 'pending_payment', event: 'lesson_booked', at: this.iso() }],
            delivery: null,
            dispute: null,
            kind: 'lesson',
            lesson: {
              tutorId: shop.id,
              tutor: shop.shopName,
              courseId: c.id,
              title: c.title,
              subject: c.subject,
              level: c.level,
              mode: c.mode,
              place,
              student,
              startsAt: start.toISOString(),
              minutes: c.minutes,
              session: index + 1,
              sessions: starts.length,
              price: c.price,
              note,
            },
            ticketTotal: c.price,
            ticketCommission: lineCommission(c.price, rate),
          };
          checkout.orderIds.push(order.id);
          this.state.orders.unshift(order);
        }
        this.state.checkouts.unshift(checkout);
        return {
          checkoutId: checkout.id,
          orderIds: checkout.orderIds,
          total: c.price * starts.length,
          sessions: starts.length,
        };
      },
      201,
    );
    this.on(
      'POST',
      '/v1/lessons/orders/{id}/cancel',
      ({ params, user }): Ok<'/v1/lessons/orders/{id}/cancel', 'post'> => {
        const me = user();
        const o = this.state.orders.find(
          (x) => x.id === params.id && x.buyerId === me.id && x.kind === 'lesson',
        );
        if (!o || !o.lesson) throw notFound('Commande');
        if (o.status !== 'preparing' || !lessonCancellable(new Date(o.lesson.startsAt), this.now()))
          throw conflict(
            'too_late_to_cancel',
            `Annulation possible jusqu'à ${LESSONS.cancelUntilHours} h avant la séance`,
          );
        this.cancel(o, 'lesson_cancelled', 'lesson_cancelled: client', true);
        return { id: o.id, status: o.status };
      },
    );
    this.on('GET', '/v1/seller/tutoring', ({ user }): Ok<'/v1/seller/tutoring', 'get'> =>
      tutorView(tutorOf(user()).id),
    );
    this.on('PUT', '/v1/seller/tutoring', ({ user, body }): Ok<'/v1/seller/tutoring', 'put'> => {
      const shop = tutorOf(user());
      const bio = String(body.bio ?? '').trim();
      if (bio.length < 10) throw new DemoError(400, 'validation_error', 'Présentation trop courte');
      const areas = String(body.areas ?? '').trim();
      const t = tutors().find((x) => x.sellerId === shop.id);
      if (t) Object.assign(t, { bio, areas });
      else tutors().push({ sellerId: shop.id, bio, areas, courses: [] });
      return tutorView(shop.id);
    });
    this.on(
      'POST',
      '/v1/seller/tutoring/courses',
      ({ user, body }): Ok<'/v1/seller/tutoring/courses', 'post', 201> => {
        const shop = tutorOf(user());
        const t = tutors().find((x) => x.sellerId === shop.id);
        if (!t) throw conflict('tutor_profile_missing', 'Présentez-vous d’abord');
        const price = Number(body.price);
        const minutes = Number(body.minutes);
        const title = String(body.title ?? '').trim();
        if (
          !(LESSONS.subjects as readonly string[]).includes(String(body.subject)) ||
          !(LESSONS.levels as readonly string[]).includes(String(body.level)) ||
          !(LESSONS.modes as readonly string[]).includes(String(body.mode)) ||
          !(LESSONS.durations as readonly number[]).includes(minutes) ||
          !(price >= LESSONS.minPrice && price <= LESSONS.maxPrice) ||
          title.length < 3
        )
          throw new DemoError(400, 'validation_error', 'Cours incomplet');
        const slots = domain422(() => normalizeSlots((body.slots ?? []) as S['LessonSlot'][]));
        if (!slots.length) throw new DemoError(400, 'validation_error', 'Aucun créneau');
        t.courses.push({
          id: this.deps.newId(),
          subject: body.subject as S['LessonSubject'],
          level: body.level as S['LessonLevel'],
          mode: body.mode as S['LessonMode'],
          title,
          description: String(body.description ?? '').trim(),
          minutes,
          price,
          slots,
          active: true,
        });
        return tutorView(shop.id);
      },
      201,
    );
    this.on(
      'PATCH',
      '/v1/seller/tutoring/courses/{id}',
      ({ user, params, body }): Ok<'/v1/seller/tutoring/courses/{id}', 'patch'> => {
        const shop = tutorOf(user());
        const c = tutors()
          .find((x) => x.sellerId === shop.id)
          ?.courses.find((x) => x.id === params.id);
        if (!c) throw notFound('Cours');
        if (body.price !== undefined) c.price = Number(body.price);
        if (body.slots !== undefined)
          c.slots = domain422(() => normalizeSlots(body.slots as S['LessonSlot'][]));
        if (body.active !== undefined) c.active = Boolean(body.active);
        return tutorView(shop.id);
      },
    );
    this.on('GET', '/v1/seller/lessons', ({ user }): Ok<'/v1/seller/lessons', 'get'> => {
      const shop = tutorOf(user());
      const weekAgo = this.iso(-7 * 86_400_000);
      return {
        items: this.state.orders
          .filter(
            (o) =>
              o.kind === 'lesson' &&
              o.sellerId === shop.id &&
              o.lesson &&
              ['preparing', 'delivered', 'completed', 'disputed'].includes(o.status) &&
              o.lesson.startsAt >= weekAgo,
          )
          .sort((x, y) => x.lesson!.startsAt.localeCompare(y.lesson!.startsAt))
          .map((o) => ({
            orderId: o.id,
            ref: o.publicRef,
            status: o.status,
            parent: o.shippingAddress.recipientName,
            phone: o.shippingAddress.phone,
            student: o.lesson!.student,
            title: o.lesson!.title,
            mode: o.lesson!.mode,
            place: o.lesson!.place,
            startsAt: o.lesson!.startsAt,
            minutes: o.lesson!.minutes,
            session: o.lesson!.session,
            sessions: o.lesson!.sessions,
            note: o.lesson!.note,
            amount: o.ticketTotal ?? 0,
            doneAt: o.deliveredAt,
          })),
      };
    });
    this.on(
      'POST',
      '/v1/seller/lessons/{id}/done',
      ({ user, params }): Ok<'/v1/seller/lessons/{id}/done', 'post'> => {
        const shop = tutorOf(user());
        const o = this.state.orders.find(
          (x) => x.id === params.id && x.sellerId === shop.id && x.kind === 'lesson',
        );
        if (!o || !o.lesson) throw notFound('Commande');
        if (o.status !== 'preparing') throw conflict('invalid_transition', 'Séance déjà traitée');
        if (!lessonDoneOpen(new Date(o.lesson.startsAt), o.lesson.minutes, this.now()))
          throw conflict('lesson_not_finished', 'La séance se marque faite après son heure de fin');
        o.deliveredAt = this.iso();
        o.disputeWindowEndsAt = this.iso(DISPUTE_WINDOW_HOURS * 3_600_000);
        this.moveTo(o, 'delivered', 'job_done');
        const l = o.lesson;
        this.notify(
          o.buyerId,
          'lesson_done',
          'Séance faite',
          `« ${l.title} »${l.sessions > 1 ? ` (séance ${l.session}/${l.sessions})` : ''} marquée faite par le professeur. Un problème ? Signalez-le sous 48 h.`,
          `/commande/${o.id}`,
        );
        return { id: o.id, status: o.status };
      },
    );
    this.on(
      'POST',
      '/v1/seller/lessons/{id}/cancel',
      ({ user, params, body }): Ok<'/v1/seller/lessons/{id}/cancel', 'post'> => {
        const shop = tutorOf(user());
        const o = this.state.orders.find(
          (x) => x.id === params.id && x.sellerId === shop.id && x.kind === 'lesson',
        );
        if (!o || !o.lesson) throw notFound('Commande');
        if (o.status !== 'preparing')
          throw conflict('invalid_transition', 'Séance déjà traitée ou annulée');
        if (o.lesson.startsAt <= this.iso())
          throw conflict('lesson_started', 'La séance a déjà commencé');
        this.cancel(
          o,
          'lesson_cancelled',
          `lesson_cancelled: professeur : ${String(body.reason ?? '')}`,
          true,
        );
        return { id: o.id, status: o.status };
      },
    );

    // Cagnottes et tontines ----------------------------------------------------------
    const pots = () => (this.state.pots ??= []);
    const tontines = () => (this.state.tontines ??= []);
    type Pt = NonNullable<DemoState['pots']>[number];
    type Tn = NonNullable<DemoState['tontines']>[number];
    const userName = (id: string, fallback: string) =>
      shortName(this.state.users.find((u) => u.id === id)?.fullName ?? null) ?? fallback;
    const code = (taken: (c: string) => boolean) => {
      for (;;) {
        const c = shareCode(() => this.deps.random());
        if (!taken(c)) return c;
      }
    };
    const potView = (p: Pt, viewerId: string | null): S['Pot'] => ({
      id: p.id,
      code: p.code,
      title: p.title,
      description: p.description,
      purpose: p.purpose,
      goal: p.goal,
      deadline: p.deadline,
      status: p.status,
      collected: p.collected,
      donors: p.donors,
      organizer: userName(p.ownerId, 'Organisateur'),
      mine: viewerId === p.ownerId,
      closedAt: p.closedAt,
      createdAt: p.createdAt,
    });
    const viewer = (token: string | null) => {
      const id = token ? this.state.sessions[token] : undefined;
      return id ?? null;
    };
    const tontineView = (tn: Tn, viewerId: string): S['Tontine'] => {
      if (!tn.members.some((m) => m.userId === viewerId)) throw notFound('Tontine');
      const ordered = tn.members
        .filter((m) => m.position !== null)
        .sort((a, b) => a.position! - b.position!);
      const members = [...tn.members].sort(
        (a, b) => (a.position ?? 99) - (b.position ?? 99) || a.joinedAt.localeCompare(b.joinedAt),
      );
      const today = congoDate(this.now());
      return {
        id: tn.id,
        code: tn.code,
        name: tn.name,
        amount: tn.amount,
        frequency: tn.frequency,
        maxMembers: tn.maxMembers,
        status: tn.status,
        startDate: tn.startDate,
        mine: tn.ownerId === viewerId,
        potAmount: tn.amount * Math.max(0, tn.members.length - 1),
        currentRound: tn.startDate
          ? currentRound(tn.startDate, tn.frequency, ordered.length, today)
          : null,
        members: members.map((m) => ({
          userId: m.userId,
          name: userName(m.userId, 'Membre'),
          position: m.position,
          isMe: m.userId === viewerId,
          phone: this.state.users.find((u) => u.id === m.userId)?.phone ?? '',
        })),
        rounds: tn.startDate
          ? ordered.map((b) => {
              const list = tn.payments
                .filter((p) => p.round === b.position)
                .map((p) => ({
                  payerId: p.payerId,
                  payer: userName(p.payerId, 'Membre'),
                  reference: p.reference,
                  declaredAt: p.declaredAt,
                  confirmedAt: p.confirmedAt,
                }))
                .sort((x, y) => x.payer.localeCompare(y.payer));
              return {
                round: b.position!,
                dueDate: roundDueDate(tn.startDate!, tn.frequency, b.position!),
                beneficiaryId: b.userId,
                beneficiary: userName(b.userId, 'Membre'),
                payments: list,
                complete: list.every((p) => p.confirmedAt),
              };
            })
          : [],
      };
    };
    const findTontine = (id: string, me: DUser) => {
      const tn = tontines().find((x) => x.id === id);
      if (!tn || !tn.members.some((m) => m.userId === me.id)) throw notFound('Tontine');
      return tn;
    };

    this.on('GET', '/v1/pots', ({ user }): Ok<'/v1/pots', 'get'> => {
      const me = user();
      return {
        items: pots()
          .filter((p) => p.ownerId === me.id)
          .map((p) => potView(p, me.id)),
      };
    });
    this.on(
      'POST',
      '/v1/pots',
      ({ user, body }): Ok<'/v1/pots', 'post', 201> => {
        const me = user();
        const title = String(body.title ?? '').trim();
        if (title.length < 3)
          throw new DemoError(400, 'validation_error', 'Donnez un titre à la cagnotte');
        const purpose = String(body.purpose ?? '') as S['PotPurpose'];
        if (!(POTS.purposes as readonly string[]).includes(purpose))
          throw new DemoError(400, 'validation_error', 'Choisissez le motif');
        const deadline = String(body.deadline ?? '');
        const today = congoDate(this.now());
        const limit = congoDate(new Date(this.now().getTime() + POTS.maxDays * 86_400_000));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline) || deadline < today || deadline > limit)
          throw new DemoError(
            422,
            'bad_deadline',
            `Date limite entre aujourd’hui et ${POTS.maxDays} jours`,
          );
        const goal = body.goal === undefined || body.goal === null ? null : Number(body.goal);
        const pot: Pt = {
          id: this.deps.newId(),
          ownerId: me.id,
          code: code((c) => pots().some((p) => p.code === c)),
          title,
          description: String(body.description ?? '').trim(),
          purpose,
          goal,
          deadline,
          payoutOperator: body.payoutOperator === 'airtel' ? 'airtel' : 'mtn',
          payoutMsisdn: body.payoutPhone
            ? parseCongoMobile(String(body.payoutPhone)).e164
            : me.phone,
          status: 'open',
          collected: 0,
          donors: 0,
          feeTaken: 0,
          paidOut: 0,
          closedAt: null,
          createdAt: this.iso(),
          donations: [],
        };
        pots().unshift(pot);
        return potView(pot, me.id);
      },
      201,
    );
    this.on('GET', '/v1/pots/{code}', ({ params, token }): Ok<'/v1/pots/{code}', 'get'> => {
      const p = pots().find((x) => x.code === String(params.code).toUpperCase());
      if (!p) throw notFound('Cagnotte');
      return {
        ...potView(p, viewer(token)),
        donations: p.donations
          .filter((d) => d.status === 'paid')
          .sort((a, b) => b.paidAt!.localeCompare(a.paidAt!))
          .slice(0, 50)
          .map((d) => ({ name: d.name, amount: d.amount, message: d.message, at: d.paidAt! })),
      };
    });
    this.on(
      'POST',
      '/v1/pots/{code}/donations',
      ({ params, body, user }): Ok<'/v1/pots/{code}/donations', 'post', 201> => {
        const me = user();
        const p = pots().find((x) => x.code === String(params.code).toUpperCase());
        if (!p) throw notFound('Cagnotte');
        if (p.status !== 'open' || p.deadline < congoDate(this.now()))
          throw conflict('pot_closed', 'Cette cagnotte est close');
        const amount = Number(body.amount);
        if (!Number.isInteger(amount) || amount < POTS.minDonation || amount > POTS.maxDonation)
          throw new DemoError(
            400,
            'validation_error',
            `Don entre ${formatXaf(POTS.minDonation)} et ${formatXaf(POTS.maxDonation)}`,
          );
        const checkout: DCheckout = {
          id: this.deps.newId(),
          buyerId: me.id,
          orderIds: [],
          expiresAt: this.iso(PAYMENT_TTL_MS),
          paidAt: null,
          createdAt: this.iso(),
          potId: p.id,
          amount,
        };
        this.state.checkouts.unshift(checkout);
        const message = String(body.message ?? '').trim();
        p.donations.unshift({
          id: this.deps.newId(),
          checkoutId: checkout.id,
          donorId: me.id,
          amount,
          name: body.anonymous
            ? null
            : String(body.displayName ?? '').trim() || shortName(me.fullName),
          message: message || null,
          status: 'pending',
          paidAt: null,
        });
        return { checkoutId: checkout.id, amount, potId: p.id };
      },
      201,
    );
    this.on(
      'POST',
      '/v1/pots/{id}/close',
      ({ params, user }): Ok<'/v1/pots/{id}/close', 'post'> => {
        const me = user();
        const p = pots().find((x) => x.id === params.id && x.ownerId === me.id);
        if (!p) throw notFound('Cagnotte');
        this.closePot(p, 'owner');
        return potView(p, me.id);
      },
    );

    this.on('GET', '/v1/tontines', ({ user }): Ok<'/v1/tontines', 'get'> => {
      const me = user();
      return {
        items: tontines()
          .filter((tn) => tn.members.some((m) => m.userId === me.id))
          .map((tn) => ({
            id: tn.id,
            name: tn.name,
            amount: tn.amount,
            frequency: tn.frequency,
            status: tn.status,
            members: tn.members.length,
            maxMembers: tn.maxMembers,
            startDate: tn.startDate,
          })),
      };
    });
    this.on(
      'POST',
      '/v1/tontines',
      ({ user, body }): Ok<'/v1/tontines', 'post', 201> => {
        const me = user();
        const name = String(body.name ?? '').trim();
        const amount = Number(body.amount);
        const maxMembers = Number(body.maxMembers);
        if (name.length < 3) throw new DemoError(400, 'validation_error', 'Donnez un nom');
        if (!Number.isInteger(amount) || amount < TONTINES.minAmount || amount > TONTINES.maxAmount)
          throw new DemoError(400, 'validation_error', 'Montant de la part invalide');
        if (
          !Number.isInteger(maxMembers) ||
          maxMembers < TONTINES.minMembers ||
          maxMembers > TONTINES.maxMembers
        )
          throw new DemoError(400, 'validation_error', 'Entre 2 et 30 membres');
        const tn: Tn = {
          id: this.deps.newId(),
          ownerId: me.id,
          code: code((c) => tontines().some((x) => x.code === c)),
          name,
          amount,
          frequency: body.frequency === 'monthly' ? 'monthly' : 'weekly',
          maxMembers,
          startDate: null,
          status: 'forming',
          createdAt: this.iso(),
          members: [{ userId: me.id, position: null, joinedAt: this.iso() }],
          payments: [],
        };
        tontines().unshift(tn);
        return tontineView(tn, me.id);
      },
      201,
    );
    this.on('POST', '/v1/tontines/join', ({ user, body }): Ok<'/v1/tontines/join', 'post'> => {
      const me = user();
      const tn = tontines().find(
        (x) =>
          x.code ===
          String(body.code ?? '')
            .trim()
            .toUpperCase(),
      );
      if (!tn) throw notFound('Tontine');
      if (!tn.members.some((m) => m.userId === me.id)) {
        if (tn.status !== 'forming')
          throw conflict('tontine_started', 'Cette tontine a déjà commencé');
        if (tn.members.length >= tn.maxMembers)
          throw conflict('tontine_full', 'Cette tontine est complète');
        tn.members.push({ userId: me.id, position: null, joinedAt: this.iso() });
        if (tn.ownerId !== me.id)
          this.notify(
            tn.ownerId,
            'tontine_joined',
            'Nouveau membre',
            `${userName(me.id, 'Un membre')} a rejoint la tontine « ${tn.name} ».`,
            `/tontine/${tn.id}`,
          );
      }
      return tontineView(tn, me.id);
    });
    this.on('GET', '/v1/tontines/{id}', ({ user, params }): Ok<'/v1/tontines/{id}', 'get'> => {
      const me = user();
      return tontineView(findTontine(String(params.id), me), me.id);
    });
    this.on(
      'POST',
      '/v1/tontines/{id}/start',
      ({ user, params, body }): Ok<'/v1/tontines/{id}/start', 'post'> => {
        const me = user();
        const tn = findTontine(String(params.id), me);
        if (tn.ownerId !== me.id) throw notFound('Tontine');
        if (tn.status !== 'forming')
          throw conflict('tontine_started', 'Cette tontine a déjà commencé');
        const startDate = String(body.startDate ?? '');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || startDate < congoDate(this.now()))
          throw new DemoError(422, 'in_past', 'Choisissez un premier tour à partir d’aujourd’hui');
        if (tn.members.length < TONTINES.minMembers)
          throw conflict('not_enough_members', 'Il faut au moins deux membres');
        const joined = [...tn.members]
          .sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))
          .map((m) => m.userId);
        const order =
          body.order === 'joined' ? joined : drawOrder(joined, () => this.deps.random());
        order.forEach((userId, position) => {
          tn.members.find((m) => m.userId === userId)!.position = position;
          for (const payer of order)
            if (payer !== userId)
              tn.payments.push({
                round: position,
                payerId: payer,
                reference: null,
                declaredAt: null,
                confirmedAt: null,
                remindedAt: null,
              });
        });
        tn.status = 'active';
        tn.startDate = startDate;
        for (const m of tn.members)
          this.notify(
            m.userId,
            'tontine_started',
            'Tontine lancée',
            `La tontine « ${tn.name} » commence. Votre tour : n° ${m.position! + 1}, le ${roundDueDate(startDate, tn.frequency, m.position!)}.`,
            `/tontine/${tn.id}`,
          );
        return tontineView(tn, me.id);
      },
    );
    this.on(
      'POST',
      '/v1/tontines/{id}/rounds/{round}/declare',
      ({ user, params, body }): Ok<'/v1/tontines/{id}/rounds/{round}/declare', 'post'> => {
        const me = user();
        const tn = findTontine(String(params.id), me);
        const round = Number(params.round);
        const pay = tn.payments.find((p) => p.round === round && p.payerId === me.id);
        if (!pay) throw notFound('Tour');
        pay.declaredAt ??= this.iso();
        const reference = String(body?.reference ?? '').trim();
        if (reference) pay.reference = reference;
        const beneficiary = tn.members.find((m) => m.position === round);
        if (beneficiary)
          this.notify(
            beneficiary.userId,
            'tontine_declared',
            'Part à confirmer',
            `${userName(me.id, 'Un membre')} dit vous avoir payé ${formatXaf(tn.amount)}. Confirmez la réception.`,
            `/tontine/${tn.id}`,
          );
        return tontineView(tn, me.id);
      },
    );
    this.on(
      'POST',
      '/v1/tontines/{id}/rounds/{round}/confirm',
      ({ user, params, body }): Ok<'/v1/tontines/{id}/rounds/{round}/confirm', 'post'> => {
        const me = user();
        const tn = findTontine(String(params.id), me);
        const round = Number(params.round);
        if (tn.members.find((m) => m.userId === me.id)?.position !== round)
          throw new DemoError(403, 'not_beneficiary', 'Seul le bénéficiaire du tour confirme');
        const pay = tn.payments.find((p) => p.round === round && p.payerId === body.payerId);
        if (!pay) throw notFound('Paiement');
        pay.declaredAt ??= this.iso();
        pay.confirmedAt ??= this.iso();
        if (tn.payments.every((p) => p.confirmedAt)) tn.status = 'finished';
        return tontineView(tn, me.id);
      },
    );
    this.on(
      'POST',
      '/v1/tontines/{id}/leave',
      ({ user, params }): Ok<'/v1/tontines/{id}/leave', 'post'> => {
        const me = user();
        const tn = findTontine(String(params.id), me);
        if (tn.ownerId === me.id)
          throw conflict('owner_stays', 'L’organisateur ne quitte pas sa tontine');
        if (tn.status !== 'forming') throw conflict('tontine_started', 'La tontine a commencé');
        tn.members = tn.members.filter((m) => m.userId !== me.id);
        return { ok: true };
      },
    );

    // Billetterie d'événements -------------------------------------------------------
    const EVENTS_CATEGORY = '10000000-0000-4000-8000-000000000016';
    const events = () => (this.state.events ??= []);
    const eventTickets = () => (this.state.eventTickets ??= []);
    type Ev = NonNullable<DemoState['events']>[number];
    const liveTickets = (tierId: string) =>
      eventTickets().filter((x) => {
        const o = this.state.orders.find((y) => y.id === x.orderId);
        return x.tierId === tierId && o && o.status !== 'cancelled' && o.status !== 'refunded';
      });
    const eventView = (e: Ev): S['Event'] => {
      const shop = this.shop(e.sellerId);
      const tiers = e.tiers.map((t) => ({
        id: t.id,
        name: t.name,
        price: t.price,
        left: Math.max(0, t.quota - liveTickets(t.id).length),
      }));
      return {
        id: e.id,
        title: e.title,
        description: e.description,
        category: e.category,
        city: e.city,
        venue: e.venue,
        startsAt: e.startsAt,
        poster: e.poster ? photoUrl(e.poster) : null,
        status: e.status,
        cancelReason: e.cancelReason,
        organizer: {
          id: shop.id,
          name: shop.shopName,
          verified: shop.verificationStatus === 'verified',
        },
        priceFrom: Math.min(...e.tiers.map((t) => t.price)),
        soldOut: tiers.every((t) => t.left === 0),
        tiers,
      };
    };
    const sellerEventView = (e: Ev): S['SellerEvent'] => ({
      ...eventView(e),
      sold: e.tiers.reduce((n, t) => n + liveTickets(t.id).length, 0),
      checkedIn: eventTickets().filter((x) => x.eventId === e.id && x.checkedInAt).length,
      capacity: e.tiers.reduce((n, t) => n + t.quota, 0),
    });
    const organizer = (user: DUser) => {
      const shop = this.shopOf(user);
      if (shop.shopType !== 'events')
        throw new DemoError(403, 'not_an_organizer', 'Réservé aux organisateurs d’événements');
      return shop;
    };
    const ownEvent = (user: DUser, id: string) => {
      const shop = organizer(user);
      const e = events().find((x) => x.id === id && x.sellerId === shop.id);
      if (!e) throw notFound('Événement');
      return e;
    };
    const cancelEventOrder = (o: DOrder, reason: string) =>
      this.cancel(o, 'event_cancelled', `event_cancelled: ${reason}`, true);

    this.on('GET', '/v1/events', ({ query }): Ok<'/v1/events', 'get'> => {
      const city = query.get('city');
      const category = query.get('category');
      const now = this.now().getTime();
      return {
        items: events()
          .filter(
            (e) =>
              e.status === 'scheduled' &&
              Date.parse(e.startsAt) > now &&
              (!city || e.city === city) &&
              (!category || e.category === category),
          )
          .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
          .map(eventView),
      };
    });
    this.on('GET', '/v1/events/{id}', ({ params }): Ok<'/v1/events/{id}', 'get'> => {
      const e = events().find((x) => x.id === params.id);
      if (!e) throw notFound('Événement');
      return eventView(e);
    });
    this.on(
      'POST',
      '/v1/events/{id}/orders',
      (ctx): Ok<'/v1/events/{id}/orders', 'post', 201> => {
        const me = ctx.user();
        const e = events().find((x) => x.id === ctx.params.id);
        if (!e) throw notFound('Événement');
        if (e.status !== 'scheduled' || Date.parse(e.startsAt) <= this.now().getTime())
          throw conflict('event_unavailable', 'Cet événement n’est plus en vente');
        if (this.shop(e.sellerId).userId === me.id)
          throw conflict('own_event', 'Vous ne pouvez pas acheter vos propres billets');
        const items = (ctx.body.items ?? []) as Array<{ tierId: string; quantity: number }>;
        if (!items.length) throw new DemoError(400, 'validation_error', 'Aucun billet');
        const count = items.reduce((n, i) => n + i.quantity, 0);
        if (count > EVENTS.maxTicketsPerOrder)
          throw new DemoError(
            422,
            'too_many_tickets',
            `${EVENTS.maxTicketsPerOrder} billets par commande au plus`,
          );
        const lines = items.map((i) => {
          const tier = e.tiers.find((t) => t.id === i.tierId);
          if (!tier) throw notFound('Catégorie de billet');
          const left = tier.quota - liveTickets(tier.id).length;
          if (left < i.quantity)
            throw new DemoError(409, 'sold_out', `Plus assez de billets « ${tier.name} »`, {
              tierId: tier.id,
              left: Math.max(0, left),
            });
          return { tier, quantity: i.quantity };
        });
        const total = lines.reduce((n, l) => n + l.tier.price * l.quantity, 0);
        const checkout: DCheckout = {
          id: this.deps.newId(),
          buyerId: me.id,
          orderIds: [],
          expiresAt: this.iso(PAYMENT_TTL_MS),
          paidAt: null,
          createdAt: this.iso(),
        };
        const holder = String(ctx.body.holderName ?? '').trim() || me.fullName || 'Client Zandu';
        const order: DOrder = {
          id: this.deps.newId(),
          publicRef: this.publicRef(),
          checkoutId: checkout.id,
          buyerId: me.id,
          sellerId: e.sellerId,
          status: 'pending_payment',
          items: [],
          deliveryFee: 0,
          courierShare: 0,
          refundedAmount: 0,
          deliveryMode: 'home',
          zoneId: this.shop(e.sellerId).pickupZoneId,
          pickupPointId: null,
          shippingAddress: { recipientName: holder, phone: me.phone, landmark: e.venue },
          handoverCode: '',
          sellerAcceptDeadline: null,
          readyPromisedAt: null,
          disputeWindowEndsAt: null,
          createdAt: this.iso(),
          paidAt: null,
          deliveredAt: null,
          completedAt: null,
          cancelledAt: null,
          cancelReason: null,
          history: [{ status: 'pending_payment', event: 'event_ordered', at: this.iso() }],
          delivery: null,
          dispute: null,
          kind: 'event',
          event: {
            eventId: e.id,
            title: e.title,
            organizer: this.shop(e.sellerId).shopName,
            venue: e.venue,
            city: e.city,
            startsAt: e.startsAt,
            tickets: lines.map((l) => ({ tier: l.tier.name, count: l.quantity })),
          },
          ticketTotal: total,
          ticketCommission: lineCommission(total, commissionRateBps(EVENTS_CATEGORY)),
        };
        const random = (n: number) => Math.floor(this.deps.random() * n);
        for (const l of lines)
          for (let n = 0; n < l.quantity; n++) {
            let code = ticketCode(random);
            while (eventTickets().some((t) => t.eventId === e.id && t.code === code))
              code = ticketCode(random);
            eventTickets().push({
              id: this.deps.newId(),
              orderId: order.id,
              eventId: e.id,
              tierId: l.tier.id,
              holder,
              code,
              checkedInAt: null,
            });
          }
        checkout.orderIds = [order.id];
        this.state.orders.unshift(order);
        this.state.checkouts.unshift(checkout);
        return { checkoutId: checkout.id, orderId: order.id, total };
      },
      201,
    );
    this.on(
      'GET',
      '/v1/events/orders/{id}/tickets',
      ({ params, user }): Ok<'/v1/events/orders/{id}/tickets', 'get'> => {
        const me = user();
        const o = this.state.orders.find(
          (x) => x.id === params.id && x.buyerId === me.id && x.kind === 'event',
        );
        if (!o || ['pending_payment', 'cancelled', 'refunded'].includes(o.status))
          return { items: [] };
        const e = events().find((x) => x.id === o.event!.eventId);
        return {
          items: eventTickets()
            .filter((t) => t.orderId === o.id)
            .map((t) => ({
              id: t.id,
              tier: e?.tiers.find((x) => x.id === t.tierId)?.name ?? '',
              code: t.code,
              qr: ticketQr(t.eventId, t.code),
              checkedInAt: t.checkedInAt,
            })),
        };
      },
    );
    this.on(
      'POST',
      '/v1/events/orders/{id}/cancel',
      ({ params, user }): Ok<'/v1/events/orders/{id}/cancel', 'post'> => {
        const me = user();
        const o = this.state.orders.find(
          (x) => x.id === params.id && x.buyerId === me.id && x.kind === 'event',
        );
        if (!o || !o.event) throw notFound('Commande');
        if (!eventCancellable(new Date(o.event.startsAt), this.now()))
          throw conflict(
            'too_late_to_cancel',
            `Annulation possible jusqu'à ${EVENTS.cancelUntilHours} h avant le début`,
          );
        if (eventTickets().some((t) => t.orderId === o.id && t.checkedInAt))
          throw conflict('already_checked_in', 'Un billet a déjà été contrôlé');
        if (o.status !== 'preparing')
          throw conflict('invalid_transition', 'Billets pas annulables');
        cancelEventOrder(o, 'client');
        return { id: o.id, status: o.status };
      },
    );
    this.on('GET', '/v1/seller/events', ({ user }): Ok<'/v1/seller/events', 'get'> => {
      const shop = organizer(user());
      const since = this.now().getTime() - 7 * 86_400_000;
      return {
        items: events()
          .filter((e) => e.sellerId === shop.id && Date.parse(e.startsAt) > since)
          .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
          .map(sellerEventView),
      };
    });
    this.on(
      'POST',
      '/v1/seller/events',
      (ctx): Ok<'/v1/seller/events', 'post', 201> => {
        const shop = organizer(ctx.user());
        const b = ctx.body as {
          title: string;
          description?: string;
          category: S['EventCategory'];
          city: 'Brazzaville' | 'Pointe-Noire';
          venue: string;
          startsAt: string;
          tiers: Array<{ name: string; price: number; quota: number }>;
        };
        if (Date.parse(b.startsAt) <= this.now().getTime())
          throw new DemoError(422, 'date_in_past', 'Choisissez une date à venir');
        if (!b.tiers?.length) throw new DemoError(400, 'validation_error', 'Aucune catégorie');
        for (const t of b.tiers)
          if (!(t.price >= EVENTS.minPrice && t.price <= EVENTS.maxPrice && t.quota >= 1))
            throw new DemoError(400, 'validation_error', 'Prix ou quota incorrect');
        const e: Ev = {
          id: this.deps.newId(),
          sellerId: shop.id,
          title: String(b.title).trim(),
          description: String(b.description ?? '').trim(),
          category: b.category,
          city: b.city,
          venue: String(b.venue).trim(),
          startsAt: new Date(b.startsAt).toISOString(),
          poster: null,
          status: 'scheduled',
          cancelReason: null,
          tiers: b.tiers.map((t) => ({
            id: this.deps.newId(),
            name: t.name.trim(),
            price: t.price,
            quota: t.quota,
          })),
        };
        events().push(e);
        return sellerEventView(e);
      },
      201,
    );
    this.on(
      'GET',
      '/v1/seller/events/{id}',
      ({ params, user }): Ok<'/v1/seller/events/{id}', 'get'> =>
        sellerEventView(ownEvent(user(), params.id!)),
    );
    this.on(
      'POST',
      '/v1/seller/events/{id}/check-in',
      (ctx): Ok<'/v1/seller/events/{id}/check-in', 'post'> => {
        const e = ownEvent(ctx.user(), ctx.params.id!);
        if (e.status === 'cancelled') throw conflict('event_cancelled', 'Événement annulé');
        if (!checkInOpen(new Date(e.startsAt), this.now()))
          throw conflict('check_in_closed', 'Contrôle ouvert 6 h avant le début');
        const code = codeFromQr(String(ctx.body.code ?? ''), e.id);
        if (!code)
          throw new DemoError(404, 'ticket_not_found', 'Ce billet n’est pas pour cet événement');
        const t = eventTickets().find((x) => {
          if (x.eventId !== e.id || x.code !== code) return false;
          const o = this.state.orders.find((y) => y.id === x.orderId);
          return !!o && ['preparing', 'delivered', 'completed'].includes(o.status);
        });
        if (!t) throw new DemoError(404, 'ticket_not_found', 'Billet inconnu ou non payé');
        if (t.checkedInAt)
          throw new DemoError(409, 'already_checked_in', 'Billet déjà contrôlé', {
            checkedInAt: t.checkedInAt,
          });
        t.checkedInAt = this.iso();
        return {
          code,
          tier: e.tiers.find((x) => x.id === t.tierId)?.name ?? '',
          holder: t.holder,
          valid: true,
        };
      },
    );
    this.on(
      'POST',
      '/v1/seller/events/{id}/cancel',
      (ctx): Ok<'/v1/seller/events/{id}/cancel', 'post'> => {
        const e = ownEvent(ctx.user(), ctx.params.id!);
        if (e.status !== 'scheduled')
          throw conflict('event_not_cancellable', 'Événement déjà passé ou annulé');
        const reason = String(ctx.body.reason ?? '').trim();
        e.status = 'cancelled';
        e.cancelReason = reason;
        const orders = this.state.orders.filter(
          (o) => o.kind === 'event' && o.event?.eventId === e.id && o.status === 'preparing',
        );
        for (const o of orders) cancelEventOrder(o, `événement annulé : ${reason}`);
        return { id: e.id, status: 'cancelled', refundedOrders: orders.length };
      },
    );

    // Gaz et eau : abonnements de recharge ---------------------------------------------
    const GAS_WATER = '10000000-0000-4000-8000-000000000012';
    const refills = () => (this.state.refillSubscriptions ??= []);
    const refillView = (r: NonNullable<DemoState['refillSubscriptions']>[number]) => {
      const p = this.state.products.find((x) => x.id === r.productId)!;
      const shop = this.state.shops.find((s) => s.id === p.sellerId)!;
      return {
        id: r.id,
        productId: p.id,
        title: p.title,
        shopName: shop.shopName,
        unitPrice: p.price,
        coverImage: p.photos[0] ? photoUrl(p.photos[0].url) : null,
        options: r.options,
        quantity: r.quantity,
        everyDays: r.everyDays as 7 | 14 | 21 | 30,
        landmark: r.delivery.landmark,
        nextAt: r.nextAt,
        lastOrderAt: r.lastOrderAt,
        due: r.active && Date.parse(r.nextAt) <= this.now().getTime(),
        active: r.active,
      };
    };
    this.on(
      'GET',
      '/v1/refills/subscriptions',
      ({ user }): Ok<'/v1/refills/subscriptions', 'get'> => {
        const me = user().id;
        return {
          items: refills()
            .filter((r) => r.buyerId === me && r.active)
            .sort((a, b) => a.nextAt.localeCompare(b.nextAt))
            .map(refillView),
        };
      },
    );
    this.on(
      'POST',
      '/v1/refills/subscriptions',
      ({ user, body }): Ok<'/v1/refills/subscriptions', 'post', 201> => {
        const me = user();
        const b = body as {
          productId: string;
          options?: string[];
          quantity: number;
          everyDays: number;
          firstAt: string;
          delivery: NonNullable<DemoState['refillSubscriptions']>[number]['delivery'];
        };
        const now = this.now();
        if (!(REFILL.everyDays as readonly number[]).includes(b.everyDays))
          throw new DemoError(400, 'validation_error', 'Fréquence : 7, 14, 21 ou 30 jours');
        if (!(b.quantity >= 1 && b.quantity <= REFILL.maxQuantity))
          throw new DemoError(400, 'validation_error', `Quantité : 1 à ${REFILL.maxQuantity}`);
        if (!validFirstRefill(new Date(b.firstAt), now))
          throw new DemoError(
            422,
            'refill_first_date',
            `Première recharge dans les ${REFILL.firstWithinDays} jours`,
          );
        const p = this.state.products.find((x) => x.id === b.productId && x.status === 'published');
        const cat = p && CATEGORIES.find((c) => c.id === p.categoryId);
        if (!p || !cat || (cat.id !== GAS_WATER && cat.parentId !== GAS_WATER))
          throw new DemoError(
            422,
            'not_a_refill',
            'Abonnement possible pour le gaz et l’eau seulement',
          );
        dishChoices(p, b.options);
        if (refills().filter((r) => r.buyerId === me.id && r.active).length >= 5)
          throw new DemoError(422, 'refill_limit', 'Cinq abonnements au plus');
        const sub = {
          id: this.deps.newId(),
          buyerId: me.id,
          productId: p.id,
          options: b.options ?? [],
          quantity: b.quantity,
          everyDays: b.everyDays,
          delivery: b.delivery,
          nextAt: new Date(b.firstAt).toISOString(),
          remindedAt: null,
          lastOrderAt: null,
          active: true,
        };
        refills().push(sub);
        return refillView(sub);
      },
      201,
    );
    this.on(
      'DELETE',
      '/v1/refills/subscriptions/{id}',
      ({ user, params }): Ok<'/v1/refills/subscriptions/{id}', 'delete'> => {
        const r = refills().find((x) => x.id === params.id && x.buyerId === user().id && x.active);
        if (!r) throw new DemoError(404, 'not_found', 'Abonnement introuvable');
        r.active = false;
        return { id: r.id, active: false };
      },
    );
    this.on(
      'POST',
      '/v1/refills/subscriptions/{id}/order',
      (ctx): Ok<'/v1/refills/subscriptions/{id}/order', 'post', 201> => {
        const r = refills().find(
          (x) => x.id === ctx.params.id && x.buyerId === ctx.user().id && x.active,
        );
        if (!r) throw new DemoError(404, 'not_found', 'Abonnement introuvable');
        const route = this.routes.find(
          (x) => x.method === 'POST' && x.pattern.test('/v1/checkouts'),
        )!;
        const checkout = route.run({
          ...ctx,
          params: {},
          body: {
            items: [
              {
                productId: r.productId,
                quantity: r.quantity,
                ...(r.options.length ? { options: r.options } : {}),
              },
            ],
            delivery: { mode: 'home', ...r.delivery },
          },
        }) as Ok<'/v1/checkouts', 'post', 201>;
        const now = this.now();
        r.nextAt = nextRefillAt(now, r.everyDays).toISOString();
        r.lastOrderAt = now.toISOString();
        return checkout;
      },
      201,
    );

    // Pharmacies de garde ---------------------------------------------------------
    const duties = () => (this.state.pharmacyDuties ??= []);
    type Duty = NonNullable<DemoState['pharmacyDuties']>[number];
    const dutyView = (d: Duty): S['PharmacyDuty'] => ({
      id: d.id,
      startsAt: d.startsAt,
      endsAt: d.endsAt,
      note: d.note,
    });
    const period = (d: Duty) => ({ startsAt: new Date(d.startsAt), endsAt: new Date(d.endsAt) });
    const pharmacyOf = (user: DUser) => {
      const shop = this.shopOf(user);
      if (shop.shopType !== 'pharmacy')
        throw new DemoError(403, 'not_a_pharmacy', 'Réservé aux pharmacies');
      return shop;
    };
    this.on('GET', '/v1/pharmacies', ({ query }): Ok<'/v1/pharmacies', 'get'> => {
      this.ensurePharmacyRotation();
      const city = query.get('city');
      const now = this.now();
      const items = this.state.shops
        .filter(
          (s) =>
            s.shopType === 'pharmacy' &&
            s.isOpen &&
            s.verificationStatus !== 'suspended' &&
            (!city || s.city === city),
        )
        .map((s): S['PharmacyCard'] => {
          const mine = duties()
            .filter((d) => d.sellerId === s.id)
            .map((d) => ({ ...d, ...period(d) }));
          const current = currentDuty(mine, now);
          const next = nextDuty(mine, now);
          const rating = this.shopRating(s.id);
          const products = this.state.products.filter(
            (p) => p.sellerId === s.id && p.status === 'published' && p.stock > 0,
          );
          return {
            id: s.id,
            shopName: s.shopName,
            slug: s.slug,
            city: s.city,
            zone: this.zone(s.pickupZoneId).name,
            verified: s.verificationStatus === 'verified',
            ratingAvg: rating.avg,
            ratingCount: rating.count,
            openingHours: s.openingHours ?? null,
            onDuty: !!current,
            dutyEndsAt: current ? current.endsAt.toISOString() : null,
            nextDutyAt: next ? next.startsAt.toISOString() : null,
            openNow: !!current || isOpenAt(s.weeklyHours ?? null, now),
            productCount: products.length,
            coverImage: products[0]?.photos[0] ? photoUrl(products[0].photos[0].url) : null,
          };
        })
        .sort(
          (a, b) =>
            Number(b.onDuty) - Number(a.onDuty) ||
            Number(b.openNow) - Number(a.openNow) ||
            a.shopName.localeCompare(b.shopName, 'fr'),
        );
      return { items };
    });
    this.on(
      'GET',
      '/v1/seller/pharmacy/duties',
      ({ user }): Ok<'/v1/seller/pharmacy/duties', 'get'> => {
        const shop = pharmacyOf(user());
        this.ensurePharmacyRotation();
        const now = this.now().getTime();
        return {
          items: duties()
            .filter((d) => d.sellerId === shop.id && Date.parse(d.endsAt) > now)
            .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
            .map(dutyView),
        };
      },
    );
    this.on(
      'POST',
      '/v1/seller/pharmacy/duties',
      ({ user, body }): Ok<'/v1/seller/pharmacy/duties', 'post', 201> => {
        const shop = pharmacyOf(user());
        const startsAt = new Date(String(body.startsAt));
        const endsAt = new Date(String(body.endsAt));
        const now = this.now();
        const existing = duties()
          .filter((d) => d.sellerId === shop.id && Date.parse(d.endsAt) > now.getTime())
          .map(period);
        const verdict = checkDuty({ startsAt, endsAt }, existing, now);
        if (verdict !== 'ok') throw new DemoError(422, `duty_${verdict}`, DUTY_ERRORS[verdict]!);
        const d: Duty = {
          id: this.deps.newId(),
          sellerId: shop.id,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          note: (body.note as string) || null,
        };
        duties().push(d);
        return dutyView(d);
      },
      201,
    );
    this.on('DELETE', '/v1/seller/pharmacy/duties/{id}', ({ user, params }) => {
      const shop = pharmacyOf(user());
      const i = duties().findIndex((d) => d.id === params.id && d.sellerId === shop.id);
      if (i < 0) throw notFound('Garde');
      duties().splice(i, 1);
      return undefined;
    });

    // Petites assurances ----------------------------------------------------------
    const policies = () => (this.state.insurancePolicies ??= []);
    type Po = NonNullable<DemoState['insurancePolicies']>[number];
    const planOf = (id: string) => {
      const p = INSURANCE_PLANS.find((x) => x.id === id);
      if (!p) throw notFound('Formule');
      return p;
    };
    const policyView = (p: Po): S['InsurancePolicy'] => ({
      id: p.id,
      plan: { ...planOf(p.planId) },
      insuredName: p.insuredName,
      insuredPhone: p.insuredPhone,
      detail: p.detail,
      certificateNumber: p.certificateNo,
      coveredFrom: p.coveredFrom,
      paidUntil: p.paidUntil,
      state: policyState(p.paidUntil, !!p.cancelledAt, this.now()),
      insurer: INSURANCE.insurer,
      claims: p.claims,
      createdAt: p.createdAt,
    });
    const ownPolicy = (userId: string, id: string) => {
      const p = policies().find((x) => x.id === id && x.userId === userId);
      if (!p) throw notFound('Contrat');
      return p;
    };
    const insuranceError = <T>(run: () => T): T => {
      try {
        return run();
      } catch (error) {
        const e = error as { code?: string; message: string };
        if (e.code) throw new DemoError(422, e.code, e.message);
        throw error;
      }
    };
    const premium = (me: DUser, p: Po, months: number) => {
      const plan = planOf(p.planId);
      const { total, margin } = insuranceError(() => insurancePrice(plan, months));
      return {
        policyId: p.id,
        ...this.serviceOrder(
          me,
          {
            type: 'insurance',
            label: `Assurance ${plan.name} · ${months} mois`,
            operator: null,
            phone: null,
            reference: p.certificateNo,
            customerName: p.insuredName,
            amount: total,
            providerRef: null,
            token: null,
            failure: null,
          },
          total,
          margin,
          { policyId: p.id, months },
        ),
      };
    };
    this.on('GET', '/v1/insurance/plans', (): Ok<'/v1/insurance/plans', 'get'> => ({
      insurer: INSURANCE.insurer,
      months: [...INSURANCE.months],
      graceDays: INSURANCE.graceDays,
      items: INSURANCE_PLANS.map((p) => ({ ...p })),
    }));
    this.on('GET', '/v1/insurance/policies', ({ user }): Ok<'/v1/insurance/policies', 'get'> => {
      const me = user();
      return {
        items: policies()
          .filter((p) => p.userId === me.id)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map(policyView),
      };
    });
    this.on(
      'POST',
      '/v1/insurance/policies',
      ({ user, body: raw }): Ok<'/v1/insurance/policies', 'post', 201> => {
        const body = raw as {
          planId: string;
          insuredName: string;
          insuredPhone: string;
          detail?: string;
          months: number;
        };
        const me = user();
        const plan = planOf(String(body.planId));
        if (plan.detailLabel && !body.detail?.trim())
          throw new DemoError(422, 'detail_required', `Indiquez : ${plan.detailLabel}`);
        if (!(INSURANCE.months as readonly number[]).includes(Number(body.months)))
          throw new DemoError(400, 'validation_error', 'Payez 1, 3, 6 ou 12 mois');
        if (String(body.insuredName ?? '').trim().length < 2)
          throw new DemoError(400, 'validation_error', 'Nom de l’assuré');
        const p: Po = {
          id: this.deps.newId(),
          userId: me.id,
          planId: plan.id,
          insuredName: body.insuredName.trim(),
          insuredPhone: parseCongoMobile(String(body.insuredPhone)).e164,
          detail: body.detail?.trim() || null,
          certificateNo: null,
          coveredFrom: null,
          paidUntil: null,
          cancelledAt: null,
          remindedFor: null,
          createdAt: this.iso(),
          claims: [],
        };
        policies().push(p);
        return premium(me, p, Number(body.months));
      },
      201,
    );
    this.on(
      'POST',
      '/v1/insurance/policies/{id}/premiums',
      ({ user, params, body }): Ok<'/v1/insurance/policies/{id}/premiums', 'post', 201> => {
        const me = user();
        const p = ownPolicy(me.id, params.id!);
        const state = policyState(p.paidUntil, !!p.cancelledAt, this.now());
        if (state === 'cancelled' || state === 'lapsed')
          throw conflict('policy_closed', 'Contrat résilié ou expiré : souscrivez à nouveau');
        return premium(me, p, Number((body as { months: number }).months));
      },
      201,
    );
    this.on(
      'POST',
      '/v1/insurance/policies/{id}/cancel',
      ({ user, params }): Ok<'/v1/insurance/policies/{id}/cancel', 'post'> => {
        const p = ownPolicy(user().id, params.id!);
        if (p.cancelledAt) throw conflict('policy_closed', 'Contrat déjà résilié');
        p.cancelledAt = this.iso();
        return policyView(p);
      },
    );
    this.on(
      'POST',
      '/v1/insurance/policies/{id}/claims',
      ({ user, params, body: raw }): Ok<'/v1/insurance/policies/{id}/claims', 'post', 201> => {
        const body = raw as {
          occurredOn: string;
          description: string;
          amount: number;
          photoUploadIds?: string[];
        };
        const p = ownPolicy(user().id, params.id!);
        const plan = planOf(p.planId);
        if (p.cancelledAt || !p.coveredFrom)
          throw conflict('not_covered', 'Ce contrat ne couvre rien pour le moment');
        if (String(body.description ?? '').trim().length < 10)
          throw new DemoError(400, 'validation_error', 'Décrivez ce qui s’est passé');
        insuranceError(() =>
          checkClaim(plan, p.coveredFrom!, p.paidUntil, String(body.occurredOn), this.now()),
        );
        if (Number(body.amount) > plan.ceiling)
          throw new DemoError(422, 'over_ceiling', `Plafond de la formule : ${plan.ceiling} FCFA`);
        const claim: S['InsuranceClaim'] = {
          id: this.deps.newId(),
          occurredOn: String(body.occurredOn),
          description: body.description.trim(),
          amount: Number(body.amount),
          status: 'submitted',
          photos: (body.photoUploadIds ?? [])
            .slice(0, INSURANCE.maxClaimPhotos)
            .map((id) => this.state.uploads[id])
            .filter((u): u is string => !!u),
          approvedAmount: null,
          decisionNote: null,
          decidedAt: null,
          paidAt: null,
          payoutReference: null,
          createdAt: this.iso(),
        };
        p.claims.unshift(claim);
        return claim;
      },
      201,
    );

    // Démarches administratives ---------------------------------------------------
    const procedures = () => (this.state.procedures ??= []);
    type Pr = NonNullable<DemoState['procedures']>[number];
    const guideOf = (id: string) => {
      const g = PROCEDURES.find((x) => x.id === id);
      if (!g) throw notFound('Démarche');
      return g;
    };
    const procedureView = (d: Pr): S['MyProcedure'] => {
      const g = guideOf(d.procedureId);
      return {
        id: d.id,
        procedure: { id: g.id, title: g.title, office: g.office, pieces: [...g.pieces] },
        piecesDone: d.piecesDone,
        ready: d.piecesDone.length === g.pieces.length,
        appointmentAt: d.appointmentAt,
        place: d.place,
        notes: d.notes,
        status: d.status,
        createdAt: d.createdAt,
      };
    };
    const ownProcedure = (userId: string, id: string) => {
      const d = procedures().find((x) => x.id === id && x.userId === userId);
      if (!d) throw notFound('Dossier');
      return d;
    };
    this.on('GET', '/v1/procedures', ({ query }): Ok<'/v1/procedures', 'get'> => {
      const category = query.get('category');
      return {
        items: PROCEDURES.filter((p) => !category || p.category === category).map((p) => ({
          ...p,
          pieces: [...p.pieces],
        })),
      };
    });
    this.on('GET', '/v1/procedures/{id}', ({ params }): Ok<'/v1/procedures/{id}', 'get'> => {
      const g = guideOf(params.id!);
      return { ...g, pieces: [...g.pieces] };
    });
    this.on('GET', '/v1/me/procedures', ({ user }): Ok<'/v1/me/procedures', 'get'> => {
      const me = user();
      const key = (d: Pr) => `${d.status}|${d.appointmentAt ?? '9'}|${d.createdAt}`;
      return {
        items: procedures()
          .filter((d) => d.userId === me.id)
          .sort((a, b) => key(a).localeCompare(key(b)))
          .map(procedureView),
      };
    });
    this.on(
      'POST',
      '/v1/me/procedures',
      ({ user, body }): Ok<'/v1/me/procedures', 'post', 201> => {
        const me = user();
        guideOf(String(body.procedureId));
        if (
          procedures().filter((d) => d.userId === me.id && d.status === 'open').length >=
          PROCEDURE_LIMITS.maxOpen
        )
          throw conflict('too_many_procedures', 'Trop de dossiers en cours');
        const d: Pr = {
          id: this.deps.newId(),
          userId: me.id,
          procedureId: String(body.procedureId),
          piecesDone: [],
          appointmentAt: null,
          place: '',
          notes: '',
          status: 'open',
          remindedAt: null,
          createdAt: this.iso(),
        };
        procedures().push(d);
        return procedureView(d);
      },
      201,
    );
    this.on(
      'PATCH',
      '/v1/me/procedures/{id}',
      ({ user, params, body: raw }): Ok<'/v1/me/procedures/{id}', 'patch'> => {
        const body = raw as {
          piecesDone?: string[];
          appointmentAt?: string | null;
          place?: string;
          notes?: string;
          status?: 'open' | 'done';
        };
        const d = ownProcedure(user().id, params.id!);
        const g = guideOf(d.procedureId);
        if (body.piecesDone) {
          try {
            d.piecesDone = normalizePieces(g, body.piecesDone);
          } catch (error) {
            const e = error as { code: string; message: string };
            throw new DemoError(400, e.code, e.message);
          }
        }
        if (body.appointmentAt !== undefined) {
          if (body.appointmentAt && Date.parse(body.appointmentAt) <= this.now().getTime())
            throw new DemoError(422, 'date_in_past', 'Choisissez une date à venir');
          d.appointmentAt = body.appointmentAt ? new Date(body.appointmentAt).toISOString() : null;
          d.remindedAt = null;
        }
        if (body.place !== undefined) d.place = body.place.trim();
        if (body.notes !== undefined) d.notes = body.notes.trim();
        if (body.status) d.status = body.status;
        return procedureView(d);
      },
    );
    this.on('DELETE', '/v1/me/procedures/{id}', ({ user, params }) => {
      const d = ownProcedure(user().id, params.id!);
      procedures().splice(procedures().indexOf(d), 1);
      return undefined;
    });

    // Billets de bus ---------------------------------------------------------------
    const busTrips = () => (this.state.busTrips ??= []);
    const busTickets = () => (this.state.busTickets ??= []);
    type Trip = NonNullable<DemoState['busTrips']>[number];
    const live = (t: Trip) =>
      busTickets().filter((x) => {
        const o = this.state.orders.find((y) => y.id === x.orderId);
        return x.tripId === t.id && o && o.status !== 'cancelled' && o.status !== 'refunded';
      });
    const tripView = (t: Trip): S['BusTrip'] => {
      const shop = this.shop(t.sellerId);
      const rating = this.shopRating(shop.id);
      return {
        id: t.id,
        company: {
          id: shop.id,
          name: shop.shopName,
          verified: shop.verificationStatus === 'verified',
          ratingAvg: rating.avg,
          ratingCount: rating.count,
        },
        fromCity: t.fromCity,
        toCity: t.toCity,
        departsAt: t.departsAt,
        arrivesAt: new Date(Date.parse(t.departsAt) + t.durationMinutes * 60_000).toISOString(),
        durationMinutes: t.durationMinutes,
        fare: t.fare,
        seats: t.seats,
        seatsLeft: Math.max(0, t.seats - live(t).length),
        busLabel: t.busLabel,
        departurePoint: t.departurePoint,
        status: t.status,
        mode: t.mode ?? 'bus',
        travelClass: t.travelClass ?? null,
      };
    };
    const companyView = (t: Trip): S['CompanyTrip'] => ({
      ...tripView(t),
      sold: live(t).length,
      boarded: busTickets().filter((x) => x.tripId === t.id && x.boardedAt).length,
    });
    /** Horaires réguliers : les départs d'un jour sont créés la première fois qu'on les cherche. */
    const materialize = (date: string) => {
      for (const s of this.state.busSchedules ?? []) {
        const departsAt = new Date(`${date}T${s.time}:00+01:00`).toISOString();
        const exists = busTrips().some(
          (t) =>
            t.sellerId === s.sellerId &&
            t.fromCity === s.fromCity &&
            t.toCity === s.toCity &&
            t.travelClass === s.travelClass &&
            t.departsAt === departsAt,
        );
        if (exists) continue;
        busTrips().push({
          id: this.deps.newId(),
          sellerId: s.sellerId,
          fromCity: s.fromCity,
          toCity: s.toCity,
          departsAt,
          durationMinutes: s.durationMinutes,
          fare: s.fare,
          seats: s.seats,
          busLabel: s.busLabel,
          departurePoint: s.departurePoint,
          mode: s.mode ?? 'bus',
          ...(s.travelClass ? { travelClass: s.travelClass } : {}),
          status: Date.parse(departsAt) < this.now().getTime() ? 'departed' : 'scheduled',
          cancelReason: null,
        });
      }
    };
    const company = (user: DUser) => {
      const shop = this.shopOf(user);
      if (shop.shopType !== 'bus' && shop.shopType !== 'carpool' && shop.shopType !== 'train')
        throw new DemoError(
          403,
          'not_a_bus_company',
          'Réservé aux compagnies de transport et aux conducteurs',
        );
      return shop;
    };
    const ownTrip = (ctx: Ctx) => {
      const shop = company(ctx.user());
      const t = busTrips().find((x) => x.id === ctx.params.id && x.sellerId === shop.id);
      if (!t) throw notFound('Départ');
      return t;
    };

    this.on('GET', '/v1/bus/cities', (): Ok<'/v1/bus/cities', 'get'> => ({
      items: [...BUS.cities],
    }));
    this.on('GET', '/v1/bus/trips', ({ query }): Ok<'/v1/bus/trips', 'get'> => {
      const from = query.get('from');
      const to = query.get('to');
      const date = query.get('date') ?? '';
      const mode = query.get('mode') ?? 'bus';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
        throw new DemoError(400, 'validation_failed', 'Date invalide');
      materialize(date);
      const start = Date.parse(`${date}T00:00:00+01:00`);
      const now = this.now().getTime();
      return {
        items: busTrips()
          .filter((t) => {
            const at = Date.parse(t.departsAt);
            return (
              t.fromCity === from &&
              t.toCity === to &&
              (t.mode ?? 'bus') === mode &&
              t.status === 'scheduled' &&
              at >= Math.max(start, now) &&
              at < start + 86_400_000 &&
              this.shop(t.sellerId).isOpen
            );
          })
          .sort((a, b) => a.departsAt.localeCompare(b.departsAt))
          .map(tripView),
      };
    });
    this.on('GET', '/v1/bus/trips/{id}', ({ params }): Ok<'/v1/bus/trips/{id}', 'get'> => {
      const t = busTrips().find((x) => x.id === params.id);
      if (!t) throw notFound('Départ');
      return tripView(t);
    });
    this.on(
      'POST',
      '/v1/bus/bookings',
      ({ user, body }): Ok<'/v1/bus/bookings', 'post', 201> => {
        const me = user();
        const t = busTrips().find((x) => x.id === body.tripId);
        if (!t) throw notFound('Départ');
        if (t.status !== 'scheduled' || Date.parse(t.departsAt) <= this.now().getTime())
          throw conflict('trip_unavailable', 'Ce départ n’est plus en vente');
        if (this.shop(t.sellerId).userId === me.id)
          throw conflict('own_trip', 'Vous ne pouvez pas acheter vos propres billets');
        const raw = (body.passengers as Array<{ name: string; phone: string }>) ?? [];
        if (!raw.length || raw.length > BUS.maxSeatsPerBooking)
          throw new DemoError(400, 'validation_failed', `1 à ${BUS.maxSeatsPerBooking} passagers`);
        const passengers = raw.map((p) => {
          if (String(p.name ?? '').trim().length < 2)
            throw new DemoError(400, 'validation_failed', 'Nom du passager trop court');
          try {
            return { name: p.name.trim(), phone: parseCongoMobile(p.phone).e164 };
          } catch {
            throw new DemoError(400, 'validation_failed', `Numéro invalide : ${p.phone}`);
          }
        });
        const seats = freeSeats(
          t.seats,
          live(t).map((x) => x.seat),
          passengers.length,
        );
        if (seats.length < passengers.length)
          throw new DemoError(409, 'not_enough_seats', 'Plus assez de places', {
            seatsLeft: seats.length,
          });
        const total = t.fare * passengers.length;
        const shop = this.shop(t.sellerId);
        const checkout: DCheckout = {
          id: this.deps.newId(),
          buyerId: me.id,
          orderIds: [],
          expiresAt: this.iso(PAYMENT_TTL_MS),
          paidAt: null,
          createdAt: this.iso(),
        };
        const order: DOrder = {
          id: this.deps.newId(),
          publicRef: this.publicRef(),
          checkoutId: checkout.id,
          buyerId: me.id,
          sellerId: shop.id,
          status: 'pending_payment',
          items: [],
          deliveryFee: 0,
          courierShare: 0,
          refundedAmount: 0,
          deliveryMode: 'home',
          zoneId: shop.pickupZoneId,
          pickupPointId: null,
          shippingAddress: {
            recipientName: passengers[0]!.name,
            phone: passengers[0]!.phone,
            landmark: t.departurePoint,
          },
          handoverCode: '',
          sellerAcceptDeadline: null,
          readyPromisedAt: null,
          disputeWindowEndsAt: null,
          createdAt: this.iso(),
          paidAt: null,
          deliveredAt: null,
          completedAt: null,
          cancelledAt: null,
          cancelReason: null,
          history: [{ status: 'pending_payment', event: 'ticket_booked', at: this.iso() }],
          delivery: null,
          dispute: null,
          kind: 'ticket',
          ticket: {
            tripId: t.id,
            company: shop.shopName,
            fromCity: t.fromCity,
            toCity: t.toCity,
            departsAt: t.departsAt,
            durationMinutes: t.durationMinutes,
            departurePoint: t.departurePoint,
            busLabel: t.busLabel,
            travelClass: t.travelClass ?? null,
          },
          ticketTotal: total,
          ticketCommission: lineCommission(total, commissionRateBps(TRANSPORT_CATEGORY)),
        };
        const random = (n: number) => Math.floor(this.deps.random() * n);
        passengers.forEach((p, i) =>
          busTickets().push({
            id: this.deps.newId(),
            orderId: order.id,
            tripId: t.id,
            seat: seats[i]!,
            name: p.name,
            phone: p.phone,
            code: ticketCode(random),
            boardedAt: null,
          }),
        );
        checkout.orderIds = [order.id];
        this.state.orders.unshift(order);
        this.state.checkouts.unshift(checkout);
        return { checkoutId: checkout.id, orderId: order.id, total, seats };
      },
      201,
    );
    this.on(
      'GET',
      '/v1/bus/orders/{id}/tickets',
      ({ user, params }): Ok<'/v1/bus/orders/{id}/tickets', 'get'> => {
        const me = user();
        const o = this.state.orders.find(
          (x) => x.id === params.id && x.buyerId === me.id && x.kind === 'ticket',
        );
        if (!o || !o.paidAt || o.status === 'cancelled' || o.status === 'refunded')
          return { items: [] };
        return {
          items: busTickets()
            .filter((x) => x.orderId === o.id)
            .sort((a, b) => a.seat - b.seat)
            .map((x) => {
              const tc = busTrips().find((y) => y.id === x.tripId)?.travelClass;
              return {
                seat: x.seat,
                ...(tc ? trainSeat(x.seat, tc) : { coach: null, place: null }),
                name: x.name,
                code: x.code,
                boardedAt: x.boardedAt,
              };
            }),
        };
      },
    );
    this.on(
      'POST',
      '/v1/bus/orders/{id}/cancel',
      ({ user, params }): Ok<'/v1/bus/orders/{id}/cancel', 'post'> => {
        const me = user();
        const o = this.state.orders.find(
          (x) => x.id === params.id && x.buyerId === me.id && x.kind === 'ticket',
        );
        if (!o) throw notFound('Commande');
        if (o.status !== 'preparing')
          throw conflict('invalid_transition', 'Billets non annulables');
        if (
          Date.parse(o.ticket!.departsAt) - this.now().getTime() <
          BUS.cancelUntilHours * 3_600_000
        )
          throw conflict(
            'too_late_to_cancel',
            `Annulation possible jusqu'à ${BUS.cancelUntilHours} h avant le départ`,
          );
        this.cancel(o, 'ticket_cancelled', 'Annulés par le voyageur', true);
        return { id: o.id, status: o.status };
      },
    );
    this.on('GET', '/v1/seller/bus/trips', ({ user }): Ok<'/v1/seller/bus/trips', 'get'> => {
      const shop = company(user());
      const today = new Date(this.now().getTime() + 3_600_000).toISOString().slice(0, 10);
      for (let d = 0; d < 3; d++)
        materialize(
          new Date(Date.parse(`${today}T12:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10),
        );
      const since = this.now().getTime() - 2 * 86_400_000;
      return {
        items: busTrips()
          .filter((t) => t.sellerId === shop.id && Date.parse(t.departsAt) > since)
          .sort((a, b) => a.departsAt.localeCompare(b.departsAt))
          .map(companyView),
      };
    });
    this.on(
      'POST',
      '/v1/seller/bus/trips',
      ({ user, body }): Ok<'/v1/seller/bus/trips', 'post', 201> => {
        const shop = company(user());
        const b = body as S['BusTrip'] & { departsAt: string };
        if (b.fromCity === b.toCity)
          throw new DemoError(400, 'validation_failed', 'Villes identiques');
        const mode =
          shop.shopType === 'carpool' ? 'carpool' : shop.shopType === 'train' ? 'train' : 'bus';
        const stations: readonly string[] = TRAIN.stations;
        if (mode === 'train') {
          if (b.travelClass !== 'first' && b.travelClass !== 'second')
            throw new DemoError(422, 'travel_class_required', 'Choisissez la classe du départ');
          if (!stations.includes(b.fromCity) || !stations.includes(b.toCity))
            throw new DemoError(
              422,
              'not_on_line',
              'Gare hors de la ligne Pointe-Noire – Brazzaville',
            );
        }
        const limits = tripLimits(mode);
        if (Number(b.seats) < limits.minSeats || Number(b.seats) > limits.maxSeats)
          throw new DemoError(
            422,
            'bad_seats',
            `Entre ${limits.minSeats} et ${limits.maxSeats} places`,
          );
        if (Number(b.fare) < limits.minFare || Number(b.fare) > limits.maxFare)
          throw new DemoError(
            422,
            'bad_fare',
            `Prix entre ${limits.minFare} et ${limits.maxFare} FCFA`,
          );
        if (mode === 'carpool' && shop.verificationStatus !== 'verified')
          throw new DemoError(
            403,
            'driver_not_verified',
            'Faites vérifier votre pièce d’identité et votre permis avant de publier un trajet',
          );
        if (Date.parse(b.departsAt) <= this.now().getTime())
          throw new DemoError(422, 'date_in_past', 'Choisissez une heure à venir');
        const t: Trip = {
          mode,
          ...(mode === 'train' && b.travelClass ? { travelClass: b.travelClass } : {}),
          id: this.deps.newId(),
          sellerId: shop.id,
          fromCity: String(b.fromCity),
          toCity: String(b.toCity),
          departsAt: new Date(b.departsAt).toISOString(),
          durationMinutes: Number(b.durationMinutes),
          fare: Number(b.fare),
          seats: Number(b.seats),
          busLabel: b.busLabel || null,
          departurePoint: String(b.departurePoint),
          status: 'scheduled',
          cancelReason: null,
        };
        busTrips().push(t);
        return companyView(t);
      },
      201,
    );
    this.on(
      'GET',
      '/v1/seller/bus/trips/{id}/passengers',
      (ctx): Ok<'/v1/seller/bus/trips/{id}/passengers', 'get'> => {
        const t = ownTrip(ctx);
        return {
          trip: companyView(t),
          items: live(t)
            .filter((x) => this.state.orders.find((o) => o.id === x.orderId)?.paidAt)
            .sort((a, b) => a.seat - b.seat)
            .map((x) => ({
              seat: x.seat,
              name: x.name,
              ref: this.state.orders.find((o) => o.id === x.orderId)!.publicRef,
              boardedAt: x.boardedAt,
            })),
        };
      },
    );
    this.on(
      'POST',
      '/v1/seller/bus/trips/{id}/board',
      (ctx): Ok<'/v1/seller/bus/trips/{id}/board', 'post'> => {
        const t = ownTrip(ctx);
        const code = String(ctx.body.code ?? '')
          .trim()
          .toUpperCase();
        const x = live(t).find(
          (y) => y.code === code && this.state.orders.find((o) => o.id === y.orderId)?.paidAt,
        );
        if (!x) throw new DemoError(404, 'ticket_not_found', 'Billet inconnu pour ce départ');
        if (x.boardedAt)
          throw new DemoError(409, 'already_boarded', `Place ${x.seat} déjà embarquée`, {
            seat: x.seat,
          });
        x.boardedAt = this.iso();
        return { seat: x.seat, name: x.name, boarded: true };
      },
    );
    this.on(
      'POST',
      '/v1/seller/bus/trips/{id}/cancel',
      (ctx): Ok<'/v1/seller/bus/trips/{id}/cancel', 'post'> => {
        const t = ownTrip(ctx);
        if (t.status !== 'scheduled')
          throw conflict('trip_not_cancellable', 'Départ déjà parti ou annulé');
        const reason = String(ctx.body.reason ?? '');
        t.status = 'cancelled';
        t.cancelReason = reason;
        let refunded = 0;
        for (const o of this.state.orders) {
          if (o.kind !== 'ticket' || o.ticket?.tripId !== t.id || o.status !== 'preparing')
            continue;
          this.cancel(o, 'ticket_cancelled', `Départ annulé : ${reason}`, true);
          refunded++;
        }
        return { id: t.id, status: 'cancelled', refundedOrders: refunded };
      },
    );

    // Recharges et factures -----------------------------------------------------
    const serviceError = <T>(run: () => T): T => {
      try {
        return run();
      } catch (error) {
        if (error instanceof DomainError) throw new DemoError(422, error.code, error.message);
        throw error;
      }
    };
    const lookup = (billerId: string, reference: string) => {
      if (reference.endsWith('000'))
        throw new DemoError(422, 'reference_unknown', 'Référence inconnue');
      const tail = Number(reference.replace(/\D/g, '').slice(-3) || '0');
      return {
        customerName: `Client ${reference.slice(-4)}`,
        amountDue: billerId === 'lcde' ? 5_000 + tail * 10 : null,
      };
    };
    this.on('GET', '/v1/services/catalog', (): Ok<'/v1/services/catalog', 'get'> => ({
      airtimeAmounts: [...DIGITAL.airtimeAmounts],
      minAirtime: DIGITAL.minAirtime,
      maxAirtime: DIGITAL.maxAirtime,
      bundles: DATA_BUNDLES.map((b) => ({ ...b })),
      billers: BILLERS.map((b) => ({
        id: b.id,
        name: b.name,
        referenceLabel: b.referenceLabel,
        token: b.token,
        freeAmount: b.freeAmount,
      })),
      billFee: DIGITAL.billFee,
    }));
    this.on(
      'GET',
      '/v1/services/bills/lookup',
      ({ user, query }): Ok<'/v1/services/bills/lookup', 'get'> => {
        user();
        const biller = serviceError(() => billerById(query.get('billerId') ?? ''));
        const reference = serviceError(() => billReference(biller, query.get('reference') ?? ''));
        return { billerId: biller.id, reference, ...lookup(biller.id, reference) };
      },
    );
    this.on('GET', '/v1/services', ({ user }): Ok<'/v1/services', 'get'> => {
      const me = user();
      return {
        items: this.state.orders
          .filter((o) => o.buyerId === me.id && o.kind === 'service')
          .map((o) => this.orderView(o)),
      };
    });
    this.on(
      'POST',
      '/v1/services',
      ({ user, body }): Ok<'/v1/services', 'post', 201> => {
        const me = user();
        let total: number;
        let margin: number;
        let service: S['ServiceView'];
        const base = { providerRef: null, token: null, failure: null };
        if (body.type === 'airtime') {
          const amount = serviceError(() => airtimeAmount(Number(body.amount)));
          const operator = body.operator === 'mtn' ? 'mtn' : 'airtel';
          ({ total, margin } = topupPrice(amount));
          service = {
            type: 'airtime',
            label: `Crédit ${operator === 'mtn' ? 'MTN' : 'Airtel'} ${amount} FCFA`,
            operator,
            phone: parseCongoMobile(String(body.phone)).e164,
            reference: null,
            customerName: null,
            amount,
            ...base,
          };
        } else if (body.type === 'data') {
          const bundle = serviceError(() => bundleById(String(body.bundleId)));
          ({ total, margin } = topupPrice(bundle.price));
          service = {
            type: 'data',
            label: `Internet ${bundle.operator === 'mtn' ? 'MTN' : 'Airtel'} ${bundle.label}`,
            operator: bundle.operator,
            phone: parseCongoMobile(String(body.phone)).e164,
            reference: null,
            customerName: null,
            amount: bundle.price,
            ...base,
          };
        } else {
          const biller = serviceError(() => billerById(String(body.billerId)));
          const reference = serviceError(() => billReference(biller, String(body.reference)));
          const found = lookup(biller.id, reference);
          const amount =
            found.amountDue ?? (body.amount === undefined ? undefined : Number(body.amount));
          if (amount === undefined)
            throw new DemoError(422, 'amount_required', 'Indiquez le montant à payer');
          ({ total, margin } = serviceError(() => billPrice(amount)));
          service = {
            type: 'bill',
            label: biller.name,
            operator: null,
            phone: null,
            reference,
            customerName: found.customerName,
            amount,
            ...base,
          };
        }
        return this.serviceOrder(me, service, total, margin);
      },
      201,
    );

    // Courses au marché --------------------------------------------------------
    const errandFeeOf = (from: string, to: string) => {
      const rate = deliveryRate(from, to, 'home');
      if (!rate)
        throw new DemoError(
          422,
          'delivery_unavailable',
          'Zandu ne livre pas encore depuis ce marché',
        );
      return {
        fee: rate.price + ERRAND.serviceFee,
        courierShare: rate.courierShare + ERRAND.courierExtra,
      };
    };
    const budgetOf = (value: unknown) => {
      const budget = Number(value);
      try {
        assertBudget(budget);
      } catch (error) {
        if (error instanceof DomainError) throw new DemoError(422, error.code, error.message);
        throw error;
      }
      return budget;
    };
    this.on('GET', '/v1/errands/quote', ({ user, query }): Ok<'/v1/errands/quote', 'get'> => {
      user();
      const budget = budgetOf(query.get('budget'));
      const { fee } = errandFeeOf(query.get('marketZoneId') ?? '', query.get('toZoneId') ?? '');
      return { fee, budget, total: budget + fee, currency: 'XAF' };
    });
    this.on('GET', '/v1/errands', ({ user }): Ok<'/v1/errands', 'get'> => {
      const me = user();
      return {
        items: this.state.orders
          .filter((o) => o.buyerId === me.id && o.kind === 'errand')
          .map((o) => this.orderView(o)),
      };
    });
    this.on('GET', '/v1/errands/{id}/receipt', (ctx): Ok<'/v1/errands/{id}/receipt', 'get'> => {
      const me = ctx.user();
      const o = this.state.orders.find(
        (x) =>
          x.id === ctx.params.id &&
          x.kind === 'errand' &&
          (x.buyerId === me.id || x.delivery?.riderUserId === me.id),
      );
      if (!o?.errand?.receipt) throw notFound('Ticket');
      return { url: photoUrl(o.errand.receipt) };
    });
    this.on(
      'POST',
      '/v1/errands',
      ({ user, body }): Ok<'/v1/errands', 'post', 201> => {
        const me = user();
        const market = body.market as { zoneId: string; name: string };
        const delivery = body.delivery as {
          zoneId: string;
          landmark: string;
          location?: S['GeoPoint'];
          recipientName?: string;
          phone?: string;
        };
        const lines = (body.lines as string[]).map((l) => l.trim()).filter(Boolean);
        if (!lines.length) throw new DemoError(400, 'validation_error', 'Liste vide');
        const budget = budgetOf(body.budget);
        const price = errandFeeOf(market.zoneId, delivery.zoneId);
        const phone = parseCongoMobile(delivery.phone ?? me.phone).e164;
        const name = delivery.recipientName ?? me.fullName ?? 'Client Zandu';
        const checkout: DCheckout = {
          id: this.deps.newId(),
          buyerId: me.id,
          orderIds: [],
          expiresAt: this.iso(PAYMENT_TTL_MS),
          paidAt: null,
          createdAt: this.iso(),
        };
        const order: DOrder = {
          id: this.deps.newId(),
          publicRef: this.publicRef(),
          checkoutId: checkout.id,
          buyerId: me.id,
          sellerId: this.platformShopId(market.zoneId),
          status: 'pending_payment',
          items: [],
          deliveryFee: price.fee,
          courierShare: price.courierShare,
          refundedAmount: 0,
          deliveryMode: 'home',
          zoneId: delivery.zoneId,
          pickupPointId: null,
          shippingAddress: {
            recipientName: name,
            phone,
            landmark: delivery.landmark,
            ...(delivery.location ? { location: delivery.location } : {}),
          },
          handoverCode: '',
          sellerAcceptDeadline: null,
          readyPromisedAt: null,
          disputeWindowEndsAt: null,
          createdAt: this.iso(),
          paidAt: null,
          deliveredAt: null,
          completedAt: null,
          cancelledAt: null,
          cancelReason: null,
          history: [{ status: 'pending_payment', event: 'errand_created', at: this.iso() }],
          delivery: null,
          dispute: null,
          kind: 'errand',
          pickup: { name: market.name, phone, landmark: market.name, zoneId: market.zoneId },
          parcel: null,
          errand: {
            lines,
            budget,
            market: market.name,
            note: (body.note as string) || null,
            spent: null,
            receipt: null,
            purchasedAt: null,
          },
        };
        checkout.orderIds = [order.id];
        this.state.orders.unshift(order);
        this.state.checkouts.unshift(checkout);
        return { checkoutId: checkout.id, orderId: order.id, total: budget + price.fee };
      },
      201,
    );

    // Moto-taxi ------------------------------------------------------------
    const rideQuoteOf = (from: S['GeoPoint'], to: S['GeoPoint']) => {
      if (!isInCongo(from) || !isInCongo(to))
        throw new DemoError(
          422,
          'location_out_of_area',
          'Le départ ou l’arrivée est hors du Congo',
        );
      try {
        return rideQuote(from, to);
      } catch (error) {
        if (error instanceof DomainError) throw new DemoError(422, error.code, error.message);
        throw error;
      }
    };
    this.on('GET', '/v1/rides/quote', ({ user, query }): Ok<'/v1/rides/quote', 'get'> => {
      user();
      const r = rideQuoteOf(
        { lat: Number(query.get('fromLat')), lng: Number(query.get('fromLng')) },
        { lat: Number(query.get('toLat')), lng: Number(query.get('toLng')) },
      );
      return {
        price: r.price,
        currency: 'XAF',
        distanceMeters: r.distanceMeters,
        etaMinutes: r.etaMinutes,
      };
    });
    this.on('GET', '/v1/rides', ({ user }): Ok<'/v1/rides', 'get'> => {
      const me = user();
      return {
        items: this.state.orders
          .filter((o) => o.buyerId === me.id && o.kind === 'ride')
          .map((o) => this.orderView(o)),
      };
    });
    this.on(
      'POST',
      '/v1/rides',
      ({ user, body }): Ok<'/v1/rides', 'post', 201> => {
        const me = user();
        type Stop = { zoneId: string; landmark: string; location: S['GeoPoint'] };
        const pickup = body.pickup as Stop;
        const destination = body.destination as Stop;
        const r = rideQuoteOf(pickup.location, destination.location);
        const name = String(body.passengerName ?? me.fullName ?? 'Passager Zandu');
        const phone = parseCongoMobile(String(body.phone ?? me.phone)).e164;
        const checkout: DCheckout = {
          id: this.deps.newId(),
          buyerId: me.id,
          orderIds: [],
          expiresAt: this.iso(PAYMENT_TTL_MS),
          paidAt: null,
          createdAt: this.iso(),
        };
        const order: DOrder = {
          id: this.deps.newId(),
          publicRef: this.publicRef(),
          checkoutId: checkout.id,
          buyerId: me.id,
          sellerId: this.platformShopId(pickup.zoneId),
          status: 'pending_payment',
          items: [],
          deliveryFee: r.price,
          courierShare: r.courierShare,
          refundedAmount: 0,
          deliveryMode: 'home',
          zoneId: destination.zoneId,
          pickupPointId: null,
          shippingAddress: {
            recipientName: name,
            phone,
            landmark: destination.landmark,
            location: destination.location,
          },
          handoverCode: '',
          sellerAcceptDeadline: null,
          readyPromisedAt: null,
          disputeWindowEndsAt: null,
          createdAt: this.iso(),
          paidAt: null,
          deliveredAt: null,
          completedAt: null,
          cancelledAt: null,
          cancelReason: null,
          history: [{ status: 'pending_payment', event: 'ride_created', at: this.iso() }],
          delivery: null,
          dispute: null,
          kind: 'ride',
          pickup: {
            name,
            phone,
            landmark: pickup.landmark,
            zoneId: pickup.zoneId,
            location: pickup.location,
          },
          parcel: null,
          trip: { distanceMeters: r.distanceMeters, etaMinutes: r.etaMinutes },
        };
        checkout.orderIds = [order.id];
        this.state.orders.unshift(order);
        this.state.checkouts.unshift(checkout);
        return { checkoutId: checkout.id, orderId: order.id, total: r.price };
      },
      201,
    );

    this.on(
      'GET',
      '/v1/payments/{id}',
      ({ user, params }): Ok<'/v1/payments/{id}', 'get'> => (user(), this.paymentView(params.id!)),
    );
    this.on('POST', '/dev/simulator/collections/{id}/{outcome}', ({ params }) => {
      const p = this.state.payments.find((x) => x.id === params.id);
      if (!p) throw notFound('Paiement');
      if (p.status === 'pending') {
        if (params.outcome === 'approve') this.paymentSucceeded(p.id);
        else p.status = 'failed';
      }
      return { ok: true };
    });
    this.on('GET', '/dev/messages', ({ query }) => ({
      items: this.state.messages.filter(
        (m) => !query.get('recipient') || m.recipient === query.get('recipient'),
      ),
    }));

    // Commandes de l'acheteur ---------------------------------------------
    const myOrder = (ctx: Ctx): DOrder => {
      const me = ctx.user();
      const o = this.state.orders.find((x) => x.id === ctx.params.id && x.buyerId === me.id);
      if (!o) throw notFound('Commande');
      return o;
    };
    this.on('GET', '/v1/orders', ({ user }): Ok<'/v1/orders', 'get'> => {
      const me = user();
      return {
        items: this.state.orders
          .filter((o) => o.buyerId === me.id && o.status !== 'pending_payment')
          .map((o) => this.orderView(o)),
      };
    });
    this.on('GET', '/v1/orders/{id}', (ctx): Ok<'/v1/orders/{id}', 'get'> => {
      const o = myOrder(ctx);
      return { ...this.orderView(o), history: o.history };
    });
    this.on('GET', '/v1/orders/{id}/tracking', (ctx): Ok<'/v1/orders/{id}/tracking', 'get'> => {
      const o = myOrder(ctx);
      const onTheWay = o.delivery?.status === 'picked_up';
      const rider = onTheWay ? this.userById(o.delivery!.riderUserId) : undefined;
      const p = o.delivery?.position;
      const fresh =
        onTheWay && p && this.now().getTime() - Date.parse(p.at) <= 10 * 60_000 ? p : null;
      const destination = this.destinationPoint(o);
      const dest = destination ? { lat: destination.lat, lng: destination.lng } : null;
      return {
        onTheWay,
        deliveryStatus: o.delivery?.status ?? null,
        pickupConfirmed: !!o.delivery?.pickupConfirmedAt,
        rider: rider
          ? { name: shortName(rider.fullName) ?? 'Livreur Zandu', phone: rider.phone }
          : null,
        position: fresh ?? null,
        destination: dest,
        distanceMeters: fresh && dest ? distanceMeters(fresh, dest) : null,
        etaMinutes: fresh && dest ? arrivalMinutes(fresh, dest) : null,
      };
    });
    this.on('POST', '/v1/orders/{id}/cancel', (ctx): Ok<'/v1/orders/{id}/cancel', 'post'> => {
      const o = myOrder(ctx);
      if (o.status !== 'paid')
        throw conflict(
          'invalid_transition',
          'Le vendeur a déjà accepté : la commande ne peut plus être annulée',
        );
      this.cancel(o, 'buyer_cancelled', 'Annulée par l’acheteur', true);
      this.notify(
        this.shop(o.sellerId).userId,
        'order_cancelled',
        'Commande annulée',
        `L’acheteur a annulé la commande ${o.publicRef}.`,
        `/vendeur/commande/${o.id}`,
      );
      return { id: o.id, status: o.status };
    });
    this.on(
      'POST',
      '/v1/orders/{id}/confirm-receipt',
      (ctx): Ok<'/v1/orders/{id}/confirm-receipt', 'post'> => {
        const o = myOrder(ctx);
        if (o.status !== 'delivered' && o.status !== 'awaiting_collection')
          throw conflict('invalid_transition', 'Commande pas encore remise');
        if (o.status === 'awaiting_collection') {
          o.deliveredAt = this.iso();
          this.moveTo(o, 'delivered', 'collected');
        }
        this.complete(o, 'buyer_confirmed_receipt');
        return { id: o.id, status: o.status };
      },
    );
    this.on(
      'POST',
      '/v1/orders/{id}/handover-code',
      (ctx) => {
        const o = myOrder(ctx);
        if (!['ready_for_pickup', 'in_delivery', 'awaiting_collection'].includes(o.status))
          throw conflict('invalid_transition', 'Pas de code de remise à ce stade');
        this.sendHandoverCode(o);
        return undefined;
      },
      202,
    );
    this.on(
      'POST',
      '/v1/orders/{id}/disputes',
      (ctx): Ok<'/v1/orders/{id}/disputes', 'post', 201> => {
        const o = myOrder(ctx);
        if (!['delivered', 'in_delivery', 'awaiting_collection'].includes(o.status))
          throw conflict('invalid_transition', 'Réclamation impossible à ce stade');
        o.dispute = {
          id: this.deps.newId(),
          reason: ctx.body.reason as S['DisputeReason'],
          description: String(ctx.body.description ?? ''),
          status: 'open',
          createdAt: this.iso(),
          sellerChoice: null,
          sellerMessage: null,
          sellerRespondedAt: null,
          buyerEvidenceCount: 0,
          sellerEvidenceCount: 0,
        };
        this.moveTo(o, 'disputed', 'dispute_opened');
        this.notify(
          this.shop(o.sellerId).userId,
          'seller_dispute_opened',
          'Litige ouvert',
          `L’acheteur signale un problème sur la commande ${o.publicRef}. Répondez sous 48 h.`,
          `/vendeur/commande/${o.id}`,
        );
        return { id: o.dispute.id, status: 'open' };
      },
      201,
    );
    this.on(
      'POST',
      '/v1/disputes/{id}/evidence',
      ({ params }): Ok<'/v1/disputes/{id}/evidence', 'post', 201> => {
        const o = this.state.orders.find((x) => x.dispute?.id === params.id);
        if (!o) throw notFound('Litige');
        o.dispute!.buyerEvidenceCount += 1;
        return { disputeId: params.id };
      },
      201,
    );
    this.on(
      'POST',
      '/v1/order-items/{id}/review',
      ({ user, params, body }): Ok<'/v1/order-items/{id}/review', 'post', 201> => {
        const me = user();
        const o = this.state.orders.find(
          (x) => x.buyerId === me.id && x.items.some((i) => i.itemId === params.id),
        );
        const item = o?.items.find((i) => i.itemId === params.id);
        if (!o || !item) throw notFound('Article');
        if (!['delivered', 'completed'].includes(o.status))
          throw conflict('not_reviewable', 'Notez après la remise');
        if (item.reviewed) throw conflict('already_reviewed', 'Vous avez déjà noté cet article');
        item.reviewed = true;
        const id = this.deps.newId();
        this.state.reviews.unshift({
          id,
          productId: item.productId,
          orderItemId: item.itemId,
          sellerId: o.sellerId,
          authorName:
            shortName(me.fullName) ?? shortName(o.shippingAddress.recipientName) ?? 'Client Zandu',
          rating: Math.min(5, Math.max(1, Number(body.rating))),
          comment:
            typeof body.comment === 'string' && body.comment.trim() ? body.comment.trim() : null,
          tags: (body.tags as S['ReviewTag'][]) ?? [],
          createdAt: this.iso(),
          reply: null,
          repliedAt: null,
        });
        return { id };
      },
      201,
    );

    // Envoi de photos ------------------------------------------------------
    this.on(
      'POST',
      '/v1/uploads',
      ({ user }): Ok<'/v1/uploads', 'post', 201> => {
        user();
        const id = this.deps.newId();
        return {
          uploadId: id,
          method: 'PUT',
          url: `demo://uploads/${id}`,
          fields: {},
          headers: {},
          expiresAt: this.iso(15 * 60_000),
          maxBytes: 8_000_000,
        };
      },
      201,
    );

    // Vendeur --------------------------------------------------------------
    this.registerSeller();
    // Livreur --------------------------------------------------------------
    this.registerRider();
  }

  private registerSeller(): void {
    const sellerOrder = (ctx: Ctx): DOrder => {
      const shop = this.shopOf(ctx.user());
      const o = this.state.orders.find(
        (x) => x.id === ctx.params.id && x.sellerId === shop.id && x.status !== 'pending_payment',
      );
      if (!o) throw notFound('Commande');
      return o;
    };
    this.on('GET', '/v1/seller/shop', ({ user }): Ok<'/v1/seller/shop', 'get'> =>
      this.shopView(this.shopOf(user())),
    );
    this.on(
      'POST',
      '/v1/seller/shop',
      ({ user, body }): Ok<'/v1/seller/shop', 'post', 201> => {
        const me = user();
        if (this.state.shops.some((s) => s.userId === me.id))
          throw conflict('shop_exists', 'Vous avez déjà une boutique');
        const name = String(body.shopName ?? '').trim();
        if (name.length < 2)
          throw new DemoError(400, 'validation_error', 'Nom de boutique trop court');
        const id = this.deps.newId();
        this.state.shops.push({
          id,
          userId: me.id,
          shopName: name,
          slug: `${slugify(name)}-${id.slice(0, 4)}`,
          kind: body.kind === 'business' ? 'business' : 'individual',
          city: String(body.city ?? 'Pointe-Noire'),
          pickupZoneId: String(body.pickupZoneId),
          payoutPhone: body.payoutPhone
            ? parseCongoMobile(String(body.payoutPhone)).e164
            : me.phone,
          payoutOperator: body.payoutOperator === 'airtel' ? 'airtel' : 'mtn',
          payoutAccountName: null,
          verificationStatus: 'unverified',
          isOpen: true,
          defaultPrepMinutes: 60,
          openingHours: (body.openingHours as string) ?? null,
          weeklyHours: (body.weeklyHours as S['WeeklyHours']) ?? null,
          soldCategoryIds: (body.soldCategoryIds as string[]) ?? [],
          termsAccepted: false,
          kycDocuments: [],
        });
        if (!me.roles.includes('seller')) me.roles.push('seller');
        return { id };
      },
      201,
    );
    this.on('PATCH', '/v1/seller/shop', ({ user, body }): Ok<'/v1/seller/shop', 'patch'> => {
      const shop = this.shopOf(user());
      const b = body as Partial<S['SellerShop']> & { payoutPhone?: string; acceptTerms?: true };
      if (b.shopName !== undefined) shop.shopName = b.shopName.trim();
      if (b.city !== undefined) shop.city = b.city;
      if (b.pickupZoneId !== undefined) shop.pickupZoneId = b.pickupZoneId;
      if (b.soldCategoryIds !== undefined) shop.soldCategoryIds = b.soldCategoryIds;
      if (b.openingHours !== undefined) shop.openingHours = b.openingHours;
      if (b.weeklyHours !== undefined) shop.weeklyHours = b.weeklyHours;
      if (b.isOpen !== undefined) shop.isOpen = b.isOpen;
      if (b.defaultPrepMinutes !== undefined) shop.defaultPrepMinutes = b.defaultPrepMinutes;
      if (b.payoutPhone !== undefined) shop.payoutPhone = parseCongoMobile(b.payoutPhone).e164;
      if (b.payoutOperator !== undefined) shop.payoutOperator = b.payoutOperator;
      if (b.payoutAccountName !== undefined) shop.payoutAccountName = b.payoutAccountName;
      if (b.acceptTerms) shop.termsAccepted = true;
      if (b.shopType !== undefined) shop.shopType = b.shopType;
      return this.shopView(shop);
    });
    this.on('GET', '/v1/seller/kyc', ({ user }): Ok<'/v1/seller/kyc', 'get'> =>
      this.kycView(this.shopOf(user())),
    );
    this.on(
      'POST',
      '/v1/seller/kyc-documents',
      ({ user, body }): Ok<'/v1/seller/kyc-documents', 'post', 201> => {
        const shop = this.shopOf(user());
        shop.kycDocuments.push({
          id: this.deps.newId(),
          type: body.type as S['KycDocumentType'],
          createdAt: this.iso(),
        });
        if (shop.verificationStatus !== 'verified' && this.kycView(shop).missing.length === 0)
          shop.verificationStatus = 'pending_review';
        return this.kycView(shop);
      },
      201,
    );

    // Promotions (prix barrés) et codes promo de la boutique.
    this.on(
      'POST',
      '/v1/seller/products/{id}/sale',
      (ctx): Ok<'/v1/seller/products/{id}/sale', 'post'> => {
        const shop = this.shopOf(ctx.user());
        const p = this.state.products.find((x) => x.id === ctx.params.id && x.sellerId === shop.id);
        if (!p) throw notFound('Produit');
        const original = p.compareAtPrice ?? p.price;
        const raw = (original * (100 - Number(ctx.body.percent))) / 100;
        p.compareAtPrice = original;
        p.price = Math.max(50, Math.round(raw / 50) * 50);
        return {
          price: p.price,
          compareAtPrice: original,
          saleEndsAt: (ctx.body.endsAt as string) ?? null,
        };
      },
    );
    this.on(
      'DELETE',
      '/v1/seller/products/{id}/sale',
      (ctx) => {
        const shop = this.shopOf(ctx.user());
        const p = this.state.products.find((x) => x.id === ctx.params.id && x.sellerId === shop.id);
        if (p?.compareAtPrice) {
          p.price = p.compareAtPrice;
          p.compareAtPrice = null;
        }
        return undefined;
      },
      204,
    );
    this.on('GET', '/v1/seller/coupons', ({ user }): Ok<'/v1/seller/coupons', 'get'> => {
      const shop = this.shopOf(user());
      return {
        items: (this.state.coupons ?? [])
          .filter((c) => c.sellerId === shop.id)
          .map(({ sellerId: _s, ...c }) => c),
      };
    });
    this.on(
      'POST',
      '/v1/seller/coupons',
      ({ user, body }): Ok<'/v1/seller/coupons', 'post', 201> => {
        const shop = this.shopOf(user());
        const code = String(body.code ?? '').toUpperCase();
        if ((this.state.coupons ?? []).some((c) => c.code === code))
          throw conflict('code_taken', 'Ce code est déjà pris : choisissez-en un autre');
        const id = this.deps.newId();
        (this.state.coupons ??= []).unshift({
          id,
          sellerId: shop.id,
          code,
          percent: Number(body.percent),
          minSubtotal: Number(body.minSubtotal ?? 0),
          maxUses: body.maxUses ? Number(body.maxUses) : null,
          endsAt: (body.endsAt as string) ?? null,
          active: true,
          createdAt: this.iso(),
          uses: 0,
          discountGiven: 0,
        });
        return { id, code };
      },
      201,
    );
    this.on(
      'POST',
      '/v1/seller/coupons/{id}/disable',
      (ctx) => {
        const c = (this.state.coupons ?? []).find((x) => x.id === ctx.params.id);
        if (c) c.active = false;
        return undefined;
      },
      204,
    );
    this.on('GET', '/v1/seller/stats', ({ user }): Ok<'/v1/seller/stats', 'get'> => {
      const shop = this.shopOf(user());
      const products = this.state.products.filter((p) => p.sellerId === shop.id);
      const sold = this.state.orders.filter(
        (o) => o.sellerId === shop.id && o.paidAt && !['cancelled', 'refunded'].includes(o.status),
      );
      const views = products.reduce((n, p) => n + (this.state.productViews?.[p.id] ?? 0), 0);
      const sales = sold.reduce(
        (n, o) => n + o.items.reduce((m, i) => m + i.unitPrice * i.quantity, 0),
        0,
      );
      const units = sold.reduce((n, o) => n + o.items.reduce((m, i) => m + i.quantity, 0), 0);
      const monday = (d: Date) => {
        const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
        x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7));
        return x;
      };
      const thisWeek = monday(this.now());
      const weekly = Array.from({ length: 8 }, (_, i) => {
        const start = new Date(thisWeek.getTime() - (7 - i) * 7 * 86_400_000);
        const inWeek = sold.filter(
          (o) => monday(new Date(o.paidAt!)).getTime() === start.getTime(),
        );
        return {
          weekStart: start.toISOString().slice(0, 10),
          orders: inWeek.length,
          sales: inWeek.reduce(
            (n, o) => n + o.items.reduce((m, it) => m + it.unitPrice * it.quantity, 0),
            0,
          ),
        };
      });
      const fewPhotos = products.filter(
        (p) => p.status === 'published' && p.photos.length < 3,
      ).length;
      const lowStock = products.filter(
        (p) => p.status === 'published' && p.stock <= p.lowStockThreshold,
      ).length;
      const tips: S['SellerStats']['tips'] = [];
      if (fewPhotos) tips.push('add_photos');
      if (lowStock) tips.push('restock');
      if (views < 20) tips.push('share_shop');
      return {
        period: '30d',
        views,
        orders: sold.length,
        sales,
        unitsSold: units,
        conversionPercent:
          views && views >= sold.length ? Math.round((sold.length / views) * 1000) / 10 : null,
        weekly,
        topProducts: products
          .filter((p) => p.status !== 'archived')
          .map((p) => ({
            productId: p.id,
            title: p.title,
            views: this.state.productViews?.[p.id] ?? 0,
            sold: sold.reduce(
              (n, o) =>
                n + o.items.filter((i) => i.productId === p.id).reduce((m, i) => m + i.quantity, 0),
              0,
            ),
          }))
          .sort((a, b) => b.views - a.views || b.sold - a.sold)
          .slice(0, 5),
        acceptanceRatePercent: sold.length ? 100 : null,
        averageAcceptMinutes: sold.length ? 12 : null,
        averagePrepMinutes: sold.length ? 35 : null,
        tips: tips.slice(0, 3),
        counts: { fewPhotos, lowStock, unansweredReviews: 0 },
      };
    });
    this.on('GET', '/v1/seller/dashboard', ({ user }): Ok<'/v1/seller/dashboard', 'get'> => {
      const shop = this.shopOf(user());
      const today = congoDay(this.now());
      const mine = this.state.orders.filter((o) => o.sellerId === shop.id && o.paidAt);
      const todays = mine.filter(
        (o) =>
          congoDay(new Date(o.paidAt!)) === today &&
          o.status !== 'cancelled' &&
          o.status !== 'refunded',
      );
      const toAccept = mine
        .filter((o) => o.status === 'paid')
        .sort((a, b) => a.sellerAcceptDeadline!.localeCompare(b.sellerAcceptDeadline!));
      const products = this.state.products.filter(
        (p) => p.sellerId === shop.id && p.status !== 'archived',
      );
      return {
        todaySales: todays.reduce((n, o) => n + this.subtotal(o), 0),
        todayOrders: todays.length,
        toAccept: {
          count: toAccept.length,
          nextDeadline: toAccept[0]?.sellerAcceptDeadline ?? null,
        },
        lowStock: products
          .filter((p) => p.status === 'published' && p.stock <= p.lowStockThreshold)
          .map((p) => ({
            id: p.id,
            title: p.title,
            stock: p.stock,
            lowStockThreshold: p.lowStockThreshold,
          })),
        productCount: products.length,
      };
    });
    this.on('GET', '/v1/seller/orders', ({ user, query }): Ok<'/v1/seller/orders', 'get'> => {
      const shop = this.shopOf(user());
      const wanted = query.get('status')?.split(',').filter(Boolean);
      return {
        items: this.state.orders
          .filter(
            (o) =>
              o.sellerId === shop.id &&
              o.status !== 'pending_payment' &&
              (!wanted || wanted.includes(o.status)),
          )
          .map((o) => this.sellerOrderView(o)),
      };
    });
    this.on('GET', '/v1/seller/orders/{id}', (ctx): Ok<'/v1/seller/orders/{id}', 'get'> => {
      const o = sellerOrder(ctx);
      const d = o.delivery;
      const rider = d ? this.userById(d.riderUserId) : undefined;
      const buyer = this.userById(o.buyerId);
      return {
        ...this.sellerOrderView(o),
        history: o.history,
        rider: rider ? { name: shortName(rider.fullName) ?? 'Livreur Zandu' } : null,
        delivery: d
          ? {
              status: d.status,
              pickupConfirmedAt: d.pickupConfirmedAt,
              returnConfirmedAt: d.returnConfirmedAt,
              returnedAt: d.returnedAt,
              failureReason: d.failureReason,
            }
          : null,
        dispute: o.dispute
          ? {
              id: o.dispute.id,
              reason: o.dispute.reason,
              description: o.dispute.description,
              status: o.dispute.status,
              resolution: null,
              slaDueAt: new Date(Date.parse(o.dispute.createdAt) + 48 * 3_600_000).toISOString(),
              sellerChoice: o.dispute.sellerChoice,
              sellerMessage: o.dispute.sellerMessage,
              sellerRespondedAt: o.dispute.sellerRespondedAt,
              buyerName:
                shortName(buyer?.fullName ?? null) ??
                shortName(o.shippingAddress.recipientName) ??
                'Client',
              buyerEvidenceCount: o.dispute.buyerEvidenceCount,
              sellerEvidenceCount: o.dispute.sellerEvidenceCount,
            }
          : null,
        reviews: this.state.reviews
          .filter((r) => o.items.some((i) => i.itemId === r.orderItemId))
          .map((r) => ({
            id: r.id,
            rating: r.rating,
            comment: r.comment,
            tags: r.tags,
            createdAt: r.createdAt,
            authorName: r.authorName,
            reply: r.reply,
          })),
      };
    });
    this.on(
      'POST',
      '/v1/seller/orders/{id}/accept',
      (ctx): Ok<'/v1/seller/orders/{id}/accept', 'post'> => {
        const o = sellerOrder(ctx);
        if (o.status !== 'paid') throw conflict('invalid_transition', 'Commande déjà traitée');
        const minutes = Number(ctx.body.readyInMinutes ?? this.shop(o.sellerId).defaultPrepMinutes);
        o.readyPromisedAt = this.iso(minutes * 60_000);
        this.moveTo(o, 'preparing', 'seller_accepted');
        this.notify(
          o.buyerId,
          'buyer_order_accepted',
          'Commande en préparation',
          `Le vendeur prépare votre commande ${o.publicRef}.`,
          `/commande/${o.id}`,
        );
        return { id: o.id, status: o.status };
      },
    );
    this.on(
      'POST',
      '/v1/seller/orders/{id}/reject',
      (ctx): Ok<'/v1/seller/orders/{id}/reject', 'post'> => {
        const o = sellerOrder(ctx);
        if (o.status !== 'paid') throw conflict('invalid_transition', 'Commande déjà traitée');
        this.cancel(
          o,
          'seller_rejected',
          String(ctx.body.reason ?? 'Refusée par le vendeur'),
          true,
        );
        this.notify(
          o.buyerId,
          'order_cancelled',
          'Commande annulée',
          `Le vendeur n’a pas pu honorer la commande ${o.publicRef}. Vous êtes remboursé.`,
          `/commande/${o.id}`,
        );
        return { id: o.id, status: o.status };
      },
    );
    this.on(
      'POST',
      '/v1/seller/orders/{id}/ready',
      (ctx): Ok<'/v1/seller/orders/{id}/ready', 'post'> => {
        const o = sellerOrder(ctx);
        if (o.status !== 'preparing')
          throw conflict('invalid_transition', 'Acceptez d’abord la commande');
        this.moveTo(o, 'ready_for_pickup', 'seller_marked_ready');
        // Pas de support en démonstration : la course part tout de suite au livreur de démonstration.
        this.assignRider(o);
        const rider = this.userByPhone(DEMO_RIDER_PHONE);
        this.notify(
          rider.id,
          'rider_new_mission',
          'Nouvelle course',
          `Course ${o.publicRef} : à récupérer chez ${this.shop(o.sellerId).shopName}.`,
          `/livreur/${o.id}`,
        );
        return { id: o.id, status: o.status };
      },
    );
    this.on(
      'POST',
      '/v1/seller/orders/{id}/rider-pickup',
      (ctx): Ok<'/v1/seller/orders/{id}/rider-pickup', 'post'> => {
        const o = sellerOrder(ctx);
        const d = o.delivery;
        if (!d || d.status !== 'assigned')
          throw conflict('no_rider', 'Aucun livreur attendu pour cette commande');
        if (ctx.body.code !== d.pickupCode)
          throw new DemoError(422, 'invalid_pickup_code', 'Code du livreur incorrect');
        d.pickupConfirmedAt = this.iso();
        return { orderId: o.id, pickupConfirmedAt: d.pickupConfirmedAt };
      },
    );
    this.on(
      'POST',
      '/v1/seller/orders/{id}/rider-return',
      (ctx): Ok<'/v1/seller/orders/{id}/rider-return', 'post'> => {
        const o = sellerOrder(ctx);
        const d = o.delivery;
        if (!d || d.status !== 'returning')
          throw conflict('not_returning', 'Aucun retour en cours');
        if (ctx.body.code !== d.returnCode)
          throw new DemoError(422, 'invalid_return_code', 'Code de retour incorrect');
        d.returnConfirmedAt = this.iso();
        return { orderId: o.id, returnConfirmedAt: d.returnConfirmedAt };
      },
    );
    this.on(
      'POST',
      '/v1/seller/orders/{id}/dispute-response',
      (ctx): Ok<'/v1/seller/orders/{id}/dispute-response', 'post'> => {
        const o = sellerOrder(ctx);
        if (!o.dispute) throw conflict('no_dispute', 'Pas de litige sur cette commande');
        o.dispute.sellerChoice = ctx.body.choice as S['DisputeSellerChoice'];
        o.dispute.sellerMessage = (ctx.body.message as string) ?? null;
        o.dispute.sellerRespondedAt = this.iso();
        const view = this.handle({
          method: 'GET',
          path: `/v1/seller/orders/${o.id}`,
          query: new URLSearchParams(),
          token: ctx.token,
          body: null,
        });
        return (view.body as Ok<'/v1/seller/orders/{id}', 'get'>).dispute!;
      },
    );
    this.on(
      'POST',
      '/v1/seller/orders/{id}/dispute-evidence',
      (ctx): Ok<'/v1/seller/orders/{id}/dispute-evidence', 'post', 201> => {
        const o = sellerOrder(ctx);
        if (!o.dispute) throw conflict('no_dispute', 'Pas de litige sur cette commande');
        o.dispute.sellerEvidenceCount += 1;
        return { orderId: o.id };
      },
      201,
    );

    // Produits -------------------------------------------------------------
    const myProduct = (ctx: Ctx): DProduct => {
      const shop = this.shopOf(ctx.user());
      const p = this.state.products.find((x) => x.id === ctx.params.id && x.sellerId === shop.id);
      if (!p) throw notFound('Produit');
      return p;
    };
    this.on('GET', '/v1/seller/products', ({ user, query }): Ok<'/v1/seller/products', 'get'> => {
      const shop = this.shopOf(user());
      const archived = query.get('status') === 'archived';
      return {
        items: this.state.products
          .filter(
            (p) =>
              p.sellerId === shop.id &&
              !p.internal &&
              (archived ? p.status === 'archived' : p.status !== 'archived'),
          )
          .map((p) => ({
            id: p.id,
            title: p.title,
            price: p.price,
            stock: p.stock,
            status: p.status,
            categoryId: p.categoryId,
            condition: p.condition,
            lowStockThreshold: p.lowStockThreshold,
            rejectionReason: null,
            updatedAt: p.updatedAt,
            coverImage: p.photos[0] ? photoUrl(p.photos[0].url) : null,
            photoCount: p.photos.length,
          })),
      };
    });
    this.on('GET', '/v1/seller/products/{id}', (ctx): Ok<'/v1/seller/products/{id}', 'get'> =>
      this.sellerProductView(myProduct(ctx)),
    );
    this.on(
      'POST',
      '/v1/seller/products',
      ({ user, body }): Ok<'/v1/seller/products', 'post', 201> => {
        const shop = this.shopOf(user());
        const title = String(body.title ?? '').trim();
        if (title.length < 3) throw new DemoError(400, 'validation_error', 'Titre trop court');
        const status = body.publish
          ? shop.verificationStatus === 'verified'
            ? 'published'
            : 'pending_review'
          : 'draft';
        const id = this.deps.newId();
        this.state.products.unshift({
          id,
          sellerId: shop.id,
          categoryId: String(body.categoryId),
          title,
          description: String(body.description ?? ''),
          price: Number(body.price),
          stock: Number(body.stock),
          condition: (body.condition as S['ProductCondition']) ?? 'new',
          lowStockThreshold: Number(body.lowStockThreshold ?? 2),
          status,
          city: shop.city,
          photos: [],
          createdAt: this.iso(),
          updatedAt: this.iso(),
          options: dishOptionsOf(body.options),
          unit: (body.unit as S['FarmUnit'] | null | undefined) ?? null,
          harvestedAt: this.farmHarvest(body.harvestedAt) ?? null,
          packSize: (body.packSize as number | null | undefined) ?? null,
          minQuantity: Number(body.minQuantity ?? 1),
        });
        return { id, status };
      },
      201,
    );
    this.on('PATCH', '/v1/seller/products/{id}', (ctx): Ok<'/v1/seller/products/{id}', 'patch'> => {
      const p = myProduct(ctx);
      const b = ctx.body;
      if (b.categoryId !== undefined) p.categoryId = String(b.categoryId);
      if (b.title !== undefined) p.title = String(b.title).trim();
      if (b.description !== undefined) p.description = String(b.description);
      if (b.price !== undefined) p.price = Number(b.price);
      if (b.stock !== undefined) p.stock = Number(b.stock);
      if (b.condition !== undefined) p.condition = b.condition as S['ProductCondition'];
      if (b.lowStockThreshold !== undefined) p.lowStockThreshold = Number(b.lowStockThreshold);
      if (b.options !== undefined) p.options = dishOptionsOf(b.options);
      if (b.unit !== undefined) p.unit = b.unit as S['FarmUnit'] | null;
      if (b.harvestedAt !== undefined) p.harvestedAt = this.farmHarvest(b.harvestedAt) ?? null;
      if (b.packSize !== undefined) {
        const size = b.packSize as number | null;
        if (size !== null && (size < WHOLESALE.minPackSize || size > WHOLESALE.maxPackSize))
          throw new DemoError(400, 'validation_error', 'Unités par carton : entre 2 et 1000');
        p.packSize = size;
      }
      if (b.minQuantity !== undefined) {
        const min = Number(b.minQuantity);
        if (!Number.isInteger(min) || min < 1 || min > WHOLESALE.maxMinQuantity)
          throw new DemoError(400, 'validation_error', 'Minimum : entre 1 et 50');
        p.minQuantity = min;
      }
      if (b.status === 'archived') p.status = 'archived';
      if (b.status === 'published')
        p.status =
          this.shop(p.sellerId).verificationStatus === 'verified' ? 'published' : 'pending_review';
      p.updatedAt = this.iso();
      return { id: p.id, title: p.title, price: p.price, stock: p.stock, status: p.status };
    });
    this.on(
      'POST',
      '/v1/seller/products/{id}/photos',
      (ctx): Ok<'/v1/seller/products/{id}/photos', 'post', 201> => {
        const p = myProduct(ctx);
        const url = this.state.uploads[String(ctx.body.uploadId)];
        if (!url) throw new DemoError(422, 'upload_missing', 'Photo introuvable, reprenez-la');
        if (p.photos.length >= 8) throw conflict('too_many_photos', '8 photos au plus');
        p.photos.push({ id: this.deps.newId(), url });
        p.updatedAt = this.iso();
        return this.photoList(p);
      },
      201,
    );
    this.on(
      'DELETE',
      '/v1/seller/products/{id}/photos/{photoId}',
      (ctx): Ok<'/v1/seller/products/{id}/photos/{photoId}', 'delete'> => {
        const p = myProduct(ctx);
        p.photos = p.photos.filter((ph) => ph.id !== ctx.params.photoId);
        return this.photoList(p);
      },
    );
    this.on(
      'GET',
      '/v1/seller/commission-preview',
      ({ user, query }): Ok<'/v1/seller/commission-preview', 'get'> => {
        this.shopOf(user());
        const rateBps = commissionRateBps(String(query.get('categoryId')));
        const price = Number(query.get('price') ?? 0);
        const commission = lineCommission(price, rateBps);
        return { rateBps, commission, net: price - commission };
      },
    );

    // Avis et argent -------------------------------------------------------
    this.on('GET', '/v1/seller/reviews', ({ user }): Ok<'/v1/seller/reviews', 'get'> => {
      const shop = this.shopOf(user());
      const reviews = this.state.reviews.filter((r) => r.sellerId === shop.id);
      const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
      for (const r of reviews) distribution[r.rating as 1 | 2 | 3 | 4 | 5] += 1;
      return {
        average: reviews.length
          ? round1(reviews.reduce((n, r) => n + r.rating, 0) / reviews.length)
          : null,
        count: reviews.length,
        distribution,
        items: reviews.map((r) => ({
          id: r.id,
          rating: r.rating,
          comment: r.comment,
          tags: r.tags,
          createdAt: r.createdAt,
          authorName: r.authorName,
          productTitle: this.state.products.find((p) => p.id === r.productId)?.title ?? '',
          reply: r.reply,
          repliedAt: r.repliedAt,
        })),
      };
    });
    this.on(
      'POST',
      '/v1/seller/reviews/{id}/reply',
      ({ user, params, body }): Ok<'/v1/seller/reviews/{id}/reply', 'post'> => {
        const shop = this.shopOf(user());
        const r = this.state.reviews.find((x) => x.id === params.id && x.sellerId === shop.id);
        if (!r) throw notFound('Avis');
        r.reply = String(body.text ?? '').trim();
        r.repliedAt = this.iso();
        return { id: r.id, reply: r.reply, repliedAt: r.repliedAt };
      },
    );
    this.on('GET', '/v1/seller/balance', ({ user }): Ok<'/v1/seller/balance', 'get'> => {
      const shop = this.shopOf(user());
      const orders = this.state.orders.filter((o) => o.sellerId === shop.id);
      const payouts = this.state.payouts.filter((p) => p.sellerId === shop.id);
      const ref = (id: string) => orders.find((o) => o.id === id)?.publicRef ?? null;
      const movements: Ok<'/v1/seller/balance', 'get'>['movements'] = [];
      for (const o of orders) {
        if (o.paidAt)
          movements.push({
            kind: 'held',
            publicRef: o.publicRef,
            amount: this.sellerNet(o),
            at: o.paidAt,
          });
        if (o.completedAt)
          movements.push({
            kind: 'released',
            publicRef: o.publicRef,
            amount: this.sellerNet(o),
            at: o.completedAt,
          });
      }
      for (const p of payouts)
        movements.push({
          kind: 'paid_out',
          publicRef: ref(p.orderId),
          amount: p.amount,
          at: p.createdAt,
        });
      movements.sort((a, b) => b.at.localeCompare(a.at));
      return {
        payoutMode: 'automatic',
        available: 0,
        inEscrow: orders
          .filter((o) => ESCROW.includes(o.status))
          .reduce((n, o) => n + this.sellerNet(o), 0),
        payouts: payouts.map((p) => ({
          id: p.id,
          amount: p.amount,
          status: 'succeeded',
          orderId: p.orderId,
          publicRef: ref(p.orderId),
          createdAt: p.createdAt,
          succeededAt: p.createdAt,
        })),
        payoutAccount: { operator: shop.payoutOperator, phone: shop.payoutPhone },
        movements: movements.slice(0, 50),
      };
    });
    this.on('GET', '/v1/seller/withdrawals', ({ user }): Ok<'/v1/seller/withdrawals', 'get'> => {
      this.shopOf(user());
      return {
        mode: 'automatic',
        withdrawable: 0,
        blockedReason: 'no_balance',
        minimum: 1000,
        reviewAbove: 200_000,
        items: [],
      };
    });
    this.on('POST', '/v1/seller/withdrawals', () => {
      throw conflict('withdrawals_disabled', 'Votre argent vous est reversé automatiquement');
    });
    this.on('POST', '/v1/seller/withdrawals/confirm', () => {
      throw conflict('withdrawals_disabled', 'Votre argent vous est reversé automatiquement');
    });
  }

  private registerRider(): void {
    const riderOrder = (ctx: Ctx): DOrder => {
      const me = ctx.user();
      if (!me.roles.includes('rider'))
        throw new DemoError(403, 'not_a_rider', "Vous n'êtes pas livreur partenaire");
      const o = this.state.orders.find(
        (x) => x.id === ctx.params.id && x.delivery?.riderUserId === me.id,
      );
      if (!o) throw notFound('Livraison');
      return o;
    };
    const riderUser = (ctx: Ctx): DUser => {
      const me = ctx.user();
      if (!me.roles.includes('rider'))
        throw new DemoError(403, 'not_a_rider', "Vous n'êtes pas livreur partenaire");
      return me;
    };
    const mine = (me: DUser) => this.state.orders.filter((o) => o.delivery?.riderUserId === me.id);

    this.on('GET', '/v1/rider/me', (ctx): Ok<'/v1/rider/me', 'get'> => {
      const me = riderUser(ctx);
      const deliveries = mine(me).map((o) => o.delivery!);
      const today = congoDay(this.now());
      return {
        fullName: me.fullName,
        phone: me.phone,
        partnerName: COURIER_PARTNER.name,
        partnerPhone: COURIER_PARTNER.phone,
        zone: 'Lumumba (Centre-ville)',
        city: 'Pointe-Noire',
        deliveredTotal: deliveries.filter((d) => d.status === 'delivered').length,
        deliveredToday: deliveries.filter(
          (d) =>
            d.status === 'delivered' &&
            d.deliveredAt &&
            congoDay(new Date(d.deliveredAt)) === today,
        ).length,
        inProgress: deliveries.filter((d) =>
          ['assigned', 'picked_up', 'returning'].includes(d.status),
        ).length,
        rating: ((reviews) => ({
          average: reviews.length
            ? Math.round((reviews.reduce((n, r) => n + r.rating, 0) / reviews.length) * 10) / 10
            : null,
          count: reviews.length,
        }))((this.state.riderReviews ?? []).filter((r) => r.riderUserId === me.id)),
      };
    });
    this.on('GET', '/v1/rider/offers', (ctx): Ok<'/v1/rider/offers', 'get'> => {
      riderUser(ctx);
      return {
        items: this.state.orders
          .filter(
            (o) =>
              (o.kind === 'parcel' || o.kind === 'ride' || o.kind === 'errand') &&
              o.status === 'ready_for_pickup' &&
              !o.delivery,
          )
          .map((o) => ({
            orderId: o.id,
            publicRef: o.publicRef,
            kind: o.kind as 'parcel' | 'ride' | 'errand',
            earning: o.courierShare,
            from: this.zone(o.pickup!.zoneId).name,
            to: this.zone(o.zoneId).name,
            city: this.zone(o.zoneId).city,
            pickupLandmark: o.pickup?.landmark ?? null,
            pickupLocation: o.pickup?.location ?? null,
            parcel: o.parcel ?? null,
            trip: o.trip ?? null,
            paidAt: o.paidAt,
            errand: o.errand
              ? { lines: o.errand.lines.length, budget: o.errand.budget, market: o.errand.market }
              : null,
          })),
      };
    });
    this.on(
      'POST',
      '/v1/rider/offers/{id}/accept',
      (ctx): Ok<'/v1/rider/offers/{id}/accept', 'post'> => {
        riderUser(ctx);
        const o = this.state.orders.find((x) => x.id === ctx.params.id);
        if (!o || o.delivery || o.status !== 'ready_for_pickup' || o.kind === 'shop' || !o.kind)
          throw conflict('offer_taken', 'Cette course a déjà été prise par un autre livreur');
        this.assignRider(o);
        this.notify(
          o.buyerId,
          o.kind === 'ride'
            ? 'ride_driver_coming'
            : o.kind === 'errand'
              ? 'errand_rider_assigned'
              : 'parcel_rider_assigned',
          o.kind === 'ride' ? 'Votre conducteur arrive' : 'Le livreur arrive',
          `Votre ${o.kind === 'ride' ? 'conducteur' : 'livreur'} arrive (${o.publicRef}) : saisissez son code dans l’application.`,
          `/commande/${o.id}`,
        );
        return this.mission(o);
      },
    );
    this.on('GET', '/v1/rider/deliveries', (ctx): Ok<'/v1/rider/deliveries', 'get'> => ({
      items: mine(riderUser(ctx))
        .filter((o) => ['assigned', 'picked_up', 'returning'].includes(o.delivery!.status))
        .sort((a, b) => a.delivery!.assignedAt.localeCompare(b.delivery!.assignedAt))
        .map((o) => this.mission(o)),
    }));
    this.on('GET', '/v1/rider/deliveries/{id}', (ctx): Ok<'/v1/rider/deliveries/{id}', 'get'> =>
      this.mission(riderOrder(ctx)),
    );
    this.on('GET', '/v1/rider/history', (ctx): Ok<'/v1/rider/history', 'get'> => {
      const days = ctx.query.get('period') === '30d' ? 30 : 7;
      const since = this.now().getTime() - days * 86_400_000;
      const done = mine(riderUser(ctx)).filter((o) => {
        const at = o.delivery!.deliveredAt ?? o.delivery!.returnedAt;
        return at && Date.parse(at) >= since;
      });
      const items = done
        .map((o) => {
          const d = o.delivery!;
          const at = (d.deliveredAt ?? d.returnedAt)!;
          return {
            orderId: o.id,
            publicRef: o.publicRef,
            from: this.shop(o.sellerId).shopName,
            to: this.zone(o.zoneId).name,
            outcome:
              d.status === 'delivered'
                ? ('delivered' as const)
                : d.returnedAt
                  ? ('returned' as const)
                  : ('failed' as const),
            at,
            minutes: d.pickedUpAt
              ? Math.round((Date.parse(at) - Date.parse(d.pickedUpAt)) / 60_000)
              : null,
            reason: d.failureReason,
          };
        })
        .sort((a, b) => b.at.localeCompare(a.at));
      const delivered = items.filter((i) => i.outcome === 'delivered');
      const minutes = delivered.map((i) => i.minutes).filter((m): m is number => m !== null);
      return {
        delivered: delivered.length,
        returned: items.filter((i) => i.outcome === 'returned').length,
        averageMinutes: minutes.length
          ? Math.round(minutes.reduce((n, m) => n + m, 0) / minutes.length)
          : null,
        items,
      };
    });
    this.on(
      'POST',
      '/v1/rider/deliveries/{id}/purchase',
      (ctx): Ok<'/v1/rider/deliveries/{id}/purchase', 'post'> => {
        const o = riderOrder(ctx);
        if (o.kind !== 'errand' || !o.errand)
          throw conflict('not_an_errand', "Ce n'est pas une course au marché");
        if (o.delivery!.status !== 'assigned' || o.errand.spent !== null)
          throw conflict('already_purchased', 'Achats déjà enregistrés');
        let settled;
        try {
          settled = errandSettlement(o.errand.budget, Number(ctx.body.spent));
        } catch (error) {
          if (error instanceof DomainError) throw new DemoError(422, error.code, error.message);
          throw error;
        }
        const receipt = this.state.uploads[String(ctx.body.uploadId)];
        if (!receipt) throw new DemoError(422, 'upload_missing', 'Photo du ticket introuvable');
        o.errand.spent = settled.spent;
        o.errand.receipt = receipt;
        o.errand.purchasedAt = this.iso();
        o.refundedAmount += settled.unused;
        o.delivery!.pickupConfirmedAt = this.iso();
        this.notify(
          o.buyerId,
          'errand_purchased',
          'Courses achetées',
          `Courses ${o.publicRef} achetées (${settled.spent} FCFA).${settled.unused ? ` ${settled.unused} FCFA vous sont remboursés.` : ''}`,
          `/commande/${o.id}`,
        );
        return { orderId: o.id, ...settled };
      },
    );
    this.on(
      'POST',
      '/v1/rider/deliveries/{id}/pickup',
      (ctx): Ok<'/v1/rider/deliveries/{id}/pickup', 'post'> => {
        const o = riderOrder(ctx);
        const d = o.delivery!;
        if (d.status !== 'assigned') throw conflict('invalid_transition', 'Colis déjà pris');
        if (!d.pickupConfirmedAt)
          throw conflict(
            'pickup_not_confirmed',
            'Le vendeur doit d’abord saisir votre code de retrait',
          );
        d.status = 'picked_up';
        d.pickedUpAt = this.iso();
        this.moveTo(o, 'in_delivery', 'rider_picked_up');
        this.notify(
          o.buyerId,
          'buyer_in_delivery',
          'Commande en route',
          `Votre commande ${o.publicRef} est en route.`,
          `/commande/${o.id}`,
        );
        // Course : le code de fin a déjà été envoyé au paiement (comme sur le serveur).
        if (o.kind !== 'ride' && o.kind !== 'errand') this.sendHandoverCode(o);
        return { id: o.id, status: o.status };
      },
    );
    this.on('POST', '/v1/rider/deliveries/{id}/position', (ctx) => {
      const o = riderOrder(ctx);
      const d = o.delivery!;
      if (d.status !== 'picked_up')
        throw conflict('not_on_the_way', 'Position partagée seulement pendant la course');
      d.position = {
        lat: Number(ctx.body.lat),
        lng: Number(ctx.body.lng),
        accuracy: ctx.body.accuracy === undefined ? null : Math.round(Number(ctx.body.accuracy)),
        at: this.iso(),
      };
      return undefined;
    });
    this.on(
      'POST',
      '/v1/rider/deliveries/{id}/arrived',
      (ctx): Ok<'/v1/rider/deliveries/{id}/arrived', 'post'> => {
        const o = riderOrder(ctx);
        const d = o.delivery!;
        if (d.status !== 'picked_up')
          throw conflict('invalid_transition', 'Prenez d’abord le colis');
        d.arrivedAt ??= this.iso();
        if (!d.contacts.some((c) => c.kind === 'sms'))
          d.contacts.push({ kind: 'sms', at: this.iso() });
        this.notify(
          o.buyerId,
          'buyer_rider_arrived',
          'Votre livreur est arrivé',
          `Le livreur de la commande ${o.publicRef} est devant chez vous.`,
          `/commande/${o.id}`,
        );
        return {
          arrivedAt: d.arrivedAt,
          absentAllowedAt: new Date(
            Date.parse(d.arrivedAt) + ABSENT_WAIT_MINUTES * 60_000,
          ).toISOString(),
        };
      },
    );
    this.on(
      'POST',
      '/v1/rider/deliveries/{id}/contact-attempt',
      (ctx): Ok<'/v1/rider/deliveries/{id}/contact-attempt', 'post', 201> => {
        const d = riderOrder(ctx).delivery!;
        if (!d.arrivedAt) throw conflict('not_arrived', 'Indiquez d’abord que vous êtes arrivé');
        d.contacts.push({ kind: 'call', at: this.iso() });
        return { recorded: true };
      },
      201,
    );
    this.on(
      'POST',
      '/v1/rider/deliveries/{id}/handover',
      (ctx): Ok<'/v1/rider/deliveries/{id}/handover', 'post'> => {
        const o = riderOrder(ctx);
        const d = o.delivery!;
        if (d.status !== 'picked_up')
          throw conflict('invalid_transition', 'Pas de remise à ce stade');
        if (d.handoverAttempts >= HANDOVER_MAX_ATTEMPTS)
          throw new DemoError(423, 'handover_locked', 'Trop de codes erronés : appelez le support');
        if (ctx.body.code !== o.handoverCode) {
          d.handoverAttempts += 1;
          throw new DemoError(422, 'invalid_handover_code', 'Code de remise incorrect');
        }
        d.status = 'delivered';
        d.deliveredAt = this.iso();
        d.position = null;
        o.deliveredAt = this.iso();
        o.disputeWindowEndsAt = this.iso(DISPUTE_WINDOW_HOURS * 3_600_000);
        this.moveTo(o, 'delivered', 'handover_confirmed');
        this.notify(
          o.buyerId,
          'buyer_delivered',
          'Commande remise',
          `Commande ${o.publicRef} remise. Vous avez 48 h pour signaler un problème.`,
          `/commande/${o.id}`,
        );
        return { id: o.id, status: o.status };
      },
    );
    this.on(
      'POST',
      '/v1/rider/deliveries/{id}/arrived-at-pickup-point',
      (ctx): Ok<'/v1/rider/deliveries/{id}/arrived-at-pickup-point', 'post'> => {
        const o = riderOrder(ctx);
        const d = o.delivery!;
        if (o.deliveryMode !== 'pickup_point' || d.status !== 'picked_up')
          throw new DemoError(
            422,
            'invalid_transition',
            'Cette course n’est pas pour un point relais',
          );
        d.status = 'at_pickup_point';
        d.position = null;
        this.moveTo(o, 'awaiting_collection', 'arrived_at_pickup_point');
        this.notify(
          o.buyerId,
          'buyer_awaiting_collection',
          'Colis au point relais',
          `Votre commande ${o.publicRef} vous attend au point relais.`,
          `/commande/${o.id}`,
        );
        return { id: o.id, status: o.status };
      },
    );
    this.on(
      'POST',
      '/v1/rider/deliveries/{id}/return',
      (ctx): Ok<'/v1/rider/deliveries/{id}/return', 'post'> => {
        const o = riderOrder(ctx);
        const d = o.delivery!;
        if (d.status !== 'picked_up' || !d.arrivedAt)
          throw conflict('invalid_transition', 'Indiquez d’abord que vous êtes arrivé');
        const absent = ctx.body.reason === 'absent';
        if (absent && this.now().getTime() < Date.parse(d.arrivedAt) + ABSENT_WAIT_MINUTES * 60_000)
          throw conflict(
            'absent_wait',
            `Attendez ${ABSENT_WAIT_MINUTES} minutes avant de déclarer le client absent`,
          );
        const note =
          typeof ctx.body.note === 'string' && ctx.body.note.trim()
            ? ` (${ctx.body.note.trim()})`
            : '';
        d.status = 'returning';
        d.returnCode = this.digits(4);
        d.position = null;
        d.failureReason = absent ? 'cliente absente' : `colis refusé${note}`;
        this.notify(
          o.buyerId,
          'buyer_delivery_returning',
          'Livraison manquée',
          `Le colis de la commande ${o.publicRef} repart chez le vendeur.`,
          `/commande/${o.id}`,
        );
        return this.mission(o);
      },
    );
    this.on(
      'POST',
      '/v1/rider/deliveries/{id}/returned',
      (ctx): Ok<'/v1/rider/deliveries/{id}/returned', 'post'> => {
        const o = riderOrder(ctx);
        const d = o.delivery!;
        if (d.status !== 'returning' || !d.returnConfirmedAt)
          throw conflict(
            'return_not_confirmed',
            'Le vendeur doit d’abord saisir le code de retour',
          );
        d.status = 'failed';
        d.returnedAt = this.iso();
        o.dispute = {
          id: this.deps.newId(),
          reason: 'not_received',
          description: `Livraison impossible : ${d.failureReason}, colis rendu au vendeur`,
          status: 'open',
          createdAt: this.iso(),
          sellerChoice: null,
          sellerMessage: null,
          sellerRespondedAt: null,
          buyerEvidenceCount: 0,
          sellerEvidenceCount: 0,
        };
        this.moveTo(o, 'disputed', 'delivery_failed');
        return { id: o.id, status: o.status };
      },
    );
    this.on(
      'POST',
      '/v1/rider/deliveries/{id}/incident',
      (ctx): Ok<'/v1/rider/deliveries/{id}/incident', 'post', 201> => {
        riderOrder(ctx);
        return { recorded: true };
      },
      201,
    );
  }
}

// ------------------------------------------------------------- utilitaires

function error(e: DemoError): DemoResponse {
  return {
    status: e.status,
    body: {
      error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) },
    },
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** « demo-photo:pagne-wax » → photo intégrée à l'application ; sinon l'adresse telle quelle. */
function photoUrl(url: string): string {
  return url.startsWith('demo-photo:') ? (DEMO_PHOTOS[url.slice(11)] ?? url) : url;
}

/** « Grâce Mabiala » → « Grâce M. ». */
function shortName(full: string | null): string | null {
  const parts = full?.trim().split(/\s+/).filter(Boolean) ?? [];
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0]! : `${parts[0]} ${parts.at(-1)![0]}.`;
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

function slugify(text: string): string {
  return (
    normalize(text)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'boutique'
  );
}

/** Jour calendaire à Brazzaville (UTC+1), pour « ventes du jour ». */
function congoDay(date: Date): string {
  return new Date(date.getTime() + 3_600_000).toISOString().slice(0, 10);
}

import type { ServicePrice } from './digital-services.js';
import { DomainError } from './errors.js';
import { congoDate } from './stays.js';

/**
 * Petites assurances (micro-assurance) : des formules simples, payées au mois par Mobile Money,
 * distribuées par Zandu pour un assureur partenaire qui porte le risque et règle les sinistres.
 * Zandu touche une commission de courtage sur chaque mensualité.
 */
export const INSURANCE = {
  /** Durées payables d'un coup (mois). */
  months: [1, 3, 6, 12] as const,
  /** Jours de grâce après l'échéance : le contrat reste couvert, le rappel insiste. */
  graceDays: 15,
  /** Rappel ce nombre de jours avant l'échéance. */
  reminderDays: 3,
  /** Photos jointes à une déclaration de sinistre (dégâts, facture, constat). */
  maxClaimPhotos: 4,
  /** Commission de courtage de Zandu, en pourcentage de la mensualité. */
  marginPercent: 10,
  /** Un mois de couverture compte 30 jours. */
  monthDays: 30,
  insurer: 'Assureur partenaire (démonstration)',
} as const;

export type InsuranceCategory = 'sante' | 'moto' | 'boutique' | 'obseques';

export interface InsurancePlan {
  id: string;
  name: string;
  category: InsuranceCategory;
  monthly: number;
  cover: string;
  ceiling: number;
  /** Délai avant de pouvoir déclarer un sinistre, à partir du premier paiement. */
  waitingDays: number;
  /** Information demandée à la souscription (plaque de la moto…), ou null. */
  detailLabel: string | null;
}

export const INSURANCE_PLANS: readonly InsurancePlan[] = [
  {
    id: 'sante-essentiel',
    name: 'Santé essentiel',
    category: 'sante',
    monthly: 3_000,
    cover: 'Consultations, examens et médicaments prescrits remboursés à 70 %.',
    ceiling: 300_000,
    waitingDays: 30,
    detailLabel: null,
  },
  {
    id: 'moto-tiers',
    name: 'Moto responsabilité civile',
    category: 'moto',
    monthly: 2_500,
    cover: 'Dommages causés aux autres par votre moto, piétons et passagers compris.',
    ceiling: 2_000_000,
    waitingDays: 0,
    detailLabel: 'Plaque d’immatriculation',
  },
  {
    id: 'boutique',
    name: 'Boutique et marchandises',
    category: 'boutique',
    monthly: 4_000,
    cover: 'Incendie, dégât des eaux et vol avec effraction du stock et du matériel.',
    ceiling: 1_500_000,
    waitingDays: 15,
    detailLabel: 'Adresse de la boutique',
  },
  {
    id: 'obseques',
    name: 'Obsèques famille',
    category: 'obseques',
    monthly: 1_500,
    cover: 'Capital versé à la famille pour les obsèques de l’assuré, du conjoint ou d’un enfant.',
    ceiling: 500_000,
    waitingDays: 90,
    detailLabel: null,
  },
];

export type PolicyState = 'pending' | 'active' | 'grace' | 'lapsed' | 'cancelled';

const DAY = 86_400_000;
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

export function insurancePlan(id: string): InsurancePlan {
  const plan = INSURANCE_PLANS.find((p) => p.id === id);
  if (!plan) throw new DomainError('unknown_plan', 'Formule inconnue');
  return plan;
}

/** Prix de `months` mois : l'assureur reçoit la prime moins la commission de Zandu. */
export function insurancePrice(plan: InsurancePlan, months: number): ServicePrice {
  if (!(INSURANCE.months as readonly number[]).includes(months))
    throw new DomainError('bad_months', `Payez 1, 3, 6 ou 12 mois`);
  const total = plan.monthly * months;
  const margin = Math.floor((total * INSURANCE.marginPercent) / 100);
  return { total, supplier: total - margin, margin };
}

/** Nouvelle échéance (AAAA-MM-JJ, inclusive) : on prolonge à partir d'aujourd'hui ou de l'échéance. */
export function extendPaidUntil(paidUntil: string | null, months: number, now: Date): string {
  const today = congoDate(now);
  const from = paidUntil && paidUntil >= today ? addDays(paidUntil, 1) : today;
  return addDays(from, months * INSURANCE.monthDays - 1);
}

/** État du contrat le jour `now` (heure de Brazzaville). */
export function policyState(paidUntil: string | null, cancelled: boolean, now: Date): PolicyState {
  if (cancelled) return 'cancelled';
  if (!paidUntil) return 'pending';
  const today = congoDate(now);
  if (today <= paidUntil) return 'active';
  if (today <= addDays(paidUntil, INSURANCE.graceDays)) return 'grace';
  return 'lapsed';
}

/** Rappel d'échéance : dans les `reminderDays` jours avant (ou pendant la grâce). */
export function premiumReminderDue(paidUntil: string, now: Date): boolean {
  const today = congoDate(now);
  return (
    today >= addDays(paidUntil, -INSURANCE.reminderDays) &&
    today <= addDays(paidUntil, INSURANCE.graceDays)
  );
}

/** Sinistre déclarable : contrat couvert ce jour-là, délai d'attente écoulé, pas dans le futur. */
export function checkClaim(
  plan: InsurancePlan,
  coveredFrom: string,
  paidUntil: string | null,
  occurredOn: string,
  now: Date,
): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(occurredOn))
    throw new DomainError('bad_claim_date', 'Date invalide');
  if (occurredOn > congoDate(now))
    throw new DomainError('bad_claim_date', 'Le sinistre ne peut pas être dans le futur');
  if (occurredOn < addDays(coveredFrom, plan.waitingDays))
    throw new DomainError(
      'waiting_period',
      `Couvert ${plan.waitingDays} jours après le premier paiement`,
    );
  if (!paidUntil || occurredOn > addDays(paidUntil, INSURANCE.graceDays))
    throw new DomainError('not_covered', 'Le contrat n’était pas à jour ce jour-là');
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Numéro d'attestation : ZA-XXXX-XXXX. */
export function certificateNumber(random: (n: number) => number): string {
  const part = () => Array.from({ length: 4 }, () => ALPHABET[random(ALPHABET.length)]).join('');
  return `ZA-${part()}-${part()}`;
}

import { DomainError } from './errors.js';

/**
 * Recharges et factures : crédit téléphonique, forfaits internet, factures (électricité
 * prépayée, eau, télévision). Le client paie le montant (et des frais pour une facture) ;
 * un fournisseur agréé exécute ; Zandu garde une marge.
 */
export type Operator = 'mtn' | 'airtel';
export type ServiceType = 'airtime' | 'data' | 'bill';

export interface DataBundle {
  id: string;
  operator: Operator;
  label: string;
  price: number;
}

export interface Biller {
  id: string;
  name: string;
  /** Ce que le client saisit : numéro de compteur, référence client, numéro de décodeur. */
  referenceLabel: string;
  referencePattern: RegExp;
  /** Électricité prépayée : le fournisseur rend un code à taper sur le compteur. */
  token: boolean;
  /** Montant libre (prépayé) ou montant dû renvoyé par le fournisseur. */
  freeAmount: boolean;
}

export const DIGITAL = {
  airtimeAmounts: [500, 1_000, 2_000, 5_000, 10_000],
  minAirtime: 100,
  maxAirtime: 50_000,
  /** Remise accordée par le fournisseur sur le crédit et les forfaits : la marge de Zandu. */
  topupDiscountPercent: 3,
  /** Frais de service d'une facture, payés par le client : la marge de Zandu. */
  billFee: 150,
  minBill: 500,
  maxBill: 500_000,
} as const;

export const DATA_BUNDLES: readonly DataBundle[] = [
  { id: 'mtn-1go-7j', operator: 'mtn', label: '1 Go · 7 jours', price: 1_000 },
  { id: 'mtn-3go-30j', operator: 'mtn', label: '3 Go · 30 jours', price: 3_000 },
  { id: 'mtn-10go-30j', operator: 'mtn', label: '10 Go · 30 jours', price: 8_000 },
  { id: 'airtel-1go-7j', operator: 'airtel', label: '1 Go · 7 jours', price: 1_000 },
  { id: 'airtel-4go-30j', operator: 'airtel', label: '4 Go · 30 jours', price: 3_000 },
  { id: 'airtel-12go-30j', operator: 'airtel', label: '12 Go · 30 jours', price: 8_000 },
];

export const BILLERS: readonly Biller[] = [
  {
    id: 'e2c-prepaid',
    name: 'E²C · électricité prépayée',
    referenceLabel: 'Numéro du compteur',
    referencePattern: /^\d{11}$/,
    token: true,
    freeAmount: true,
  },
  {
    id: 'lcde',
    name: 'LCDE · eau',
    referenceLabel: 'Référence client',
    referencePattern: /^[A-Z0-9]{6,12}$/,
    token: false,
    freeAmount: false,
  },
  {
    id: 'canal-plus',
    name: 'Canal+ · abonnement',
    referenceLabel: 'Numéro de décodeur',
    referencePattern: /^\d{14}$/,
    token: false,
    freeAmount: true,
  },
];

export interface ServicePrice {
  /** Ce que le client paie. */
  total: number;
  /** Ce qui revient au fournisseur. */
  supplier: number;
  /** Marge de Zandu. */
  margin: number;
}

const bad = (message: string) => new DomainError('invalid_service', message);

/** Prix d'un crédit ou d'un forfait : le client paie le prix affiché, Zandu garde la remise. */
export function topupPrice(amount: number): ServicePrice {
  const margin = Math.floor((amount * DIGITAL.topupDiscountPercent) / 100);
  return { total: amount, supplier: amount - margin, margin };
}

export function airtimeAmount(amount: number): number {
  if (!Number.isSafeInteger(amount) || amount < DIGITAL.minAirtime || amount > DIGITAL.maxAirtime)
    throw bad(`Crédit de ${DIGITAL.minAirtime} à ${DIGITAL.maxAirtime} FCFA`);
  return amount;
}

export function bundleById(id: string): DataBundle {
  const bundle = DATA_BUNDLES.find((b) => b.id === id);
  if (!bundle) throw bad('Forfait inconnu');
  return bundle;
}

export function billerById(id: string): Biller {
  const biller = BILLERS.find((b) => b.id === id);
  if (!biller) throw bad('Facturier inconnu');
  return biller;
}

/** Référence de facture vérifiée et mise en forme (majuscules, sans espaces). */
export function billReference(biller: Biller, reference: string): string {
  const clean = reference.replace(/\s+/g, '').toUpperCase();
  if (!biller.referencePattern.test(clean)) throw bad(`${biller.referenceLabel} invalide`);
  return clean;
}

/** Prix d'une facture : le montant va au facturier, les frais à Zandu. */
export function billPrice(amount: number): ServicePrice {
  if (!Number.isSafeInteger(amount) || amount < DIGITAL.minBill || amount > DIGITAL.maxBill)
    throw bad(`Facture de ${DIGITAL.minBill} à ${DIGITAL.maxBill} FCFA`);
  return { total: amount + DIGITAL.billFee, supplier: amount, margin: DIGITAL.billFee };
}

import { DomainError } from './errors.js';

/**
 * Vente directe agricole : un producteur (boutique de type « farm ») vend ses récoltes au
 * détail ou en gros, à l'unité qui se pratique au marché (kg, régime, sac, tas…). Les commandes
 * passent par le panier ordinaire : paiement bloqué chez Zandu jusqu'à la remise, livraison ou
 * retrait au point relais. Sa fiche dit d'où viennent les produits et quels jours il est au marché.
 */
export const FARM = {
  units: ['kg', 'regime', 'sac', 'tas', 'botte', 'panier', 'litre', 'douzaine', 'piece'] as const,
  crops: [
    'manioc',
    'banane',
    'legumes',
    'fruits',
    'arachide',
    'mais',
    'igname',
    'poisson',
    'volaille',
    'oeufs',
    'miel',
    'autre',
  ] as const,
  /** Une récolte de moins de ce nombre de jours est annoncée « fraîche ». */
  freshDays: 3,
  /** Date de récolte acceptée : au plus ce nombre de jours dans le passé, pas dans le futur. */
  maxHarvestAgeDays: 60,
  maxCrops: 6,
} as const;

export type FarmUnit = (typeof FARM.units)[number];
export type Crop = (typeof FARM.crops)[number];

const DAY_MS = 86_400_000;

/** Date de récolte « AAAA-MM-JJ » plausible : pas dans le futur, pas plus vieille que 60 jours. */
export function checkHarvestDate(date: string, now: Date): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)))
    throw new DomainError('bad_harvest_date', 'Date de récolte invalide');
  const at = Date.parse(`${date}T00:00:00Z`);
  if (at > now.getTime() + DAY_MS) throw new DomainError('bad_harvest_date', 'Récolte à venir');
  if (at < now.getTime() - FARM.maxHarvestAgeDays * DAY_MS)
    throw new DomainError('bad_harvest_date', 'Récolte trop ancienne');
  return date;
}

/** Récolte « fraîche » : cueillie il y a moins de 3 jours. */
export function isFresh(harvestedAt: string | null, now: Date): boolean {
  if (!harvestedAt) return false;
  return now.getTime() - Date.parse(`${harvestedAt}T00:00:00Z`) < FARM.freshDays * DAY_MS;
}

/** Cultures déclarées : connues, sans doublon, au plus 6. */
export function normalizeCrops(crops: readonly string[]): Crop[] {
  const out = [...new Set(crops)];
  if (!out.length || out.length > FARM.maxCrops || out.some((c) => !FARM.crops.includes(c as Crop)))
    throw new DomainError('bad_crops', 'Choisissez de 1 à 6 productions');
  return out as Crop[];
}

/** Jours de marché (1 = lundi … 7 = dimanche), triés, sans doublon. */
export function normalizeMarketDays(days: readonly number[]): number[] {
  const out = [...new Set(days)].sort((a, b) => a - b);
  if (out.some((d) => !Number.isInteger(d) || d < 1 || d > 7))
    throw new DomainError('bad_market_days', 'Jours de marché invalides');
  return out;
}

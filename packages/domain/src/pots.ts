import { DomainError } from './errors.js';
import { assertPositiveAmount } from './money.js';

/**
 * Cagnottes (mariage, deuil, anniversaire, projet) et tontines.
 *
 * Cagnotte : les dons passent par Zandu (Mobile Money, séquestre propre à la cagnotte) et sont
 * versés à l'organisateur à la clôture, frais de service déduits. Un don arrivé après la
 * clôture est remboursé.
 *
 * Tontine : Zandu ne détient PAS l'épargne. L'application tient le tour de rôle, rappelle les
 * échéances et garde la trace : chaque membre paie directement le bénéficiaire du tour (Mobile
 * Money, espèces), déclare son paiement, et le bénéficiaire confirme l'avoir reçu.
 */
export const POTS = {
  minDonation: 500,
  maxDonation: 1_000_000,
  maxGoal: 50_000_000,
  maxDays: 90,
  /** Frais de service prélevés à la clôture (points de base). */
  feeBps: 300,
  purposes: ['mariage', 'deuil', 'anniversaire', 'sante', 'projet', 'autre'] as const,
} as const;

export type PotPurpose = (typeof POTS.purposes)[number];

export const TONTINES = {
  minAmount: 1000,
  maxAmount: 2_000_000,
  minMembers: 2,
  maxMembers: 30,
  /** Rappel envoyé ce délai avant l'échéance d'un tour. */
  reminderHours: 24,
  frequencies: ['weekly', 'monthly'] as const,
} as const;

export type TontineFrequency = (typeof TONTINES.frequencies)[number];

/** Frais de service d'une cagnotte (arrondis à l'unité inférieure) et montant versé. */
export function potSettlement(collected: number): { fee: number; net: number } {
  assertPositiveAmount(collected, 'montant collecté');
  const fee = Math.floor((collected * POTS.feeBps) / 10_000);
  return { fee, net: collected - fee };
}

/** Code de partage : 6 caractères sans ambiguïté (pas de 0/O, 1/I/L). */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function shareCode(random: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < 6; i++) code += ALPHABET[Math.floor(random() * ALPHABET.length)];
  return code;
}

const DAY = 86_400_000;

/** Échéance du tour `round` (0 = premier) : départ + round semaines ou mois (même jour du mois). */
export function roundDueDate(start: string, frequency: TontineFrequency, round: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) throw new DomainError('bad_date', 'Date invalide');
  if (frequency === 'weekly')
    return new Date(Date.parse(`${start}T00:00:00Z`) + round * 7 * DAY).toISOString().slice(0, 10);
  const [y, m, d] = start.split('-').map(Number) as [number, number, number];
  const month = m - 1 + round;
  const year = y + Math.floor(month / 12);
  const mo = ((month % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, mo + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, mo, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Tour en cours à la date `today` : le premier tour dont l'échéance n'est pas passée. */
export function currentRound(
  start: string,
  frequency: TontineFrequency,
  rounds: number,
  today: string,
): number {
  for (let r = 0; r < rounds; r++) if (roundDueDate(start, frequency, r) >= today) return r;
  return rounds; // tous les tours sont passés
}

/** Mélange déterministe pour tirer l'ordre des tours (Fisher-Yates). */
export function drawOrder<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

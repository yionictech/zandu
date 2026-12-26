/**
 * Pharmacies de garde : la pharmacie déclare ses tours de garde (nuits, dimanches, jours
 * fériés) ; pendant une garde elle apparaît en tête de liste et accepte les commandes vite.
 * Seuls des produits sans ordonnance se vendent dans l'application.
 */
export const PHARMACY = {
  /** Quantité maximale d'un même produit par commande (pas de revente, pas de stock). */
  maxQuantityPerLine: 3,
  /** Délai d'acceptation d'une commande pendant une garde. */
  acceptMinutesOnDuty: 30,
  /** Une garde dure au plus une semaine. */
  maxDutyHours: 7 * 24,
  /** Gardes déclarées au plus deux mois à l'avance. */
  horizonDays: 60,
} as const;

export interface DutyPeriod {
  startsAt: Date;
  endsAt: Date;
}

/** Garde en cours à `at`, sinon null. */
export function currentDuty<T extends DutyPeriod>(duties: readonly T[], at: Date): T | null {
  return duties.find((d) => d.startsAt <= at && at < d.endsAt) ?? null;
}

/** Prochaine garde à venir après `at`, sinon null. */
export function nextDuty<T extends DutyPeriod>(duties: readonly T[], at: Date): T | null {
  return (
    [...duties]
      .filter((d) => d.startsAt > at)
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0] ?? null
  );
}

/** Contrôle d'une nouvelle garde : durée, horizon, pas de chevauchement. */
export function checkDuty(
  duty: DutyPeriod,
  existing: readonly DutyPeriod[],
  now: Date,
): 'ok' | 'invalid_period' | 'too_long' | 'too_far' | 'in_past' | 'overlap' {
  const ms = duty.endsAt.getTime() - duty.startsAt.getTime();
  if (!(ms > 0)) return 'invalid_period';
  if (ms > PHARMACY.maxDutyHours * 3_600_000) return 'too_long';
  if (duty.endsAt <= now) return 'in_past';
  if (duty.startsAt.getTime() - now.getTime() > PHARMACY.horizonDays * 86_400_000) return 'too_far';
  if (existing.some((d) => d.startsAt < duty.endsAt && duty.startsAt < d.endsAt)) return 'overlap';
  return 'ok';
}

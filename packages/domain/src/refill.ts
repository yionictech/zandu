/**
 * Gaz et eau livrés : bouteilles de gaz (échange de la bouteille vide, ou consigne pour une
 * première bouteille) et bidons d'eau, depuis les dépôts du rayon « Gaz et eau ». Un
 * abonnement rappelle au client de recommander tous les 7, 14, 21 ou 30 jours ; il paie
 * chaque recharge par Mobile Money (pas de prélèvement sans son accord).
 */
export const REFILL = {
  categorySlug: 'gaz-eau',
  everyDays: [7, 14, 21, 30] as const,
  /** Quantité maximale d'une recharge (bouteilles ou bidons). */
  maxQuantity: 4,
  /** Première échéance au plus tard dans 30 jours. */
  firstWithinDays: 30,
} as const;

export type RefillEvery = (typeof REFILL.everyDays)[number];

const DAY = 86_400_000;

/** Échéance suivante après une commande passée à `orderedAt`. */
export function nextRefillAt(orderedAt: Date, everyDays: number): Date {
  return new Date(orderedAt.getTime() + everyDays * DAY);
}

/** Rappel à envoyer : l'échéance est atteinte et aucun rappel n'est parti pour elle. */
export function refillReminderDue(nextAt: Date, remindedAt: Date | null, now: Date): boolean {
  return nextAt <= now && (remindedAt === null || remindedAt < nextAt);
}

/** Première échéance acceptable : aujourd'hui ou dans les 30 jours. */
export function validFirstRefill(firstAt: Date, now: Date): boolean {
  return (
    firstAt.getTime() >= now.getTime() - DAY &&
    firstAt.getTime() <= now.getTime() + REFILL.firstWithinDays * DAY
  );
}

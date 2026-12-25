import { DomainError } from './errors.js';

/**
 * Courses au marché : le client fixe un budget pour les achats ; il paie le budget et la course
 * (tarif de livraison du marché à chez lui + frais de courses). Le livreur avance l'argent au
 * marché ; ce qui n'est pas dépensé est remboursé au client dès le ticket saisi.
 */
export const ERRAND = {
  /** Frais de courses ajoutés au tarif de livraison, dont la part du livreur. */
  serviceFee: 500,
  courierExtra: 400,
  minBudget: 1_000,
  maxBudget: 100_000,
  maxLines: 30,
} as const;

export function assertBudget(budget: number): void {
  if (!Number.isSafeInteger(budget) || budget < ERRAND.minBudget || budget > ERRAND.maxBudget)
    throw new DomainError(
      'invalid_budget',
      `Budget de ${ERRAND.minBudget} à ${ERRAND.maxBudget} FCFA`,
    );
}

/** Montant dépensé saisi par le livreur : jamais plus que le budget ; reste à rembourser. */
export function errandSettlement(budget: number, spent: number): { spent: number; unused: number } {
  if (!Number.isSafeInteger(spent) || spent < 0)
    throw new DomainError('invalid_amount', 'Montant dépensé invalide');
  if (spent > budget)
    throw new DomainError(
      'over_budget',
      `Le ticket dépasse le budget du client (${budget} FCFA) : appelez-le avant d'acheter`,
      { budget },
    );
  return { spent, unused: budget - spent };
}

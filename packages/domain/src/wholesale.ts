import { DomainError } from './errors.js';

/**
 * Réassort chez les grossistes : prix au carton, unités par carton, minimum de cartons par
 * commande. La livraison est groupée : un seul frais de livraison par grossiste et par
 * commande, quel que soit le nombre de cartons.
 */
export const WHOLESALE = {
  minPackSize: 2,
  maxPackSize: 1000,
  /** Minimum de cartons qu'un grossiste peut exiger par produit. */
  maxMinQuantity: 50,
} as const;

/** Prix d'une unité dans un carton, arrondi au franc (affichage « 104 FCFA l'unité »). */
export function unitPriceInPack(packPrice: number, packSize: number | null): number | null {
  return packSize && packSize >= WHOLESALE.minPackSize ? Math.round(packPrice / packSize) : null;
}

/** Quantité commandée sous le minimum du grossiste : `below_minimum`. */
export function checkMinQuantity(quantity: number, minQuantity: number): void {
  if (quantity < minQuantity)
    throw new DomainError(
      'below_minimum',
      `Minimum ${minQuantity} carton${minQuantity > 1 ? 's' : ''} pour ce produit`,
      { minQuantity },
    );
}

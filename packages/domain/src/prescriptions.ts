import { DomainError } from './errors.js';

/**
 * Ordonnances en pharmacie : le client photographie son ordonnance et l'envoie à une pharmacie ;
 * le pharmacien répond par un devis ligne à ligne (ou refuse : produit indisponible, ordonnance
 * illisible ou périmée). Le client paie (argent bloqué), la pharmacie prépare, un livreur
 * remet le colis contre le code ; la pharmacie est payée après la remise, comme un achat.
 * La délivrance reste sous la responsabilité du pharmacien, qui contrôle l'ordonnance.
 */
export const PRESCRIPTIONS = {
  /** Photos d'une ordonnance (recto, verso, deuxième page). */
  maxPhotos: 3,
  maxLines: 20,
  maxQuantity: 20,
  maxUnitPrice: 500_000,
  /** Le devis reste payable 24 h (les stocks et les prix bougent). */
  quoteValidHours: 24,
  /** Demandes ouvertes par client (contre les envois en masse). */
  maxOpen: 5,
} as const;

export interface QuoteLine {
  name: string;
  quantity: number;
  unitPrice: number;
  /** Générique ou équivalent proposé à la place du produit prescrit. */
  substitute?: boolean;
}

/** Lignes du devis vérifiées et total ; `bad_quote` sinon. */
export function quoteTotal(lines: readonly QuoteLine[]): { lines: QuoteLine[]; total: number } {
  if (!lines.length || lines.length > PRESCRIPTIONS.maxLines)
    throw new DomainError('bad_quote', `Entre 1 et ${PRESCRIPTIONS.maxLines} lignes`);
  const clean = lines.map((l) => {
    const name = l.name.trim();
    if (name.length < 2 || name.length > 120)
      throw new DomainError('bad_quote', 'Nom du produit manquant ou trop long');
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > PRESCRIPTIONS.maxQuantity)
      throw new DomainError('bad_quote', `Quantité entre 1 et ${PRESCRIPTIONS.maxQuantity}`);
    if (
      !Number.isInteger(l.unitPrice) ||
      l.unitPrice < 1 ||
      l.unitPrice > PRESCRIPTIONS.maxUnitPrice
    )
      throw new DomainError('bad_quote', 'Prix unitaire invalide');
    return { name, quantity: l.quantity, unitPrice: l.unitPrice, substitute: !!l.substitute };
  });
  return { lines: clean, total: clean.reduce((s, l) => s + l.quantity * l.unitPrice, 0) };
}

/** Le devis peut-il encore être payé ? */
export function quoteStillValid(quotedAt: Date, now: Date): boolean {
  return now.getTime() - quotedAt.getTime() < PRESCRIPTIONS.quoteValidHours * 3_600_000;
}

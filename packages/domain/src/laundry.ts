/**
 * Pressing à domicile : le client choisit ses pièces au prix du pressing (chemise, pantalon,
 * costume, pagne, drap…) et un créneau de collecte ; il paie (séquestre). Le coursier du
 * pressing collecte le linge, le pressing le lave et le repasse, puis le rapporte : le client
 * donne alors son code de remise et le pressing est payé après la fenêtre de réclamation.
 */
export const LAUNDRY = {
  categorySlug: 'pressing',
  /** Commande minimale (le déplacement du coursier est compris dans les prix). */
  minOrder: 3_000,
  maxPiecesPerLine: 30,
  /** Créneau de collecte : de 7 h à 19 h, dans les 7 jours. */
  collectHours: [7, 19] as const,
  collectWithinDays: 7,
  /** Linge non collecté 24 h après le créneau : commande annulée et remboursée. */
  collectGraceHours: 24,
  /** Délai annoncé entre la collecte et le retour. */
  turnaroundHours: 48,
} as const;

export type LaundryStep = 'to_collect' | 'collected' | 'on_the_way' | 'returned';

/** Étape vue par le client et le pressing. */
export function laundryStep(l: {
  collectedAt: string | null;
  readyAt: string | null;
  returnedAt?: string | null;
}): LaundryStep {
  if (l.returnedAt) return 'returned';
  if (l.readyAt) return 'on_the_way';
  if (l.collectedAt) return 'collected';
  return 'to_collect';
}

/** Créneau acceptable : à venir, dans les 7 jours, entre 7 h et 19 h (heure de Brazzaville). */
export function validCollectSlot(at: Date, now: Date): boolean {
  if (at.getTime() < now.getTime() - 5 * 60_000) return false;
  if (at.getTime() > now.getTime() + LAUNDRY.collectWithinDays * 86_400_000) return false;
  const hour = (at.getUTCHours() + 1) % 24;
  return hour >= LAUNDRY.collectHours[0] && hour < LAUNDRY.collectHours[1];
}

/** Linge pas collecté à temps : la commande est annulée et remboursée. */
export function collectOverdue(collectAt: Date, collectedAt: Date | null, now: Date): boolean {
  return (
    collectedAt === null &&
    now.getTime() > collectAt.getTime() + LAUNDRY.collectGraceHours * 3_600_000
  );
}

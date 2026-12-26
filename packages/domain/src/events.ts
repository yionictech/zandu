/** Billetterie d'événements : concerts, matchs, spectacles, conférences. */
export const EVENTS = {
  categories: ['concert', 'sport', 'spectacle', 'conference', 'festival', 'autre'] as const,
  /** Billets par commande (un payeur, plusieurs entrées). */
  maxTicketsPerOrder: 10,
  /** Catégories de billets par événement (standard, VIP…). */
  maxTiers: 4,
  minPrice: 500,
  maxPrice: 500_000,
  maxQuota: 20_000,
  /** Annulation remboursée jusqu'à cette heure avant le début. */
  cancelUntilHours: 24,
  /** L'événement est « tenu » (billets remis, 48 h de réclamation) ce délai après le début. */
  heldAfterHours: 6,
  /** Les portes ouvrent : le contrôle des billets est accepté à partir de ce délai avant le début. */
  checkInFromHours: 6,
} as const;

export type EventCategory = (typeof EVENTS.categories)[number];

/** Le billet peut-il encore être annulé par l'acheteur (remboursé en entier) ? */
export function eventCancellable(startsAt: Date, now: Date): boolean {
  return startsAt.getTime() - now.getTime() >= EVENTS.cancelUntilHours * 3_600_000;
}

/** Le contrôle à l'entrée est-il ouvert (portes ouvertes, événement pas encore « tenu ») ? */
export function checkInOpen(startsAt: Date, now: Date): boolean {
  const t = now.getTime() - startsAt.getTime();
  return t >= -EVENTS.checkInFromHours * 3_600_000 && t < EVENTS.heldAfterHours * 3_600_000;
}

/** Contenu du QR code d'un billet : lu par le contrôleur, refusé pour un autre événement. */
export function ticketQr(eventId: string, code: string): string {
  return `ZANDU-BILLET:${eventId}:${code}`;
}

/** Code du billet lu dans un QR code ou saisi à la main (6 caractères). */
export function codeFromQr(scanned: string, eventId: string): string | null {
  const text = scanned.trim().toUpperCase();
  if (/^[A-Z0-9]{6}$/.test(text)) return text;
  const m = /^ZANDU-BILLET:([0-9A-F-]{36}):([A-Z0-9]{6})$/.exec(text);
  if (!m || m[1] !== eventId.toUpperCase()) return null;
  return m[2]!;
}

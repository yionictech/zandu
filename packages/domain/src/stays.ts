/**
 * Hôtels et maisons d'hôtes : le client réserve des nuits et paie d'avance (séquestre). À la
 * réception, l'hôte remet la clé contre le code du client : l'arrivée est confirmée, puis 48 h
 * de réclamation, puis l'hôte est payé. Le client n'est jamais venu : remboursé.
 */
export const STAYS = {
  maxNights: 30,
  /** Chambres identiques réservées dans une même commande. */
  maxRooms: 5,
  /** Réservation possible jusqu'à ce nombre de jours à l'avance. */
  maxAdvanceDays: 180,
  minPrice: 3_000,
  maxPrice: 1_000_000,
  maxQuantity: 200,
  maxGuests: 10,
  /** Heures de Brazzaville (UTC+1) : arrivée à partir de 14 h, départ avant 12 h. */
  arrivalHour: 14,
  departureHour: 12,
  /** Annulation remboursée jusqu'à ce délai avant l'heure d'arrivée. */
  cancelUntilHours: 48,
  /** Arrivée non confirmée ce délai après l'heure d'arrivée : réservation annulée, remboursée. */
  noShowAfterHours: 24,
  amenities: [
    'wifi',
    'clim',
    'eau_chaude',
    'petit_dejeuner',
    'parking',
    'groupe',
    'piscine',
    'tv',
  ] as const,
} as const;

export type StayAmenity = (typeof STAYS.amenities)[number];

const DAY = 86_400_000;
const CONGO_OFFSET = 3_600_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Date du jour à Brazzaville (AAAA-MM-JJ). */
export function congoDate(at: Date): string {
  return new Date(at.getTime() + CONGO_OFFSET).toISOString().slice(0, 10);
}

const dayStart = (date: string) => new Date(`${date}T00:00:00Z`).getTime() - CONGO_OFFSET;

/** Heure d'arrivée (14 h à Brazzaville) du jour d'arrivée. */
export function arrivalAt(checkIn: string): Date {
  return new Date(dayStart(checkIn) + STAYS.arrivalHour * 3_600_000);
}

/** Heure de départ (12 h à Brazzaville) du jour de départ. */
export function departureAt(checkOut: string): Date {
  return new Date(dayStart(checkOut) + STAYS.departureHour * 3_600_000);
}

/** Nombre de nuits entre l'arrivée et le départ (dates AAAA-MM-JJ). */
export function stayNights(checkIn: string, checkOut: string): number {
  return Math.round((dayStart(checkOut) - dayStart(checkIn)) / DAY);
}

/** Les nuits du séjour, une date par nuit (la veille du départ comprise). */
export function nightsOf(checkIn: string, checkOut: string): string[] {
  const n = stayNights(checkIn, checkOut);
  return Array.from({ length: Math.max(0, n) }, (_, i) =>
    new Date(dayStart(checkIn) + CONGO_OFFSET + i * DAY).toISOString().slice(0, 10),
  );
}

export type StayDatesError = 'bad_dates' | 'in_past' | 'too_long' | 'too_far';

/** Dates de séjour valables ? (arrivée aujourd'hui au plus tôt, 30 nuits, 180 jours) */
export function stayDatesError(
  checkIn: string,
  checkOut: string,
  now: Date,
): StayDatesError | null {
  if (!DATE.test(checkIn) || !DATE.test(checkOut) || Number.isNaN(dayStart(checkIn)))
    return 'bad_dates';
  const nights = stayNights(checkIn, checkOut);
  if (!Number.isFinite(nights) || nights < 1) return 'bad_dates';
  if (checkIn < congoDate(now)) return 'in_past';
  if (nights > STAYS.maxNights) return 'too_long';
  if (dayStart(checkIn) - now.getTime() > STAYS.maxAdvanceDays * DAY) return 'too_far';
  return null;
}

/** Le client peut-il encore annuler (remboursé en entier) ? */
export function stayCancellable(checkIn: string, now: Date): boolean {
  return arrivalAt(checkIn).getTime() - now.getTime() >= STAYS.cancelUntilHours * 3_600_000;
}

/** L'hôte peut-il confirmer l'arrivée (à partir du jour d'arrivée, avant l'annulation) ? */
export function arrivalOpen(checkIn: string, now: Date): boolean {
  return now.getTime() >= dayStart(checkIn) && !stayNoShow(checkIn, now);
}

/** Client jamais arrivé : 24 h après l'heure d'arrivée, la réservation est annulée. */
export function stayNoShow(checkIn: string, now: Date): boolean {
  return now.getTime() >= arrivalAt(checkIn).getTime() + STAYS.noShowAfterHours * 3_600_000;
}

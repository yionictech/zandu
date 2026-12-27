import { congoDate, stayNights } from './stays.js';

/**
 * Location de voitures, avec ou sans chauffeur, à la journée. Le client paie d'avance
 * (séquestre). Le loueur remet les clés contre le code du client (retrait), puis confirme le
 * retour du véhicule : 48 h de réclamation, puis le loueur est payé. La caution se règle sur
 * place, auprès du loueur (montant affiché à la réservation).
 */
export const RENTALS = {
  maxDays: 30,
  maxAdvanceDays: 90,
  minPrice: 10_000,
  maxPrice: 500_000,
  maxDriverPrice: 100_000,
  maxDeposit: 2_000_000,
  /** Retrait à partir de 8 h (heure de Brazzaville) le premier jour, retour à 8 h le dernier. */
  pickupHour: 8,
  /** Annulation remboursée jusqu'à ce délai avant l'heure de retrait. */
  cancelUntilHours: 24,
  /** Véhicule pas retiré ce délai après l'heure de retrait : annulé, remboursé. */
  noShowAfterHours: 24,
  categories: ['citadine', 'berline', 'suv', 'pickup', 'minibus'] as const,
} as const;

export type VehicleCategory = (typeof RENTALS.categories)[number];
/** Chauffeur : jamais, au choix du client, toujours (véhicule loué avec son chauffeur). */
export type DriverOption = 'no' | 'optional' | 'always';

const CONGO_OFFSET = 3_600_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dayStart = (date: string) => new Date(`${date}T00:00:00Z`).getTime() - CONGO_OFFSET;

/** Nombre de jours de location entre le retrait et le retour (dates AAAA-MM-JJ). */
export function rentalDays(start: string, end: string): number {
  return stayNights(start, end);
}

/** Heure de retrait (8 h à Brazzaville) du premier jour. */
export function pickupAt(start: string): Date {
  return new Date(dayStart(start) + RENTALS.pickupHour * 3_600_000);
}

export type RentalDatesError = 'bad_dates' | 'in_past' | 'too_long' | 'too_far';

export function rentalDatesError(start: string, end: string, now: Date): RentalDatesError | null {
  if (!DATE.test(start) || !DATE.test(end) || Number.isNaN(dayStart(start))) return 'bad_dates';
  const days = rentalDays(start, end);
  if (!Number.isFinite(days) || days < 1) return 'bad_dates';
  if (start < congoDate(now)) return 'in_past';
  if (days > RENTALS.maxDays) return 'too_long';
  if (dayStart(start) - now.getTime() > RENTALS.maxAdvanceDays * 86_400_000) return 'too_far';
  return null;
}

/** Prix : jours × (prix du véhicule + chauffeur s'il est pris). */
export function rentalTotal(days: number, price: number, driverPrice: number, driver: boolean) {
  return days * (price + (driver ? driverPrice : 0));
}

/** Avec chauffeur ? « always » l'impose, « no » l'interdit, « optional » suit le client. */
export function withDriver(option: DriverOption, wanted: boolean): boolean | null {
  if (option === 'always') return true;
  if (option === 'no') return wanted ? null : false;
  return wanted;
}

export function rentalCancellable(start: string, now: Date): boolean {
  return pickupAt(start).getTime() - now.getTime() >= RENTALS.cancelUntilHours * 3_600_000;
}

/** Le loueur peut remettre les clés à partir du premier jour, tant que la location tient. */
export function pickupOpen(start: string, now: Date): boolean {
  return now.getTime() >= dayStart(start) && !rentalNoShow(start, now);
}

export function rentalNoShow(start: string, now: Date): boolean {
  return now.getTime() >= pickupAt(start).getTime() + RENTALS.noShowAfterHours * 3_600_000;
}

/** Deux locations du même véhicule se chevauchent-elles ? (le jour du retour reste libre) */
export function rentalsOverlap(
  a: { start: string; end: string },
  b: { start: string; end: string },
): boolean {
  return a.start < b.end && b.start < a.end;
}

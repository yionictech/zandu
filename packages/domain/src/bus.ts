/** Billets de bus interurbains. */
export const BUS = {
  /** Places par réservation (un payeur, plusieurs passagers). */
  maxSeatsPerBooking: 5,
  /** Annulation remboursée jusqu'à cette heure avant le départ. */
  cancelUntilHours: 2,
  /** Le car est considéré parti (billets « remis ») ce délai après l'heure prévue. */
  departedAfterMinutes: 30,
  minFare: 1_000,
  maxFare: 100_000,
  minSeats: 8,
  maxSeats: 90,
  cities: [
    'Brazzaville',
    'Pointe-Noire',
    'Dolisie',
    'Nkayi',
    'Madingou',
    'Owando',
    'Oyo',
    'Ouesso',
    'Sibiti',
    'Impfondo',
  ],
} as const;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Code du billet à montrer au contrôleur : 6 caractères sans 0/O ni 1/I. */
export function ticketCode(random: (n: number) => number): string {
  let code = '';
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[random(CODE_ALPHABET.length)];
  return code;
}

/** Premières places libres d'un car de `total` places. */
export function freeSeats(total: number, taken: readonly number[], count: number): number[] {
  const busy = new Set(taken);
  const seats: number[] = [];
  for (let n = 1; n <= total && seats.length < count; n++) if (!busy.has(n)) seats.push(n);
  return seats;
}

/**
 * Covoiturage entre villes : un particulier vérifié propose les places libres de sa voiture.
 * Même réservation que le bus (places payées d'avance, code par passager, montré au départ),
 * avec moins de places et des prix plus bas.
 */
export const CARPOOL = {
  minSeats: 1,
  maxSeats: 7,
  minFare: 500,
  maxFare: 50_000,
} as const;

export type TripMode = 'bus' | 'carpool' | 'train';

/**
 * Billets de train : la compagnie ferroviaire publie un départ par classe (1re, 2e) ; même
 * réservation que le bus (places payées d'avance, un code par passager, contrôle à quai).
 * La place est donnée en voiture et numéro : « Voiture B2 · place 17 ».
 */
export const TRAIN = {
  classes: ['first', 'second'] as const,
  /** Gares de la ligne Pointe-Noire – Brazzaville. */
  stations: ['Pointe-Noire', 'Dolisie', 'Nkayi', 'Madingou', 'Brazzaville'] as const,
  minSeats: 20,
  maxSeats: 600,
  minFare: 2_000,
  maxFare: 100_000,
  /** Places par voiture et lettre des voitures, selon la classe. */
  coach: { first: { seats: 40, letter: 'A' }, second: { seats: 80, letter: 'B' } },
} as const;
export type TravelClass = (typeof TRAIN.classes)[number];

/** Place n d'un départ de train : voiture (A1, B2…) et numéro dans la voiture. */
export function trainSeat(
  seat: number,
  travelClass: TravelClass,
): { coach: string; place: number } {
  const { seats, letter } = TRAIN.coach[travelClass];
  return { coach: `${letter}${Math.ceil(seat / seats)}`, place: ((seat - 1) % seats) + 1 };
}

/** Place en toutes lettres : « place 5 », ou « voiture B2, place 17 » dans un train. */
export function seatLabel(seat: number, travelClass?: TravelClass | null): string {
  if (!travelClass) return `place ${seat}`;
  const s = trainSeat(seat, travelClass);
  return `voiture ${s.coach}, place ${s.place}`;
}

/** Limites de places et de prix d'un départ : car, voiture ou train. */
export function tripLimits(mode: TripMode) {
  if (mode === 'carpool') return CARPOOL;
  if (mode === 'train') return TRAIN;
  return {
    minSeats: BUS.minSeats,
    maxSeats: BUS.maxSeats,
    minFare: BUS.minFare,
    maxFare: BUS.maxFare,
  };
}

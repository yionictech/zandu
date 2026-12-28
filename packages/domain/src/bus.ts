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

export type TripMode = 'bus' | 'carpool';

/** Limites de places et de prix d'un départ, selon qu'il s'agit d'un car ou d'une voiture. */
export function tripLimits(mode: TripMode) {
  return mode === 'carpool'
    ? CARPOOL
    : {
        minSeats: BUS.minSeats,
        maxSeats: BUS.maxSeats,
        minFare: BUS.minFare,
        maxFare: BUS.maxFare,
      };
}

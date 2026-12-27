import { DomainError } from './errors.js';
import { lessonStart, weekday } from './lessons.js';
import { congoDate } from './stays.js';

/**
 * Santé : rendez-vous chez le médecin. Un cabinet (boutique de type « clinic ») publie ses
 * heures de consultation par jour de la semaine et ses actes (consultation, contrôle…) avec
 * leur durée et leur prix. Le patient choisit un créneau libre et paie soit d'avance par
 * Mobile Money (séquestre : le médecin est payé après la consultation), soit sur place (rien ne
 * passe par Zandu). Rappel la veille ; annulation jusqu'à 2 h avant (remboursée si payée).
 */
export const HEALTH = {
  minPrice: 2000,
  maxPrice: 200_000,
  durations: [15, 20, 30, 45, 60] as const,
  maxAdvanceDays: 30,
  cancelUntilHours: 2,
  /** Rappel envoyé ce délai avant le rendez-vous. */
  reminderHours: 24,
  /** Consultation payée d'avance jamais marquée faite ce délai après l'heure : remboursée. */
  unconfirmedAfterHours: 48,
  maxRanges: 21,
  specialties: [
    'generaliste',
    'pediatre',
    'gynecologue',
    'dentiste',
    'ophtalmologue',
    'dermatologue',
    'cardiologue',
    'autre',
  ] as const,
  payments: ['both', 'online', 'onsite'] as const,
} as const;

export type Specialty = (typeof HEALTH.specialties)[number];
export type ClinicPayment = (typeof HEALTH.payments)[number];
/** Plage de consultation : jour (1 = lundi … 7 = dimanche), de « HH:MM » à « HH:MM ». */
export interface ClinicHours {
  day: number;
  from: string;
  to: string;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = 86_400_000;
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const timeOf = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Plages saisies par le cabinet : valides, début avant fin, sans chevauchement, triées. */
export function normalizeHours(hours: ClinicHours[]): ClinicHours[] {
  const out = hours.map((h) => {
    if (
      !Number.isInteger(h.day) ||
      h.day < 1 ||
      h.day > 7 ||
      !TIME.test(h.from) ||
      !TIME.test(h.to) ||
      minutesOf(h.from) >= minutesOf(h.to)
    )
      throw new DomainError('bad_hours', 'Plage horaire invalide');
    return { day: h.day, from: h.from, to: h.to };
  });
  if (!out.length || out.length > HEALTH.maxRanges)
    throw new DomainError('bad_hours', `Entre 1 et ${HEALTH.maxRanges} plages`);
  out.sort((a, b) => a.day - b.day || a.from.localeCompare(b.from));
  for (let i = 1; i < out.length; i++)
    if (out[i]!.day === out[i - 1]!.day && out[i]!.from < out[i - 1]!.to)
      throw new DomainError('bad_hours', 'Deux plages se chevauchent');
  return out;
}

/** Heures de début possibles un jour donné, pour un acte de `minutes` minutes. */
export function daySlots(date: string, hours: ClinicHours[], minutes: number): string[] {
  const d = weekday(date);
  const out: string[] = [];
  for (const h of hours.filter((x) => x.day === d))
    for (let m = minutesOf(h.from); m + minutes <= minutesOf(h.to); m += minutes)
      out.push(timeOf(m));
  return out;
}

/**
 * Début d'un rendez-vous demandé : le créneau doit tomber dans les heures du cabinet, au moins
 * 30 minutes après maintenant et au plus `maxAdvanceDays` jours plus tard.
 */
export function appointmentStart(
  date: string,
  time: string,
  hours: ClinicHours[],
  minutes: number,
  now: Date,
): Date {
  if (!daySlots(date, hours, minutes).includes(time))
    throw new DomainError('slot_unavailable', 'Ce créneau n’est pas proposé par le cabinet');
  const start = lessonStart(date, time);
  if (start.getTime() < now.getTime() + 30 * 60_000)
    throw new DomainError('in_past', 'Choisissez un créneau dans plus de 30 minutes');
  if (date > congoDate(new Date(now.getTime() + HEALTH.maxAdvanceDays * DAY)))
    throw new DomainError('too_far', `Rendez-vous dans les ${HEALTH.maxAdvanceDays} jours`);
  return start;
}

export const appointmentCancellable = (startsAt: Date, now: Date) =>
  startsAt.getTime() - now.getTime() >= HEALTH.cancelUntilHours * 3_600_000;

/** Rappel à envoyer : rendez-vous dans moins de 24 h (et pas encore commencé). */
export const reminderDue = (startsAt: Date, now: Date) =>
  startsAt.getTime() > now.getTime() &&
  startsAt.getTime() - now.getTime() <= HEALTH.reminderHours * 3_600_000;

/** Le médecin marque la consultation faite à partir de l'heure du rendez-vous. */
export const appointmentDoneOpen = (startsAt: Date, now: Date) =>
  now.getTime() >= startsAt.getTime();

export const appointmentUnconfirmed = (startsAt: Date, now: Date) =>
  now.getTime() > startsAt.getTime() + HEALTH.unconfirmedAfterHours * 3_600_000;

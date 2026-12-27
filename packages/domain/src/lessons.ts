import { DomainError } from './errors.js';
import { congoDate } from './stays.js';

/**
 * Cours et soutien scolaire. Un professeur (boutique de type « tutoring ») propose des cours :
 * matière, niveau, lieu (chez l'élève, en ligne, chez le professeur), durée, prix d'une séance
 * et créneaux de la semaine. Le parent réserve une séance ou un forfait (4 ou 8 séances, une par
 * semaine au même créneau) et paie tout d'avance par Mobile Money : chaque séance est une
 * commande du même panier, en séquestre. Après l'heure de fin, le professeur marque la séance
 * faite : 48 h de réclamation pour le parent, puis le professeur est payé pour cette séance.
 * Séance annulable (remboursée) jusqu'à 24 h avant ; jamais marquée faite : remboursée.
 */
export const LESSONS = {
  minPrice: 1000,
  maxPrice: 100_000,
  durations: [60, 90, 120] as const,
  packs: [1, 4, 8] as const,
  /** Premier cours au plus tard dans ce délai. */
  maxAdvanceDays: 60,
  cancelUntilHours: 24,
  /** Séance pas marquée faite ce délai après sa fin : remboursée au parent. */
  unconfirmedAfterHours: 48,
  maxSlots: 21,
  subjects: [
    'maths',
    'francais',
    'anglais',
    'physique',
    'svt',
    'informatique',
    'musique',
    'autre',
  ] as const,
  levels: ['primaire', 'college', 'lycee', 'superieur', 'adulte'] as const,
  modes: ['home', 'online', 'tutor'] as const,
} as const;

export type LessonSubject = (typeof LESSONS.subjects)[number];
export type LessonLevel = (typeof LESSONS.levels)[number];
export type LessonMode = (typeof LESSONS.modes)[number];
/** Créneau de la semaine : jour (1 = lundi … 7 = dimanche) et heure de début « HH:MM ». */
export interface LessonSlot {
  day: number;
  time: string;
}

const CONGO_OFFSET = 3_600_000;
const DAY = 86_400_000;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Jour de la semaine d'une date (1 = lundi … 7 = dimanche). */
export function weekday(date: string): number {
  const d = new Date(`${date}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** Heure de début d'une séance (heure de Brazzaville). */
export function lessonStart(date: string, time: string): Date {
  if (!DATE.test(date) || !TIME.test(time)) throw new DomainError('bad_slot', 'Créneau invalide');
  return new Date(Date.parse(`${date}T${time}:00Z`) - CONGO_OFFSET);
}

export const lessonEnd = (startsAt: Date, minutes: number) =>
  new Date(startsAt.getTime() + minutes * 60_000);

/** Créneaux saisis par le professeur : jours 1 à 7, heures valides, sans doublon. */
export function normalizeSlots(slots: LessonSlot[]): LessonSlot[] {
  const seen = new Set<string>();
  const out: LessonSlot[] = [];
  for (const s of slots) {
    if (!Number.isInteger(s.day) || s.day < 1 || s.day > 7 || !TIME.test(s.time))
      throw new DomainError('bad_slot', 'Créneau invalide');
    const key = `${s.day}-${s.time}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ day: s.day, time: s.time });
    }
  }
  if (!out.length || out.length > LESSONS.maxSlots)
    throw new DomainError('bad_slot', `Entre 1 et ${LESSONS.maxSlots} créneaux`);
  return out.sort((a, b) => a.day - b.day || a.time.localeCompare(b.time));
}

/**
 * Séances d'un forfait : `count` semaines de suite au même créneau, à partir de `first`.
 * Erreur si le créneau n'est pas proposé, si la première séance est passée (ou commence dans
 * moins d'une heure) ou trop lointaine.
 */
export function lessonSchedule(
  first: string,
  time: string,
  count: number,
  slots: LessonSlot[],
  now: Date,
): Date[] {
  if (!(LESSONS.packs as readonly number[]).includes(count))
    throw new DomainError('bad_pack', 'Forfait de 1, 4 ou 8 séances');
  if (!slots.some((s) => s.day === weekday(first) && s.time === time))
    throw new DomainError('slot_unavailable', 'Ce créneau n’est pas proposé par le professeur');
  const start = lessonStart(first, time);
  if (start.getTime() < now.getTime() + 3_600_000)
    throw new DomainError('in_past', 'Choisissez une séance qui commence dans plus d’une heure');
  if (first > congoDate(new Date(now.getTime() + LESSONS.maxAdvanceDays * DAY)))
    throw new DomainError('too_far', `Premier cours dans les ${LESSONS.maxAdvanceDays} jours`);
  return Array.from({ length: count }, (_, i) => new Date(start.getTime() + i * 7 * DAY));
}

export const lessonCancellable = (startsAt: Date, now: Date) =>
  startsAt.getTime() - now.getTime() >= LESSONS.cancelUntilHours * 3_600_000;

/** Le professeur marque la séance faite à partir de son heure de fin. */
export const lessonDoneOpen = (startsAt: Date, minutes: number, now: Date) =>
  now.getTime() >= lessonEnd(startsAt, minutes).getTime();

export const lessonUnconfirmed = (startsAt: Date, minutes: number, now: Date) =>
  now.getTime() >
  lessonEnd(startsAt, minutes).getTime() + LESSONS.unconfirmedAfterHours * 3_600_000;

/** Deux séances d'un même professeur se chevauchent-elles ? */
export const lessonsOverlap = (aStart: Date, aMinutes: number, bStart: Date, bMinutes: number) =>
  aStart.getTime() < lessonEnd(bStart, bMinutes).getTime() &&
  bStart.getTime() < lessonEnd(aStart, aMinutes).getTime();

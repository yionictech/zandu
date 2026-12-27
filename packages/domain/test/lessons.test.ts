import { describe, expect, it } from 'vitest';
import {
  lessonCancellable,
  lessonDoneOpen,
  lessonSchedule,
  lessonStart,
  lessonsOverlap,
  lessonUnconfirmed,
  normalizeSlots,
  weekday,
} from '../src/lessons.js';

const now = new Date('2027-01-04T08:00:00Z'); // lundi 9 h à Brazzaville
const slots = normalizeSlots([
  { day: 3, time: '17:00' },
  { day: 6, time: '09:00' },
  { day: 3, time: '17:00' },
]);

describe('cours et soutien scolaire', () => {
  it('créneaux et jours de la semaine', () => {
    expect(slots).toHaveLength(2);
    expect(weekday('2027-01-06')).toBe(3);
    expect(weekday('2027-01-10')).toBe(7);
    expect(lessonStart('2027-01-06', '17:00').toISOString()).toBe('2027-01-06T16:00:00.000Z');
    expect(() => normalizeSlots([{ day: 8, time: '10:00' }])).toThrow();
    expect(() => normalizeSlots([])).toThrow();
  });

  it('forfait : une séance par semaine au même créneau', () => {
    const dates = lessonSchedule('2027-01-06', '17:00', 4, slots, now);
    expect(dates.map((d) => d.toISOString().slice(0, 10))).toEqual([
      '2027-01-06',
      '2027-01-13',
      '2027-01-20',
      '2027-01-27',
    ]);
    expect(() => lessonSchedule('2027-01-07', '17:00', 1, slots, now)).toThrow(/proposé/);
    expect(() => lessonSchedule('2027-01-06', '17:00', 3, slots, now)).toThrow();
    expect(() => lessonSchedule('2026-12-30', '17:00', 1, slots, now)).toThrow();
    expect(() => lessonSchedule('2027-06-02', '17:00', 1, slots, now)).toThrow(/60 jours/);
  });

  it('annulation, séance faite, séance jamais confirmée, chevauchement', () => {
    const start = lessonStart('2027-01-06', '17:00');
    expect(lessonCancellable(start, now)).toBe(true);
    expect(lessonCancellable(start, new Date(start.getTime() - 3_600_000))).toBe(false);
    expect(lessonDoneOpen(start, 90, new Date(start.getTime() + 60 * 60_000))).toBe(false);
    expect(lessonDoneOpen(start, 90, new Date(start.getTime() + 90 * 60_000))).toBe(true);
    expect(lessonUnconfirmed(start, 60, new Date(start.getTime() + 50 * 3_600_000))).toBe(true);
    const later = new Date(start.getTime() + 60 * 60_000);
    expect(lessonsOverlap(start, 90, later, 60)).toBe(true);
    expect(lessonsOverlap(start, 60, later, 60)).toBe(false);
  });
});

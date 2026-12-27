import { describe, expect, it } from 'vitest';
import {
  appointmentCancellable,
  appointmentStart,
  daySlots,
  normalizeHours,
  reminderDue,
} from '../src/health.js';

const now = new Date('2026-10-29T09:00:00Z'); // jeudi 10 h à Brazzaville

describe('Rendez-vous médecin', () => {
  it('découpe les heures du cabinet en créneaux de la durée de l’acte', () => {
    const hours = normalizeHours([
      { day: 5, from: '14:00', to: '15:00' },
      { day: 5, from: '08:00', to: '09:10' },
    ]);
    expect(hours[0]!.from).toBe('08:00');
    expect(daySlots('2026-10-30', hours, 30)).toEqual(['08:00', '08:30', '14:00', '14:30']);
    expect(daySlots('2026-10-31', hours, 30)).toEqual([]);
    expect(() => normalizeHours([{ day: 1, from: '10:00', to: '09:00' }])).toThrow('Plage');
    expect(() =>
      normalizeHours([
        { day: 1, from: '08:00', to: '12:00' },
        { day: 1, from: '11:00', to: '13:00' },
      ]),
    ).toThrow('chevauchent');
  });

  it('refuse un créneau hors des heures, trop proche ou trop lointain', () => {
    const hours = [{ day: 4, from: '08:00', to: '18:00' }];
    expect(() => appointmentStart('2026-10-29', '09:30', hours, 30, now)).toThrow('30 minutes');
    expect(appointmentStart('2026-10-29', '11:00', hours, 30, now).toISOString()).toBe(
      '2026-10-29T10:00:00.000Z',
    );
    expect(() => appointmentStart('2026-10-29', '11:10', hours, 30, now)).toThrow('proposé');
    expect(() => appointmentStart('2026-12-03', '11:00', hours, 30, now)).toThrow('30 jours');
  });

  it('annulation jusqu’à 2 h avant, rappel dans les 24 h', () => {
    const at = new Date('2026-10-29T12:00:00Z');
    expect(appointmentCancellable(at, now)).toBe(true);
    expect(appointmentCancellable(at, new Date('2026-10-29T10:30:00Z'))).toBe(false);
    expect(reminderDue(at, now)).toBe(true);
    expect(reminderDue(new Date('2026-10-31T12:00:00Z'), now)).toBe(false);
  });
});

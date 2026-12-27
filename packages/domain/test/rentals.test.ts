import { describe, expect, it } from 'vitest';
import {
  pickupAt,
  pickupOpen,
  rentalCancellable,
  rentalDatesError,
  rentalDays,
  rentalNoShow,
  rentalsOverlap,
  rentalTotal,
  withDriver,
} from '../src/rentals.js';

const now = new Date('2027-01-10T10:00:00Z');
const h = (d: string, n: number) => new Date(pickupAt(d).getTime() + n * 3_600_000);

describe('location de voitures', () => {
  it('jours, prix, chauffeur', () => {
    expect(rentalDays('2027-01-10', '2027-01-13')).toBe(3);
    expect(rentalTotal(3, 30_000, 10_000, true)).toBe(120_000);
    expect(rentalTotal(3, 30_000, 10_000, false)).toBe(90_000);
    expect(withDriver('always', false)).toBe(true);
    expect(withDriver('no', true)).toBeNull();
    expect(withDriver('optional', true)).toBe(true);
    expect(pickupAt('2027-01-10').toISOString()).toBe('2027-01-10T07:00:00.000Z');
  });

  it('dates refusées', () => {
    expect(rentalDatesError('2027-01-10', '2027-01-11', now)).toBeNull();
    expect(rentalDatesError('2027-01-09', '2027-01-11', now)).toBe('in_past');
    expect(rentalDatesError('2027-01-11', '2027-01-11', now)).toBe('bad_dates');
    expect(rentalDatesError('2027-01-11', '2027-03-11', now)).toBe('too_long');
    expect(rentalDatesError('2027-06-01', '2027-06-02', now)).toBe('too_far');
  });

  it('annulation 24 h avant, retrait le jour J, absence 24 h après', () => {
    const d = '2027-01-20';
    expect(rentalCancellable(d, h(d, -24))).toBe(true);
    expect(rentalCancellable(d, h(d, -23))).toBe(false);
    expect(pickupOpen(d, h(d, -9))).toBe(false);
    expect(pickupOpen(d, h(d, -7))).toBe(true);
    expect(rentalNoShow(d, h(d, 24))).toBe(true);
    expect(pickupOpen(d, h(d, 24))).toBe(false);
  });

  it('chevauchement : le jour du retour reste libre', () => {
    const a = { start: '2027-01-10', end: '2027-01-12' };
    expect(rentalsOverlap(a, { start: '2027-01-12', end: '2027-01-14' })).toBe(false);
    expect(rentalsOverlap(a, { start: '2027-01-11', end: '2027-01-14' })).toBe(true);
    expect(rentalsOverlap(a, { start: '2027-01-08', end: '2027-01-10' })).toBe(false);
  });
});

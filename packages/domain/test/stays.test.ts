import { describe, expect, it } from 'vitest';
import {
  arrivalAt,
  arrivalOpen,
  congoDate,
  nightsOf,
  stayCancellable,
  stayDatesError,
  stayNights,
  stayNoShow,
} from '../src/stays.js';

const now = new Date('2027-01-10T10:00:00Z'); // 11 h à Brazzaville
const h = (iso: string, n: number) => new Date(arrivalAt(iso).getTime() + n * 3_600_000);

describe('hôtels', () => {
  it('nuits et dates', () => {
    expect(stayNights('2027-01-10', '2027-01-13')).toBe(3);
    expect(nightsOf('2027-01-30', '2027-02-02')).toEqual([
      '2027-01-30',
      '2027-01-31',
      '2027-02-01',
    ]);
    expect(arrivalAt('2027-01-10').toISOString()).toBe('2027-01-10T13:00:00.000Z');
    expect(congoDate(new Date('2027-01-10T23:30:00Z'))).toBe('2027-01-11');
  });

  it('dates refusées', () => {
    expect(stayDatesError('2027-01-10', '2027-01-11', now)).toBeNull();
    expect(stayDatesError('2027-01-09', '2027-01-11', now)).toBe('in_past');
    expect(stayDatesError('2027-01-12', '2027-01-12', now)).toBe('bad_dates');
    expect(stayDatesError('2027-01-12', '2027-03-12', now)).toBe('too_long');
    expect(stayDatesError('2027-09-01', '2027-09-02', now)).toBe('too_far');
    expect(stayDatesError('10/01/2027', '2027-01-12', now)).toBe('bad_dates');
  });

  it('annulation jusqu’à 48 h avant, arrivée le jour J, absence 24 h après', () => {
    const d = '2027-01-20';
    expect(stayCancellable(d, h(d, -48))).toBe(true);
    expect(stayCancellable(d, h(d, -47))).toBe(false);
    expect(arrivalOpen(d, h(d, -15))).toBe(false);
    expect(arrivalOpen(d, h(d, -13))).toBe(true);
    expect(arrivalOpen(d, h(d, 23))).toBe(true);
    expect(stayNoShow(d, h(d, 23))).toBe(false);
    expect(stayNoShow(d, h(d, 24))).toBe(true);
    expect(arrivalOpen(d, h(d, 24))).toBe(false);
  });
});

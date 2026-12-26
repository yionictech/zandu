import { describe, expect, it } from 'vitest';
import { checkDuty, currentDuty, nextDuty } from '../src/pharmacy.js';

const at = (h: number) => new Date(Date.UTC(2026, 11, 26, h));
const night = { startsAt: at(19), endsAt: at(31) }; // 19 h → 7 h le lendemain

describe('pharmacies de garde', () => {
  it('garde en cours et prochaine garde', () => {
    expect(currentDuty([night], at(23))).toBe(night);
    expect(currentDuty([night], at(31))).toBeNull();
    expect(nextDuty([night], at(10))).toBe(night);
    expect(nextDuty([night], at(20))).toBeNull();
  });
  it('refuse les gardes trop longues, passées, lointaines ou qui se chevauchent', () => {
    const now = at(8);
    expect(checkDuty(night, [], now)).toBe('ok');
    expect(checkDuty({ startsAt: at(19), endsAt: at(19) }, [], now)).toBe('invalid_period');
    expect(checkDuty({ startsAt: at(0), endsAt: at(24 * 8) }, [], now)).toBe('too_long');
    expect(checkDuty({ startsAt: at(0), endsAt: at(6) }, [], now)).toBe('in_past');
    expect(checkDuty({ startsAt: at(24 * 70), endsAt: at(24 * 70 + 12) }, [], now)).toBe('too_far');
    expect(checkDuty({ startsAt: at(30), endsAt: at(40) }, [night], now)).toBe('overlap');
  });
});

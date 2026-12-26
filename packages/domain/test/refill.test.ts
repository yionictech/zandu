import { describe, expect, it } from 'vitest';
import { nextRefillAt, refillReminderDue, validFirstRefill } from '../src/refill.js';

const now = new Date('2026-12-26T10:00:00Z');

describe('gaz et eau : abonnements', () => {
  it('fixe la prochaine échéance après la commande', () => {
    expect(nextRefillAt(now, 14).toISOString()).toBe('2027-01-09T10:00:00.000Z');
  });

  it('rappelle une seule fois par échéance', () => {
    const due = new Date('2026-12-26T08:00:00Z');
    expect(refillReminderDue(due, null, now)).toBe(true);
    expect(refillReminderDue(due, due, now)).toBe(false);
    expect(refillReminderDue(new Date('2026-12-27T08:00:00Z'), null, now)).toBe(false);
  });

  it('accepte une première échéance dans les 30 jours', () => {
    expect(validFirstRefill(now, now)).toBe(true);
    expect(validFirstRefill(new Date('2027-02-10T00:00:00Z'), now)).toBe(false);
  });
});

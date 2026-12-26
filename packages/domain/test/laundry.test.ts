import { describe, expect, it } from 'vitest';
import { collectOverdue, laundryStep, validCollectSlot } from '../src/laundry.js';

const now = new Date('2026-12-26T08:00:00Z'); // 9 h à Brazzaville

describe('pressing à domicile', () => {
  it('accepte un créneau de collecte en journée, dans les 7 jours', () => {
    expect(validCollectSlot(new Date('2026-12-26T09:00:00Z'), now)).toBe(true); // 10 h
    expect(validCollectSlot(new Date('2026-12-26T19:00:00Z'), now)).toBe(false); // 20 h
    expect(validCollectSlot(new Date('2027-01-05T09:00:00Z'), now)).toBe(false);
    expect(validCollectSlot(new Date('2026-12-25T09:00:00Z'), now)).toBe(false);
  });

  it('suit les étapes du linge', () => {
    expect(laundryStep({ collectedAt: null, readyAt: null })).toBe('to_collect');
    expect(laundryStep({ collectedAt: 'x', readyAt: null })).toBe('collected');
    expect(laundryStep({ collectedAt: 'x', readyAt: 'y' })).toBe('on_the_way');
  });

  it('annule le linge non collecté 24 h après le créneau', () => {
    const slot = new Date('2026-12-24T09:00:00Z');
    expect(collectOverdue(slot, null, now)).toBe(true);
    expect(collectOverdue(slot, new Date('2026-12-24T10:00:00Z'), now)).toBe(false);
    expect(collectOverdue(new Date('2026-12-25T09:00:00Z'), null, now)).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { checkInOpen, codeFromQr, eventCancellable, ticketQr } from '../src/events.js';

const start = new Date('2027-01-10T19:00:00Z');
const h = (n: number) => new Date(start.getTime() + n * 3_600_000);

describe('billetterie', () => {
  it('annulation remboursée jusqu’à 24 h avant', () => {
    expect(eventCancellable(start, h(-25))).toBe(true);
    expect(eventCancellable(start, h(-24))).toBe(true);
    expect(eventCancellable(start, h(-23))).toBe(false);
  });

  it('contrôle ouvert de 6 h avant à 6 h après le début', () => {
    expect(checkInOpen(start, h(-7))).toBe(false);
    expect(checkInOpen(start, h(-6))).toBe(true);
    expect(checkInOpen(start, h(5))).toBe(true);
    expect(checkInOpen(start, h(6))).toBe(false);
  });

  it('QR code : le bon événement seulement, ou le code saisi', () => {
    const id = '0f8e2c4a-1b2c-4d5e-8f90-123456789abc';
    expect(codeFromQr(ticketQr(id, 'AB23CD'), id)).toBe('AB23CD');
    expect(codeFromQr(' ab23cd ', id)).toBe('AB23CD');
    expect(codeFromQr(ticketQr('11111111-1b2c-4d5e-8f90-123456789abc', 'AB23CD'), id)).toBeNull();
    expect(codeFromQr('n’importe quoi', id)).toBeNull();
  });
});

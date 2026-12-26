import { describe, expect, it } from 'vitest';
import { freeSeats, ticketCode } from '../src/bus.js';

describe('billets de bus', () => {
  it('donne les premières places libres, et rien de plus que le car', () => {
    expect(freeSeats(10, [1, 2, 4], 3)).toEqual([3, 5, 6]);
    expect(freeSeats(3, [1, 2], 2)).toEqual([3]);
  });
  it('code de 6 caractères lisibles', () => {
    let i = 0;
    const code = ticketCode(() => i++ % 32);
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });
});

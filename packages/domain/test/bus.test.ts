import { describe, expect, it } from 'vitest';
import { freeSeats, ticketCode, tripLimits } from '../src/bus.js';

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

describe('covoiturage', () => {
  it('limite les places et les prix d’une voiture', () => {
    expect(tripLimits('carpool')).toMatchObject({ maxSeats: 7, minFare: 500 });
    expect(tripLimits('bus')).toMatchObject({ minSeats: 8, maxSeats: 90, minFare: 1000 });
  });
});

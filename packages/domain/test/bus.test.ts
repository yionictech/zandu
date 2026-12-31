import { describe, expect, it } from 'vitest';
import { freeSeats, ticketCode, trainSeat, tripLimits } from '../src/bus.js';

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

describe('billets de train', () => {
  it('limites du train et place en voiture', () => {
    expect(tripLimits('train')).toMatchObject({ minSeats: 20, maxSeats: 600, minFare: 2000 });
    expect(trainSeat(1, 'first')).toEqual({ coach: 'A1', place: 1 });
    expect(trainSeat(41, 'first')).toEqual({ coach: 'A2', place: 1 });
    expect(trainSeat(97, 'second')).toEqual({ coach: 'B2', place: 17 });
  });
});

import { niceTicks } from './scatter-chart';

describe('niceTicks', () => {
  it('uses round steps of 1, 2 or 5 times a power of ten', () => {
    expect(niceTicks(1, 10)).toEqual([2, 4, 6, 8, 10]);
    expect(niceTicks(0, 1)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(niceTicks(120, 1480)).toEqual([500, 1000]);
  });
});

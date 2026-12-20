import { createRandom, mean, pearson, ranks, shuffle, spearman, standardDeviation } from './math';

describe('statistics', () => {
  it('computes mean and sample standard deviation', () => {
    expect(mean([])).toBeUndefined();
    expect(mean([2, 4, 9])).toBe(5);
    expect(standardDeviation([7])).toBeUndefined();
    expect(standardDeviation([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138, 3);
  });

  it('gives average ranks to ties', () => {
    expect(ranks([10, 20, 20, 5])).toEqual([2, 3.5, 3.5, 1]);
  });

  it('computes Pearson and Spearman correlation', () => {
    expect(pearson([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
    expect(pearson([1, 2, 3], [3, 2, 1])).toBeCloseTo(-1);
    // Zależność monotoniczna, ale nie liniowa: Spearman = 1, Pearson < 1.
    const xs = [1, 2, 3, 4, 5];
    const ys = [1, 4, 9, 16, 100];
    expect(spearman(xs, ys)).toBeCloseTo(1);
    expect(pearson(xs, ys)).toBeLessThan(0.9);
  });

  it('returns undefined when a correlation is meaningless', () => {
    expect(pearson([1, 2], [1, 2])).toBeUndefined();
    expect(pearson([5, 5, 5], [1, 2, 3])).toBeUndefined();
  });
});

describe('seeded randomness', () => {
  it('repeats the same sequence for the same seed', () => {
    const a = createRandom(42);
    const b = createRandom(42);
    const c = createRandom(43);
    const first = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(first);
    expect([c(), c(), c()]).not.toEqual(first);
    expect(first.every((x) => x >= 0 && x < 1)).toBe(true);
  });

  it('shuffles reproducibly without losing items', () => {
    const items = ['a', 'b', 'c', 'd'];
    const once = shuffle(items, createRandom(7));
    expect(shuffle(items, createRandom(7))).toEqual(once);
    expect([...once].sort()).toEqual(items);
    expect(items).toEqual(['a', 'b', 'c', 'd']);
  });

  it('puts every item in the first position about equally often', () => {
    const random = createRandom(1);
    const counts: Record<string, number> = { a: 0, b: 0, c: 0 };
    for (let i = 0; i < 3000; i++) counts[shuffle(['a', 'b', 'c'], random)[0]]++;
    for (const count of Object.values(counts)) expect(count).toBeGreaterThan(900);
  });
});

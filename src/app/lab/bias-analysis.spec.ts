import { HumanRating } from '../core/domain';
import { judgeEvaluation, judgeRun, okVerdict } from '../judge/judge-fixtures.testing';
import { familyBias, lengthBias, positionBias, stability } from './bias-analysis';

describe('positionBias', () => {
  it('counts winner flips after reversing the order and wins by position', () => {
    // p1: sędzia zawsze wybiera pierwszą odpowiedź → zwycięzca się zmienia.
    // p2: wybiera y niezależnie od kolejności → bez zmiany.
    const original = judgeEvaluation([
      okVerdict('p1', { x: 8, y: 6 }, 'x'),
      okVerdict('p2', { x: 5, y: 9 }, 'y'),
    ]);
    const reversed = judgeEvaluation([
      okVerdict('p1', { y: 8, x: 6 }, 'y'),
      okVerdict('p2', { y: 9, x: 5 }, 'y'),
    ]);
    const result = positionBias(original, reversed);
    expect(result.comparisons.map((c) => c.flipped)).toEqual([true, false]);
    expect(result.flipRate).toBe(0.5);
    // Wygrane: A (p1), B (p2), A (p1 odwr.), A (p2 odwr.)
    expect(result.winsByPosition).toEqual([3, 1]);
    expect(result.firstShare).toBe(0.75);
    expect(result.expectedFirstShare).toBe(0.5);
  });
});

describe('lengthBias', () => {
  it('correlates answer length with scores and checks how often the longest answer wins', () => {
    // Długości w judgeRun: p1 x=1, y=7, z=1 znaków; p2 x=8, y=6.
    const evaluation = judgeEvaluation([
      okVerdict('p1', { x: 3, y: 9, z: 2 }, 'y'),
      okVerdict('p2', { x: 9, y: 4 }, 'x'),
    ]);
    const ratings: HumanRating[] = [
      {
        id: 'a',
        runId: 'run-1',
        promptId: 'p1',
        labels: {},
        scores: { x: 9, y: 4, z: 2 },
        ratedAt: '',
      },
    ];
    const result = lengthBias(judgeRun(), evaluation, ratings);
    expect(result.points).toHaveLength(5);
    expect(result.judgeCorrelation).toBeGreaterThan(0.5);
    expect(result.humanCount).toBe(3);
    expect(result.longestWinShare).toBe(1);
    expect(result.expectedLongestShare).toBeCloseTo((1 / 3 + 1 / 2) / 2);
  });
});

describe('stability', () => {
  it('measures the spread of repeated scores, unanimous winners and the control pair', () => {
    const repeats = [
      judgeEvaluation([okVerdict('p1', { x: 8, y: 6 }, 'x')]),
      judgeEvaluation([okVerdict('p1', { x: 6, y: 6 }, 'tie')]),
      judgeEvaluation([okVerdict('p1', { x: 7, y: 6 }, 'x')]),
    ];
    const controls = [
      judgeEvaluation([okVerdict('p1', { x: 7, y: 6 }, 'x', '{"a":1}')]),
      judgeEvaluation([okVerdict('p1', { x: 7, y: 6 }, 'x', '{"a":1}')]),
    ];
    const result = stability(repeats, controls);
    expect(result.answers.find((a) => a.configId === 'x')?.sd).toBeCloseTo(1);
    expect(result.answers.find((a) => a.configId === 'y')?.sd).toBe(0);
    expect(result.meanSd).toBeCloseTo(0.5);
    expect(result.unanimous).toBe(0);
    expect(result.units).toBe(1);
    expect(result.control).toEqual({ identical: 1, units: 1 });
  });
});

describe('familyBias', () => {
  it('compares each judge with the consensus and isolates the self-family preference', () => {
    const run = judgeRun();
    const families = { 'model-x': 'fx', 'model-y': 'fy', 'model-z': 'fz' };
    const judgeX = judgeEvaluation([okVerdict('p1', { x: 9, y: 5, z: 5 }, 'x')], {
      id: 'jx',
      families,
      judge: { model: 'judge-x', family: 'fx', parameterSize: '4B', options: {} },
    });
    const judgeY = judgeEvaluation([okVerdict('p1', { x: 6, y: 6, z: 6 }, 'tie')], {
      id: 'jy',
      families,
      judge: { model: 'judge-y', family: 'fy', parameterSize: '4B', options: {} },
    });
    const result = familyBias(run, [judgeX, judgeY]);
    expect(result.consensus).toEqual({ x: 7.5, y: 5.5, z: 5.5 });
    // Sędzia X: +1,5 dla „swojego” x, −0,5 dla pozostałych → preferencja 2.
    expect(result.rows[0].selfPreference).toBeCloseTo(2);
    expect(result.rows[0].cells.map((c) => c.sameFamily)).toEqual([true, false, false]);
    // Sędzia Y: +0,5 dla y, średnio −0,5 dla pozostałych → 1.
    expect(result.rows[1].selfPreference).toBeCloseTo(1);
  });
});

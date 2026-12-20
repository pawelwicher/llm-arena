import { HumanRating } from '../core/domain';
import { judgeEvaluation, judgeRun, okVerdict } from '../judge/judge-fixtures.testing';
import { summarize } from './summary';

function rating(promptId: string, scores: Record<string, number>): HumanRating {
  return { id: `run-1:${promptId}`, runId: 'run-1', promptId, labels: {}, scores, ratedAt: '' };
}

describe('summarize', () => {
  it('joins judge scores, my ratings and speed per configuration', () => {
    const run = judgeRun();
    run.generations = run.generations.map((g) => ({
      ...g,
      wallMs: g.configId === 'x' ? 1000 : 3000,
      final: {
        model: g.configId,
        created_at: '',
        message: { role: 'assistant', content: g.content },
        done: true,
        eval_count: 50,
        eval_duration: g.configId === 'x' ? 1e9 : 5e8,
      },
    }));
    const evaluation = judgeEvaluation([
      okVerdict('p1', { x: 9, y: 7, z: 2 }, 'x'),
      okVerdict('p2', { x: 8, y: 4 }, 'x'),
    ]);
    const ratings = [rating('p1', { x: 6, y: 8, z: 1 }), rating('p2', { x: 4, y: 9 })];

    const rows = summarize(run, evaluation, ratings);

    expect(rows.map((r) => [r.configId, r.judgeScore, r.humanScore, r.winRate])).toEqual([
      ['x', 8.5, 5, 1],
      ['y', 5.5, 8.5, 0],
      ['z', 2, 1, 0],
    ]);
    expect(rows[0]).toMatchObject({ evalTps: 50, avgWallMs: 1000, done: 3, planned: 3 });
    // Przerwana odpowiedź z (p2) nie wchodzi do średniego czasu ani do liczby zakończonych.
    expect(rows[2]).toMatchObject({ evalTps: 100, avgWallMs: 3000, done: 1 });
  });

  it('leaves judge and human columns empty without evaluations', () => {
    const rows = summarize(judgeRun(), undefined, []);

    expect(rows.every((r) => r.judgeScore === undefined && r.humanScore === undefined)).toBe(true);
    expect(rows.every((r) => r.winRate === undefined && r.verdicts === 0)).toBe(true);
  });
});

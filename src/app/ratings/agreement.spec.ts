import { HumanRating, JudgeEvaluation, JudgeVerdict } from '../core/domain';
import { CRITERIA } from '../judge/judge-fixtures.testing';
import { agreement, humanAverages, humanWinner, judgeAnswerScores } from './agreement';

/** Werdykt z jedną oceną na odpowiedź (te same punkty w obu kryteriach = ta sama średnia ważona). */
function verdict(promptId: string, scores: Record<string, number>, winner: string): JudgeVerdict {
  const configIds = Object.keys(scores);
  return {
    promptId,
    configIds,
    labels: {},
    request: { model: 'judge', messages: [] },
    attempts: [],
    status: 'ok',
    result: {
      comments: Object.fromEntries(configIds.map((id) => [id, `o ${id}`])),
      scores: Object.fromEntries(
        configIds.map((id) => [id, { poprawnosc: scores[id], zwiezlosc: scores[id] }]),
      ),
      comparison: '',
      winner,
    },
  };
}

function evaluation(verdicts: JudgeVerdict[]): JudgeEvaluation {
  return {
    id: 'e',
    runId: 'r',
    createdAt: '',
    purpose: 'main',
    judge: { model: 'judge', family: 'f', parameterSize: '4B', options: {} },
    families: {},
    criteria: CRITERIA,
    mode: 'listwise',
    orderSeed: 1,
    reversed: false,
    planned: verdicts.length,
    verdicts,
  };
}

function rating(promptId: string, scores: Record<string, number>): HumanRating {
  return { id: `r:${promptId}`, runId: 'r', promptId, labels: {}, scores, ratedAt: '' };
}

describe('humanWinner', () => {
  it('picks the highest score or reports a tie', () => {
    expect(humanWinner({ x: 7, y: 9 }, ['x', 'y'])).toBe('y');
    expect(humanWinner({ x: 8, y: 8, z: 3 }, ['x', 'y', 'z'])).toBe('tie');
    // Przy parach liczy się tylko porównywana dwójka.
    expect(humanWinner({ x: 8, y: 8, z: 3 }, ['x', 'z'])).toBe('x');
  });
});

describe('agreement', () => {
  it('measures winner agreement per verdict and rank correlation over all answers', () => {
    const judged = evaluation([
      verdict('p1', { x: 9, y: 4 }, 'x'),
      verdict('p2', { x: 6, y: 8 }, 'y'),
      verdict('p3', { x: 5, y: 5 }, 'tie'),
    ]);
    const mine = [
      rating('p1', { x: 10, y: 3 }),
      rating('p2', { x: 7, y: 2 }),
      rating('p3', { x: 6, y: 6 }),
    ];
    const result = agreement(mine, judged);
    expect(result.winners.map((w) => w.agree)).toEqual([true, false, true]);
    expect(result.winnerAgreement).toBeCloseTo(2 / 3);
    expect(result.pairs).toHaveLength(6);
    expect(result.spearman).toBeGreaterThan(0);
    expect(result.spearman).toBeLessThan(1);
    // Największa rozbieżność: p2/y — ja 2, sędzia 8.
    expect(result.disagreements[0]).toMatchObject({
      promptId: 'p2',
      configId: 'y',
      human: 2,
      judge: 8,
    });
  });

  it('ignores prompts I have not rated and failed verdicts', () => {
    const failed: JudgeVerdict = { ...verdict('p2', { x: 1, y: 1 }, 'x'), status: 'failed' };
    const result = agreement(
      [rating('p1', { x: 3, y: 5 })],
      evaluation([verdict('p1', { x: 4, y: 6 }, 'y'), failed]),
    );
    expect(result.winners).toHaveLength(1);
    expect(result.pairs).toHaveLength(2);
    // Dwie pary to za mało na korelację.
    expect(result.spearman).toBeUndefined();
  });

  it('averages pairwise judge scores of the same answer', () => {
    const scores = judgeAnswerScores(
      evaluation([verdict('p1', { x: 8, y: 4 }, 'x'), verdict('p1', { x: 6, z: 7 }, 'z')]),
    );
    expect(scores.find((s) => s.configId === 'x')).toMatchObject({ score: 7, comment: 'o x' });
  });
});

describe('humanAverages', () => {
  it('averages my scores per configuration', () => {
    const averages = humanAverages(
      [rating('p1', { x: 4, y: 9 }), rating('p2', { x: 8 })],
      ['x', 'y', 'z'],
    );
    expect(averages).toEqual({ x: 6, y: 9, z: undefined });
  });
});

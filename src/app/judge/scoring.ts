import { Criterion, JudgeEvaluation, JudgeVerdict, VerdictResult } from '../core/domain';
import { mean } from '../core/math';
import { weightedScore } from './rubric';

/** Średnia ważona każdej odpowiedzi w werdykcie (configId → ocena 1–10). */
export function verdictScores(
  result: VerdictResult,
  criteria: readonly Criterion[],
): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const [configId, byCriterion] of Object.entries(result.scores)) {
    const score = weightedScore(byCriterion, criteria);
    if (score !== undefined) scores[configId] = score;
  }
  return scores;
}

/**
 * Zwycięzca wynikający z ocen: konfiguracja z najwyższą średnią ważoną albo 'tie' przy równych.
 * Bywa inny niż zwycięzca wskazany przez sędziego — model nie liczy średnich, tylko pisze tokeny.
 */
export function winnerByScores(result: VerdictResult, criteria: readonly Criterion[]): string {
  const ranked = Object.entries(verdictScores(result, criteria)).sort((a, b) => b[1] - a[1]);
  if (ranked.length === 0) return 'tie';
  if (ranked.length > 1 && ranked[0][1] === ranked[1][1]) return 'tie';
  return ranked[0][0];
}

export function isConsistent(result: VerdictResult, criteria: readonly Criterion[]): boolean {
  return result.winner === winnerByScores(result, criteria);
}

export interface JudgeTotals {
  configId: string;
  /** Średnia z ocen ważonych we wszystkich werdyktach z udziałem konfiguracji. */
  avgScore?: number;
  /** Średnia ocena każdego kryterium (criterionId → ocena). */
  byCriterion: Record<string, number | undefined>;
  verdicts: number;
  wins: number;
  ties: number;
  losses: number;
  /** wins / verdicts; remis się nie liczy jako wygrana. */
  winRate?: number;
}

/** Podsumowanie oceny dla każdej konfiguracji. Liczą się tylko udane werdykty (status ok). */
export function judgeTotals(
  evaluation: JudgeEvaluation,
  configIds: readonly string[],
): JudgeTotals[] {
  const ok = evaluation.verdicts.filter(
    (v): v is JudgeVerdict & { result: VerdictResult } => v.status === 'ok' && !!v.result,
  );
  return configIds.map((configId) => {
    const mine = ok.filter((v) => v.configIds.includes(configId));
    const scores = mine.flatMap((v) => {
      const score = verdictScores(v.result, evaluation.criteria)[configId];
      return score === undefined ? [] : [score];
    });
    const byCriterion = Object.fromEntries(
      evaluation.criteria.map((c) => [
        c.id,
        mean(mine.flatMap((v) => v.result.scores[configId]?.[c.id] ?? [])),
      ]),
    );
    const wins = mine.filter((v) => v.result.winner === configId).length;
    const ties = mine.filter((v) => v.result.winner === 'tie').length;
    return {
      configId,
      avgScore: mean(scores),
      byCriterion,
      verdicts: mine.length,
      wins,
      ties,
      losses: mine.length - wins - ties,
      winRate: mine.length > 0 ? wins / mine.length : undefined,
    };
  });
}

export interface EvaluationProgress {
  ok: number;
  failed: number;
  stopped: number;
  planned: number;
  /** Ponowienia (próby ponad pierwszą) we wszystkich werdyktach. */
  retries: number;
  /** Werdykty, w których zwycięzca nie wynika z ocen sędziego. */
  inconsistent: number;
}

export function evaluationProgress(evaluation: JudgeEvaluation): EvaluationProgress {
  const count = (status: JudgeVerdict['status']) =>
    evaluation.verdicts.filter((v) => v.status === status).length;
  return {
    ok: count('ok'),
    failed: count('failed'),
    stopped: count('stopped'),
    planned: evaluation.planned,
    retries: evaluation.verdicts.reduce((n, v) => n + Math.max(0, v.attempts.length - 1), 0),
    inconsistent: evaluation.verdicts.filter(
      (v) => v.result && !isConsistent(v.result, evaluation.criteria),
    ).length,
  };
}

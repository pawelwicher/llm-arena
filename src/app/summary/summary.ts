import { HumanRating, JudgeEvaluation, Run } from '../core/domain';
import { mean } from '../core/math';
import { configTotals } from '../history/run-stats';
import { judgeTotals } from '../judge/scoring';
import { humanAverages } from '../ratings/agreement';

export interface SummaryRow {
  configId: string;
  /** Średnia ocena ważona sędziego (1–10). */
  judgeScore?: number;
  /** Moja średnia ocena (1–10). */
  humanScore?: number;
  /** Odsetek werdyktów wygranych (remis nie jest wygraną). */
  winRate?: number;
  verdicts: number;
  /** Σ tokenów / Σ czasu generowania. */
  evalTps?: number;
  /** Średni czas jednej odpowiedzi od wysłania żądania do końca (klient). */
  avgWallMs?: number;
  done: number;
  planned: number;
}

/** Jedna tabela z trzech źródeł: sędzia, moje oceny i pomiary szybkości przebiegu. */
export function summarize(
  run: Run,
  evaluation: JudgeEvaluation | undefined,
  ratings: readonly HumanRating[],
): SummaryRow[] {
  const configIds = run.configs.map((c) => c.id);
  const speed = configTotals(run);
  const judge = evaluation ? judgeTotals(evaluation, configIds) : [];
  const human = humanAverages(ratings, configIds);
  return configIds.map((configId, i) => {
    const verdicts = judge.find((t) => t.configId === configId);
    return {
      configId,
      judgeScore: verdicts?.avgScore,
      humanScore: human[configId],
      winRate: verdicts?.winRate,
      verdicts: verdicts?.verdicts ?? 0,
      evalTps: speed[i].evalTps,
      avgWallMs: mean(
        run.generations.flatMap((g) =>
          g.configId === configId && g.status === 'done' && g.wallMs !== undefined
            ? [g.wallMs]
            : [],
        ),
      ),
      done: speed[i].done,
      planned: speed[i].planned,
    };
  });
}

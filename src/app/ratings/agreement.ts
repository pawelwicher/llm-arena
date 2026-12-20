import { HumanRating, JudgeEvaluation } from '../core/domain';
import { mean, spearman } from '../core/math';
import { verdictScores } from '../judge/scoring';

/** Jedna odpowiedź oceniona i przeze mnie, i przez sędziego. */
export interface AnswerPair {
  promptId: string;
  configId: string;
  human: number;
  /** Średnia ważona sędziego; w trybie parami — średnia ze wszystkich par z tą odpowiedzią. */
  judge: number;
  /** Komentarz sędziego (z pierwszego werdyktu z tą odpowiedzią). */
  comment: string;
}

export interface WinnerComparison {
  promptId: string;
  configIds: string[];
  /** configId albo 'tie'. */
  human: string;
  judge: string;
  agree: boolean;
}

export interface Agreement {
  winners: WinnerComparison[];
  /** Odsetek werdyktów, w których mój zwycięzca = zwycięzca sędziego. */
  winnerAgreement?: number;
  pairs: AnswerPair[];
  /** Spearman na wszystkich odpowiedziach razem (moje oceny vs średnie ważone sędziego). */
  spearman?: number;
  meanAbsDiff?: number;
  /** Odpowiedzi o największej różnicy ocen, od największej. */
  disagreements: AnswerPair[];
}

/** Najwyżej oceniona konfiguracja spośród `configIds`; 'tie', gdy kilka ma tę samą najwyższą ocenę. */
export function humanWinner(scores: Record<string, number>, configIds: readonly string[]): string {
  const ranked = configIds
    .filter((id) => scores[id] !== undefined)
    .sort((a, b) => scores[b] - scores[a]);
  if (ranked.length === 0) return 'tie';
  if (ranked.length > 1 && scores[ranked[0]] === scores[ranked[1]]) return 'tie';
  return ranked[0];
}

export interface JudgeAnswerScore {
  promptId: string;
  configId: string;
  /** Średnia ważona; w trybie parami — średnia ze wszystkich par z tą odpowiedzią. */
  score: number;
  /** Komentarz sędziego z pierwszego werdyktu z tą odpowiedzią. */
  comment: string;
}

/** Ocena sędziego dla każdej odpowiedzi (prompt × konfiguracja) z udanych werdyktów. */
export function judgeAnswerScores(evaluation: JudgeEvaluation): JudgeAnswerScore[] {
  const groups = new Map<
    string,
    { promptId: string; configId: string; scores: number[]; comment: string }
  >();
  for (const verdict of evaluation.verdicts) {
    if (verdict.status !== 'ok' || !verdict.result) continue;
    const weighted = verdictScores(verdict.result, evaluation.criteria);
    for (const configId of verdict.configIds) {
      if (weighted[configId] === undefined) continue;
      const key = `${verdict.promptId}|${configId}`;
      const group = groups.get(key) ?? {
        promptId: verdict.promptId,
        configId,
        scores: [],
        comment: verdict.result.comments[configId] ?? '',
      };
      group.scores.push(weighted[configId]);
      groups.set(key, group);
    }
  }
  return [...groups.values()].map(({ scores, ...rest }) => ({
    ...rest,
    score: scores.reduce((sum, s) => sum + s, 0) / scores.length,
  }));
}

/**
 * Porównanie moich ocen z oceną sędziego. Jednostką zgodności co do zwycięzcy jest werdykt
 * (przy parach — każda para), a korelację liczymy na wszystkich odpowiedziach naraz: przy 2–4
 * odpowiedziach na prompt korelacja w obrębie jednego promptu byłaby zbyt zgrubna.
 */
export function agreement(
  ratings: readonly HumanRating[],
  evaluation: JudgeEvaluation,
  disagreementCount = 5,
): Agreement {
  const ratingFor = new Map(ratings.map((r) => [r.promptId, r]));

  const winners: WinnerComparison[] = [];
  for (const verdict of evaluation.verdicts) {
    const rating = ratingFor.get(verdict.promptId);
    if (verdict.status !== 'ok' || !verdict.result || !rating) continue;
    if (!verdict.configIds.every((id) => rating.scores[id] !== undefined)) continue;
    const human = humanWinner(rating.scores, verdict.configIds);
    winners.push({
      promptId: verdict.promptId,
      configIds: verdict.configIds,
      human,
      judge: verdict.result.winner,
      agree: human === verdict.result.winner,
    });
  }

  const pairs: AnswerPair[] = judgeAnswerScores(evaluation).flatMap((answer) => {
    const human = ratingFor.get(answer.promptId)?.scores[answer.configId];
    return human === undefined
      ? []
      : [
          {
            promptId: answer.promptId,
            configId: answer.configId,
            human,
            judge: answer.score,
            comment: answer.comment,
          },
        ];
  });

  const diffs = pairs.map((p) => Math.abs(p.human - p.judge));
  return {
    winners,
    winnerAgreement:
      winners.length > 0 ? winners.filter((w) => w.agree).length / winners.length : undefined,
    pairs,
    spearman: spearman(
      pairs.map((p) => p.human),
      pairs.map((p) => p.judge),
    ),
    meanAbsDiff: mean(diffs),
    disagreements: [...pairs]
      .sort((a, b) => Math.abs(b.human - b.judge) - Math.abs(a.human - a.judge))
      .slice(0, disagreementCount),
  };
}

/** Moja średnia ocena każdej konfiguracji (configId → średnia 1–10). */
export function humanAverages(
  ratings: readonly HumanRating[],
  configIds: readonly string[],
): Record<string, number | undefined> {
  return Object.fromEntries(
    configIds.map((id) => [
      id,
      mean(ratings.flatMap((r) => (r.scores[id] === undefined ? [] : [r.scores[id]]))),
    ]),
  );
}

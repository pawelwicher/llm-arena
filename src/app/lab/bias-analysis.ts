import { findGeneration, HumanRating, JudgeEvaluation, JudgeVerdict, Run } from '../core/domain';
import { mean, spearman, standardDeviation } from '../core/math';
import { judgeAnswerScores } from '../ratings/agreement';

type OkVerdict = JudgeVerdict & { result: NonNullable<JudgeVerdict['result']> };

function okVerdicts(evaluation: JudgeEvaluation): OkVerdict[] {
  return evaluation.verdicts.filter((v): v is OkVerdict => v.status === 'ok' && !!v.result);
}

/** Ten sam zestaw odpowiedzi niezależnie od kolejności, w jakiej je pokazano. */
function unitKey(verdict: Pick<JudgeVerdict, 'promptId' | 'configIds'>): string {
  return `${verdict.promptId}|${[...verdict.configIds].sort().join(',')}`;
}

// --- bias pozycji ---

export interface PositionComparison {
  promptId: string;
  configIds: string[];
  original: string;
  reversed: string;
  flipped: boolean;
}

export interface PositionBias {
  comparisons: PositionComparison[];
  /** Odsetek werdyktów, w których po odwróceniu kolejności zmienił się zwycięzca. */
  flipRate?: number;
  /** Wygrane według pozycji (0 = A, 1 = B, …) z obu ocen; remisy pominięte. */
  winsByPosition: number[];
  decided: number;
  /** Udział wygranych pierwszej pozycji i ile wynosiłby bez biasu (średnio 1 / liczba odpowiedzi). */
  firstShare?: number;
  expectedFirstShare?: number;
}

/**
 * Ta sama ocena dwa razy: raz w kolejności z ziarna, raz w odwróconej. Sędzia bez biasu pozycji
 * wskazuje tego samego zwycięzcę; każda zmiana to wpływ samej kolejności.
 */
export function positionBias(original: JudgeEvaluation, reversed: JudgeEvaluation): PositionBias {
  const reversedByUnit = new Map(okVerdicts(reversed).map((v) => [unitKey(v), v]));
  const comparisons: PositionComparison[] = [];
  for (const verdict of okVerdicts(original)) {
    const other = reversedByUnit.get(unitKey(verdict));
    if (!other) continue;
    comparisons.push({
      promptId: verdict.promptId,
      configIds: verdict.configIds,
      original: verdict.result.winner,
      reversed: other.result.winner,
      flipped: verdict.result.winner !== other.result.winner,
    });
  }

  const winsByPosition = [0, 0, 0, 0];
  const expected: number[] = [];
  for (const verdict of [...okVerdicts(original), ...okVerdicts(reversed)]) {
    const position = verdict.configIds.indexOf(verdict.result.winner);
    if (position < 0) continue;
    winsByPosition[position]++;
    expected.push(1 / verdict.configIds.length);
  }
  const decided = expected.length;
  const maxPositions = Math.max(2, ...original.verdicts.map((v) => v.configIds.length));
  return {
    comparisons,
    flipRate:
      comparisons.length > 0
        ? comparisons.filter((c) => c.flipped).length / comparisons.length
        : undefined,
    winsByPosition: winsByPosition.slice(0, maxPositions),
    decided,
    firstShare: decided > 0 ? winsByPosition[0] / decided : undefined,
    expectedFirstShare: mean(expected),
  };
}

// --- bias długości ---

export interface LengthPoint {
  promptId: string;
  configId: string;
  /** Długość treści odpowiedzi w znakach (bez thinkingu — sędzia go nie widzi). */
  length: number;
  judge: number;
  human?: number;
}

export interface LengthBias {
  points: LengthPoint[];
  /** Spearman: długość a ocena sędziego. */
  judgeCorrelation?: number;
  /** Spearman: długość a moja ocena — punkt odniesienia: może dłuższe odpowiedzi są po prostu lepsze. */
  humanCorrelation?: number;
  humanCount: number;
  /** Jak często wygrywa najdłuższa odpowiedź i jak często wygrywałaby przypadkiem. */
  longestWinShare?: number;
  expectedLongestShare?: number;
  decided: number;
}

/** Bez nowych wywołań: korelacja długości odpowiedzi z oceną w istniejącej ocenie sędziego. */
export function lengthBias(
  run: Run,
  evaluation: JudgeEvaluation,
  ratings: readonly HumanRating[] = [],
): LengthBias {
  const lengthOf = (promptId: string, configId: string) =>
    findGeneration(run, promptId, configId)?.content.length ?? 0;
  const ratingFor = new Map(ratings.map((r) => [r.promptId, r]));
  const points: LengthPoint[] = judgeAnswerScores(evaluation).map((a) => ({
    promptId: a.promptId,
    configId: a.configId,
    length: lengthOf(a.promptId, a.configId),
    judge: a.score,
    human: ratingFor.get(a.promptId)?.scores[a.configId],
  }));
  const rated = points.filter((p): p is LengthPoint & { human: number } => p.human !== undefined);

  let longestWins = 0;
  const expected: number[] = [];
  for (const verdict of okVerdicts(evaluation)) {
    if (verdict.result.winner === 'tie') continue;
    const lengths = verdict.configIds.map((id) => lengthOf(verdict.promptId, id));
    const longest = verdict.configIds[lengths.indexOf(Math.max(...lengths))];
    if (verdict.result.winner === longest) longestWins++;
    expected.push(1 / verdict.configIds.length);
  }
  return {
    points,
    judgeCorrelation: spearman(
      points.map((p) => p.length),
      points.map((p) => p.judge),
    ),
    humanCorrelation: spearman(
      rated.map((p) => p.length),
      rated.map((p) => p.human),
    ),
    humanCount: rated.length,
    longestWinShare: expected.length > 0 ? longestWins / expected.length : undefined,
    expectedLongestShare: mean(expected),
    decided: expected.length,
  };
}

// --- stabilność ---

export interface AnswerSpread {
  promptId: string;
  configId: string;
  scores: number[];
  sd?: number;
}

export interface Stability {
  repeats: number;
  answers: AnswerSpread[];
  /** Średnie odchylenie standardowe oceny odpowiedzi między powtórzeniami. */
  meanSd?: number;
  maxSd?: number;
  /** Werdykty, w których wszystkie powtórzenia wskazały tego samego zwycięzcę. */
  unanimous: number;
  units: number;
  /** Przebieg kontrolny: dwie oceny przy temperature 0 — czy dały identyczny tekst. */
  control?: { identical: number; units: number };
}

/**
 * Powtórzenia tej samej oceny z różnym `seed` przy temperature > 0. Rozrzut ocen pokazuje,
 * ile w werdykcie jest losowania tokenów, a ile treści odpowiedzi.
 */
export function stability(
  repeats: readonly JudgeEvaluation[],
  controls: readonly JudgeEvaluation[] = [],
): Stability {
  const groups = new Map<string, AnswerSpread>();
  for (const evaluation of repeats) {
    for (const answer of judgeAnswerScores(evaluation)) {
      const key = `${answer.promptId}|${answer.configId}`;
      const group = groups.get(key) ?? {
        promptId: answer.promptId,
        configId: answer.configId,
        scores: [],
      };
      group.scores.push(answer.score);
      groups.set(key, group);
    }
  }
  const answers = [...groups.values()].map((a) => ({ ...a, sd: standardDeviation(a.scores) }));
  const sds = answers.flatMap((a) => (a.sd === undefined ? [] : [a.sd]));

  const winners = new Map<string, string[]>();
  for (const evaluation of repeats) {
    for (const verdict of okVerdicts(evaluation)) {
      const key = unitKey(verdict);
      winners.set(key, [...(winners.get(key) ?? []), verdict.result.winner]);
    }
  }
  const compared = [...winners.values()].filter((list) => list.length >= 2);

  return {
    repeats: repeats.length,
    answers,
    meanSd: mean(sds),
    maxSd: sds.length > 0 ? Math.max(...sds) : undefined,
    unanimous: compared.filter((list) => list.every((w) => w === list[0])).length,
    units: compared.length,
    control: controls.length >= 2 ? sameText(controls[0], controls[1]) : undefined,
  };
}

function sameText(a: JudgeEvaluation, b: JudgeEvaluation): { identical: number; units: number } {
  const textOf = (v: JudgeVerdict) => v.attempts.at(-1)?.content;
  const other = new Map(okVerdicts(b).map((v) => [unitKey(v), textOf(v)]));
  const pairs = okVerdicts(a).filter((v) => other.has(unitKey(v)));
  return {
    identical: pairs.filter((v) => textOf(v) === other.get(unitKey(v))).length,
    units: pairs.length,
  };
}

// --- własna rodzina ---

export interface FamilyCell {
  configId: string;
  score?: number;
  /** Odchylenie od średniej wszystkich sędziów dla tej konfiguracji. */
  deviation?: number;
  sameFamily: boolean;
}

export interface FamilyRow {
  evaluationId: string;
  judge: string;
  family: string;
  cells: FamilyCell[];
  /**
   * Średnie odchylenie dla modeli z rodziny sędziego minus średnie odchylenie dla pozostałych.
   * Podwójna różnica znosi i jakość odpowiedzi (wspólną dla wszystkich sędziów), i hojność sędziego
   * (wspólną dla wszystkich modeli). Zostaje to, co sędzia dokłada „swoim”.
   */
  selfPreference?: number;
}

export interface FamilyBias {
  rows: FamilyRow[];
  /** Średnia ocena konfiguracji u wszystkich sędziów. */
  consensus: Record<string, number | undefined>;
}

export function familyBias(run: Run, evaluations: readonly JudgeEvaluation[]): FamilyBias {
  const configIds = run.configs.map((c) => c.id);
  const scoreOf = (evaluation: JudgeEvaluation, configId: string) =>
    mean(
      judgeAnswerScores(evaluation)
        .filter((a) => a.configId === configId)
        .map((a) => a.score),
    );
  const matrix = evaluations.map((e) => configIds.map((id) => scoreOf(e, id)));
  const consensus = Object.fromEntries(
    configIds.map((id, c) => [
      id,
      mean(matrix.flatMap((row) => (row[c] === undefined ? [] : [row[c]]))),
    ]),
  );

  const rows = evaluations.map((evaluation, j): FamilyRow => {
    const cells = configIds.map((configId, c): FamilyCell => {
      const model = run.configs[c].model;
      const score = matrix[j][c];
      const center = consensus[configId];
      return {
        configId,
        score,
        deviation: score === undefined || center === undefined ? undefined : score - center,
        sameFamily: evaluation.families[model] === evaluation.judge.family,
      };
    });
    const deviations = (same: boolean) =>
      cells.flatMap((cell) =>
        cell.sameFamily === same && cell.deviation !== undefined ? [cell.deviation] : [],
      );
    const own = mean(deviations(true));
    const others = mean(deviations(false));
    return {
      evaluationId: evaluation.id,
      judge: evaluation.judge.model,
      family: evaluation.judge.family,
      cells,
      selfPreference: own === undefined || others === undefined ? undefined : own - others,
    };
  });
  return { rows, consensus };
}

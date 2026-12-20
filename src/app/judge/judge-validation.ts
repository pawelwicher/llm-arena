import { isRecord } from '../core/guards';
import { errorMessage } from '../core/ollama-client';
import { TIE } from './judge-prompt';
import { Criterion } from './rubric';

/** Werdykt po zmapowaniu etykiet z powrotem na odpowiedzi — klucze to id odpowiedzi. */
export interface VerdictResult {
  comments: Record<string, string>;
  scores: Record<string, Record<string, number>>;
  comparison: string;
  /** Id zwycięskiej odpowiedzi albo 'tie' (remis). */
  winner: string;
}

/** Werdykt w etykietach (A, B, …) — tak, jak napisał go sędzia. */
export interface LabeledVerdict {
  answers: Record<string, { comment: string; scores: Record<string, number> }>;
  comparison: string;
  /** Etykieta albo "remis". */
  winner: string;
}

export type VerdictParse = { ok: true; verdict: LabeledVerdict } | { ok: false; errors: string[] };

/**
 * Sprawdza odpowiedź sędziego. `format` ogranicza generowanie do schematu, ale nie gwarantuje
 * wyniku: limit `num_predict` może uciąć JSON w połowie, a starsze serwery ignorują część reguł.
 * Błędy są pisane do modelu — trafiają do ponowienia.
 */
export function parseVerdict(
  content: string,
  labels: readonly string[],
  criteria: readonly Criterion[],
  doneReason?: string,
): VerdictParse {
  const truncated = doneReason === 'length';
  if (!content.trim()) {
    return fail(
      truncated
        ? 'Odpowiedź jest pusta: skończył się limit tokenów, zanim powstał JSON.'
        : 'Odpowiedź jest pusta.',
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch (error) {
    return fail(
      truncated
        ? 'JSON jest ucięty, bo skończył się limit tokenów. Pisz krótsze komentarze.'
        : `To nie jest poprawny JSON (${errorMessage(error)}).`,
    );
  }
  if (!isRecord(value)) return fail('Odpowiedź musi być obiektem JSON.');

  const errors: string[] = [];
  const answers: LabeledVerdict['answers'] = {};
  const given = value['odpowiedzi'];
  if (!isRecord(given)) {
    errors.push(`Brakuje obiektu "odpowiedzi" z kluczami ${labels.join(', ')}.`);
  } else {
    for (const key of Object.keys(given)) {
      if (!labels.includes(key)) {
        errors.push(`Nie ma odpowiedzi "${key}" — oceniasz tylko ${labels.join(', ')}.`);
      }
    }
    for (const label of labels) {
      const answer = given[label];
      if (!isRecord(answer)) {
        errors.push(`Brakuje oceny odpowiedzi ${label}.`);
        continue;
      }
      const comment = answer['komentarz'];
      if (typeof comment !== 'string') {
        errors.push(`Odpowiedź ${label}: pole "komentarz" musi być tekstem.`);
      }
      const scores = readScores(answer['oceny'], label, criteria, errors);
      answers[label] = { comment: typeof comment === 'string' ? comment : '', scores };
    }
  }

  const comparison = value['porownanie'];
  if (typeof comparison !== 'string') errors.push('Pole "porownanie" musi być tekstem.');
  const winner = value['zwyciezca'];
  const winners = [...labels, TIE];
  if (typeof winner !== 'string' || !winners.includes(winner)) {
    errors.push(
      `Pole "zwyciezca" musi mieć jedną z wartości ${winners.map((w) => `"${w}"`).join(', ')} (jest: ${JSON.stringify(winner)}).`,
    );
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    verdict: {
      answers,
      comparison: typeof comparison === 'string' ? comparison : '',
      winner: typeof winner === 'string' ? winner : TIE,
    },
  };
}

function readScores(
  value: unknown,
  label: string,
  criteria: readonly Criterion[],
  errors: string[],
): Record<string, number> {
  if (!isRecord(value)) {
    errors.push(`Odpowiedź ${label}: brakuje obiektu "oceny".`);
    return {};
  }
  const scores: Record<string, number> = {};
  for (const criterion of criteria) {
    const score = value[criterion.id];
    if (typeof score === 'number' && Number.isInteger(score) && score >= 1 && score <= 10) {
      scores[criterion.id] = score;
    } else {
      errors.push(
        `Odpowiedź ${label}: "${criterion.id}" musi być liczbą całkowitą od 1 do 10 (jest: ${JSON.stringify(score)}).`,
      );
    }
  }
  return scores;
}

function fail(error: string): VerdictParse {
  return { ok: false, errors: [error] };
}

/** Dopiero tu etykiety wracają do odpowiedzi — sędzia nie wiedział, który model napisał którą. */
export function toVerdictResult(
  verdict: LabeledVerdict,
  labels: Record<string, string>,
): VerdictResult {
  const comments: VerdictResult['comments'] = {};
  const scores: VerdictResult['scores'] = {};
  for (const [label, answer] of Object.entries(verdict.answers)) {
    const answerId = labels[label];
    comments[answerId] = answer.comment;
    scores[answerId] = answer.scores;
  }
  return {
    comments,
    scores,
    comparison: verdict.comparison,
    winner: verdict.winner === TIE ? 'tie' : labels[verdict.winner],
  };
}

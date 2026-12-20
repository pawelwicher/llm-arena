import { createColumn } from '../core/column-config';
import { Criterion, Generation, JudgeEvaluation, JudgeVerdict, Run } from '../core/domain';
import { StreamEvent } from '../core/ndjson';
import { ChatChunk } from '../core/ollama-api';

// Wspólne dane testowe sędziego. Pliki *.testing.ts są tylko w kompilacji testów (tsconfig.spec.json).

export const CRITERIA: Criterion[] = [
  { id: 'poprawnosc', name: 'Poprawność', description: 'Czy jest poprawna?', weight: 3 },
  { id: 'zwiezlosc', name: 'Zwięzłość', description: 'Czy jest zwięzła?', weight: 1 },
];

function generation(promptId: string, configId: string, content: string): Generation {
  return {
    promptId,
    configId,
    request: { model: configId, messages: [] },
    status: 'done',
    content,
    thinking: '',
    lineCount: 2,
  };
}

/** Trzy konfiguracje, trzy prompty; na p3 odpowiedziała tylko jedna konfiguracja. */
export function judgeRun(): Run {
  const configs = ['x', 'y', 'z'].map((id) => createColumn(`model-${id}`, id));
  const prompt = (id: string, text: string) => ({
    id,
    text,
    system: '',
    category: '',
    reference: '',
    criteria: '',
  });
  return {
    id: 'run-1',
    createdAt: '2026-12-20T10:00:00.000Z',
    name: 'Test',
    source: 'suite',
    mode: 'sequential',
    configs,
    prompts: [
      { ...prompt('p1', 'Ile to 2+2?'), reference: '4' },
      prompt('p2', 'Stolica Polski?'),
      prompt('p3', 'Napisz haiku.'),
    ],
    generations: [
      generation('p1', 'x', '4'),
      generation('p1', 'y', 'Cztery.'),
      generation('p1', 'z', '5'),
      generation('p2', 'x', 'Warszawa'),
      generation('p2', 'y', 'Kraków'),
      { ...generation('p2', 'z', 'Warsz'), status: 'stopped' },
      generation('p3', 'x', 'Cisza nad stawem'),
    ],
  };
}

/** Poprawny werdykt w etykietach; oceny po kolei dla A, B, … */
export function verdictJson(
  labels: string[],
  winner: string,
  scores: number[] = labels.map(() => 7),
): string {
  return JSON.stringify({
    odpowiedzi: Object.fromEntries(
      labels.map((label, i) => [
        label,
        { komentarz: `Komentarz ${label}`, oceny: { poprawnosc: scores[i], zwiezlosc: scores[i] } },
      ]),
    ),
    porownanie: 'Porównanie',
    zwyciezca: winner,
  });
}

export function finalChunk(content: string, doneReason = 'stop'): StreamEvent {
  const chunk: ChatChunk = {
    model: 'judge',
    created_at: '',
    message: { role: 'assistant', content },
    done: true,
    done_reason: doneReason,
    eval_count: 10,
    eval_duration: 1e8,
  };
  return { type: 'chunk', raw: JSON.stringify(chunk), chunk };
}

/**
 * Udany werdykt: kolejność kluczy `scores` = kolejność pokazana sędziemu. Ta sama liczba punktów
 * w obu kryteriach, więc średnia ważona = podana ocena.
 */
export function okVerdict(
  promptId: string,
  scores: Record<string, number>,
  winner: string,
  content = '',
): JudgeVerdict {
  const configIds = Object.keys(scores);
  return {
    promptId,
    configIds,
    labels: {},
    request: { model: 'judge', messages: [] },
    attempts: [{ content, thinking: '' }],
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

export function judgeEvaluation(
  verdicts: JudgeVerdict[],
  overrides: Partial<JudgeEvaluation> = {},
): JudgeEvaluation {
  return {
    id: 'e',
    runId: 'run-1',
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
    ...overrides,
  };
}

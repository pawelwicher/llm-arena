import { StreamEvent } from '../core/ndjson';
import { ChatChunk } from '../core/ollama-api';
import { Criterion } from './rubric';

// Wspólne dane testowe sędziego. Pliki *.testing.ts są tylko w kompilacji testów (tsconfig.spec.json).

export const CRITERIA: Criterion[] = [
  { id: 'poprawnosc', name: 'Poprawność', description: 'Czy jest poprawna?', weight: 3 },
  { id: 'zwiezlosc', name: 'Zwięzłość', description: 'Czy jest zwięzła?', weight: 1 },
];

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

/** Ostatnia linia strumienia (done: true) z podaną treścią. */
export function finalChunk(content: string, doneReason = 'stop', model = 'judge'): StreamEvent {
  const chunk: ChatChunk = {
    model,
    created_at: '',
    message: { role: 'assistant', content },
    done: true,
    done_reason: doneReason,
    eval_count: 10,
    eval_duration: 1e8,
  };
  return { type: 'chunk', raw: JSON.stringify(chunk), chunk };
}

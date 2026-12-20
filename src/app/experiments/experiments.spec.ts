import { GenerationState } from '../core/generation';
import { CHARS_PER_TOKEN } from '../core/model-facts';
import { ChatChunk } from '../core/ollama-api';
import {
  ExperimentDefinition,
  ExperimentId,
  ExperimentInput,
  EXPERIMENTS,
  fillerText,
  SECRET,
  StepOutcome,
} from './experiments';

function experiment(id: ExperimentId): ExperimentDefinition {
  const found = EXPERIMENTS.find((e) => e.id === id);
  if (!found) throw new Error(`brak eksperymentu ${id}`);
  return found;
}

const thinkingModel: ExperimentInput = { model: 'qwen3:8b', prompt: 'P', think: [false, true] };
const plainModel: ExperimentInput = { model: 'gemma3:4b', prompt: 'P', think: [] };

/** Zakończony krok: czasy klienta w ms, metryki serwera w ns (jak w Ollamie). */
function done(
  content: string,
  final: Partial<ChatChunk> = {},
  times: { start?: number; firstToken?: number; end?: number } = {},
  thinking = '',
): GenerationState {
  const startedAt = times.start ?? 0;
  return {
    status: 'done',
    content,
    thinking,
    rawLines: [],
    startedAt,
    firstTokenAt: times.firstToken ?? startedAt + 10,
    endedAt: times.end ?? startedAt + 100,
    final: {
      model: 'm',
      created_at: '',
      message: { role: 'assistant', content: '' },
      done: true,
      done_reason: 'stop',
      ...final,
    },
  };
}

/** Wyniki kroków planu w kolejności; brak stanu = krok pominięty. */
function outcomes(
  definition: ExperimentDefinition,
  input: ExperimentInput,
  states: Record<string, GenerationState>,
): StepOutcome[] {
  return definition
    .plan(input)
    .steps.flatMap((step) => (states[step.key] ? [{ step, state: states[step.key] }] : []));
}

describe('temperature and seed', () => {
  const sampling = experiment('sampling');

  it('warms the model up, then sends five requests that differ only in temperature and seed', () => {
    const [warmup, ...steps] = sampling.plan(thinkingModel).steps;
    // Pierwsze żądanie po załadowaniu liczy prompt bez cache i potrafi dać inny tekst nawet przy 0.
    expect(warmup.warmup).toBe(true);
    expect(warmup.batch).toBe(0);
    expect(warmup.request.messages).toEqual(steps[0].request.messages);
    expect(steps.map((s) => [s.request.options?.temperature, s.request.options?.seed])).toEqual([
      [0, 1],
      [0, 2],
      [1, 1],
      [1, 1],
      [1, 2],
    ]);
    expect(steps.map((s) => s.batch)).toEqual([1, 2, 3, 4, 5]);
    // Thinking tylko by przeszkadzał; do modelu bez thinkingu `think` nie wysyłamy wcale.
    expect(steps[0].request.think).toBe(false);
    expect(sampling.plan(plainModel).steps[0].request).not.toHaveProperty('think');
  });

  it('says which pairs of answers came out identical', () => {
    const report = sampling.report(
      outcomes(sampling, plainModel, {
        warmup: done('Jesień'),
        't0-s1': done('Złota jesień.'),
        't0-s2': done('Złota jesień.'),
        't1-s1': done('Mglista jesień.'),
        't1-s1-again': done('Mglista jesień.'),
        't1-s2': done('Deszczowa jesień.'),
      }),
    );
    expect(report.rows).toHaveLength(5);
    expect(report.findings.map((f) => f.split('.')[0])).toEqual([
      'temperature 0, seed 1 i 2: identyczne',
      'temperature 1, dwa razy seed 1: identyczne',
      'temperature 1, seed 1 i 2: różne',
    ]);
  });
});

describe('thinking and the token limit', () => {
  const thinking = experiment('thinking');

  it('compares thinking on and off under the same limit', () => {
    const steps = thinking.plan(thinkingModel).steps;
    expect(steps.map((s) => [s.request.think, s.request.options?.num_predict])).toEqual([
      [true, 100],
      [false, 100],
      [true, 4096],
    ]);
    // Model, który nie umie wyłączyć myślenia, dostaje swój poziom i nie ma kroku „false”.
    const levels = thinking.plan({ ...thinkingModel, think: ['low', 'high'] }).steps;
    expect(levels.map((s) => s.request.think)).toEqual(['low', 'low']);
  });

  it('notices an empty answer when thinking used up the limit', () => {
    const report = thinking.report(
      outcomes(thinking, thinkingModel, {
        'on-limit': done('', { done_reason: 'length', eval_count: 100 }, {}, 'Hmm, 17 razy 24…'),
        'off-limit': done('408', { eval_count: 4 }),
      }),
    );
    expect(report.findings[0]).toContain('odpowiedź jest pusta (done_reason: length)');
    expect(report.findings[1]).toContain('ten sam limit wystarczył');
    expect(report.rows[0]).toEqual([
      'think true · num_predict 100',
      '16',
      '(pusta odpowiedź)',
      '100',
      'length',
    ]);
  });
});

describe('silent prompt truncation', () => {
  const context = experiment('context');

  it('puts the secret in the system message and a long text before the question', () => {
    const steps = context.plan(thinkingModel).steps;
    expect(steps.map((s) => s.request.options?.num_ctx)).toEqual([1024, 8192]);
    const [system, user] = steps[0].request.messages;
    expect(system.content).toContain(SECRET);
    // Szacunkowo dwa razy więcej niż 1024, a z zapasem mniej niż 8192.
    expect(user.content.length / CHARS_PER_TOKEN).toBeGreaterThan(2048);
    expect(user.content.length / CHARS_PER_TOKEN).toBeLessThan(8192 / 2);
    expect(fillerText(3)).toBe(
      '1. Wisła jest najdłuższą rzeką w Polsce.\n2. Tatry to najwyższe góry w kraju.\n3. Bałtyk jest morzem płytkim i mało słonym.',
    );
  });

  it('reports how many prompt tokens Ollama kept and whether the secret survived', () => {
    const report = context.report(
      outcomes(context, plainModel, {
        'ctx-1024': done('Nie wiem.', { prompt_eval_count: 514 }),
        'ctx-8192': done('Żuraw', { prompt_eval_count: 3105, load_duration: 3e9 }),
      }),
    );
    expect(report.findings[0]).toMatch(/^Przy num_ctx 1024 Ollama przetworzyła 514 tokenów/);
    expect(report.findings[0]).toContain('przepadło');
    expect(report.findings[1]).toContain('zna hasło');
    expect(report.rows.map((r) => r[3])).toEqual(['nie', 'tak']);
    expect(report.rows[1][4]).toBe('3,0 s');
  });

  it('explains an HTTP 400 instead of silent truncation', () => {
    const rejected: GenerationState = {
      ...done(''),
      status: 'error',
      error: 'HTTP 400: the prompt is longer than the context length',
      final: undefined,
    };
    const report = context.report(
      outcomes(context, plainModel, {
        'ctx-1024': rejected,
        'ctx-8192': done('ŻURAW', { prompt_eval_count: 3608 }),
      }),
    );
    expect(report.findings[0]).toContain('odrzuciła żądanie błędem');
    expect(report.findings[1]).toContain('zna hasło');
    expect(report.rows[0][5]).toContain('błąd: HTTP 400');
  });
});

describe('cold start', () => {
  const coldStart = experiment('cold-start');

  it('unloads the model first and repeats the same request', () => {
    const plan = coldStart.plan(plainModel);
    expect(plan.unloadFirst).toBe(true);
    expect(plan.steps.map((s) => s.batch)).toEqual([0, 1, 2]);
  });

  it('compares loading and the first token with and without a loaded model', () => {
    const report = coldStart.report(
      outcomes(coldStart, plainModel, {
        cold: done('Morze.', { load_duration: 2.5e9 }, { firstToken: 2600 }),
        warm: done('Morze.', { load_duration: 20e6 }, { firstToken: 52 }),
      }),
    );
    expect(report.findings).toEqual([
      'Ładowanie: zimny start 2,5 s, model w pamięci 20 ms.',
      'Pierwszy token po zimnym starcie przyszedł po 2,6 s, z modelem w pamięci po 52 ms — 50× szybciej.',
    ]);
  });
});

describe('sequential or parallel', () => {
  const parallel = experiment('parallel');
  const eval1s = { eval_count: 150, eval_duration: 1e9 };

  it('warms the model up, then sends two requests in turn and two at once', () => {
    const steps = parallel.plan(plainModel).steps;
    expect(steps.map((s) => [s.key, s.batch])).toEqual([
      ['warmup', 0],
      ['seq-1', 1],
      ['seq-2', 2],
      ['par-1', 3],
      ['par-2', 3],
    ]);
    expect(steps[0].warmup).toBe(true);
  });

  it('detects that the server queued the parallel requests', () => {
    const report = parallel.report(
      outcomes(parallel, plainModel, {
        warmup: done(''),
        'seq-1': done('x', eval1s, { start: 0, end: 1000 }),
        'seq-2': done('x', eval1s, { start: 1000, end: 2000 }),
        'par-1': done('x', eval1s, { start: 3000, end: 4000 }),
        'par-2': done('x', { ...eval1s, total_duration: 2e9 }, { start: 3000, end: 5000 }),
      }),
    );
    expect(report.rows.map((r) => r[0])).not.toContain('rozgrzewka');
    expect(report.findings[0]).toBe('Para żądań: po kolei 2,0 s, równolegle 2,0 s.');
    expect(report.findings[1]).toMatch(/^Równolegle jedno żądanie czekało w kolejce 1,0 s/);
  });

  it('recognises requests computed at the same time', () => {
    const report = parallel.report(
      outcomes(parallel, plainModel, {
        'seq-1': done('x', eval1s, { start: 0, end: 1000 }),
        'seq-2': done('x', eval1s, { start: 1000, end: 2000 }),
        'par-1': done('x', eval1s, { start: 3000, end: 4300 }),
        'par-2': done('x', eval1s, { start: 3000, end: 4300 }),
      }),
    );
    expect(report.findings[0]).toBe('Para żądań: po kolei 2,0 s, równolegle 1,3 s.');
    expect(report.findings[1]).toMatch(/^Oba żądania liczyły się naraz/);
  });
});

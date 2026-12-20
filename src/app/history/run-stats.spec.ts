import { ColumnConfig } from '../core/column-config';
import { Generation, Run, SuitePrompt } from '../core/domain';
import { GenerationStatus } from '../core/generation';
import { compareRuns } from './run-compare';
import { configTotals } from './run-stats';

const prompt = (id: string, text: string): SuitePrompt => ({
  id,
  text,
  system: '',
  category: '',
  reference: '',
  criteria: '',
});

const config = (id: string, model: string, temperature?: number): ColumnConfig => ({
  id,
  model,
  system: '',
  options: temperature === undefined ? {} : { temperature },
});

interface GenerationSpec {
  promptId: string;
  configId: string;
  status?: GenerationStatus;
  content?: string;
  /** Wartości w ms; w ostatniej linii trafiają jako nanosekundy, tak jak z Ollamy. */
  loadMs?: number;
  evalTokens?: number;
  evalMs?: number;
  ttftMs?: number;
  wallMs?: number;
}

function generation(spec: GenerationSpec): Generation {
  const status = spec.status ?? 'done';
  return {
    promptId: spec.promptId,
    configId: spec.configId,
    request: { model: 'm', messages: [] },
    status,
    content: spec.content ?? 'odpowiedź',
    thinking: '',
    lineCount: 10,
    ttftMs: spec.ttftMs,
    wallMs: spec.wallMs,
    final:
      status === 'done'
        ? {
            model: 'm',
            created_at: '',
            message: { role: 'assistant', content: '' },
            done: true,
            load_duration: (spec.loadMs ?? 5) * 1e6,
            eval_count: spec.evalTokens ?? 0,
            eval_duration: (spec.evalMs ?? 0) * 1e6,
          }
        : undefined,
  };
}

function run(fields: Partial<Run>): Run {
  return {
    id: 'r',
    createdAt: '',
    name: 'r',
    source: 'suite',
    mode: 'sequential',
    configs: [],
    prompts: [],
    generations: [],
    ...fields,
  };
}

describe('configTotals', () => {
  it('computes speed as total tokens over total generation time, not a mean of rates', () => {
    const totals = configTotals(
      run({
        configs: [config('a', 'qwen3:8b')],
        prompts: [prompt('p1', 'P1'), prompt('p2', 'P2')],
        generations: [
          // 10 tok/s i 200 tok/s — średnia stawek dałaby 105, a naprawdę: 120 tokenów w 2,5 s.
          generation({ promptId: 'p1', configId: 'a', evalTokens: 20, evalMs: 2000, ttftMs: 3000 }),
          generation({ promptId: 'p2', configId: 'a', evalTokens: 100, evalMs: 500, ttftMs: 100 }),
        ],
      }),
    );
    expect(totals[0]).toMatchObject({ done: 2, planned: 2, evalTps: 48, avgTtftMs: 1550 });
  });

  it('averages only finished answers, but counts wall time of all of them', () => {
    const [totals] = configTotals(
      run({
        configs: [config('a', 'qwen3:8b')],
        prompts: [prompt('p1', 'P1'), prompt('p2', 'P2'), prompt('p3', 'P3')],
        generations: [
          generation({ promptId: 'p1', configId: 'a', evalTokens: 40, evalMs: 500, wallMs: 900 }),
          generation({ promptId: 'p2', configId: 'a', status: 'stopped', wallMs: 300 }),
        ],
      }),
    );
    expect(totals).toMatchObject({ done: 1, planned: 3, avgEvalTokens: 40, wallMs: 1200 });
    expect(totals.evalTps).toBe(80);
  });

  it('counts slow loads — more than one means the model was unloaded during the run', () => {
    const [totals] = configTotals(
      run({
        configs: [config('a', 'qwen3:8b')],
        prompts: [prompt('p1', 'P1'), prompt('p2', 'P2'), prompt('p3', 'P3')],
        generations: [
          generation({ promptId: 'p1', configId: 'a', loadMs: 2260 }),
          generation({ promptId: 'p2', configId: 'a', loadMs: 12 }),
          generation({ promptId: 'p3', configId: 'a', loadMs: 3100 }),
        ],
      }),
    );
    expect(totals).toMatchObject({ slowLoads: 2, loadMs: 5372 });
  });

  it('leaves averages empty when nothing finished', () => {
    const [totals] = configTotals(
      run({ configs: [config('a', 'm')], prompts: [prompt('p1', 'P1')] }),
    );
    expect(totals).toMatchObject({ done: 0, evalTps: undefined, avgTtftMs: undefined });
  });
});

describe('compareRuns', () => {
  const a = run({
    id: 'a',
    configs: [config('a1', 'qwen3:8b', 0), config('a2', 'gemma3:4b', 0.7)],
    prompts: [
      prompt('x1', 'Ile to 2+2?'),
      prompt('x2', 'Stolica Francji?'),
      prompt('x3', 'Tylko w A'),
    ],
    generations: [
      generation({ promptId: 'x1', configId: 'a1', content: '4' }),
      generation({ promptId: 'x2', configId: 'a1', content: 'Paryż.' }),
      generation({ promptId: 'x1', configId: 'a2', content: 'Cztery' }),
    ],
  });
  const b = run({
    id: 'b',
    configs: [config('b1', 'gemma3:4b', 0.7), config('b2', 'qwen3:8b', 0)],
    prompts: [
      prompt('y1', 'Stolica Francji?'),
      prompt('y2', '  Ile to 2+2?  '),
      prompt('y3', 'Tylko w B'),
    ],
    generations: [
      generation({ promptId: 'y2', configId: 'b2', content: '4' }),
      generation({ promptId: 'y1', configId: 'b2', content: 'Paryż!' }),
      generation({ promptId: 'y2', configId: 'b1', content: 'Cztery', status: 'stopped' }),
    ],
  });

  it('matches prompts by text, not by id', () => {
    const comparison = compareRuns(a, b);
    expect(comparison.prompts.map((m) => [m.a.id, m.b.id])).toEqual([
      ['x1', 'y2'],
      ['x2', 'y1'],
    ]);
    expect(comparison.onlyInA.map((p) => p.id)).toEqual(['x3']);
    expect(comparison.onlyInB.map((p) => p.id)).toEqual(['y3']);
  });

  it('pairs configurations with identical settings and compares their finished answers', () => {
    const { pairs } = compareRuns(a, b);
    expect(pairs.map((p) => [p.a.id, p.b.id])).toEqual([
      ['a1', 'b2'],
      ['a2', 'b1'],
    ]);
    expect(pairs[0].identical).toEqual({ x1: true, x2: false });
    // Odpowiedź z B jest zatrzymana — tej pary nie da się uczciwie porównać.
    expect(pairs[1].identical).toEqual({});
  });
});

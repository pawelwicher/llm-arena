import { TestBed } from '@angular/core/testing';
import { ColumnConfig } from '../core/column-config';
import { Database } from '../core/db';
import { Run, Suite } from '../core/domain';
import { StreamEvent } from '../core/ndjson';
import { ChatChunk, ChatRequest } from '../core/ollama-api';
import { OllamaClient, OllamaError } from '../core/ollama-client';
import { progressCells, SuiteRunner } from './suite-runner';

function chunk(content: string, done = false): StreamEvent {
  const value: ChatChunk = {
    model: 'm',
    created_at: '',
    message: { role: 'assistant', content },
    done,
    ...(done ? { eval_count: 2, eval_duration: 1e8, total_duration: 2e8 } : {}),
  };
  return { type: 'chunk', raw: JSON.stringify(value), chunk: value };
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

function abortable(gate: Promise<void>, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort);
    gate.then(resolve);
  });
}

/** Loguje "model: prompt"; bramka per model pozwala zatrzymać strumień w połowie. */
class FakeOllama {
  readonly log: string[] = [];
  readonly requests: ChatRequest[] = [];
  readonly gates = new Map<string, Promise<void>>();
  readonly failing = new Set<string>();

  async *streamChat(request: ChatRequest, signal?: AbortSignal): AsyncGenerator<StreamEvent> {
    this.requests.push(request);
    this.log.push(`${request.model}: ${request.messages.at(-1)?.content}`);
    if (this.failing.has(request.model)) throw new OllamaError('HTTP 404: model not found', 404);
    yield chunk('Odp');
    await abortable(this.gates.get(request.model) ?? Promise.resolve(), signal);
    yield chunk('', true);
  }
}

class FakeDatabase {
  readonly saved: Run[] = [];
  putRun = vi.fn(async (run: Run) => {
    this.saved.push(run);
  });
}

const config = (id: string, model: string): ColumnConfig => ({
  id,
  model,
  system: 'Krótko.',
  options: {},
});

const suite: Suite = {
  id: 's1',
  name: 'Zestaw',
  createdAt: '',
  updatedAt: '',
  prompts: [
    { id: 'p1', text: 'P1', system: '', category: '', reference: '', criteria: '' },
    { id: 'p2', text: 'P2', system: 'Tylko JSON.', category: '', reference: '', criteria: '' },
  ],
};

describe('SuiteRunner', () => {
  let ollama: FakeOllama;
  let db: FakeDatabase;
  let runner: SuiteRunner;
  const configs = [config('a', 'qwen3:8b'), config('b', 'gemma3:4b')];

  beforeEach(() => {
    ollama = new FakeOllama();
    db = new FakeDatabase();
    TestBed.configureTestingModule({
      providers: [
        { provide: OllamaClient, useValue: ollama },
        { provide: Database, useValue: db },
      ],
    });
    runner = TestBed.inject(SuiteRunner);
  });

  it('runs one configuration through all prompts before the next one in sequential mode', async () => {
    await runner.start(suite, configs, 'sequential');
    expect(ollama.log).toEqual(['qwen3:8b: P1', 'qwen3:8b: P2', 'gemma3:4b: P1', 'gemma3:4b: P2']);
    const run = runner.run();
    expect(run).toMatchObject({
      source: 'suite',
      suiteId: 's1',
      name: 'Zestaw',
      mode: 'sequential',
    });
    expect(run?.generations.map((g) => [g.configId, g.promptId, g.status, g.content])).toEqual([
      ['a', 'p1', 'done', 'Odp'],
      ['a', 'p2', 'done', 'Odp'],
      ['b', 'p1', 'done', 'Odp'],
      ['b', 'p2', 'done', 'Odp'],
    ]);
    expect(runner.running()).toBe(false);
  });

  it('starts every configuration at once in parallel mode', async () => {
    const gate = deferred();
    ollama.gates.set('qwen3:8b', gate.promise);
    ollama.gates.set('gemma3:4b', gate.promise);
    const running = runner.start(suite, configs, 'parallel');
    await vi.waitFor(() => expect(ollama.log).toEqual(['qwen3:8b: P1', 'gemma3:4b: P1']));
    expect(runner.live().map((l) => l.configId)).toEqual(['a', 'b']);
    gate.resolve();
    await running;
    expect(runner.run()?.generations).toHaveLength(4);
    expect(runner.live()).toEqual([]);
  });

  it('appends the prompt system message to the column one', async () => {
    await runner.start(suite, [configs[0]], 'sequential');
    expect(ollama.requests[1].messages[0]).toEqual({
      role: 'system',
      content: 'Krótko.\n\nTylko JSON.',
    });
  });

  it('saves the run at the start and after every answer', async () => {
    await runner.start(suite, configs, 'sequential');
    expect(db.saved.map((run) => run.generations.length)).toEqual([0, 1, 2, 3, 4]);
  });

  it('keeps the partial answer on stop and skips the remaining prompts', async () => {
    ollama.gates.set('qwen3:8b', new Promise(() => undefined));
    const running = runner.start(suite, configs, 'sequential');
    await vi.waitFor(() => expect(runner.live()).toHaveLength(1));
    runner.stop();
    await running;
    expect(runner.run()?.generations).toEqual([
      expect.objectContaining({ configId: 'a', promptId: 'p1', status: 'stopped', content: 'Odp' }),
    ]);
    expect(ollama.log).toEqual(['qwen3:8b: P1']);
    expect(db.saved.at(-1)?.generations).toHaveLength(1);
  });

  it('records a failing configuration as errors and goes on with the next one', async () => {
    ollama.failing.add('qwen3:8b');
    await runner.start(suite, configs, 'sequential');
    expect(runner.run()?.generations.map((g) => [g.configId, g.status])).toEqual([
      ['a', 'error'],
      ['a', 'error'],
      ['b', 'done'],
      ['b', 'done'],
    ]);
  });

  it('copies configurations, so editing the arena later does not change the run', async () => {
    const editable = [config('a', 'qwen3:8b')];
    await runner.start(suite, editable, 'sequential');
    editable[0].model = 'inny';
    expect(runner.run()?.configs[0].model).toBe('qwen3:8b');
  });

  it('shows finished, live, waiting and skipped cells in the progress grid', async () => {
    ollama.gates.set('qwen3:8b', new Promise(() => undefined));
    const running = runner.start(suite, configs, 'sequential');
    await vi.waitFor(() => expect(runner.live()).toHaveLength(1));
    const statuses = () => {
      const run = runner.run();
      if (!run) return [];
      return progressCells(run, runner.live(), runner.running()).map((row) =>
        row.map((cell) => cell.status),
      );
    };
    expect(statuses()).toEqual([
      ['streaming', 'waiting'],
      ['waiting', 'waiting'],
    ]);
    runner.stop();
    await running;
    expect(statuses()).toEqual([
      ['stopped', 'skipped'],
      ['skipped', 'skipped'],
    ]);
  });
});

import { TestBed } from '@angular/core/testing';
import { ColumnConfig } from '../core/column-config';
import { StreamEvent } from '../core/ndjson';
import { ChatChunk, ChatRequest, RunningModel } from '../core/ollama-api';
import { OllamaClient, OllamaError } from '../core/ollama-client';
import { ArenaStore } from './arena-store';

function chunk(content: string, done = false): StreamEvent {
  const value: ChatChunk = {
    model: 'm',
    created_at: '',
    message: { role: 'assistant', content },
    done,
    ...(done ? { load_duration: 5e6, eval_count: 2, eval_duration: 1e8, total_duration: 2e8 } : {}),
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

/** Udaje OllamaClient: dla każdego modelu można podać bramkę, na którą strumień czeka przed końcem. */
class FakeOllama {
  readonly log: string[] = [];
  readonly gates = new Map<string, Promise<void>>();
  readonly failing = new Set<string>();
  listRunning = vi.fn(async (): Promise<RunningModel[]> => []);

  async *streamChat(request: ChatRequest, signal?: AbortSignal): AsyncGenerator<StreamEvent> {
    this.log.push(`start ${request.model}`);
    if (this.failing.has(request.model)) throw new OllamaError('HTTP 404: model not found', 404);
    yield chunk('Hej');
    await abortable(this.gates.get(request.model) ?? Promise.resolve(), signal);
    yield chunk('', true);
    this.log.push(`end ${request.model}`);
  }
}

const column = (id: string, model: string): ColumnConfig => ({
  id,
  model,
  system: '',
  options: {},
});

describe('ArenaStore', () => {
  let fake: FakeOllama;
  let store: ArenaStore;

  beforeEach(() => {
    localStorage.clear();
    fake = new FakeOllama();
    TestBed.configureTestingModule({ providers: [{ provide: OllamaClient, useValue: fake }] });
    store = TestBed.inject(ArenaStore);
    store.columns.set([column('a', 'qwen3:8b'), column('b', 'gemma3:4b')]);
    store.prompt.set('Ile to 2+2?');
  });

  const statusOf = (id: string) =>
    store.round()?.columns.find((c) => c.config.id === id)?.state?.status ?? 'waiting';

  it('runs columns one after another in sequential mode', async () => {
    await store.run();
    expect(fake.log).toEqual([
      'start qwen3:8b',
      'end qwen3:8b',
      'start gemma3:4b',
      'end gemma3:4b',
    ]);
    expect(statusOf('a')).toBe('done');
    expect(statusOf('b')).toBe('done');
    expect(store.running()).toBe(false);
  });

  it('starts all columns at once in parallel mode', async () => {
    const gate = deferred();
    fake.gates.set('qwen3:8b', gate.promise);
    fake.gates.set('gemma3:4b', gate.promise);
    store.mode.set('parallel');
    const running = store.run();
    await vi.waitFor(() => expect(fake.log).toEqual(['start qwen3:8b', 'start gemma3:4b']));
    gate.resolve();
    await running;
    expect(fake.log).toHaveLength(4);
  });

  it('stops a waiting column immediately and never sends its request', async () => {
    const gate = deferred();
    fake.gates.set('qwen3:8b', gate.promise);
    const running = store.run();
    await vi.waitFor(() => expect(statusOf('a')).toBe('streaming'));
    expect(statusOf('b')).toBe('waiting');

    store.stop('b');
    expect(statusOf('b')).toBe('stopped');

    gate.resolve();
    await running;
    expect(statusOf('a')).toBe('done');
    expect(fake.log).not.toContain('start gemma3:4b');
  });

  it('stops a streaming column and keeps the text received so far', async () => {
    fake.gates.set('qwen3:8b', new Promise(() => undefined));
    const running = store.run();
    await vi.waitFor(() => expect(statusOf('a')).toBe('streaming'));
    store.stopAll();
    await running;
    const a = store.round()?.columns[0].state;
    expect(a).toMatchObject({ status: 'stopped', content: 'Hej' });
    expect(statusOf('b')).toBe('stopped');
  });

  it('isolates a failing column from the others', async () => {
    fake.failing.add('qwen3:8b');
    await store.run();
    expect(store.round()?.columns[0].state).toMatchObject({
      status: 'error',
      error: 'HTTP 404: model not found',
    });
    expect(statusOf('b')).toBe('done');
  });

  it('remembers what was loaded before and after the round', async () => {
    const loaded = [{ name: 'qwen3:8b' }] as RunningModel[];
    fake.listRunning.mockResolvedValue(loaded);
    await store.run();
    expect(store.round()?.loadedBefore).toBe(loaded);
    expect(store.loadedAfter()).toBe(loaded);
  });

  it('does not start when a column has no model or the prompt is empty', async () => {
    store.columns.set([column('a', 'qwen3:8b'), column('b', '')]);
    await store.run();
    store.columns.set([column('a', 'qwen3:8b'), column('b', 'gemma3:4b')]);
    store.prompt.set('   ');
    await store.run();
    expect(fake.log).toEqual([]);
  });

  it('keeps between 2 and 4 columns and saves them in localStorage', () => {
    store.removeColumn('a');
    expect(store.columns()).toHaveLength(2);
    store.addColumn();
    store.duplicateColumn('a');
    store.addColumn();
    expect(store.columns()).toHaveLength(4);
    expect(store.columns()[1]).toMatchObject({ model: 'qwen3:8b' });
    expect(store.columns()[1].id).not.toBe('a');

    TestBed.tick();
    const saved: unknown = JSON.parse(localStorage.getItem('werdykt.arena.columns') ?? '[]');
    expect(saved).toEqual(store.columns());
  });
});

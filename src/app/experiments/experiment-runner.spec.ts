import { TestBed } from '@angular/core/testing';
import { StreamEvent } from '../core/ndjson';
import {
  ChatChunk,
  ChatRequest,
  ModelDetails,
  RunningModel,
  ShowResponse,
} from '../core/ollama-api';
import { OllamaClient } from '../core/ollama-client';
import { ExperimentRunner, outcomesOf, parseExperimentSettings } from './experiment-runner';
import { ExperimentDefinition, EXPERIMENTS } from './experiments';

function definition(id: string): ExperimentDefinition {
  const found = EXPERIMENTS.find((e) => e.id === id);
  if (!found) throw new Error(`brak eksperymentu ${id}`);
  return found;
}

function final(content: string): StreamEvent {
  const chunk: ChatChunk = {
    model: 'gemma3:4b',
    created_at: '',
    message: { role: 'assistant', content },
    done: true,
    done_reason: 'stop',
  };
  return { type: 'chunk', raw: JSON.stringify(chunk), chunk };
}

const details: ModelDetails = {
  format: 'gguf',
  family: 'gemma3',
  families: null,
  parameter_size: '4.3B',
  quantization_level: 'Q4_K_M',
};

const loaded: RunningModel = {
  name: 'gemma3:4b',
  model: 'gemma3:4b',
  size: 3e9,
  size_vram: 3e9,
  digest: '',
  details,
  expires_at: '',
};

/** Udaje OllamaClient i zapisuje, kiedy który strumień się zaczął i skończył. */
class FakeOllama {
  readonly log: string[] = [];
  /** Kolejne odpowiedzi /api/ps — ostatnia się powtarza. */
  running: RunningModel[][] = [[]];
  show: ShowResponse = { details, capabilities: ['completion'] };
  onStream?: () => void;
  unload = vi.fn(async () => final(''));
  showModel = vi.fn(async () => this.show);
  listRunning = vi.fn(async () =>
    this.running.length > 1 ? (this.running.shift() ?? []) : this.running[0],
  );

  async *streamChat(request: ChatRequest, signal?: AbortSignal): AsyncGenerator<StreamEvent> {
    if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    this.log.push(`start ${request.options?.seed ?? '-'}`);
    this.onStream?.();
    await Promise.resolve();
    yield final('Odpowiedź');
    this.log.push('end');
  }
}

describe('ExperimentRunner', () => {
  let fake: FakeOllama;
  let runner: ExperimentRunner;
  const noWait = async () => undefined;

  beforeEach(() => {
    localStorage.clear();
    fake = new FakeOllama();
    TestBed.configureTestingModule({ providers: [{ provide: OllamaClient, useValue: fake }] });
    runner = TestBed.inject(ExperimentRunner);
  });

  it('runs batches in turn and the steps of one batch at the same time', async () => {
    await runner.start(definition('parallel'), { model: 'gemma3:4b', prompt: 'P' }, noWait);
    expect(fake.log).toEqual([
      'start 1', // rozgrzewka
      'end',
      'start 1',
      'end',
      'start 1',
      'end',
      'start 1', // dwa równoległe żądania startują, zanim pierwsze się skończy
      'start 1',
      'end',
      'end',
    ]);
    const run = runner.runs()['parallel'];
    expect(run?.status).toBe('done');
    expect(outcomesOf(run)).toHaveLength(5);
    expect(runner.running()).toBe(false);
  });

  it('unloads a loaded model and waits until it leaves memory', async () => {
    fake.running = [[loaded], [loaded], [loaded], []];
    const wait = vi.fn(async () => undefined);
    await runner.start(definition('cold-start'), { model: 'gemma3:4b', prompt: 'P' }, wait);
    expect(fake.unload).toHaveBeenCalledWith('gemma3:4b');
    expect(wait).toHaveBeenCalledTimes(2);
    expect(fake.log.filter((l) => l.startsWith('start'))).toHaveLength(3);
  });

  it('does not unload a model that is not in memory', async () => {
    await runner.start(definition('cold-start'), { model: 'gemma3:4b', prompt: 'P' }, noWait);
    expect(fake.unload).not.toHaveBeenCalled();
    expect(runner.runs()['cold-start']?.status).toBe('done');
  });

  it('stops before the next step', async () => {
    fake.onStream = () => runner.stop();
    await runner.start(definition('sampling'), { model: 'gemma3:4b', prompt: 'P' }, noWait);
    const run = runner.runs()['sampling'];
    expect(run?.status).toBe('stopped');
    expect(run?.steps.filter((s) => s.state !== null)).toHaveLength(1);
  });

  it('reports a failure to read the model', async () => {
    fake.showModel.mockRejectedValueOnce(new Error('HTTP 404: model not found'));
    await runner.start(definition('sampling'), { model: 'brak', prompt: 'P' }, noWait);
    expect(runner.runs()['sampling']).toMatchObject({
      status: 'error',
      error: 'HTTP 404: model not found',
    });
  });

  it('remembers the model and prompt of each experiment', () => {
    runner.updateSetting('sampling', { model: 'gemma3:4b', prompt: 'Jesień' });
    TestBed.tick();
    const saved: unknown = JSON.parse(localStorage.getItem('werdykt.experiments.settings') ?? '');
    expect(parseExperimentSettings(saved)).toEqual({
      sampling: { model: 'gemma3:4b', prompt: 'Jesień' },
    });
    expect(parseExperimentSettings({ sampling: { model: 1 }, inne: {} })).toEqual({});
  });
});

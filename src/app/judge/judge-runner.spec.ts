import { TestBed } from '@angular/core/testing';
import { Database } from '../core/db';
import { JudgeEvaluation } from '../core/domain';
import { StreamEvent } from '../core/ndjson';
import { ChatRequest } from '../core/ollama-api';
import { OllamaClient, OllamaError } from '../core/ollama-client';
import { planJudging } from './anonymize';
import {
  CRITERIA,
  finalChunk,
  judgeEvaluation,
  judgeRun,
  verdictJson,
} from './judge-fixtures.testing';
import { JudgeRunner, MAX_ATTEMPTS, runVerdict, VerdictDeps, withLive } from './judge-runner';
import { createEvaluation } from './judge-setup';
import { evaluationProgress, judgeTotals } from './scoring';

const settings = { model: 'judge', options: { temperature: 0 } };

/** Strumień, który kolejno zwraca podane odpowiedzi (jedna na wywołanie). */
function scripted(...responses: (string | Error)[]) {
  const requests: ChatRequest[] = [];
  const stream = async function* (request: ChatRequest): AsyncGenerator<StreamEvent> {
    requests.push(request);
    const next = responses.shift();
    if (next === undefined) throw new Error('brak kolejnej odpowiedzi');
    if (next instanceof Error) throw next;
    yield finalChunk(next);
  };
  const deps: VerdictDeps = { stream, onUpdate: () => undefined, now: () => 0 };
  return { deps, requests };
}

describe('runVerdict', () => {
  const run = judgeRun();
  const unit = { promptId: 'p2', configIds: ['y', 'x'] };

  it('returns the verdict mapped to configurations after one valid answer', async () => {
    const { deps, requests } = scripted(verdictJson(['A', 'B'], 'B', [3, 9]));
    const verdict = await runVerdict(run, unit, settings, { criteria: CRITERIA }, deps);
    expect(verdict.status).toBe('ok');
    expect(verdict.labels).toEqual({ A: 'y', B: 'x' });
    expect(verdict.result?.winner).toBe('x');
    expect(requests).toHaveLength(1);
    expect(requests[0].messages[1].content).toContain('[Początek odpowiedzi A]\nKraków');
  });

  it('retries with the validation error appended to the conversation', async () => {
    const { deps, requests } = scripted('{"odpowiedzi": {}}', verdictJson(['A', 'B'], 'A'));
    const verdict = await runVerdict(run, unit, settings, { criteria: CRITERIA }, deps);
    expect(verdict.status).toBe('ok');
    expect(verdict.attempts).toHaveLength(2);
    expect(verdict.attempts[0].error).toContain('Brakuje oceny odpowiedzi A.');
    const retry = requests[1].messages;
    expect(retry.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(retry[2].content).toBe('{"odpowiedzi": {}}');
    expect(retry[3].content).toContain('Brakuje oceny odpowiedzi B.');
    // Zapisane żądanie to pierwsza próba — ponowienia widać w próbach.
    expect(verdict.request.messages).toHaveLength(2);
  });

  it('gives up after the last retry', async () => {
    const { deps, requests } = scripted('nie json', 'nadal nie', 'i znowu');
    const verdict = await runVerdict(run, unit, settings, { criteria: CRITERIA }, deps);
    expect(verdict.status).toBe('failed');
    expect(verdict.attempts).toHaveLength(MAX_ATTEMPTS);
    expect(requests.at(-1)?.messages).toHaveLength(6);
  });

  it('does not retry an HTTP error or a stop', async () => {
    const http = scripted(new OllamaError('HTTP 404: model not found', 404));
    const failed = await runVerdict(run, unit, settings, { criteria: CRITERIA }, http.deps);
    expect(failed).toMatchObject({ status: 'failed', error: 'HTTP 404: model not found' });
    expect(failed.attempts).toHaveLength(1);

    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const stopped = await runVerdict(
      run,
      unit,
      settings,
      { criteria: CRITERIA },
      scripted(abort).deps,
    );
    expect(stopped.status).toBe('stopped');
  });
});

describe('JudgeRunner', () => {
  it('judges every planned unit, saves after each verdict and sums up the results', async () => {
    const run = judgeRun();
    const evaluation: JudgeEvaluation = createEvaluation({
      id: 'e1',
      createdAt: '2026-12-20T12:00:00.000Z',
      run,
      judge: { model: 'judge', family: 'gemma3', parameterSize: '4.3B', options: {} },
      families: {},
      criteria: CRITERIA,
      mode: 'pairwise',
      orderSeed: 3,
    });
    const units = planJudging(run, 'pairwise', 3).units;
    expect(evaluation.planned).toBe(units.length);

    // Sędzia zawsze wybiera odpowiedź konfiguracji x, gdy ją widzi; inaczej remis.
    const answersOfX = new Set(
      run.generations.filter((g) => g.configId === 'x').map((g) => g.content),
    );
    const ollama = {
      async *streamChat(request: ChatRequest): AsyncGenerator<StreamEvent> {
        const blocks = [
          ...request.messages[1].content.matchAll(/\[Początek odpowiedzi ([A-D])\]\n(.*)\n/g),
        ];
        const xIndex = blocks.findIndex((block) => answersOfX.has(block[2]));
        const winner = xIndex >= 0 ? ['A', 'B'][xIndex] : 'remis';
        const scores = [0, 1].map((i) => (i === xIndex ? 9 : 5));
        yield finalChunk(verdictJson(['A', 'B'], winner, scores));
      },
    };
    const saved: number[] = [];
    const db = {
      putEvaluation: vi.fn(async (e: JudgeEvaluation) => void saved.push(e.verdicts.length)),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: OllamaClient, useValue: ollama },
        { provide: Database, useValue: db },
      ],
    });
    const runner = TestBed.inject(JudgeRunner);

    await runner.start(run, [evaluation]);

    const result = runner.evaluation();
    if (!result) throw new Error('brak oceny');
    expect(saved).toEqual([0, 1, 2, 3, 4]);
    expect(evaluationProgress(result)).toMatchObject({ ok: 4, failed: 0, planned: 4, retries: 0 });
    const totals = judgeTotals(result, ['x', 'y', 'z']);
    expect(totals.map((t) => [t.configId, t.wins, t.ties, t.losses])).toEqual([
      ['x', 3, 0, 0],
      ['y', 0, 1, 2],
      ['z', 0, 1, 1],
    ]);
    expect(totals[0].avgScore).toBe(9);
    expect(runner.running()).toBe(false);
  });
});

describe('withLive', () => {
  it('replaces stored evaluations with live copies and puts new ones first', () => {
    const stored = [judgeEvaluation([], { id: 'a' }), judgeEvaluation([], { id: 'b' })];
    const liveB = judgeEvaluation([], { id: 'b', planned: 5 });
    const liveC = judgeEvaluation([], { id: 'c' });

    const result = withLive(stored, [liveB, undefined, liveC]);

    expect(result.map((e) => e.id)).toEqual(['c', 'a', 'b']);
    expect(result[2].planned).toBe(5);
  });
});

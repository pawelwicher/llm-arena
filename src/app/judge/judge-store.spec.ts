import { TestBed } from '@angular/core/testing';
import { StreamEvent } from '../core/ndjson';
import { ChatRequest } from '../core/ollama-api';
import { OllamaClient, OllamaError } from '../core/ollama-client';
import { CRITERIA, finalChunk, verdictJson } from './judge-fixtures.testing';
import { buildJudgeRequest } from './judge-prompt';
import { JudgeStore, labelOrder, MAX_ATTEMPTS, runVerdict, VerdictDeps } from './judge-store';

const request = buildJudgeRequest(
  { model: 'judge', options: { temperature: 0 } },
  { question: 'Stolica Polski?', reference: 'Warszawa' },
  ['A', 'B'],
  ['Kraków', 'Warszawa'],
  CRITERIA,
);
/** A to odpowiedź modelu 2, B — modelu 1. */
const labels = { A: '2', B: '1' };

/** Strumień, który kolejno zwraca podane odpowiedzi (jedna na wywołanie). */
function scripted(...responses: (string | Error)[]) {
  const requests: ChatRequest[] = [];
  const stream = async function* (next: ChatRequest): AsyncGenerator<StreamEvent> {
    requests.push(next);
    const response = responses.shift();
    if (response === undefined) throw new Error('brak kolejnej odpowiedzi');
    if (response instanceof Error) throw response;
    yield finalChunk(response);
  };
  const deps: VerdictDeps = { stream, onUpdate: () => undefined, now: () => 0 };
  return { deps, requests };
}

describe('runVerdict', () => {
  it('maps the labels back to the answers after one valid reply', async () => {
    const { deps, requests } = scripted(verdictJson(['A', 'B'], 'B', [3, 9]));
    const verdict = await runVerdict(request, labels, CRITERIA, deps);
    expect(verdict.status).toBe('ok');
    expect(verdict.result?.winner).toBe('1');
    expect(verdict.result?.scores['2']).toEqual({ poprawnosc: 3, zwiezlosc: 3 });
    expect(verdict.criteria).toEqual(CRITERIA);
    expect(requests).toHaveLength(1);
  });

  it('retries with the validation error appended to the conversation', async () => {
    const { deps, requests } = scripted('{"odpowiedzi": {}}', verdictJson(['A', 'B'], 'A'));
    const verdict = await runVerdict(request, labels, CRITERIA, deps);
    expect(verdict.status).toBe('ok');
    expect(verdict.attempts).toHaveLength(2);
    expect(verdict.attempts[0].error).toContain('Brakuje oceny odpowiedzi A.');
    const retry = requests[1].messages;
    expect(retry.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(retry[2].content).toBe('{"odpowiedzi": {}}');
    expect(retry[3].content).toContain('Brakuje oceny odpowiedzi B.');
    // Zapamiętane żądanie to pierwsza próba — ponowienia widać w próbach.
    expect(verdict.request.messages).toHaveLength(2);
  });

  it('gives up after the last retry', async () => {
    const { deps, requests } = scripted('nie json', 'nadal nie', 'i znowu');
    const verdict = await runVerdict(request, labels, CRITERIA, deps);
    expect(verdict.status).toBe('failed');
    expect(verdict.attempts).toHaveLength(MAX_ATTEMPTS);
    expect(requests.at(-1)?.messages).toHaveLength(6);
  });

  it('does not retry an HTTP error or a stop', async () => {
    const http = scripted(new OllamaError('HTTP 404: model not found', 404));
    const failed = await runVerdict(request, labels, CRITERIA, http.deps);
    expect(failed).toMatchObject({ status: 'failed', error: 'HTTP 404: model not found' });
    expect(failed.attempts).toHaveLength(1);

    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const stopped = await runVerdict(request, labels, CRITERIA, scripted(abort).deps);
    expect(stopped.status).toBe('stopped');
  });
});

describe('labelOrder', () => {
  it('puts either model under the label A', () => {
    expect(labelOrder(() => 0.2)).toEqual(['1', '2']);
    expect(labelOrder(() => 0.7)).toEqual(['2', '1']);
  });
});

describe('JudgeStore', () => {
  let requests: ChatRequest[];
  let store: JudgeStore;

  beforeEach(() => {
    localStorage.clear();
    requests = [];
    const ollama = {
      async *streamChat(next: ChatRequest): AsyncGenerator<StreamEvent> {
        requests.push(next);
        if (next.model === 'zepsuty:1b') throw new OllamaError('HTTP 404: model not found', 404);
        if (next.format) {
          // Sędzia: wygrywa odpowiedź „Warszawa”, gdziekolwiek stoi.
          const aIsRight = next.messages[1].content.includes('[Początek odpowiedzi A]\nWarszawa');
          const winner = aIsRight ? 'A' : 'B';
          yield finalChunk(verdictJson(['A', 'B'], winner, aIsRight ? [9, 4] : [4, 9]));
          return;
        }
        yield finalChunk(next.model === 'beta:2b' ? 'Warszawa' : 'Kraków', 'stop', next.model);
      },
    };
    TestBed.configureTestingModule({ providers: [{ provide: OllamaClient, useValue: ollama }] });
    store = TestBed.inject(JudgeStore);
    store.setup.update((s) => ({
      ...s,
      answerModels: ['alfa:1b', 'beta:2b'],
      model: 'judge',
      criteria: CRITERIA,
    }));
    store.question.set('Stolica Polski?');
    store.reference.set('Warszawa');
  });

  it('generates both answers under random labels, then judges them blind', async () => {
    await store.generateAnswers(() => 0.9);
    const answers = store.session()?.answers ?? [];
    expect(answers.map((a) => [a.label, a.id, a.model, a.state?.content])).toEqual([
      ['A', '2', 'beta:2b', 'Warszawa'],
      ['B', '1', 'alfa:1b', 'Kraków'],
    ]);
    // Odpowiedzi powstają w kolejności etykiet — strumień niczego nie zdradza.
    expect(requests.map((r) => r.model)).toEqual(['beta:2b', 'alfa:1b']);
    expect(store.answersReady()).toBe(true);

    await store.judge();
    const judgeCall = requests[2];
    expect(judgeCall.model).toBe('judge');
    expect(judgeCall.messages[1].content).toContain('[Odpowiedź wzorcowa]\nWarszawa');
    expect(JSON.stringify(judgeCall.messages)).not.toMatch(/alfa|beta/);
    const verdict = store.session()?.verdict;
    expect(verdict?.status).toBe('ok');
    expect(verdict?.labels).toEqual({ A: '2', B: '1' });
    expect(verdict?.result?.winner).toBe('2');
  });

  it('does not judge until both answers are done', async () => {
    store.setup.update((s) => ({ ...s, answerModels: ['zepsuty:1b', 'beta:2b'] }));
    await store.generateAnswers(() => 0.2);
    expect(store.session()?.answers.map((a) => a.state?.status)).toEqual(['error', 'done']);
    expect(store.answersReady()).toBe(false);
    await store.judge();
    expect(requests).toHaveLength(2);
    expect(store.session()?.verdict).toBeUndefined();
  });

  it('starts a new session with a fresh pick and keeps the setup in localStorage', async () => {
    store.myPick.set('A');
    await store.generateAnswers(() => 0.2);
    expect(store.myPick()).toBeUndefined();
    TestBed.tick();
    const saved: unknown = JSON.parse(localStorage.getItem('werdykt.judge.setup') ?? 'null');
    expect(saved).toMatchObject({ answerModels: ['alfa:1b', 'beta:2b'], model: 'judge' });
  });
});

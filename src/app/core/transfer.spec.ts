import { buildChatRequest, ColumnConfig } from './column-config';
import { HumanRating, JudgeEvaluation, LabExperiment, Run } from './domain';
import { createSampleSuite } from './sample-suite';
import { buildExport, describeImport, parseExport } from './transfer';

const config: ColumnConfig = {
  id: 'c1',
  model: 'qwen3:8b',
  system: 'Krótko.',
  think: false,
  options: { temperature: 0, num_ctx: 8192 },
};

function sampleRun(): Run {
  const suite = createSampleSuite('2026-12-20T10:00:00.000Z');
  const prompt = suite.prompts[4];
  return {
    id: 'run-1',
    createdAt: '2026-12-20T11:00:00.000Z',
    name: suite.name,
    source: 'suite',
    suiteId: suite.id,
    mode: 'sequential',
    configs: [config],
    prompts: suite.prompts,
    generations: [
      {
        promptId: prompt.id,
        configId: config.id,
        request: buildChatRequest(config, prompt.text, prompt.system),
        status: 'done',
        content: '{"sala": 204}',
        thinking: '',
        lineCount: 12,
        ttftMs: 250,
        firstContentMs: 250,
        wallMs: 900,
        final: {
          model: 'qwen3:8b',
          created_at: '2026-12-20T11:00:01Z',
          message: { role: 'assistant', content: '' },
          done: true,
          done_reason: 'stop',
          total_duration: 8.9e8,
          eval_count: 11,
          eval_duration: 4e8,
        },
      },
    ],
  };
}

function runData(run: Run): {
  evaluations: JudgeEvaluation[];
  ratings: HumanRating[];
  experiments: LabExperiment[];
} {
  const promptId = run.generations[0].promptId;
  return {
    evaluations: [
      {
        id: 'e1',
        runId: run.id,
        createdAt: '2026-12-20T12:00:00.000Z',
        purpose: 'lab',
        experimentId: 'x1',
        variant: 'odwrócona kolejność',
        judge: {
          model: 'gemma3:4b',
          family: 'gemma3',
          parameterSize: '4.3B',
          think: false,
          options: { temperature: 0, num_ctx: 8192 },
        },
        families: { 'qwen3:8b': 'qwen3' },
        criteria: [{ id: 'poprawnosc', name: 'Poprawność', description: '', weight: 3 }],
        mode: 'listwise',
        orderSeed: 7,
        reversed: true,
        planned: 1,
        verdicts: [
          {
            promptId,
            configIds: ['c1'],
            labels: { A: 'c1' },
            request: {
              model: 'gemma3:4b',
              messages: [{ role: 'user', content: 'Oceń' }],
              format: { type: 'object' },
              options: { temperature: 0 },
            },
            attempts: [{ content: '{}', thinking: '', error: 'Brak oceny' }],
            status: 'ok',
            result: {
              comments: { c1: 'dobrze' },
              scores: { c1: { poprawnosc: 9 } },
              comparison: '',
              winner: 'c1',
            },
          },
        ],
      },
    ],
    ratings: [
      {
        id: `${run.id}:${promptId}`,
        runId: run.id,
        promptId,
        labels: { A: 'c1' },
        scores: { c1: 8 },
        ratedAt: '2026-12-20T12:30:00.000Z',
      },
    ],
    experiments: [
      {
        id: 'x1',
        kind: 'position',
        runId: run.id,
        createdAt: '2026-12-20T12:00:00.000Z',
        evaluationIds: ['e1'],
      },
    ],
  };
}

/** Plik przechodzi przez JSON — tak jak przy prawdziwym eksporcie i imporcie. */
const viaJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

describe('parseExport', () => {
  it('reads back what buildExport produced, including the sample suite', () => {
    const file = buildExport(
      { suites: [createSampleSuite('2026-12-20T10:00:00.000Z')], runs: [sampleRun()] },
      '2026-12-20T12:00:00.000Z',
    );
    const result = parseExport(viaJson(file));
    expect(result).toEqual({ ok: true, data: viaJson(file) });
  });

  it('fills in missing optional prompt fields, so a suite can be written by hand', () => {
    const result = parseExport({
      app: 'werdykt',
      version: 1,
      exportedAt: '2026-12-20T12:00:00.000Z',
      suites: [
        {
          id: 's',
          name: 'Ręczny',
          createdAt: '2026-12-20',
          updatedAt: '2026-12-20',
          prompts: [{ id: 'p1', text: 'Ile to 2+2?' }],
        },
      ],
    });
    expect(result.ok && result.data.suites[0].prompts[0]).toEqual({
      id: 'p1',
      text: 'Ile to 2+2?',
      system: '',
      category: '',
      reference: '',
      criteria: '',
    });
    expect(result.ok && result.data.runs).toEqual([]);
  });

  it('reads back evaluations, ratings and experiments exported with their run', () => {
    const run = sampleRun();
    const file = buildExport({ runs: [run], ...runData(run) }, '2026-12-20T13:00:00.000Z');

    expect(parseExport(viaJson(file))).toEqual({ ok: true, data: file });
  });

  it('reads a version 1 file, which had no evaluations', () => {
    const result = parseExport({ app: 'werdykt', version: 1, exportedAt: '', runs: [] });

    expect(
      result.ok && [result.data.evaluations, result.data.ratings, result.data.experiments],
    ).toEqual([[], [], []]);
  });

  it('rejects an evaluation whose run is not in the file', () => {
    const run = sampleRun();
    const file = viaJson(buildExport(runData(run), ''));

    expect(parseExport(file)).toEqual({
      ok: false,
      error: 'evaluations[0].runId: oczekiwano id przebiegu z tego pliku.',
    });
  });

  it('rejects an experiment that points to a missing evaluation', () => {
    const run = sampleRun();
    const data = runData(run);
    data.experiments[0].evaluationIds = ['e1', 'e9'];

    expect(parseExport(viaJson(buildExport({ runs: [run], ...data }, '')))).toEqual({
      ok: false,
      error: 'experiments[0].evaluationIds[1]: oczekiwano id oceny sędziego z tego pliku.',
    });
  });

  it('rejects files from other apps and newer format versions', () => {
    expect(parseExport({ suites: [] })).toMatchObject({ ok: false });
    expect(parseExport([1, 2])).toEqual({ ok: false, error: 'plik: oczekiwano obiektu.' });
    expect(parseExport({ app: 'werdykt', version: 99, exportedAt: '' })).toEqual({
      ok: false,
      error: 'Plik ma nowszą wersję formatu (99) niż aplikacja.',
    });
  });

  it('points to the exact field that is wrong', () => {
    const file = viaJson(buildExport({ runs: [sampleRun()] }, '2026-12-20T12:00:00.000Z'));
    const broken: unknown = JSON.parse(
      JSON.stringify(file).replace('"status":"done"', '"status":"finished"'),
    );
    expect(parseExport(broken)).toEqual({
      ok: false,
      error:
        'runs[0].generations[0].status: oczekiwano streaming | done | stopped | error | incomplete.',
    });
  });

  it('rejects a generation that refers to a prompt outside its run', () => {
    const run = sampleRun();
    run.generations[0].promptId = 'missing';
    expect(parseExport(viaJson(buildExport({ runs: [run] }, '')))).toEqual({
      ok: false,
      error: 'runs[0].generations[0].promptId: oczekiwano id promptu z tego przebiegu.',
    });
  });
});

describe('describeImport', () => {
  it('summarises added and replaced records, listing evaluations only when present', () => {
    const none = { added: 0, replaced: 0 };
    expect(
      describeImport({
        suites: { added: 1, replaced: 0 },
        runs: { added: 2, replaced: 3 },
        evaluations: none,
        ratings: { added: 0, replaced: 4 },
        experiments: none,
      }),
    ).toBe(
      'Zestawy: dodano 1, zastąpiono 0 · Przebiegi: dodano 2, zastąpiono 3 · Moje oceny: dodano 0, zastąpiono 4.',
    );
  });
});

describe('createSampleSuite', () => {
  it('has eight prompts with unique ids, one per task type from the spec', () => {
    const suite = createSampleSuite('2026-12-20T10:00:00.000Z');
    expect(new Set(suite.prompts.map((p) => p.id)).size).toBe(8);
    expect(suite.prompts.map((p) => p.category)).toEqual([
      'fakt',
      'matematyka',
      'kod',
      'streszczenie',
      'format',
      'kreatywne',
      'podchwytliwe',
      'nie wiem',
    ]);
  });
});

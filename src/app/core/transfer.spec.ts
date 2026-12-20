import { buildChatRequest, ColumnConfig } from './column-config';
import { Run } from './domain';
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
  it('summarises added and replaced records', () => {
    expect(
      describeImport({ suites: { added: 1, replaced: 0 }, runs: { added: 2, replaced: 3 } }),
    ).toBe('Zestawy: dodano 1, zastąpiono 0 · Przebiegi: dodano 2, zastąpiono 3.');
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

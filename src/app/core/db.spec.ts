import 'fake-indexeddb/auto';
import { TestBed } from '@angular/core/testing';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { Database } from './db';
import { JudgeEvaluation, Run, Suite } from './domain';
import { SAMPLE_SUITE_ID } from './sample-suite';
import { buildExport } from './transfer';

const suite = (id: string, name: string): Suite => ({
  id,
  name,
  prompts: [],
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
});

const run = (id: string, createdAt: string): Run => ({
  id,
  createdAt,
  name: id,
  source: 'arena',
  mode: 'sequential',
  configs: [],
  prompts: [],
  generations: [],
});

const evaluation = (id: string, runId: string): JudgeEvaluation => ({
  id,
  runId,
  createdAt: '2026-12-20T10:00:00.000Z',
  purpose: 'main',
  judge: { model: 'gemma3:4b', family: 'gemma3', parameterSize: '4.3B', options: {} },
  families: {},
  criteria: [],
  mode: 'listwise',
  orderSeed: 1,
  reversed: false,
  planned: 0,
  verdicts: [],
});

describe('Database', () => {
  let db: Database;

  beforeEach(() => {
    // Każdy test dostaje pustą, osobną bazę.
    globalThis.indexedDB = new IDBFactory();
    db = TestBed.inject(Database);
  });

  it('creates the sample suite when the database is opened for the first time', async () => {
    const suites = await db.listSuites();
    expect(suites.map((s) => s.id)).toEqual([SAMPLE_SUITE_ID]);
    expect(suites[0].prompts).toHaveLength(8);
  });

  it('saves, lists by name and deletes suites', async () => {
    await db.deleteSuite(SAMPLE_SUITE_ID);
    await db.putSuite(suite('b', 'Żółw'));
    await db.putSuite(suite('a', 'Arytmetyka'));
    await db.putSuite(suite('c', 'Łódka'));
    expect((await db.listSuites()).map((s) => s.name)).toEqual(['Arytmetyka', 'Łódka', 'Żółw']);
    await db.deleteSuite('c');
    expect(await db.getSuite('c')).toBeUndefined();
  });

  it('lists runs newest first', async () => {
    await db.putRun(run('old', '2026-12-01T10:00:00.000Z'));
    await db.putRun(run('new', '2026-12-20T10:00:00.000Z'));
    await db.putRun(run('mid', '2026-12-10T10:00:00.000Z'));
    expect((await db.listRuns()).map((r) => r.id)).toEqual(['new', 'mid', 'old']);
  });

  it('imports records and reports which ones replaced existing ids', async () => {
    await db.putRun(run('r1', '2026-12-01T10:00:00.000Z'));
    const report = await db.importData(
      buildExport(
        {
          suites: [suite(SAMPLE_SUITE_ID, 'Nowa nazwa'), suite('s2', 'Drugi')],
          runs: [{ ...run('r1', '2026-12-01T10:00:00.000Z'), name: 'po imporcie' }],
          evaluations: [evaluation('e1', 'r1')],
        },
        '2026-12-20T12:00:00.000Z',
      ),
    );
    const none = { added: 0, replaced: 0 };
    expect(report).toEqual({
      suites: { added: 1, replaced: 1 },
      runs: { added: 0, replaced: 1 },
      evaluations: { added: 1, replaced: 0 },
      ratings: none,
      experiments: none,
    });
    expect((await db.listRunData(['r1'])).evaluations.map((e) => e.id)).toEqual(['e1']);
    expect((await db.getSuite(SAMPLE_SUITE_ID))?.name).toBe('Nowa nazwa');
    expect((await db.getRun('r1'))?.name).toBe('po imporcie');
  });

  it('upgrades a version 1 database without losing runs', async () => {
    const v1 = await openDB('werdykt', 1, {
      upgrade(old) {
        old.createObjectStore('suites', { keyPath: 'id' });
        old.createObjectStore('runs', { keyPath: 'id' });
      },
    });
    await v1.put('runs', run('kept', '2026-12-01T10:00:00.000Z'));
    v1.close();

    expect((await db.getRun('kept'))?.id).toBe('kept');
    await db.putEvaluation(evaluation('e1', 'kept'));
    expect((await db.listEvaluations('kept')).map((e) => e.id)).toEqual(['e1']);
  });

  it('deletes the evaluations, ratings and experiments of a deleted run', async () => {
    await db.putRun(run('r1', '2026-12-01T10:00:00.000Z'));
    await db.putRun(run('r2', '2026-12-02T10:00:00.000Z'));
    await db.putEvaluation(evaluation('e1', 'r1'));
    await db.putEvaluation(evaluation('e2', 'r2'));
    await db.putRating({
      id: 'r1:p',
      runId: 'r1',
      promptId: 'p',
      labels: {},
      scores: {},
      ratedAt: '',
    });
    await db.putExperiment({
      id: 'x1',
      kind: 'position',
      runId: 'r1',
      createdAt: '',
      evaluationIds: ['e1'],
    });

    await db.deleteRun('r1');

    expect(await db.getRun('r1')).toBeUndefined();
    expect(await db.listEvaluations('r1')).toEqual([]);
    expect(await db.listRatings('r1')).toEqual([]);
    expect(await db.listExperiments('r1')).toEqual([]);
    expect((await db.listEvaluations('r2')).map((e) => e.id)).toEqual(['e2']);
  });
});

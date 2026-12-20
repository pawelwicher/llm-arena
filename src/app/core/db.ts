import { Injectable } from '@angular/core';
import { DBSchema, IDBPDatabase, openDB } from 'idb';
import { HumanRating, JudgeEvaluation, LabExperiment, Run, Suite } from './domain';
import { createSampleSuite } from './sample-suite';
import { ExportFile, ImportCount, ImportReport, RunData } from './transfer';

interface WerdyktSchema extends DBSchema {
  suites: { key: string; value: Suite };
  runs: { key: string; value: Run };
  evaluations: { key: string; value: JudgeEvaluation; indexes: { runId: string } };
  ratings: { key: string; value: HumanRating; indexes: { runId: string } };
  experiments: { key: string; value: LabExperiment; indexes: { runId: string } };
}

const DB_NAME = 'werdykt';
const DB_VERSION = 2;

/** Zestawy, przebiegi i ich oceny w IndexedDB. Połączenie otwiera się przy pierwszym użyciu. */
@Injectable({ providedIn: 'root' })
export class Database {
  private connection?: Promise<IDBPDatabase<WerdyktSchema>>;

  async listSuites(): Promise<Suite[]> {
    const suites = await (await this.open()).getAll('suites');
    return suites.sort((a, b) => a.name.localeCompare(b.name, 'pl'));
  }

  async getSuite(id: string): Promise<Suite | undefined> {
    return (await this.open()).get('suites', id);
  }

  async putSuite(suite: Suite): Promise<void> {
    await (await this.open()).put('suites', suite);
  }

  async deleteSuite(id: string): Promise<void> {
    await (await this.open()).delete('suites', id);
  }

  /** Najnowsze pierwsze. */
  async listRuns(): Promise<Run[]> {
    const runs = await (await this.open()).getAll('runs');
    return runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getRun(id: string): Promise<Run | undefined> {
    return (await this.open()).get('runs', id);
  }

  async putRun(run: Run): Promise<void> {
    await (await this.open()).put('runs', run);
  }

  /** Razem z przebiegiem znikają jego oceny i eksperymenty — bez niego nie mają sensu. */
  async deleteRun(id: string): Promise<void> {
    const stores = ['runs', 'evaluations', 'ratings', 'experiments'] as const;
    const tx = (await this.open()).transaction(stores, 'readwrite');
    for (const store of ['evaluations', 'ratings', 'experiments'] as const) {
      const index = tx.objectStore(store).index('runId');
      for (const key of await index.getAllKeys(id)) await tx.objectStore(store).delete(key);
    }
    await tx.objectStore('runs').delete(id);
    await tx.done;
  }

  /** Najnowsze pierwsze. */
  async listEvaluations(runId: string): Promise<JudgeEvaluation[]> {
    const evaluations = await (await this.open()).getAllFromIndex('evaluations', 'runId', runId);
    return evaluations.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async putEvaluation(evaluation: JudgeEvaluation): Promise<void> {
    await (await this.open()).put('evaluations', evaluation);
  }

  async deleteEvaluation(id: string): Promise<void> {
    await (await this.open()).delete('evaluations', id);
  }

  async listRatings(runId: string): Promise<HumanRating[]> {
    return (await this.open()).getAllFromIndex('ratings', 'runId', runId);
  }

  async putRating(rating: HumanRating): Promise<void> {
    await (await this.open()).put('ratings', rating);
  }

  async deleteRating(id: string): Promise<void> {
    await (await this.open()).delete('ratings', id);
  }

  /** Najnowsze pierwsze. */
  async listExperiments(runId: string): Promise<LabExperiment[]> {
    const experiments = await (await this.open()).getAllFromIndex('experiments', 'runId', runId);
    return experiments.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async putExperiment(experiment: LabExperiment): Promise<void> {
    await (await this.open()).put('experiments', experiment);
  }

  /** Usuwa eksperyment razem z jego ocenami. */
  async deleteExperiment(experiment: LabExperiment): Promise<void> {
    const tx = (await this.open()).transaction(['experiments', 'evaluations'], 'readwrite');
    for (const id of experiment.evaluationIds) await tx.objectStore('evaluations').delete(id);
    await tx.objectStore('experiments').delete(experiment.id);
    await tx.done;
  }

  /** Rekord o istniejącym id zastępuje poprzedni. Całość w jednej transakcji: wszystko albo nic. */
  async importData(data: ExportFile): Promise<ImportReport> {
    const stores = ['suites', 'runs', 'evaluations', 'ratings', 'experiments'] as const;
    const tx = (await this.open()).transaction(stores, 'readwrite');
    const report: ImportReport = {
      suites: newCount(),
      runs: newCount(),
      evaluations: newCount(),
      ratings: newCount(),
      experiments: newCount(),
    };
    // Wszystkie magazyny mają klucz `id`, więc jedna pętla obsłuży każdy z nich.
    const putAll = async <S extends (typeof stores)[number]>(
      store: S,
      records: readonly WerdyktSchema[S]['value'][],
    ) => {
      for (const record of records) {
        count(report[store], await tx.objectStore(store).getKey(record.id));
        await tx.objectStore(store).put(record);
      }
    };
    for (const store of stores) await putAll(store, data[store]);
    await tx.done;
    return report;
  }

  /** Wszystko, co zależy od przebiegów — do eksportu razem z nimi. */
  async listRunData(runIds: readonly string[]): Promise<RunData> {
    const data: RunData = { evaluations: [], ratings: [], experiments: [] };
    for (const runId of runIds) {
      data.evaluations.push(...(await this.listEvaluations(runId)));
      data.ratings.push(...(await this.listRatings(runId)));
      data.experiments.push(...(await this.listExperiments(runId)));
    }
    return data;
  }

  private open(): Promise<IDBPDatabase<WerdyktSchema>> {
    this.connection ??= openDB<WerdyktSchema>(DB_NAME, DB_VERSION, {
      // Każda wersja schematu ma swój krok; baza z wersji 1 przechodzi tylko przez krok 2.
      upgrade(db, oldVersion, _newVersion, tx) {
        if (oldVersion < 1) {
          db.createObjectStore('suites', { keyPath: 'id' });
          db.createObjectStore('runs', { keyPath: 'id' });
          void tx.objectStore('suites').put(createSampleSuite(new Date().toISOString()));
        }
        if (oldVersion < 2) {
          for (const store of ['evaluations', 'ratings', 'experiments'] as const) {
            db.createObjectStore(store, { keyPath: 'id' }).createIndex('runId', 'runId');
          }
        }
      },
    });
    return this.connection;
  }
}

function newCount(): ImportCount {
  return { added: 0, replaced: 0 };
}

function count(target: ImportCount, existingKey: string | undefined): void {
  if (existingKey === undefined) target.added++;
  else target.replaced++;
}

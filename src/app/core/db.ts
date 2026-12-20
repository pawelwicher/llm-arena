import { Injectable } from '@angular/core';
import { DBSchema, IDBPDatabase, openDB } from 'idb';
import { Run, Suite } from './domain';
import { createSampleSuite } from './sample-suite';
import { ExportFile, ImportCount, ImportReport } from './transfer';

interface WerdyktSchema extends DBSchema {
  suites: { key: string; value: Suite };
  runs: { key: string; value: Run };
}

const DB_NAME = 'werdykt';
const DB_VERSION = 1;

/** Przebiegi i zestawy w IndexedDB. Połączenie otwiera się przy pierwszym użyciu. */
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

  async deleteRun(id: string): Promise<void> {
    await (await this.open()).delete('runs', id);
  }

  /** Rekord o istniejącym id zastępuje poprzedni. Całość w jednej transakcji: wszystko albo nic. */
  async importData(data: ExportFile): Promise<ImportReport> {
    const tx = (await this.open()).transaction(['suites', 'runs'], 'readwrite');
    const suites = tx.objectStore('suites');
    const runs = tx.objectStore('runs');
    const report: ImportReport = { suites: newCount(), runs: newCount() };
    for (const suite of data.suites) {
      count(report.suites, await suites.getKey(suite.id));
      await suites.put(suite);
    }
    for (const run of data.runs) {
      count(report.runs, await runs.getKey(run.id));
      await runs.put(run);
    }
    await tx.done;
    return report;
  }

  private open(): Promise<IDBPDatabase<WerdyktSchema>> {
    this.connection ??= openDB<WerdyktSchema>(DB_NAME, DB_VERSION, {
      // Każda nowa wersja schematu dopisze tu swój krok (if oldVersion < 2 …).
      upgrade(db, oldVersion, _newVersion, tx) {
        if (oldVersion < 1) {
          db.createObjectStore('suites', { keyPath: 'id' });
          db.createObjectStore('runs', { keyPath: 'id' });
          void tx.objectStore('suites').put(createSampleSuite(new Date().toISOString()));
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

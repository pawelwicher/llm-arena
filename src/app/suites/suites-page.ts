import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { Database } from '../core/db';
import { createPrompt, Suite } from '../core/domain';
import { errorMessage } from '../core/ollama-client';
import { createSampleSuite, SAMPLE_SUITE_ID } from '../core/sample-suite';
import { buildExport, exportFileName } from '../core/transfer';
import { downloadJson } from '../shared/download';
import { ExplainBox } from '../shared/explain-box';
import { ImportButton } from '../shared/import-button';
import { SuiteEditor } from './suite-editor';
import { SuiteRunPanel } from './suite-run-panel';

@Component({
  selector: 'app-suites-page',
  imports: [ExplainBox, ImportButton, SuiteEditor, SuiteRunPanel],
  templateUrl: './suites-page.html',
  styleUrl: './suites-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SuitesPage {
  private readonly db = inject(Database);

  private readonly suites = resource({ loader: () => this.db.listSuites() });
  private readonly list = computed(() => (this.suites.hasValue() ? this.suites.value() : []));
  protected readonly loadError = computed(() => this.suites.error()?.message);
  protected readonly loading = computed(() => this.suites.isLoading());

  private readonly selectedId = signal<string | undefined>(undefined);
  /** Zapisana wersja wybranego zestawu. */
  protected readonly selected = computed(() => {
    const list = this.list();
    return list.find((s) => s.id === this.selectedId()) ?? list[0];
  });
  /** Kopia robocza: wraca do zapisanej wersji przy zmianie wyboru i po każdym odczycie z bazy. */
  protected readonly draft = linkedSignal(() => {
    const suite = this.selected();
    return suite && structuredClone(suite);
  });
  protected readonly dirty = computed(
    () => JSON.stringify(this.draft()) !== JSON.stringify(this.selected()),
  );
  protected readonly runBlocker = computed(() =>
    this.dirty() ? 'Najpierw zapisz zmiany w zestawie.' : undefined,
  );

  protected readonly items = computed(() =>
    this.list().map((suite) => ({
      id: suite.id,
      name: suite.name || '(bez nazwy)',
      count: suite.prompts.length,
      active: suite.id === this.selected()?.id,
    })),
  );
  protected readonly hasSample = computed(() => this.list().some((s) => s.id === SAMPLE_SUITE_ID));
  protected readonly actionError = signal<string | undefined>(undefined);

  protected select(id: string): void {
    if (id === this.selected()?.id || !this.confirmDiscard()) return;
    this.selectedId.set(id);
  }

  protected async create(): Promise<void> {
    if (!this.confirmDiscard()) return;
    const now = new Date().toISOString();
    const suite: Suite = {
      id: crypto.randomUUID(),
      name: 'Nowy zestaw',
      prompts: [createPrompt()],
      createdAt: now,
      updatedAt: now,
    };
    await this.write(() => this.db.putSuite(suite), suite.id);
  }

  protected async save(): Promise<void> {
    const draft = this.draft();
    if (!draft) return;
    const suite = { ...draft, updatedAt: new Date().toISOString() };
    await this.write(() => this.db.putSuite(suite), suite.id);
  }

  protected discard(): void {
    const suite = this.selected();
    this.draft.set(suite && structuredClone(suite));
  }

  protected async remove(): Promise<void> {
    const suite = this.selected();
    if (!suite) return;
    if (!confirm(`Usunąć zestaw „${suite.name}”? Przebiegi w historii zostaną.`)) return;
    await this.write(() => this.db.deleteSuite(suite.id), undefined);
  }

  protected async addSample(): Promise<void> {
    if (!this.confirmDiscard()) return;
    await this.write(
      () => this.db.putSuite(createSampleSuite(new Date().toISOString())),
      SAMPLE_SUITE_ID,
    );
  }

  protected exportSelected(): void {
    const suite = this.selected();
    if (!suite) return;
    const now = new Date().toISOString();
    downloadJson(exportFileName('zestaw', now), buildExport({ suites: [suite] }, now));
  }

  protected exportAll(): void {
    const now = new Date().toISOString();
    downloadJson(exportFileName('zestawy', now), buildExport({ suites: this.list() }, now));
  }

  protected reload(): void {
    this.suites.reload();
  }

  private confirmDiscard(): boolean {
    return !this.dirty() || confirm('Zestaw ma niezapisane zmiany. Odrzucić je?');
  }

  private async write(action: () => Promise<void>, selectId: string | undefined): Promise<void> {
    this.actionError.set(undefined);
    try {
      await action();
      this.selectedId.set(selectId);
      this.suites.reload();
    } catch (error) {
      this.actionError.set(`Zapis w bazie nie powiódł się: ${errorMessage(error)}`);
    }
  }
}

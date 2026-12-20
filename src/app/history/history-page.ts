import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Database } from '../core/db';
import { Run } from '../core/domain';
import { errorMessage } from '../core/ollama-client';
import { buildExport, exportFileName } from '../core/transfer';
import { downloadJson } from '../shared/download';
import { ExplainBox } from '../shared/explain-box';
import { formatDateTime } from '../shared/format';
import { ImportButton } from '../shared/import-button';
import { SuiteRunner } from '../suites/suite-runner';

@Component({
  selector: 'app-history-page',
  imports: [ExplainBox, ImportButton, RouterLink],
  templateUrl: './history-page.html',
  styleUrl: './history-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HistoryPage {
  private readonly db = inject(Database);
  private readonly router = inject(Router);
  private readonly runner = inject(SuiteRunner);

  private readonly runs = resource({ loader: () => this.db.listRuns() });
  /** Ostatni przebieg zestawu bierzemy z wykonawcy — w bazie może być jego starsza migawka. */
  private readonly list = computed(() => {
    const live = this.runner.run();
    const stored = this.runs.hasValue() ? this.runs.value() : [];
    return stored.map((run) => (run.id === live?.id ? live : run));
  });
  protected readonly loadError = computed(() => this.runs.error()?.message);
  protected readonly loading = computed(() => this.runs.isLoading());
  protected readonly actionError = signal<string | undefined>(undefined);

  private readonly selectedIds = signal<ReadonlySet<string>>(new Set());

  protected readonly rows = computed(() => {
    const runningId = this.runner.running() ? this.runner.run()?.id : undefined;
    return this.list().map((run) => {
      const planned = run.prompts.length * run.configs.length;
      const done = run.generations.filter((g) => g.status === 'done').length;
      return {
        id: run.id,
        name: run.name,
        date: formatDateTime(run.createdAt),
        source: run.source === 'suite' ? 'zestaw' : 'arena',
        mode: run.mode === 'sequential' ? 'po kolei' : 'równolegle',
        models: run.configs.map((c, i) => ({ key: c.id, label: `#${i + 1} ${c.model}` })),
        answers: `${done} / ${planned}`,
        running: run.id === runningId,
        incomplete: run.id !== runningId && run.generations.length < planned,
        selected: this.selectedIds().has(run.id),
      };
    });
  });

  private readonly selectedRuns = computed(() =>
    this.list().filter((run) => this.selectedIds().has(run.id)),
  );
  protected readonly selectedCount = computed(() => this.selectedRuns().length);

  protected toggle(id: string): void {
    this.selectedIds.update((ids) => {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  /** A = wcześniejszy przebieg, B = późniejszy. */
  protected compare(): void {
    const [a, b] = [...this.selectedRuns()].sort((x, y) => x.createdAt.localeCompare(y.createdAt));
    if (!a || !b || this.selectedCount() !== 2) return;
    void this.router.navigate(['/history/compare'], { queryParams: { a: a.id, b: b.id } });
  }

  protected exportSelected(): void {
    const runs = this.selectedRuns();
    if (runs.length === 0) return;
    void this.download(runs);
  }

  protected exportOne(id: string): void {
    const run = this.list().find((r) => r.id === id);
    if (run) void this.download([run]);
  }

  protected async remove(id: string): Promise<void> {
    const run = this.list().find((r) => r.id === id);
    if (!run || !confirm(`Usunąć przebieg „${run.name}” z ${formatDateTime(run.createdAt)}?`))
      return;
    try {
      await this.db.deleteRun(id);
      this.selectedIds.update((ids) => new Set([...ids].filter((other) => other !== id)));
      this.runs.reload();
    } catch (error) {
      this.actionError.set(`Usuwanie nie powiodło się: ${errorMessage(error)}`);
    }
  }

  protected reload(): void {
    this.runs.reload();
  }

  /** Przebiegi jadą razem ze swoimi ocenami sędziego, moimi ocenami i eksperymentami. */
  private async download(runs: Run[]): Promise<void> {
    try {
      const data = await this.db.listRunData(runs.map((r) => r.id));
      const now = new Date().toISOString();
      const kind = runs.length === 1 ? 'przebieg' : 'przebiegi';
      downloadJson(exportFileName(kind, now), buildExport({ runs, ...data }, now));
    } catch (error) {
      this.actionError.set(`Eksport nie powiódł się: ${errorMessage(error)}`);
    }
  }
}

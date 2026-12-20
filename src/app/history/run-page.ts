import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { describeConfig } from '../core/column-config';
import { Database } from '../core/db';
import { errorMessage } from '../core/ollama-client';
import { buildExport, exportFileName } from '../core/transfer';
import { downloadJson } from '../shared/download';
import { ExplainBox } from '../shared/explain-box';
import { formatDateTime } from '../shared/format';
import { SuiteRunner } from '../suites/suite-runner';
import { PromptPicker } from './prompt-picker';
import { RunAnswers } from './run-answers';
import { RunTotals } from './run-totals';

@Component({
  selector: 'app-run-page',
  imports: [ExplainBox, RouterLink, PromptPicker, RunAnswers, RunTotals],
  templateUrl: './run-page.html',
  styleUrl: './run-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RunPage {
  /** Z trasy /history/:id. */
  readonly id = input.required<string>();

  private readonly db = inject(Database);
  private readonly router = inject(Router);
  private readonly runner = inject(SuiteRunner);

  private readonly stored = resource({
    params: () => this.id(),
    loader: ({ params }) => this.db.getRun(params),
  });

  /** Trwający przebieg bierzemy z wykonawcy (na żywo), pozostałe z bazy. */
  protected readonly run = computed(() => {
    const live = this.runner.run();
    if (live?.id === this.id()) return live;
    return this.stored.hasValue() ? this.stored.value() : undefined;
  });
  protected readonly inProgress = computed(
    () => this.runner.running() && this.runner.run()?.id === this.id(),
  );
  protected readonly loading = computed(() => this.stored.isLoading());
  protected readonly loadError = computed(() => this.stored.error()?.message);
  protected readonly actionError = signal<string | undefined>(undefined);

  /** Wybrany prompt zostaje, dopóki istnieje (np. gdy dochodzą odpowiedzi); inaczej — pierwszy. */
  protected readonly promptId = linkedSignal({
    source: () => this.run()?.prompts ?? [],
    computation: (prompts, previous?: { value: string | undefined }) =>
      prompts.some((p) => p.id === previous?.value) ? previous?.value : prompts[0]?.id,
  });

  protected readonly meta = computed(() => {
    const run = this.run();
    if (!run) return undefined;
    return {
      date: formatDateTime(run.createdAt),
      source: run.source === 'suite' ? 'zestaw' : 'arena',
      mode: run.mode === 'sequential' ? 'po kolei' : 'równolegle',
      prompts: run.prompts.length,
      configs: run.configs.map((config, i) => ({
        id: config.id,
        index: i + 1,
        color: `var(--series-${i + 1})`,
        model: config.model,
        settings: describeConfig(config),
        system: config.system.trim(),
      })),
    };
  });

  /** Razem z ocenami sędziego, moimi ocenami i eksperymentami tego przebiegu. */
  protected async exportRun(): Promise<void> {
    const run = this.run();
    if (!run) return;
    try {
      const data = await this.db.listRunData([run.id]);
      const now = new Date().toISOString();
      downloadJson(exportFileName('przebieg', now), buildExport({ runs: [run], ...data }, now));
    } catch (error) {
      this.actionError.set(`Eksport nie powiódł się: ${errorMessage(error)}`);
    }
  }

  protected async remove(): Promise<void> {
    const run = this.run();
    if (!run || this.inProgress()) return;
    if (!confirm(`Usunąć przebieg „${run.name}”?`)) return;
    try {
      await this.db.deleteRun(run.id);
      void this.router.navigate(['/history']);
    } catch (error) {
      this.actionError.set(`Usuwanie nie powiodło się: ${errorMessage(error)}`);
    }
  }
}

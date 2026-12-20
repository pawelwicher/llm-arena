import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { RunMode } from '../core/domain';
import { computeStats, GenerationStats, resultStats, toResult } from '../core/generation';
import { gpuShare, isChatModel } from '../core/model-facts';
import { errorMessage, OllamaClient } from '../core/ollama-client';
import { BarChart, BarDatum, Better } from '../shared/bar-chart';
import { ExplainBox } from '../shared/explain-box';
import { formatBytes, formatInteger, formatMs, formatPercent, formatTps } from '../shared/format';
import { JudgeRunner } from '../judge/judge-runner';
import { SuiteRunner } from '../suites/suite-runner';
import { ArenaStore } from './arena-store';
import { ColumnEditor } from './column-editor';
import { ColumnOutput, GenerationView } from './column-output';
import { classifyLoads, LoadKind } from './load-analysis';

interface ChartSpec {
  title: string;
  better: Better;
  format: (value: number) => string;
  pick: (stats: GenerationStats) => number | null | undefined;
}

const CHARTS: ChartSpec[] = [
  { title: 'Ładowanie modelu', better: 'lower', format: formatMs, pick: (s) => s.server?.loadMs },
  { title: 'Pierwszy token (TTFT)', better: 'lower', format: formatMs, pick: (s) => s.ttftMs },
  {
    title: 'Przetwarzanie promptu',
    better: 'higher',
    format: formatTps,
    pick: (s) => s.server?.promptTps,
  },
  { title: 'Generowanie', better: 'higher', format: formatTps, pick: (s) => s.server?.evalTps },
  {
    title: 'Tokeny odpowiedzi (z thinkingiem)',
    better: 'none',
    format: formatInteger,
    pick: (s) => s.server?.evalTokens,
  },
  { title: 'Czas całkowity (klient)', better: 'lower', format: formatMs, pick: (s) => s.wallMs },
];

@Component({
  selector: 'app-arena-page',
  imports: [ExplainBox, ColumnEditor, ColumnOutput, BarChart, RouterLink],
  templateUrl: './arena-page.html',
  styleUrl: './arena-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ArenaPage {
  private readonly ollama = inject(OllamaClient);
  protected readonly store = inject(ArenaStore);
  private readonly suiteRunner = inject(SuiteRunner);
  private readonly judge = inject(JudgeRunner);

  private readonly installed = resource({
    loader: ({ abortSignal }) => this.ollama.listModels(abortSignal),
  });

  protected readonly modelsError = computed(() => this.installed.error()?.message);

  protected readonly chatModels = computed(() =>
    this.installed.hasValue() ? this.installed.value().filter(isChatModel) : [],
  );

  /** Dlaczego nie można teraz uruchomić — albo undefined, gdy można. */
  protected readonly runBlocker = computed(() => {
    if (this.store.running()) return 'Trwa runda.';
    if (this.suiteRunner.running()) return 'Trwa przebieg zestawu — zaczekaj albo go zatrzymaj.';
    if (this.judge.running()) return 'Trwa ocena sędziego — pomiary byłyby zaburzone.';
    if (!this.store.prompt().trim()) return 'Wpisz prompt.';
    const missing = this.store.columns().findIndex((c) => !c.model);
    return missing >= 0 ? `Wybierz model w kolumnie ${missing + 1}.` : undefined;
  });

  private readonly loadKinds = computed((): Map<string, LoadKind | undefined> => {
    const round = this.store.round();
    if (!round) return new Map();
    const kinds = classifyLoads(
      round.columns.map((c) => ({
        model: c.config.model,
        startedAt: c.state?.startedAt ?? 0,
        loadMs: c.state ? computeStats(c.state).server?.loadMs : undefined,
      })),
      new Set(round.loadedBefore.map((m) => m.name)),
    );
    return new Map(round.columns.map((c, i) => [c.config.id, kinds[i]]));
  });

  protected readonly outputs = computed(() => {
    const round = this.store.round();
    const kinds = this.loadKinds();
    return new Map(
      (round?.columns ?? []).map((run) => {
        const view: GenerationView = {
          config: run.config,
          request: run.request,
          result: run.state ? toResult(run.state) : undefined,
          rawLines: run.state?.rawLines,
        };
        return [run.config.id, { view, loadKind: kinds.get(run.config.id) }];
      }),
    );
  });

  protected readonly canSave = computed(
    () => !!this.store.round() && !this.store.running() && !this.store.savedRunId(),
  );
  protected readonly saveError = signal<string | undefined>(undefined);

  protected readonly reloads = computed(() => {
    const round = this.store.round();
    if (!round) return [];
    return round.columns
      .map((run, index) => ({ run, index }))
      .filter(({ run }) => this.loadKinds().get(run.config.id) === 'reload')
      .map(({ run, index }) => ({
        column: index + 1,
        model: run.config.model,
        load: formatMs(run.state ? computeStats(run.state).server?.loadMs : undefined),
      }));
  });

  protected readonly roundMode = computed((): RunMode | undefined => this.store.round()?.mode);

  protected readonly charts = computed(() => {
    const columns = [...this.outputs().values()].map(({ view }) => view);
    if (!columns.some((view) => view.result?.final)) return undefined;
    return CHARTS.map((chart) => ({
      ...chart,
      data: columns.map((view, index): BarDatum => ({
        label: `#${index + 1} ${view.config.model}`,
        value: view.result ? chart.pick(resultStats(view.result)) : undefined,
        series: index,
      })),
    }));
  });

  protected readonly loadedAfter = computed(() =>
    this.store.loadedAfter()?.map((m) => ({
      name: m.name,
      size: formatBytes(m.size),
      gpu: formatPercent(gpuShare(m)),
      context: m.context_length === undefined ? '—' : formatInteger(m.context_length),
    })),
  );

  protected setPrompt(event: Event): void {
    this.store.prompt.set((event.target as HTMLTextAreaElement).value);
  }

  protected setMode(mode: RunMode): void {
    this.store.mode.set(mode);
  }

  protected run(): void {
    if (!this.runBlocker()) void this.store.run();
  }

  protected async save(): Promise<void> {
    this.saveError.set(undefined);
    try {
      await this.store.saveRound();
    } catch (error) {
      this.saveError.set(`Nie udało się zapisać: ${errorMessage(error)}`);
    }
  }
}

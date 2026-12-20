import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  resource,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { describeConfig } from '../core/column-config';
import { Database } from '../core/db';
import { BarChart, BarDatum, Better } from '../shared/bar-chart';
import { ExplainBox } from '../shared/explain-box';
import {
  formatCount,
  formatDateTime,
  formatMs,
  formatPercent,
  formatScore,
  formatTps,
} from '../shared/format';
import { runSelection } from '../shared/run-selection';
import { SummaryRow, summarize } from './summary';

interface ChartSpec {
  title: string;
  better: Better;
  format: (value: number) => string;
  pick: (row: SummaryRow) => number | undefined;
}

/** „z 1 werdyktu”, „z 2 werdyktów”, „z 5 werdyktów” — dopełniacz. */
const VERDICT_FORMS = { one: 'werdyktu', few: 'werdyktów', many: 'werdyktów' };

/** Jeden wykres na miarę — różne jednostki nigdy nie dzielą osi. */
const CHARTS: ChartSpec[] = [
  {
    title: 'Ocena sędziego (1–10)',
    better: 'higher',
    format: formatScore,
    pick: (r) => r.judgeScore,
  },
  { title: 'Moja ocena (1–10)', better: 'higher', format: formatScore, pick: (r) => r.humanScore },
  { title: 'Odsetek wygranych', better: 'higher', format: formatPercent, pick: (r) => r.winRate },
  { title: 'Generowanie', better: 'higher', format: formatTps, pick: (r) => r.evalTps },
  { title: 'Średni czas odpowiedzi', better: 'lower', format: formatMs, pick: (r) => r.avgWallMs },
];

@Component({
  selector: 'app-summary-page',
  imports: [ExplainBox, RouterLink, BarChart],
  templateUrl: './summary-page.html',
  styleUrl: './summary-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SummaryPage {
  /** Z adresu: /summary?run=<id>. */
  readonly run = input<string>();

  private readonly db = inject(Database);
  protected readonly runs = runSelection(() => this.run());
  protected readonly selectedRun = this.runs.selected;

  private readonly evaluations = resource({
    params: () => this.selectedRun()?.id,
    loader: async ({ params }) =>
      (await this.db.listEvaluations(params)).filter((e) => e.purpose === 'main'),
  });

  private readonly ratings = resource({
    params: () => this.selectedRun()?.id,
    loader: ({ params }) => this.db.listRatings(params),
  });

  protected readonly evaluationOptions = computed(() =>
    (this.evaluations.value() ?? []).map((e) => ({
      id: e.id,
      label: `${formatDateTime(e.createdAt)} · ${e.judge.model} · ${e.mode === 'listwise' ? 'naraz' : 'parami'}`,
    })),
  );
  protected readonly evaluationId = linkedSignal(() => this.evaluations.value()?.[0]?.id);
  private readonly evaluation = computed(() =>
    this.evaluations.value()?.find((e) => e.id === this.evaluationId()),
  );

  protected readonly ratedPrompts = computed(() => this.ratings.value()?.length ?? 0);

  private readonly summary = computed(() => {
    const run = this.selectedRun();
    return run ? summarize(run, this.evaluation(), this.ratings.value() ?? []) : [];
  });

  protected readonly rows = computed(() => {
    const run = this.selectedRun();
    if (!run) return [];
    return this.summary().map((row, i) => ({
      id: row.configId,
      color: `var(--series-${i + 1})`,
      name: `#${i + 1} ${run.configs[i].model}`,
      settings: describeConfig(run.configs[i]),
      judge: formatScore(row.judgeScore),
      human: formatScore(row.humanScore),
      wins:
        row.winRate === undefined
          ? '—'
          : `${formatPercent(row.winRate)} z ${formatCount(row.verdicts, VERDICT_FORMS)}`,
      tps: formatTps(row.evalTps),
      wall: formatMs(row.avgWallMs),
      answers: `${row.done}/${row.planned}`,
    }));
  });

  protected readonly charts = computed(() => {
    const run = this.selectedRun();
    if (!run) return [];
    return CHARTS.map((chart) => ({
      ...chart,
      data: this.summary().map((row, i): BarDatum => ({
        label: `#${i + 1} ${run.configs[i].model}`,
        value: chart.pick(row),
        series: i,
      })),
    })).filter((chart) => chart.data.some((d) => d.value !== undefined));
  });

  protected value(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }
}

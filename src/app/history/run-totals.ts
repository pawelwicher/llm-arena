import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { describeConfig } from '../core/column-config';
import { Run } from '../core/domain';
import { BarChart, BarDatum, Better } from '../shared/bar-chart';
import { formatInteger, formatMs, formatTps } from '../shared/format';
import { ConfigTotals, configTotals } from './run-stats';

interface ChartSpec {
  title: string;
  better: Better;
  format: (value: number) => string;
  pick: (totals: ConfigTotals) => number | undefined;
}

const CHARTS: ChartSpec[] = [
  { title: 'Generowanie', better: 'higher', format: formatTps, pick: (t) => t.evalTps },
  { title: 'TTFT średnio', better: 'lower', format: formatMs, pick: (t) => t.avgTtftMs },
  { title: 'Czas łącznie (klient)', better: 'lower', format: formatMs, pick: (t) => t.wallMs },
];

/** Sumy i średnie na konfigurację: tabela + wykresy słupkowe. */
@Component({
  selector: 'app-run-totals',
  imports: [BarChart],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th>Konfiguracja</th>
            <th class="num" title="Zakończone przez model (done) / zaplanowane">Odpowiedzi</th>
            <th class="num">TTFT średnio</th>
            <th class="num" title="Suma tokenów / suma czasu generowania">Generowanie</th>
            <th class="num">Tokeny odpowiedzi średnio</th>
            <th class="num">Ładowanie (suma)</th>
            <th class="num">Czas łącznie</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.id) {
            <tr>
              <td>
                <span class="swatch" [style.background]="row.color"></span>
                <strong>#{{ row.index }} {{ row.model }}</strong>
                <span class="muted settings">{{ row.settings }}</span>
              </td>
              <td class="num">{{ row.answers }}</td>
              <td class="num">{{ row.ttft }}</td>
              <td class="num">{{ row.evalTps }}</td>
              <td class="num">{{ row.evalTokens }}</td>
              <td class="num">
                {{ row.load }}
                @if (row.reloads; as reloads) {
                  <span
                    class="warn"
                    title="Model wczytywał się kilka razy — był wyładowywany w trakcie przebiegu (inny model albo inny num_ctx)."
                  >
                    · {{ reloads }}
                  </span>
                }
              </td>
              <td class="num">{{ row.wall }}</td>
            </tr>
          }
        </tbody>
      </table>
    </div>
    <div class="charts">
      @for (chart of charts(); track chart.title) {
        <app-bar-chart
          [title]="chart.title"
          [data]="chart.data"
          [format]="chart.format"
          [better]="chart.better"
        />
      }
    </div>
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    td {
      white-space: nowrap;
    }
    .settings {
      margin-left: 0.4rem;
      font-size: 0.85rem;
    }
    .swatch {
      margin-right: 0.3rem;
    }
    .charts {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(20rem, 1fr));
      gap: 1rem 2rem;
      margin-top: 1rem;
    }
  `,
})
export class RunTotals {
  readonly run = input.required<Run>();

  private readonly totals = computed(() => configTotals(this.run()));

  protected readonly rows = computed(() =>
    this.run().configs.map((config, i) => {
      const totals = this.totals()[i];
      return {
        id: config.id,
        index: i + 1,
        color: `var(--series-${i + 1})`,
        model: config.model,
        settings: describeConfig(config),
        answers: `${totals.done} / ${totals.planned}`,
        ttft: formatMs(totals.avgTtftMs),
        evalTps: formatTps(totals.evalTps),
        evalTokens: totals.avgEvalTokens === undefined ? '—' : formatInteger(totals.avgEvalTokens),
        load: formatMs(totals.loadMs),
        reloads: totals.slowLoads > 1 ? `${totals.slowLoads}× wczytywany` : undefined,
        wall: formatMs(totals.wallMs),
      };
    }),
  );

  protected readonly charts = computed(() =>
    CHARTS.map((chart) => ({
      ...chart,
      data: this.run().configs.map((config, i): BarDatum => ({
        label: `#${i + 1} ${config.model}`,
        value: chart.pick(this.totals()[i]),
        series: i,
      })),
    })),
  );
}

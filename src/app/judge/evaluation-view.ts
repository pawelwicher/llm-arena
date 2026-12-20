import { ChangeDetectionStrategy, Component, computed, input, linkedSignal } from '@angular/core';
import { JudgeEvaluation, Run } from '../core/domain';
import { PromptPicker } from '../history/prompt-picker';
import { BarChart, BarDatum } from '../shared/bar-chart';
import { formatDateTime, formatPercent, formatScore } from '../shared/format';
import { LABELS } from './anonymize';
import { LiveVerdict } from './judge-runner';
import { evaluationProgress, judgeTotals } from './scoring';
import { VerdictCard } from './verdict-card';

/** Wynik jednej oceny sędziego: podsumowanie konfiguracji i werdykty prompt po prompcie. */
@Component({
  selector: 'app-evaluation-view',
  imports: [BarChart, PromptPicker, VerdictCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="muted meta">{{ meta() }}</p>
    <p class="progress">
      Werdykty: <strong>{{ progress().ok }}</strong> udanych z {{ progress().planned }}
      @if (progress().failed) {
        · <span class="warn">nieudane: {{ progress().failed }}</span>
      }
      @if (progress().stopped) {
        · przerwane: {{ progress().stopped }}
      }
      · ponowienia: {{ progress().retries }}
      @if (progress().inconsistent) {
        ·
        <span
          class="warn"
          title="Zwycięzca wskazany przez sędziego nie ma najwyższej średniej ważonej z jego ocen."
          >niespójne: {{ progress().inconsistent }}</span
        >
      }
    </p>

    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th>Konfiguracja</th>
            <th class="num" title="Średnia ocen ważonych ze wszystkich werdyktów konfiguracji">
              Ocena ważona
            </th>
            @for (criterion of evaluation().criteria; track criterion.id) {
              <th class="num">{{ criterion.name }}</th>
            }
            <th class="num">Wygrane</th>
            <th class="num">Remisy</th>
            <th class="num">Przegrane</th>
          </tr>
        </thead>
        <tbody>
          @for (row of rows(); track row.configId) {
            <tr>
              <td>
                <span class="swatch" [style.background]="row.color"></span>
                <strong>{{ row.name }}</strong>
              </td>
              <td class="num">
                <strong>{{ row.score }}</strong>
              </td>
              @for (value of row.byCriterion; track $index) {
                <td class="num">{{ value }}</td>
              }
              <td class="num">{{ row.wins }}</td>
              <td class="num">{{ row.ties }}</td>
              <td class="num">{{ row.losses }}</td>
            </tr>
          }
        </tbody>
      </table>
    </div>
    <div class="charts">
      <app-bar-chart
        title="Średnia ocena ważona (1–10)"
        [data]="scoreChart()"
        [format]="formatScore"
        better="higher"
      />
      <app-bar-chart
        title="Odsetek wygranych"
        [data]="winChart()"
        [format]="formatPercent"
        better="higher"
      />
    </div>

    @if (live(); as live) {
      <div class="live">
        <strong>Teraz:</strong> {{ liveText() }}
        <pre>{{ live.state.content || live.state.thinking || '…' }}</pre>
      </div>
    }

    @if (prompts().length > 0) {
      <h3>Werdykty</h3>
      <app-prompt-picker
        [prompts]="prompts()"
        [selectedId]="promptId()"
        (selected)="promptId.set($event)"
      />
      @for (verdict of verdicts(); track $index) {
        <app-verdict-card [verdict]="verdict" [run]="run()" [criteria]="evaluation().criteria" />
      }
    }
  `,
  styles: `
    .meta {
      margin: 0 0 0.25rem;
    }
    .progress {
      margin: 0 0 0.75rem;
    }
    .scroll {
      overflow-x: auto;
    }
    .charts {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
      gap: 1rem;
      margin: 1rem 0;
    }
    .live {
      border: 1px dashed var(--accent-border);
      border-radius: var(--radius);
      padding: 0.5rem 0.75rem;
      margin: 1rem 0;
    }
    .live pre {
      max-height: 12rem;
      overflow: auto;
      margin-top: 0.4rem;
    }
  `,
})
export class EvaluationView {
  readonly evaluation = input.required<JudgeEvaluation>();
  readonly run = input.required<Run>();
  readonly live = input<LiveVerdict | undefined>(undefined);

  protected readonly formatScore = formatScore;
  protected readonly formatPercent = formatPercent;

  protected readonly progress = computed(() => evaluationProgress(this.evaluation()));

  protected readonly meta = computed(() => {
    const e = this.evaluation();
    const o = e.judge.options;
    return [
      formatDateTime(e.createdAt),
      `sędzia ${e.judge.model} (${e.judge.family}, ${e.judge.parameterSize})`,
      e.mode === 'listwise' ? 'wszystkie naraz' : 'parami',
      `temp ${o.temperature} · seed ${o.seed} · max ${o.num_predict} · ctx ${o.num_ctx}`,
      e.judge.think === undefined ? '' : `think ${e.judge.think}`,
      `ziarno kolejności ${e.orderSeed}${e.reversed ? ' (odwrócona)' : ''}`,
      e.variant ?? '',
    ]
      .filter(Boolean)
      .join(' · ');
  });

  private readonly totals = computed(() =>
    judgeTotals(
      this.evaluation(),
      this.run().configs.map((c) => c.id),
    ),
  );

  protected readonly rows = computed(() =>
    this.totals().map((t) => {
      const index = this.run().configs.findIndex((c) => c.id === t.configId);
      return {
        configId: t.configId,
        name: `#${index + 1} ${this.run().configs[index]?.model}`,
        color: `var(--series-${index + 1})`,
        score: formatScore(t.avgScore),
        byCriterion: this.evaluation().criteria.map((c) => formatScore(t.byCriterion[c.id])),
        wins: t.wins,
        ties: t.ties,
        losses: t.losses,
      };
    }),
  );

  protected readonly scoreChart = computed((): BarDatum[] =>
    this.totals().map((t, i) => ({ label: this.rows()[i].name, value: t.avgScore, series: i })),
  );

  protected readonly winChart = computed((): BarDatum[] =>
    this.totals().map((t, i) => ({ label: this.rows()[i].name, value: t.winRate, series: i })),
  );

  /** Prompty, dla których są już werdykty. */
  protected readonly prompts = computed(() => {
    const ids = new Set(this.evaluation().verdicts.map((v) => v.promptId));
    return this.run().prompts.filter((p) => ids.has(p.id));
  });

  protected readonly promptId = linkedSignal({
    source: this.prompts,
    computation: (prompts, previous?: { value: string | undefined }) =>
      prompts.some((p) => p.id === previous?.value) ? previous?.value : prompts[0]?.id,
  });

  protected readonly verdicts = computed(() =>
    this.evaluation().verdicts.filter((v) => v.promptId === this.promptId()),
  );

  protected readonly liveText = computed(() => {
    const live = this.live();
    if (!live) return '';
    const index = this.run().prompts.findIndex((p) => p.id === live.unit.promptId) + 1;
    const labels = live.unit.configIds.map((_, i) => LABELS[i]).join(', ');
    return `prompt ${index}, odpowiedzi ${labels}, próba ${live.attempt + 1}`;
  });
}

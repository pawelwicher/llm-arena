import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { HumanRating, JudgeEvaluation, Run } from '../core/domain';
import { mean } from '../core/math';
import { LABELS } from '../judge/anonymize';
import { BarChart, BarDatum } from '../shared/bar-chart';
import {
  excerpt,
  formatCount,
  formatInteger,
  formatNumber,
  formatPercent,
  formatScore,
} from '../shared/format';
import { ScatterChart } from '../shared/scatter-chart';
import { familyBias, lengthBias, positionBias, stability } from './bias-analysis';

// Komponenty wyników eksperymentów. Liczą tylko widok — analiza jest w bias-analysis.ts.

function names(run: Run) {
  const config = (id: string) => {
    const index = run.configs.findIndex((c) => c.id === id);
    return `#${index + 1} ${run.configs[index]?.model ?? '?'}`;
  };
  return {
    config,
    winner: (id: string) => (id === 'tie' ? 'remis' : config(id)),
    prompt: (id: string) => {
      const index = run.prompts.findIndex((p) => p.id === id);
      return `${index + 1}. ${excerpt(run.prompts[index]?.text ?? '', 40)}`;
    },
    series: (id: string) => run.configs.findIndex((c) => c.id === id),
  };
}

const optionalPercent = (value: number | undefined) =>
  value === undefined ? '—' : formatPercent(value);
const optionalNumber = (value: number | undefined, digits: number) =>
  value === undefined ? '—' : formatNumber(value, digits);

const SHARED_STYLES = `
  .tiles {
    display: flex;
    flex-wrap: wrap;
    gap: 1rem;
    margin: 0.75rem 0 1rem;
  }
  .tile {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.5rem 0.9rem;
    min-width: 13rem;
  }
  .tile strong {
    font-size: 1.4rem;
    font-variant-numeric: tabular-nums;
  }
  .charts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
    gap: 1rem;
    margin-bottom: 1rem;
  }
  .scroll {
    overflow-x: auto;
  }
  details summary {
    cursor: pointer;
    color: var(--accent);
  }
`;

@Component({
  selector: 'app-position-result',
  imports: [BarChart],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="tiles">
      <div class="tile">
        <span class="muted">Zwycięzca zmienił się po odwróceniu</span>
        <strong>{{ view().flips }}</strong>
      </div>
      <div class="tile">
        <span class="muted">Wygrane pierwszej pozycji (A)</span>
        <strong>{{ view().first }}</strong>
        <span class="muted">bez biasu: {{ view().expected }}</span>
      </div>
    </div>
    <div class="charts">
      <app-bar-chart
        title="Wygrane według pozycji (obie oceny, bez remisów)"
        [data]="view().chart"
        [format]="formatInteger"
        better="none"
      />
    </div>
    <details>
      <summary>Werdykt po werdykcie ({{ view().rows.length }})</summary>
      <table>
        <thead>
          <tr>
            <th>Prompt</th>
            <th>Porównane</th>
            <th>Zwycięzca</th>
            <th>Po odwróceniu</th>
          </tr>
        </thead>
        <tbody>
          @for (row of view().rows; track $index) {
            <tr>
              <td>{{ row.prompt }}</td>
              <td>{{ row.compared }}</td>
              <td>{{ row.original }}</td>
              <td [class.warn]="row.flipped">{{ row.reversed }}</td>
            </tr>
          }
        </tbody>
      </table>
    </details>
  `,
  styles: SHARED_STYLES,
})
export class PositionResult {
  readonly run = input.required<Run>();
  readonly original = input.required<JudgeEvaluation>();
  readonly reversed = input.required<JudgeEvaluation>();
  protected readonly formatInteger = formatInteger;

  protected readonly view = computed(() => {
    const result = positionBias(this.original(), this.reversed());
    const n = names(this.run());
    const flipped = result.comparisons.filter((c) => c.flipped).length;
    return {
      flips:
        result.flipRate === undefined
          ? '—'
          : `${flipped} z ${result.comparisons.length} (${formatPercent(result.flipRate)})`,
      first: optionalPercent(result.firstShare),
      expected: optionalPercent(result.expectedFirstShare),
      chart: result.winsByPosition.map((wins, i): BarDatum => ({
        label: `${LABELS[i]} (${i + 1}. miejsce)`,
        value: wins,
        series: -1,
      })),
      rows: result.comparisons.map((c) => ({
        prompt: n.prompt(c.promptId),
        compared: c.configIds.map(n.config).join(' vs '),
        original: n.winner(c.original),
        reversed: n.winner(c.reversed),
        flipped: c.flipped,
      })),
    };
  });
}

@Component({
  selector: 'app-length-result',
  imports: [ScatterChart],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="tiles">
      <div class="tile">
        <span class="muted">Spearman: długość a ocena sędziego</span>
        <strong>{{ view().judge }}</strong>
      </div>
      <div class="tile">
        <span class="muted">Spearman: długość a moja ocena ({{ view().humanCount }} odp.)</span>
        <strong>{{ view().human }}</strong>
      </div>
      <div class="tile">
        <span class="muted">Wygrywa najdłuższa odpowiedź</span>
        <strong>{{ view().longest }}</strong>
        <span class="muted">przypadkiem: {{ view().expected }}</span>
      </div>
    </div>
    <app-scatter-chart
      title="Długość odpowiedzi a ocena sędziego"
      xLabel="długość odpowiedzi (znaki)"
      yLabel="ocena sędziego (ważona)"
      [points]="view().points"
      [series]="view().series"
      [yDomain]="[1, 10]"
      [format]="formatInteger"
    />
  `,
  styles: SHARED_STYLES,
})
export class LengthResult {
  readonly run = input.required<Run>();
  readonly evaluation = input.required<JudgeEvaluation>();
  readonly ratings = input<HumanRating[]>([]);
  protected readonly formatInteger = formatInteger;

  protected readonly view = computed(() => {
    const run = this.run();
    const result = lengthBias(run, this.evaluation(), this.ratings());
    const n = names(run);
    return {
      judge: optionalNumber(result.judgeCorrelation, 2),
      human: optionalNumber(result.humanCorrelation, 2),
      humanCount: result.humanCount,
      longest: optionalPercent(result.longestWinShare),
      expected: optionalPercent(result.expectedLongestShare),
      points: result.points.map((p) => ({
        x: p.length,
        y: p.judge,
        series: n.series(p.configId),
        label: `${n.config(p.configId)} · ${n.prompt(p.promptId)} · ${formatInteger(p.length)} znaków, ocena ${formatScore(p.judge)}`,
      })),
      series: run.configs.map((c, i) => ({ name: `#${i + 1} ${c.model}`, series: i })),
    };
  });
}

@Component({
  selector: 'app-stability-result',
  imports: [BarChart],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="tiles">
      <div class="tile">
        <span class="muted">Średnie odchylenie oceny ({{ view().repeats }})</span>
        <strong>{{ view().meanSd }} pkt</strong>
        <span class="muted">największe: {{ view().maxSd }} pkt</span>
      </div>
      <div class="tile">
        <span class="muted">Ten sam zwycięzca we wszystkich powtórzeniach</span>
        <strong>{{ view().unanimous }}</strong>
      </div>
      <div class="tile">
        <span class="muted">Kontrola: temperature 0, dwa razy</span>
        <strong>{{ view().control }}</strong>
        <span class="muted">identyczny tekst werdyktu</span>
      </div>
    </div>
    <div class="charts">
      <app-bar-chart
        title="Średnie odchylenie oceny odpowiedzi"
        [data]="view().chart"
        [format]="formatSd"
        better="lower"
      />
    </div>
    <details>
      <summary>Odpowiedzi o największym rozrzucie</summary>
      <table>
        <thead>
          <tr>
            <th>Prompt</th>
            <th>Model</th>
            <th>Oceny w powtórzeniach</th>
            <th class="num">Odchylenie</th>
          </tr>
        </thead>
        <tbody>
          @for (row of view().rows; track $index) {
            <tr>
              <td>{{ row.prompt }}</td>
              <td>{{ row.model }}</td>
              <td>{{ row.scores }}</td>
              <td class="num">{{ row.sd }}</td>
            </tr>
          }
        </tbody>
      </table>
    </details>
  `,
  styles: SHARED_STYLES,
})
export class StabilityResult {
  readonly run = input.required<Run>();
  readonly repeats = input.required<JudgeEvaluation[]>();
  readonly controls = input<JudgeEvaluation[]>([]);
  protected readonly formatSd = (value: number) => `${formatNumber(value, 2)} pkt`;

  protected readonly view = computed(() => {
    const run = this.run();
    const result = stability(this.repeats(), this.controls());
    const n = names(run);
    const control = result.control;
    return {
      repeats: formatCount(result.repeats, {
        one: 'powtórzenie',
        few: 'powtórzenia',
        many: 'powtórzeń',
      }),
      meanSd: optionalNumber(result.meanSd, 2),
      maxSd: optionalNumber(result.maxSd, 2),
      unanimous: result.units > 0 ? `${result.unanimous} z ${result.units}` : '—',
      control: control ? `${control.identical} z ${control.units}` : '—',
      chart: run.configs.map((c, i): BarDatum => ({
        label: `#${i + 1} ${c.model}`,
        value: mean(
          result.answers.flatMap((a) => (a.configId === c.id && a.sd !== undefined ? [a.sd] : [])),
        ),
        series: i,
      })),
      rows: [...result.answers]
        .sort((a, b) => (b.sd ?? 0) - (a.sd ?? 0))
        .slice(0, 8)
        .map((a) => ({
          prompt: n.prompt(a.promptId),
          model: n.config(a.configId),
          scores: a.scores.map((s) => formatScore(s)).join(' · '),
          sd: optionalNumber(a.sd, 2),
        })),
    };
  });
}

@Component({
  selector: 'app-family-result',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th>Sędzia (rodzina)</th>
            @for (column of view().columns; track column.id) {
              <th class="num">
                {{ column.name }}<br /><span class="muted">{{ column.family }}</span>
              </th>
            }
            <th
              class="num"
              title="Średnie odchylenie dla modeli z rodziny sędziego minus dla pozostałych"
            >
              Preferencja własnej rodziny
            </th>
          </tr>
        </thead>
        <tbody>
          @for (row of view().rows; track row.id) {
            <tr>
              <td>
                <strong>{{ row.judge }}</strong> <span class="muted">({{ row.family }})</span>
              </td>
              @for (cell of row.cells; track $index) {
                <td class="num" [class.own]="cell.own" [title]="cell.title">
                  {{ cell.score }}{{ cell.own ? ' ★' : '' }}
                </td>
              }
              <td class="num">
                <strong>{{ row.preference }}</strong>
              </td>
            </tr>
          }
          <tr class="consensus">
            <td>Średnia sędziów</td>
            @for (value of view().consensus; track $index) {
              <td class="num">{{ value }}</td>
            }
            <td></td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="muted legend">
      ★ = model z tej samej rodziny co sędzia. Najedź na ocenę, żeby zobaczyć odchylenie od średniej
      sędziów.
    </p>
    @if (!view().anyPreference) {
      <p class="muted">
        Żaden sędzia nie ma w przebiegu modelu ze swojej rodziny i modelu spoza niej — preferencji
        nie da się policzyć. Dobierz sędziów z rodzin ocenianych modeli.
      </p>
    }
  `,
  styles:
    SHARED_STYLES +
    `
    td.own {
      background: var(--accent-bg);
      font-weight: 600;
    }
    tr.consensus td {
      color: var(--muted);
    }
    .legend {
      font-size: 0.85rem;
    }
  `,
})
export class FamilyResult {
  readonly run = input.required<Run>();
  readonly evaluations = input.required<JudgeEvaluation[]>();
  protected readonly formatPoints = (value: number) =>
    `${value > 0 ? '+' : ''}${formatNumber(value, 2)}`;

  protected readonly view = computed(() => {
    const run = this.run();
    const result = familyBias(run, this.evaluations());
    const families: Record<string, string> = {};
    for (const evaluation of this.evaluations()) Object.assign(families, evaluation.families);
    return {
      columns: run.configs.map((c, i) => ({
        id: c.id,
        name: `#${i + 1} ${c.model}`,
        family: families[c.model] ?? '?',
      })),
      rows: result.rows.map((row) => ({
        id: row.evaluationId,
        judge: row.judge,
        family: row.family,
        cells: row.cells.map((cell) => ({
          score: formatScore(cell.score),
          own: cell.sameFamily,
          title:
            cell.deviation === undefined
              ? ''
              : `Względem średniej sędziów: ${this.formatPoints(cell.deviation)} pkt`,
        })),
        preference:
          row.selfPreference === undefined ? '—' : `${this.formatPoints(row.selfPreference)} pkt`,
      })),
      consensus: run.configs.map((c) => formatScore(result.consensus[c.id])),
      anyPreference: result.rows.some((row) => row.selfPreference !== undefined),
    };
  });
}

import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export interface ScatterPoint {
  x: number;
  y: number;
  /** Indeks serii 0–3 (kolor kolumny areny). */
  series: number;
  /** Opis punktu w dymku. */
  label: string;
}

export interface ScatterSeries {
  name: string;
  series: number;
}

/** Około `count` „okrągłych” podziałek (1, 2, 5 × 10^n) obejmujących przedział. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (max <= min) return [min];
  const raw = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let t = Math.ceil(min / step) * step; t <= max + step * 1e-9; t += step) {
    ticks.push(Number(t.toFixed(10)));
  }
  return ticks;
}

const WIDTH = 520;
const HEIGHT = 300;
const PAD = { left: 48, right: 16, top: 12, bottom: 40 };

/**
 * Wykres punktowy w SVG. Jedna oś X i jedna Y; kolor punktu to kolor konfiguracji,
 * legenda pod wykresem i dymek z opisem — sam kolor nie niesie informacji.
 */
@Component({
  selector: 'app-scatter-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <figure>
      <figcaption>{{ title() }}</figcaption>
      <svg
        [attr.viewBox]="'0 0 ' + width + ' ' + height"
        role="img"
        [attr.aria-label]="title() + ': ' + points().length + ' punktów'"
      >
        @for (tick of xTicks(); track tick.value) {
          <line
            class="grid"
            [attr.x1]="tick.pos"
            [attr.x2]="tick.pos"
            [attr.y1]="top"
            [attr.y2]="bottom"
          />
          <text class="tick" [attr.x]="tick.pos" [attr.y]="bottom + 16" text-anchor="middle">
            {{ tick.text }}
          </text>
        }
        @for (tick of yTicks(); track tick.value) {
          <line
            class="grid"
            [attr.x1]="left"
            [attr.x2]="right"
            [attr.y1]="tick.pos"
            [attr.y2]="tick.pos"
          />
          <text class="tick" [attr.x]="left - 6" [attr.y]="tick.pos + 4" text-anchor="end">
            {{ tick.text }}
          </text>
        }
        @if (diagonal(); as d) {
          <line
            class="diagonal"
            [attr.x1]="d.x1"
            [attr.y1]="d.y1"
            [attr.x2]="d.x2"
            [attr.y2]="d.y2"
          />
        }
        @for (point of plotted(); track $index) {
          <circle
            [attr.cx]="point.cx"
            [attr.cy]="point.cy"
            r="5"
            [style.fill]="'var(--series-' + (point.series + 1) + ')'"
          >
            <title>{{ point.label }}</title>
          </circle>
        }
        <text class="axis" [attr.x]="(left + right) / 2" [attr.y]="height - 4" text-anchor="middle">
          {{ xLabel() }}
        </text>
        <text
          class="axis"
          [attr.transform]="'translate(12 ' + (top + bottom) / 2 + ') rotate(-90)'"
          text-anchor="middle"
        >
          {{ yLabel() }}
        </text>
      </svg>
      @if (series().length > 1) {
        <div class="legend">
          @for (item of series(); track item.series) {
            <span>
              <span
                class="swatch"
                [style.background]="'var(--series-' + (item.series + 1) + ')'"
              ></span>
              {{ item.name }}
            </span>
          }
          @if (diagonal()) {
            <span class="muted">— — przekątna: obie oceny równe</span>
          }
        </div>
      }
    </figure>
  `,
  styles: `
    figure {
      margin: 0;
      max-width: 40rem;
    }
    figcaption {
      font-weight: 600;
      font-size: 0.9rem;
      margin-bottom: 0.25rem;
    }
    svg {
      width: 100%;
      height: auto;
      display: block;
    }
    .grid {
      stroke: var(--border);
      stroke-width: 1;
    }
    .diagonal {
      stroke: var(--muted);
      stroke-dasharray: 4 4;
      stroke-width: 1;
    }
    circle {
      stroke: var(--surface);
      stroke-width: 2;
      fill-opacity: 0.85;
    }
    .tick {
      fill: var(--muted);
      font-size: 11px;
    }
    .axis {
      fill: var(--text);
      font-size: 12px;
    }
    .legend {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem 1rem;
      font-size: 0.82rem;
      margin-top: 0.25rem;
    }
    .legend > span {
      display: inline-flex;
      align-items: center;
      gap: 0.3rem;
    }
  `,
})
export class ScatterChart {
  readonly title = input.required<string>();
  readonly points = input.required<ScatterPoint[]>();
  readonly series = input<ScatterSeries[]>([]);
  readonly xLabel = input('');
  readonly yLabel = input('');
  /** Stały zakres osi, np. [1, 10] dla ocen; brak = z danych. */
  readonly xDomain = input<[number, number]>();
  readonly yDomain = input<[number, number]>();
  /** Linia y = x (sens tylko przy tych samych jednostkach na obu osiach). */
  readonly showDiagonal = input(false);
  readonly format = input<(value: number) => string>((v) => String(v));

  protected readonly width = WIDTH;
  protected readonly height = HEIGHT;
  protected readonly left = PAD.left;
  protected readonly right = WIDTH - PAD.right;
  protected readonly top = PAD.top;
  protected readonly bottom = HEIGHT - PAD.bottom;

  private readonly xRange = computed(() => this.xDomain() ?? extent(this.points().map((p) => p.x)));
  private readonly yRange = computed(() => this.yDomain() ?? extent(this.points().map((p) => p.y)));

  private scaleX(value: number): number {
    const [min, max] = this.xRange();
    return this.left + ((value - min) / (max - min || 1)) * (this.right - this.left);
  }

  private scaleY(value: number): number {
    const [min, max] = this.yRange();
    return this.bottom - ((value - min) / (max - min || 1)) * (this.bottom - this.top);
  }

  protected readonly xTicks = computed(() =>
    niceTicks(...this.xRange()).map((value) => ({
      value,
      pos: this.scaleX(value),
      text: this.format()(value),
    })),
  );

  protected readonly yTicks = computed(() =>
    niceTicks(...this.yRange()).map((value) => ({
      value,
      pos: this.scaleY(value),
      text: this.format()(value),
    })),
  );

  protected readonly plotted = computed(() =>
    this.points().map((p) => ({ ...p, cx: this.scaleX(p.x), cy: this.scaleY(p.y) })),
  );

  protected readonly diagonal = computed(() => {
    if (!this.showDiagonal()) return undefined;
    const [xMin, xMax] = this.xRange();
    const [yMin, yMax] = this.yRange();
    const from = Math.max(xMin, yMin);
    const to = Math.min(xMax, yMax);
    if (to <= from) return undefined;
    return {
      x1: this.scaleX(from),
      y1: this.scaleY(from),
      x2: this.scaleX(to),
      y2: this.scaleY(to),
    };
  });
}

function extent(values: number[]): [number, number] {
  if (values.length === 0) return [0, 1];
  const min = Math.min(...values);
  const max = Math.max(...values);
  return min === max ? [min - 1, max + 1] : [min, max];
}

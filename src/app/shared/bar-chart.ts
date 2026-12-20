import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export interface BarDatum {
  label: string;
  value: number | null | undefined;
  /**
   * Indeks serii 0–3 — kolor idzie za kolumną areny, nie za miejscem w rankingu.
   * -1 = słupek neutralny (szary): kategoria, która nie jest konfiguracją, np. pozycja A/B.
   */
  series: number;
}

export type Better = 'lower' | 'higher' | 'none';

export interface BarRow {
  label: string;
  color: string;
  /** Szerokość w % najdłuższego słupka; null = brak danych. */
  width: number | null;
  text: string;
  best: boolean;
}

export function barRows(
  data: readonly BarDatum[],
  format: (value: number) => string,
  better: Better,
): BarRow[] {
  const values = data.map((d) => d.value).filter((v): v is number => v !== null && v !== undefined);
  const max = Math.max(0, ...values);
  const best =
    better === 'none' || values.length < 2
      ? undefined
      : better === 'lower'
        ? Math.min(...values)
        : Math.max(...values);
  return data.map(({ label, value, series }) => {
    const known = value !== null && value !== undefined;
    return {
      label,
      color: series < 0 ? 'var(--muted)' : `var(--series-${series + 1})`,
      width: known ? (max > 0 ? (value / max) * 100 : 0) : null,
      text: known ? format(value) : '—',
      best: known && value === best,
    };
  });
}

/** Poziomy wykres słupkowy w HTML/CSS: etykieta, słupek od wspólnej osi, wartość na końcu. */
@Component({
  selector: 'app-bar-chart',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <figure>
      <figcaption>
        <span class="title">{{ title() }}</span>
        @if (better() !== 'none') {
          <span class="hint">{{
            better() === 'lower' ? 'mniej = lepiej' : 'więcej = lepiej'
          }}</span>
        }
      </figcaption>
      @for (row of rows(); track $index) {
        <div class="row" [attr.title]="row.label + ': ' + row.text">
          <span class="label">{{ row.label }}</span>
          <span class="track">
            @if (row.width !== null) {
              <span class="bar" [style.width.%]="row.width" [style.background]="row.color"></span>
            }
          </span>
          <span class="value" [class.best]="row.best">{{ row.text }}</span>
        </div>
      }
    </figure>
  `,
  styles: `
    figure {
      margin: 0;
    }
    figcaption {
      display: flex;
      justify-content: space-between;
      gap: 0.5rem;
      margin-bottom: 0.4rem;
      font-size: 0.85rem;
    }
    .title {
      font-weight: 600;
    }
    .hint {
      color: var(--muted);
    }
    .row {
      display: grid;
      grid-template-columns: 9rem 1fr 5.5rem;
      align-items: center;
      gap: 0.5rem;
      padding-block: 3px;
      font-size: 0.82rem;
    }
    .label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--muted);
    }
    .track {
      height: 12px;
      border-left: 1px solid var(--border);
    }
    .bar {
      display: block;
      height: 100%;
      border-radius: 0 4px 4px 0;
    }
    .value {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .value.best {
      font-weight: 700;
    }
  `,
})
export class BarChart {
  readonly title = input.required<string>();
  readonly data = input.required<BarDatum[]>();
  readonly format = input.required<(value: number) => string>();
  readonly better = input<Better>('lower');

  protected readonly rows = computed(() => barRows(this.data(), this.format(), this.better()));
}

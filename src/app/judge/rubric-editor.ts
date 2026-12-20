import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Criterion } from '../core/domain';
import { formatPercent } from '../shared/format';
import { criterionKey, DEFAULT_CRITERIA, rubricProblems } from './rubric';

/** Edycja kryteriów: nazwa (z niej powstaje klucz JSON), waga i opis, który czyta sędzia. */
@Component({
  selector: 'app-rubric-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset [disabled]="disabled()">
      @for (row of rows(); track $index) {
        <div class="criterion">
          <label class="name">
            Kryterium <code>{{ row.criterion.id || '—' }}</code>
            <input
              [value]="row.criterion.name"
              (change)="update($index, { name: value($event) })"
            />
          </label>
          <label class="weight" title="Udział wagi w ocenie ważonej">
            Waga <span class="muted">{{ row.share }}</span>
            <input
              type="number"
              min="0.5"
              step="0.5"
              [value]="row.criterion.weight"
              (change)="update($index, { weight: number($event) })"
            />
          </label>
          <button type="button" (click)="remove($index)" [disabled]="criteria().length <= 1">
            Usuń
          </button>
          <label class="description">
            Opis dla sędziego
            <input
              [value]="row.criterion.description"
              (change)="update($index, { description: value($event) })"
            />
          </label>
        </div>
      }
      <div class="actions">
        <button type="button" (click)="add()">Dodaj kryterium</button>
        <button type="button" (click)="reset()">Przywróć domyślną rubrykę</button>
      </div>
    </fieldset>
    @for (problem of problems(); track problem) {
      <p class="error">{{ problem }}</p>
    }
  `,
  styles: `
    .criterion {
      display: grid;
      grid-template-columns: 1fr 7rem auto;
      gap: 0.35rem 0.6rem;
      align-items: end;
      padding: 0.6rem 0;
      border-bottom: 1px solid var(--border);
    }
    .criterion:first-child {
      padding-top: 0;
    }
    .description {
      grid-column: 1 / -1;
    }
    code {
      font-size: 0.75rem;
      margin-left: 0.3rem;
    }
    .actions {
      display: flex;
      gap: 0.5rem;
      margin-top: 0.75rem;
    }
    .error {
      margin: 0.5rem 0 0;
    }
  `,
})
export class RubricEditor {
  readonly criteria = input.required<Criterion[]>();
  readonly disabled = input(false);
  readonly changed = output<Criterion[]>();

  /** Udział wagi w ocenie ważonej, np. waga 3 z 7 = 43%. */
  protected readonly rows = computed(() => {
    const total = this.criteria().reduce((sum, c) => sum + Math.max(0, c.weight), 0);
    return this.criteria().map((criterion) => ({
      criterion,
      share: total > 0 && criterion.weight > 0 ? formatPercent(criterion.weight / total) : '',
    }));
  });

  protected readonly problems = computed(() => rubricProblems(this.criteria()));

  protected value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected number(event: Event): number {
    return Number((event.target as HTMLInputElement).value);
  }

  protected update(index: number, change: Partial<Omit<Criterion, 'id'>>): void {
    this.changed.emit(
      this.criteria().map((c, i) => {
        if (i !== index) return c;
        const next = { ...c, ...change };
        return { ...next, id: criterionKey(next.name) };
      }),
    );
  }

  protected add(): void {
    const name = `Kryterium ${this.criteria().length + 1}`;
    this.changed.emit([
      ...this.criteria(),
      { id: criterionKey(name), name, description: '', weight: 1 },
    ]);
  }

  protected remove(index: number): void {
    this.changed.emit(this.criteria().filter((_, i) => i !== index));
  }

  protected reset(): void {
    this.changed.emit(DEFAULT_CRITERIA.map((c) => ({ ...c })));
  }
}

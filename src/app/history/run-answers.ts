import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ColumnOutput, GenerationView } from '../arena/column-output';
import { findGeneration, Run } from '../core/domain';

/** Odpowiedzi wszystkich konfiguracji przebiegu na jeden prompt — obok siebie, jak w Arenie. */
@Component({
  selector: 'app-run-answers',
  imports: [ColumnOutput],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="columns" [style.--columns]="columns().length">
      @for (column of columns(); track column.id) {
        <section class="card column">
          <h3>
            <span class="swatch" [style.background]="column.color"></span>
            #{{ column.index }} {{ column.model }}
          </h3>
          @if (column.view; as view) {
            <app-column-output [view]="view" />
          } @else if (inProgress()) {
            <p class="muted">Jeszcze nie ma odpowiedzi — przebieg trwa.</p>
          } @else {
            <p class="muted">Brak odpowiedzi — przebieg zatrzymano, zanim do niej doszedł.</p>
          }
        </section>
      }
    </div>
  `,
  styles: `
    .columns {
      display: grid;
      grid-template-columns: repeat(var(--columns, 2), minmax(0, 1fr));
      gap: 1rem;
    }
    @media (max-width: 1100px) {
      .columns {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    @media (max-width: 700px) {
      .columns {
        grid-template-columns: 1fr;
      }
    }
    .column {
      margin-bottom: 0;
    }
    h3 {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0 0 0.5rem;
    }
  `,
})
export class RunAnswers {
  readonly run = input.required<Run>();
  readonly promptId = input.required<string>();
  readonly inProgress = input(false);

  protected readonly columns = computed(() => {
    const run = this.run();
    return run.configs.map((config, i) => {
      const generation = findGeneration(run, this.promptId(), config.id);
      const view: GenerationView | undefined = generation && {
        config,
        request: generation.request,
        result: generation,
      };
      return {
        id: config.id,
        index: i + 1,
        color: `var(--series-${i + 1})`,
        model: config.model,
        view,
      };
    });
  });
}

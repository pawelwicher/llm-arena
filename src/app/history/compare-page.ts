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
import { Run } from '../core/domain';
import { ExplainBox } from '../shared/explain-box';
import { formatDateTime } from '../shared/format';
import { PromptPicker } from './prompt-picker';
import { compareRuns } from './run-compare';
import { RunAnswers } from './run-answers';
import { RunTotals } from './run-totals';

@Component({
  selector: 'app-compare-page',
  imports: [ExplainBox, RouterLink, PromptPicker, RunAnswers, RunTotals],
  templateUrl: './compare-page.html',
  styleUrl: './compare-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ComparePage {
  /** Z parametrów zapytania ?a=…&b=… */
  readonly a = input<string>();
  readonly b = input<string>();

  private readonly db = inject(Database);

  private readonly runs = resource({
    params: () => ({ a: this.a(), b: this.b() }),
    loader: async ({ params }) => {
      const [a, b] = await Promise.all([
        params.a ? this.db.getRun(params.a) : undefined,
        params.b ? this.db.getRun(params.b) : undefined,
      ]);
      return a && b ? { a, b } : undefined;
    },
  });

  protected readonly pair = computed(() => (this.runs.hasValue() ? this.runs.value() : undefined));
  protected readonly loading = computed(() => this.runs.isLoading());
  protected readonly loadError = computed(() => this.runs.error()?.message);

  private readonly comparison = computed(() => {
    const pair = this.pair();
    return pair && compareRuns(pair.a, pair.b);
  });

  protected readonly headers = computed(() => {
    const pair = this.pair();
    return pair && [header('A', pair.a), header('B', pair.b)];
  });

  protected readonly pairs = computed(() => {
    const pair = this.pair();
    const comparison = this.comparison();
    if (!pair || !comparison) return [];
    return comparison.pairs.map((p) => {
      const results = Object.values(p.identical);
      return {
        key: `${p.a.id}/${p.b.id}`,
        label: `A#${pair.a.configs.indexOf(p.a) + 1} = B#${pair.b.configs.indexOf(p.b) + 1}`,
        config: `${p.a.model} · ${describeConfig(p.a)}`,
        identical: results.filter(Boolean).length,
        compared: results.length,
      };
    });
  });

  protected readonly promptSummary = computed(() => {
    const comparison = this.comparison();
    return (
      comparison && {
        common: comparison.prompts.length,
        onlyInA: comparison.onlyInA.length,
        onlyInB: comparison.onlyInB.length,
      }
    );
  });

  /** Prompty wspólne obu przebiegom — w wersji z przebiegu A. */
  protected readonly commonPrompts = computed(
    () => this.comparison()?.prompts.map((match) => match.a) ?? [],
  );

  protected readonly promptIdA = linkedSignal({
    source: this.commonPrompts,
    computation: (prompts, previous?: { value: string | undefined }) =>
      prompts.some((p) => p.id === previous?.value) ? previous?.value : prompts[0]?.id,
  });

  protected readonly selected = computed(() => {
    const comparison = this.comparison();
    const match = comparison?.prompts.find((m) => m.a.id === this.promptIdA());
    if (!comparison || !match) return undefined;
    return {
      promptIdA: match.a.id,
      promptIdB: match.b.id,
      sameness: this.pairs().map((pair, i) => {
        const identical = comparison.pairs[i].identical[match.a.id];
        return {
          key: pair.key,
          label: pair.label,
          text:
            identical === undefined
              ? 'nie da się porównać (brak zakończonej odpowiedzi)'
              : identical
                ? 'identyczne odpowiedzi'
                : 'różne odpowiedzi',
          identical,
        };
      }),
    };
  });
}

function header(letter: 'A' | 'B', run: Run) {
  return {
    letter,
    id: run.id,
    name: run.name,
    date: formatDateTime(run.createdAt),
    mode: run.mode === 'sequential' ? 'po kolei' : 'równolegle',
    run,
  };
}

import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { streamingBody } from '../core/ollama-client';
import { formatInteger, formatScore } from '../shared/format';
import { JudgeAnswer, JudgeVerdict } from './judge-store';
import { verdictScores, winnerByScores } from './rubric';

const STATUS_LABELS: Record<JudgeVerdict['status'], string> = {
  ok: 'werdykt',
  failed: 'nieudany',
  stopped: 'przerwany',
};

/** Werdykt: oceny z odsłoniętymi modelami, uzasadnienia, surowe próby i pełne żądanie. */
@Component({
  selector: 'app-verdict-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article>
      <header>
        <span [class]="badgeClass()">{{ statusLabel() }}</span>
        @if (verdict().attempts.length > 1) {
          <span class="chip">prób: {{ verdict().attempts.length }}</span>
        }
        <span class="muted">{{ order() }}</span>
      </header>

      @if (verdict().result; as result) {
        <div class="scroll">
          <table>
            <thead>
              <tr>
                <th>Etykieta → model</th>
                @for (criterion of verdict().criteria; track criterion.id) {
                  <th class="num" [title]="criterion.description">
                    {{ criterion.name }} <span class="muted">×{{ criterion.weight }}</span>
                  </th>
                }
                <th class="num">Ważona</th>
              </tr>
            </thead>
            <tbody>
              @for (row of rows(); track row.label) {
                <tr [class.winner]="row.winner">
                  <td>
                    <strong>{{ row.label }}</strong> →
                    <span class="swatch" [style.background]="row.color"></span>
                    {{ row.name }}
                    @if (row.winner) {
                      <span class="chip chip-accent">zwycięzca</span>
                    }
                  </td>
                  @for (score of row.scores; track $index) {
                    <td class="num">{{ score }}</td>
                  }
                  <td class="num">
                    <strong>{{ row.weighted }}</strong>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        @for (row of rows(); track row.label) {
          <p class="comment">
            <strong>{{ row.label }}:</strong> {{ row.comment }}
          </p>
        }
        <p class="comment"><strong>Porównanie:</strong> {{ result.comparison }}</p>
        <p class="comment"><strong>Zwycięzca:</strong> {{ winnerText() }}</p>
        @if (inconsistency(); as text) {
          <p class="warn">{{ text }}</p>
        }
      } @else if (verdict().error; as error) {
        <p class="error">{{ error }}</p>
      }

      <details>
        <summary>Surowe odpowiedzi sędziego ({{ verdict().attempts.length }})</summary>
        @for (attempt of attempts(); track $index) {
          <h4>
            Próba {{ $index + 1 }} <span class="muted">{{ attempt.meta }}</span>
          </h4>
          @if (attempt.error) {
            <pre class="error">{{ attempt.error }}</pre>
          }
          @if (attempt.thinking) {
            <details>
              <summary>Thinking</summary>
              <pre>{{ attempt.thinking }}</pre>
            </details>
          }
          <pre class="raw">{{ attempt.content || '(pusto)' }}</pre>
        }
      </details>
      <details>
        <summary>Żądanie do sędziego</summary>
        @for (message of verdict().request.messages; track $index) {
          <h4>{{ message.role }}</h4>
          <pre class="raw">{{ message.content }}</pre>
        }
        <h4>Całe żądanie (JSON, z JSON Schema w polu <code>format</code>)</h4>
        <pre class="raw">{{ requestJson() }}</pre>
      </details>
    </article>
  `,
  styles: `
    article {
      border-top: 1px solid var(--border);
      padding-top: 0.75rem;
      margin-top: 0.75rem;
    }
    header {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
      margin-bottom: 0.5rem;
    }
    .badge.ok {
      color: var(--accent);
      border-color: var(--accent-border);
    }
    .badge.failed {
      color: var(--error);
    }
    .badge.stopped {
      color: var(--warn);
    }
    tr.winner td {
      background: var(--accent-bg);
    }
    .comment {
      margin: 0.35rem 0;
      max-width: 90ch;
    }
    details {
      margin-top: 0.5rem;
    }
    summary {
      cursor: pointer;
      color: var(--accent);
    }
    h4 {
      margin: 0.75rem 0 0.25rem;
      font-size: 0.85rem;
    }
    pre.raw {
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 0.5rem;
      max-height: 22rem;
      overflow: auto;
    }
    .scroll {
      overflow-x: auto;
    }
  `,
})
export class VerdictCard {
  readonly verdict = input.required<JudgeVerdict>();
  readonly answers = input.required<JudgeAnswer[]>();

  protected readonly statusLabel = computed(() => STATUS_LABELS[this.verdict().status]);
  protected readonly badgeClass = computed(() => `badge ${this.verdict().status}`);

  /** Kolor idzie za modelem z formularza (model 1, model 2), nie za etykietą. */
  private configName(answerId: string): { name: string; color: string } {
    const model = this.answers().find((a) => a.id === answerId)?.model ?? '?';
    return { name: `model ${answerId}: ${model}`, color: `var(--series-${answerId})` };
  }

  /** Kolejność, w jakiej sędzia widział odpowiedzi. */
  protected readonly order = computed(
    () =>
      `Kolejność: ${Object.entries(this.verdict().labels)
        .map(([label, id]) => `${label} = ${this.configName(id).name}`)
        .join(', ')}`,
  );

  protected readonly rows = computed(() => {
    const verdict = this.verdict();
    const result = verdict.result;
    const weighted = result ? verdictScores(result.scores, verdict.criteria) : {};
    return Object.entries(verdict.labels).map(([label, configId]) => ({
      label,
      ...this.configName(configId),
      scores: verdict.criteria.map((c) => result?.scores[configId]?.[c.id] ?? '—'),
      weighted: formatScore(weighted[configId]),
      winner: result?.winner === configId,
      comment: result?.comments[configId] ?? '',
    }));
  });

  private labelOf(configId: string): string {
    return Object.entries(this.verdict().labels).find(([, id]) => id === configId)?.[0] ?? '?';
  }

  protected readonly winnerText = computed(() => {
    const winner = this.verdict().result?.winner;
    if (!winner) return '';
    if (winner === 'tie') return 'remis';
    return `${this.labelOf(winner)} → ${this.configName(winner).name}`;
  });

  /** Sędzia wskazał zwycięzcę, który nie ma najwyższej średniej ważonej z jego własnych ocen. */
  protected readonly inconsistency = computed(() => {
    const result = this.verdict().result;
    if (!result) return undefined;
    const byScores = winnerByScores(result.scores, this.verdict().criteria);
    if (byScores === result.winner) return undefined;
    const expected =
      byScores === 'tie'
        ? 'remis (równe średnie)'
        : `${this.labelOf(byScores)} (najwyższa średnia)`;
    return `Zwycięzca nie wynika z ocen — z ocen wychodzi: ${expected}. Sędzia pisze tokeny, nie liczy średnich, a wagi zna tylko z opisu.`;
  });

  protected readonly attempts = computed(() => {
    const numCtx = this.verdict().request.options?.num_ctx;
    return this.verdict().attempts.map((attempt) => {
      const final = attempt.final;
      const meta = final
        ? [
            final.done_reason ? `done_reason: ${final.done_reason}` : '',
            final.prompt_eval_count !== undefined
              ? `prompt: ${formatInteger(final.prompt_eval_count)} tok.${numCtx ? ` (num_ctx ${numCtx})` : ''}`
              : '',
            final.eval_count !== undefined
              ? `odpowiedź: ${formatInteger(final.eval_count)} tok.`
              : '',
          ]
            .filter(Boolean)
            .join(' · ')
        : '';
      return { ...attempt, meta };
    });
  });

  protected readonly requestJson = computed(() =>
    JSON.stringify(streamingBody(this.verdict().request), null, 2),
  );
}

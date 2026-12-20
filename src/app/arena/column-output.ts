import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ColumnConfig, describeConfig } from '../core/column-config';
import { GenerationResult, GenerationStatus, resultStats } from '../core/generation';
import { ChatRequest } from '../core/ollama-api';
import { streamingBody } from '../core/ollama-client';
import { formatInteger, formatMs, formatTps } from '../shared/format';
import { LoadKind } from './load-analysis';

/** Co pokazuje kolumna: na żywo w arenie albo z zapisanego przebiegu. */
export interface GenerationView {
  config: ColumnConfig;
  request: ChatRequest;
  /** Brak = czeka na swoją kolej. */
  result?: GenerationResult;
  /** Wszystkie linie NDJSON — tylko na żywo. Zapisany przebieg ma tylko ostatnią (result.final). */
  rawLines?: string[];
}

export const STATUS_LABELS: Record<GenerationStatus | 'waiting', string> = {
  waiting: 'w kolejce',
  streaming: 'generuje…',
  done: 'gotowe',
  stopped: 'zatrzymano',
  error: 'błąd',
  incomplete: 'urwany strumień',
};

const LOAD_LABELS: Record<LoadKind, string> = {
  warm: 'model był w pamięci',
  cold: 'zimny start',
  reload: 'przeładowanie!',
};

const DONE_REASONS: Record<string, string> = {
  stop: 'stop — model sam zakończył',
  length: 'length — osiągnięto num_predict',
};

interface StatRow {
  label: string;
  value: string;
  hint?: string;
}

@Component({
  selector: 'app-column-output',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (view(); as view) {
      <div class="status">
        <span class="badge" [class]="status()">{{ statusLabel() }}</span>
        <span class="muted config" [title]="configText()">{{ configText() }}</span>
        @if (status() === 'streaming' || status() === 'waiting') {
          <button type="button" (click)="stopped.emit()">Stop</button>
        }
      </div>

      @if (result()?.thinking; as thinking) {
        <details class="thinking" [open]="thinkingLive()">
          <summary>Thinking ({{ thinking.length }} znaków)</summary>
          <pre>{{ thinking }}</pre>
        </details>
      }

      @if (result()?.content; as content) {
        <pre class="answer">{{ content }}</pre>
      } @else if (status() === 'done' || status() === 'incomplete') {
        <p class="muted">(pusta odpowiedź{{ emptyHint() }})</p>
      }

      @if (result()?.error; as error) {
        <p class="error">{{ error }}</p>
      }

      @if (statRows().length > 0) {
        <table class="stats">
          <tbody>
            @for (row of statRows(); track row.label) {
              <tr [title]="row.hint ?? ''">
                <th>{{ row.label }}</th>
                <td class="num">{{ row.value }}</td>
              </tr>
            }
          </tbody>
        </table>
      }

      <details class="raw">
        <summary>Surowa komunikacja ({{ result()?.lineCount ?? 0 }} linii NDJSON)</summary>
        <h3>Żądanie <code>POST /api/chat</code></h3>
        <pre>{{ requestJson() }}</pre>
        @if (view.rawLines) {
          <h3>Odpowiedź — każda linia to osobny JSON</h3>
          <pre class="lines">{{ rawText() }}</pre>
        } @else if (rawText()) {
          <h3>Ostatnia linia odpowiedzi — z metrykami serwera</h3>
          <pre class="lines">{{ rawText() }}</pre>
          <p class="muted">Linie z pojedynczymi tokenami nie są zapisywane w przebiegu.</p>
        }
      </details>
    } @else {
      <p class="muted">Tu pojawi się odpowiedź.</p>
    }
  `,
  styles: `
    :host {
      display: block;
      border-top: 1px solid var(--border);
      padding-top: 0.75rem;
      margin-top: 0.25rem;
    }
    .status {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin-bottom: 0.5rem;
    }
    .config {
      flex: 1;
      font-size: 0.8rem;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .thinking {
      margin-bottom: 0.5rem;
      color: var(--muted);
      font-size: 0.85rem;
    }
    .thinking pre,
    .lines {
      max-height: 16rem;
      overflow: auto;
    }
    .answer {
      font-family: inherit;
      font-size: 0.95rem;
      line-height: 1.5;
      margin-bottom: 0.75rem;
    }
    .stats {
      font-size: 0.82rem;
      margin-bottom: 0.5rem;
    }
    .stats th,
    .stats td {
      padding: 0.15rem 0.3rem;
      font-weight: 400;
    }
    .raw {
      font-size: 0.8rem;
    }
    .raw summary {
      cursor: pointer;
      color: var(--accent);
    }
    .raw h3 {
      font-size: 0.8rem;
      margin: 0.6rem 0 0.25rem;
    }
    .raw pre {
      background: var(--bg);
      border-radius: var(--radius);
      padding: 0.5rem;
      font-size: 0.75rem;
    }
  `,
})
export class ColumnOutput {
  readonly view = input<GenerationView>();
  readonly loadKind = input<LoadKind>();
  readonly stopped = output<void>();

  protected readonly result = computed(() => this.view()?.result);
  protected readonly status = computed(() => this.result()?.status ?? 'waiting');
  protected readonly statusLabel = computed(() => STATUS_LABELS[this.status()]);

  protected readonly configText = computed(() => {
    const view = this.view();
    return view ? `${view.config.model} · ${describeConfig(view.config)}` : '';
  });

  /** Thinking jest rozwinięty, dopóki model myśli; zwija się, gdy zaczyna płynąć odpowiedź. */
  protected readonly thinkingLive = computed(() => {
    const result = this.result();
    return result?.status === 'streaming' && result.content === '';
  });

  protected readonly emptyHint = computed(() =>
    this.result()?.final?.done_reason === 'length'
      ? ' — limit num_predict wyczerpał się na thinkingu'
      : '',
  );

  protected readonly requestJson = computed(() => {
    const view = this.view();
    return view ? JSON.stringify(streamingBody(view.request), null, 2) : '';
  });

  protected readonly rawText = computed(() => {
    const view = this.view();
    if (view?.rawLines) return view.rawLines.join('\n');
    return view?.result?.final ? JSON.stringify(view.result.final) : '';
  });

  protected readonly statRows = computed((): StatRow[] => {
    const result = this.result();
    // Zatrzymana, zanim przyszła jakakolwiek linia (np. jeszcze w kolejce) — nie ma czego mierzyć.
    if (!result || (result.status === 'stopped' && result.lineCount === 0)) return [];
    const stats = resultStats(result);
    const rows: StatRow[] = [];
    const server = stats.server;
    const load = this.loadKind();
    if (server) {
      rows.push({
        label: 'Ładowanie modelu',
        value: `${formatMs(server.loadMs)}${load ? ` (${LOAD_LABELS[load]})` : ''}`,
        hint: 'load_duration: wczytanie modelu do pamięci.',
      });
    }
    rows.push({
      label: 'Pierwszy token (TTFT)',
      value: formatMs(stats.ttftMs),
      hint: 'Mierzone w przeglądarce od wysłania żądania. Obejmuje ładowanie, kolejkę i przetworzenie promptu.',
    });
    if (result.thinking) {
      rows.push({
        label: 'Pierwszy token odpowiedzi',
        value: formatMs(stats.firstContentMs),
        hint: 'U modeli z thinkingiem odpowiedź zaczyna się dopiero po zakończeniu myślenia.',
      });
    }
    if (server) {
      const cached = server.promptCachedTokens ? `, z cache ${server.promptCachedTokens}` : '';
      rows.push(
        {
          label: 'Prompt',
          value: `${formatInteger(server.promptTokens)} tok${cached} · ${formatTps(server.promptTps)}`,
          hint: 'prompt_eval: wszystkie tokeny wejścia (z szablonem czatu) liczone naraz.',
        },
        {
          label: 'Odpowiedź',
          value: `${formatInteger(server.evalTokens)} tok · ${formatTps(server.evalTps)}`,
          hint: 'eval: generowanie token po tokenie (razem z thinkingiem).',
        },
        {
          label: 'Oczekiwanie',
          value: formatMs(server.otherMs),
          hint: 'Reszta czasu serwera — głównie kolejka, gdy model obsługuje inne żądanie.',
        },
        {
          label: 'Czas: serwer / klient',
          value: `${formatMs(server.totalMs)} / ${formatMs(stats.wallMs)}`,
          hint: 'total_duration z Ollamy oraz czas zmierzony w przeglądarce.',
        },
        {
          label: 'Powód końca',
          value: DONE_REASONS[server.doneReason ?? ''] ?? server.doneReason ?? '—',
        },
      );
    } else if (stats.wallMs !== undefined) {
      rows.push({ label: 'Czas (klient)', value: formatMs(stats.wallMs) });
    }
    return rows;
  });
}

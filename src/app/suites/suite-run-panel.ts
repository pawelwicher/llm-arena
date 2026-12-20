import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { ArenaStore } from '../arena/arena-store';
import { JudgeRunner } from '../judge/judge-runner';
import { STATUS_LABELS } from '../arena/column-output';
import { describeConfig } from '../core/column-config';
import { RunMode, Suite } from '../core/domain';
import { resultStats } from '../core/generation';
import { excerpt, formatInteger, formatTps } from '../shared/format';
import { CellStatus, progressCells, ProgressCell, SuiteRunner } from './suite-runner';

const CELL_LABELS: Record<CellStatus, string> = { ...STATUS_LABELS, skipped: 'pominięto' };

/** Wybór konfiguracji (kolumn areny), trybu, start/stop i siatka postępu. */
@Component({
  selector: 'app-suite-run-panel',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2>Uruchom zestaw</h2>
    <p class="muted">
      Konfiguracje to kolumny z <a routerLink="/arena">Areny</a> — tam zmienisz model i parametry.
    </p>
    <ul class="configs">
      @for (column of columns(); track column.id) {
        <li>
          <label>
            <input
              type="checkbox"
              [checked]="column.selected"
              [disabled]="runner.running()"
              (change)="toggle(column.id)"
            />
            <span class="swatch" [style.background]="column.color"></span>
            <strong>#{{ column.index }} {{ column.model }}</strong>
            <span class="muted">{{ column.settings }}</span>
          </label>
        </li>
      }
    </ul>

    <div class="controls">
      <fieldset class="mode" [disabled]="runner.running()">
        <label>
          <input
            type="radio"
            name="suite-mode"
            [checked]="mode() === 'sequential'"
            (change)="mode.set('sequential')"
          />
          po kolei
        </label>
        <label>
          <input
            type="radio"
            name="suite-mode"
            [checked]="mode() === 'parallel'"
            (change)="mode.set('parallel')"
          />
          równolegle
        </label>
      </fieldset>
      <button type="button" class="primary" (click)="start()" [disabled]="!!blocker()">
        Uruchom ({{ plannedCount() }} odpowiedzi)
      </button>
      <button type="button" (click)="runner.stop()" [disabled]="!runner.running()">
        Zatrzymaj
      </button>
      <span class="muted">{{ blocker() }}</span>
    </div>
    <p class="muted note">
      @if (mode() === 'sequential') {
        Po kolei: konfiguracja przechodzi przez wszystkie prompty, zanim ruszy następna. Model
        ładuje się raz, więc czas ładowania zawiera tylko jego pierwsza odpowiedź.
      } @else {
        Równolegle: wszystkie konfiguracje naraz, każda przez swoje prompty. Szybciej, ale konkurują
        o GPU i pamięć, więc pomiary szybkości nie są porównywalne.
      }
    </p>

    @if (runner.saveError(); as error) {
      <p class="error">{{ error }}</p>
    }

    @if (progress(); as progress) {
      <div class="progress-head">
        <h3>{{ progress.name }}: {{ progress.finished }} z {{ progress.total }}</h3>
        @if (!runner.running()) {
          <a [routerLink]="['/history', progress.runId]">Otwórz przebieg w historii</a>
        }
      </div>
      <div class="scroll">
        <table class="grid">
          <thead>
            <tr>
              <th>Prompt</th>
              @for (config of progress.configs; track config.id) {
                <th>
                  <span class="swatch" [style.background]="config.color"></span>
                  #{{ config.index }} {{ config.model }}
                </th>
              }
            </tr>
          </thead>
          <tbody>
            @for (row of progress.rows; track row.id) {
              <tr>
                <td [title]="row.title">{{ row.label }}</td>
                @for (cell of row.cells; track $index) {
                  <td>
                    <span class="badge" [class]="cell.status">{{ cell.label }}</span>
                    <span class="muted detail">{{ cell.detail }}</span>
                  </td>
                }
              </tr>
            }
          </tbody>
        </table>
      </div>
      @for (live of progress.live; track live.key) {
        <div class="live">
          <span class="muted">Teraz: {{ live.label }}</span>
          <pre>{{ live.tail }}</pre>
        </div>
      }
    }
  `,
  styles: `
    h2 {
      margin-bottom: 0.25rem;
    }
    .configs {
      list-style: none;
      padding: 0;
      margin: 0.5rem 0;
    }
    .configs label,
    .mode label {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      color: var(--text);
      font-size: 0.9rem;
      padding: 0.15rem 0;
    }
    .controls {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.6rem;
    }
    .mode {
      display: flex;
      gap: 0.9rem;
      margin-right: 0.5rem;
    }
    .note {
      font-size: 0.85rem;
      margin: 0.5rem 0 0;
    }
    .progress-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 1rem;
    }
    .scroll {
      overflow-x: auto;
    }
    .grid {
      font-size: 0.85rem;
    }
    .grid th,
    .grid td {
      padding: 0.3rem 0.5rem;
      white-space: nowrap;
    }
    .grid th .swatch {
      margin-right: 0.25rem;
    }
    .detail {
      margin-left: 0.3rem;
      font-size: 0.8rem;
    }
    .live {
      margin-top: 0.75rem;
      font-size: 0.85rem;
    }
    .live pre {
      max-height: 8rem;
      overflow: auto;
      background: var(--bg);
      border-radius: var(--radius);
      padding: 0.5rem;
      margin-top: 0.25rem;
    }
  `,
})
export class SuiteRunPanel {
  readonly suite = input.required<Suite>();
  /** Powód z poziomu strony (np. niezapisane zmiany), dla którego nie wolno teraz uruchomić. */
  readonly pageBlocker = input<string>();

  protected readonly runner = inject(SuiteRunner);
  private readonly arena = inject(ArenaStore);
  private readonly judge = inject(JudgeRunner);

  protected readonly mode = signal<RunMode>('sequential');
  /** Domyślnie wszystkie kolumny; wybór wraca do „wszystkich”, gdy zmieni się zestaw kolumn w Arenie. */
  private readonly selectedIds = linkedSignal(() => new Set(this.arena.columns().map((c) => c.id)));

  protected readonly columns = computed(() =>
    this.arena.columns().map((config, i) => ({
      id: config.id,
      index: i + 1,
      color: `var(--series-${i + 1})`,
      model: config.model || '(brak modelu)',
      settings: describeConfig(config),
      selected: this.selectedIds().has(config.id),
    })),
  );

  private readonly selectedConfigs = computed(() =>
    this.arena.columns().filter((c) => this.selectedIds().has(c.id)),
  );

  protected readonly plannedCount = computed(
    () => this.selectedConfigs().length * this.suite().prompts.length,
  );

  protected readonly blocker = computed(() => {
    if (this.runner.running()) return 'Trwa przebieg.';
    if (this.arena.running()) return 'Trwa runda w Arenie.';
    if (this.judge.running()) return 'Trwa ocena sędziego — pomiary byłyby zaburzone.';
    const pageBlocker = this.pageBlocker();
    if (pageBlocker) return pageBlocker;
    const prompts = this.suite().prompts;
    if (prompts.length === 0) return 'Zestaw nie ma promptów.';
    const empty = prompts.findIndex((p) => !p.text.trim());
    if (empty >= 0) return `Prompt ${empty + 1} jest pusty.`;
    const configs = this.selectedConfigs();
    if (configs.length === 0) return 'Zaznacz co najmniej jedną konfigurację.';
    if (configs.some((c) => !c.model))
      return 'Zaznaczona kolumna nie ma modelu — wybierz go w Arenie.';
    return undefined;
  });

  protected readonly progress = computed(() => {
    const run = this.runner.run();
    if (!run) return undefined;
    const live = this.runner.live();
    const cells = progressCells(run, live, this.runner.running());
    const configIndex = (id: string) => run.configs.findIndex((c) => c.id === id) + 1;
    const promptIndex = (id: string) => run.prompts.findIndex((p) => p.id === id) + 1;
    return {
      runId: run.id,
      name: run.name,
      finished: run.generations.length,
      total: run.prompts.length * run.configs.length,
      configs: run.configs.map((config, i) => ({
        id: config.id,
        index: i + 1,
        color: `var(--series-${i + 1})`,
        model: config.model,
      })),
      rows: run.prompts.map((prompt, i) => ({
        id: prompt.id,
        label: `${i + 1}. ${prompt.category || excerpt(prompt.text, 24)}`,
        title: prompt.text,
        cells: cells[i].map((cell) => ({
          status: cell.status,
          label: CELL_LABELS[cell.status],
          detail: cellDetail(cell),
        })),
      })),
      live: live.map((l) => ({
        key: `${l.promptId}/${l.configId}`,
        label: `prompt ${promptIndex(l.promptId)} · konfiguracja #${configIndex(l.configId)}`,
        tail: tail(l.state.content || (l.state.thinking && `(thinking) ${l.state.thinking}`)),
      })),
    };
  });

  protected toggle(id: string): void {
    this.selectedIds.update((ids) => {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  protected start(): void {
    if (this.blocker()) return;
    void this.runner.start(this.suite(), this.selectedConfigs(), this.mode());
  }
}

function cellDetail(cell: ProgressCell): string {
  if (cell.live) return `${formatInteger(cell.live.rawLines.length)} linii`;
  const server = cell.generation && resultStats(cell.generation).server;
  return server ? `${formatInteger(server.evalTokens)} tok · ${formatTps(server.evalTps)}` : '';
}

function tail(text: string): string {
  return text.length > 400 ? `…${text.slice(-400)}` : text;
}

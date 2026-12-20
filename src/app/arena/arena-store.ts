import { computed, effect, inject, Injectable, signal } from '@angular/core';
import {
  buildChatRequest,
  ColumnConfig,
  createColumn,
  parseStoredColumns,
} from '../core/column-config';
import { consumeStream, endGeneration, GenerationState, startGeneration } from '../core/generation';
import { ChatRequest, RunningModel } from '../core/ollama-api';
import { OllamaClient } from '../core/ollama-client';

export type RunMode = 'sequential' | 'parallel';

export const MIN_COLUMNS = 2;
export const MAX_COLUMNS = 4;
const STORAGE_KEY = 'werdykt.arena.columns';

export interface ColumnRun {
  /** Kopia konfiguracji z chwili startu — późniejsza edycja kolumny nie zmienia wyniku. */
  config: ColumnConfig;
  request: ChatRequest;
  /** null = czeka na swoją kolej (tryb po kolei). */
  state: GenerationState | null;
}

export interface ArenaRound {
  prompt: string;
  mode: RunMode;
  /** Co było w pamięci przed startem — potrzebne do rozpoznania przeładowań. */
  loadedBefore: RunningModel[];
  columns: ColumnRun[];
}

/**
 * Stan areny w serwisie root: generowanie trwa dalej po przejściu na inny widok.
 * Wyniki rundy są tylko w pamięci; kolumny (model + ustawienia) zostają w localStorage.
 */
@Injectable({ providedIn: 'root' })
export class ArenaStore {
  private readonly ollama = inject(OllamaClient);
  private controllers = new Map<string, AbortController>();

  readonly columns = signal<ColumnConfig[]>(loadColumns() ?? [createColumn(), createColumn()]);
  readonly prompt = signal('');
  readonly mode = signal<RunMode>('sequential');
  readonly round = signal<ArenaRound | undefined>(undefined);
  readonly running = signal(false);
  /** /api/ps po zakończeniu rundy. */
  readonly loadedAfter = signal<RunningModel[] | undefined>(undefined);

  readonly canAddColumn = computed(() => !this.running() && this.columns().length < MAX_COLUMNS);
  readonly canRemoveColumn = computed(() => !this.running() && this.columns().length > MIN_COLUMNS);

  constructor() {
    effect(() => saveColumns(this.columns()));
  }

  updateColumn(config: ColumnConfig): void {
    this.columns.update((columns) => columns.map((c) => (c.id === config.id ? config : c)));
  }

  addColumn(): void {
    if (!this.canAddColumn()) return;
    const last = this.columns().at(-1);
    this.columns.update((columns) => [...columns, createColumn(last?.model ?? '')]);
  }

  duplicateColumn(id: string): void {
    const source = this.columns().find((c) => c.id === id);
    if (!source || !this.canAddColumn()) return;
    const copy: ColumnConfig = { ...structuredClone(source), id: crypto.randomUUID() };
    this.columns.update((columns) => {
      const index = columns.findIndex((c) => c.id === id);
      return [...columns.slice(0, index + 1), copy, ...columns.slice(index + 1)];
    });
  }

  removeColumn(id: string): void {
    if (!this.canRemoveColumn()) return;
    this.columns.update((columns) => columns.filter((c) => c.id !== id));
  }

  async run(): Promise<void> {
    const prompt = this.prompt().trim();
    const configs = this.columns();
    if (!prompt || this.running() || configs.some((c) => !c.model)) return;

    this.running.set(true);
    this.controllers = new Map(configs.map((c) => [c.id, new AbortController()]));
    const mode = this.mode();
    try {
      const loadedBefore = await this.ollama.listRunning().catch(() => []);
      this.round.set({
        prompt,
        mode,
        loadedBefore,
        columns: configs.map((config) => ({
          config,
          request: buildChatRequest(config, prompt),
          state: null,
        })),
      });
      if (mode === 'sequential') {
        for (const config of configs) await this.runColumn(config.id);
      } else {
        await Promise.all(configs.map((config) => this.runColumn(config.id)));
      }
    } finally {
      this.running.set(false);
      this.loadedAfter.set(await this.ollama.listRunning().catch(() => undefined));
    }
  }

  stop(id: string): void {
    this.controllers.get(id)?.abort();
    // Kolumna czekająca w kolejce nie ma jeszcze stanu — oznaczamy ją od razu, nie czekając na jej kolej.
    if (this.round()?.columns.some((c) => c.config.id === id && c.state === null)) {
      this.markStopped(id);
    }
  }

  stopAll(): void {
    for (const column of this.round()?.columns ?? []) this.stop(column.config.id);
  }

  private async runColumn(id: string): Promise<void> {
    const column = this.round()?.columns.find((c) => c.config.id === id);
    const controller = this.controllers.get(id);
    if (!column || !controller) return;
    if (controller.signal.aborted) {
      this.markStopped(id);
      return;
    }
    await consumeStream(
      this.ollama.streamChat(column.request, controller.signal),
      (state) => this.setState(id, state),
      () => performance.now(),
    );
  }

  private markStopped(id: string): void {
    const now = performance.now();
    this.setState(id, endGeneration(startGeneration(now), { kind: 'aborted' }, now));
  }

  private setState(id: string, state: GenerationState): void {
    this.round.update(
      (round) =>
        round && {
          ...round,
          columns: round.columns.map((c) => (c.config.id === id ? { ...c, state } : c)),
        },
    );
  }
}

function loadColumns(): ColumnConfig[] | undefined {
  try {
    return parseStoredColumns(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'));
  } catch {
    return undefined;
  }
}

function saveColumns(columns: ColumnConfig[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(columns));
}

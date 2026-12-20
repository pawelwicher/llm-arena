import { inject, Injectable, signal } from '@angular/core';
import { buildChatRequest, ColumnConfig } from '../core/column-config';
import { Database } from '../core/db';
import { findGeneration, Generation, Run, RunMode, Suite } from '../core/domain';
import { consumeStream, GenerationState, GenerationStatus, toResult } from '../core/generation';
import { errorMessage, OllamaClient } from '../core/ollama-client';

export interface LiveGeneration {
  promptId: string;
  configId: string;
  state: GenerationState;
}

/** waiting = jeszcze przed nią kolej; skipped = przebieg się skończył (Stop), zanim do niej doszedł. */
export type CellStatus = GenerationStatus | 'waiting' | 'skipped';

export interface ProgressCell {
  status: CellStatus;
  generation?: Generation;
  live?: GenerationState;
}

/** Siatka postępu: wiersz = prompt, kolumna = konfiguracja. */
export function progressCells(
  run: Run,
  live: LiveGeneration[],
  running: boolean,
): ProgressCell[][] {
  return run.prompts.map((prompt) =>
    run.configs.map((config): ProgressCell => {
      const generation = findGeneration(run, prompt.id, config.id);
      if (generation) return { status: generation.status, generation };
      const current = live.find((l) => l.promptId === prompt.id && l.configId === config.id);
      if (current) return { status: current.state.status, live: current.state };
      return { status: running ? 'waiting' : 'skipped' };
    }),
  );
}

/**
 * Uruchamia zestaw na konfiguracjach. Serwis root: przebieg trwa dalej po zmianie widoku.
 * Przebieg trafia do bazy na starcie i po każdej odpowiedzi — zamknięcie karty nie traci wyników.
 */
@Injectable({ providedIn: 'root' })
export class SuiteRunner {
  private readonly ollama = inject(OllamaClient);
  private readonly db = inject(Database);
  private controller = new AbortController();

  readonly run = signal<Run | undefined>(undefined);
  /** Odpowiedzi, które właśnie płyną (w trybie równoległym kilka naraz). */
  readonly live = signal<LiveGeneration[]>([]);
  readonly running = signal(false);
  readonly saveError = signal<string | undefined>(undefined);

  async start(suite: Suite, configs: ColumnConfig[], mode: RunMode): Promise<void> {
    if (this.running() || configs.length === 0 || suite.prompts.length === 0) return;
    this.controller = new AbortController();
    this.running.set(true);
    this.saveError.set(undefined);
    this.run.set({
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      name: suite.name,
      source: 'suite',
      suiteId: suite.id,
      mode,
      configs: structuredClone(configs),
      prompts: structuredClone(suite.prompts),
      generations: [],
    });
    try {
      await this.save();
      // Po kolei: konfiguracja przechodzi przez wszystkie prompty, zanim ruszy następna —
      // model ładuje się raz, a pomiary nie konkurują o GPU.
      if (mode === 'sequential') {
        for (const config of configs) await this.runLane(config);
      } else {
        await Promise.all(configs.map((config) => this.runLane(config)));
      }
    } finally {
      this.live.set([]);
      this.running.set(false);
    }
  }

  stop(): void {
    this.controller.abort();
  }

  private async runLane(config: ColumnConfig): Promise<void> {
    const signal = this.controller.signal;
    for (const prompt of this.run()?.prompts ?? []) {
      if (signal.aborted) return;
      const request = buildChatRequest(config, prompt.text, prompt.system);
      const key = { promptId: prompt.id, configId: config.id };
      const state = await consumeStream(
        this.ollama.streamChat(request, signal),
        (current) => this.setLive({ ...key, state: current }),
        () => performance.now(),
      );
      this.live.update((live) => live.filter((l) => !sameCell(l, key)));
      this.addGeneration({ ...key, request, ...toResult(state) });
      await this.save();
    }
  }

  private setLive(entry: LiveGeneration): void {
    this.live.update((live) =>
      live.some((l) => sameCell(l, entry))
        ? live.map((l) => (sameCell(l, entry) ? entry : l))
        : [...live, entry],
    );
  }

  private addGeneration(generation: Generation): void {
    this.run.update((run) => run && { ...run, generations: [...run.generations, generation] });
  }

  private async save(): Promise<void> {
    const run = this.run();
    if (!run) return;
    try {
      await this.db.putRun(run);
    } catch (error) {
      this.saveError.set(`Nie udało się zapisać przebiegu: ${errorMessage(error)}`);
    }
  }
}

function sameCell(a: { promptId: string; configId: string }, b: typeof a): boolean {
  return a.promptId === b.promptId && a.configId === b.configId;
}

import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { consumeStream, GenerationState } from '../core/generation';
import { isRecord } from '../core/guards';
import { thinkOptions } from '../core/model-facts';
import { errorMessage, isAbortError, OllamaClient } from '../core/ollama-client';
import {
  EXPERIMENT_IDS,
  ExperimentDefinition,
  ExperimentId,
  ExperimentStep,
  StepOutcome,
} from './experiments';

export interface StepRun {
  step: ExperimentStep;
  /** null = jeszcze nie wystartował. */
  state: GenerationState | null;
}

export interface ExperimentRun {
  model: string;
  status: 'running' | 'done' | 'stopped' | 'error';
  /** Co się dzieje poza krokami, np. „Wyładowuję model…”. */
  note?: string;
  steps: StepRun[];
  error?: string;
}

/** Model i prompt wybrane w karcie eksperymentu — zapamiętane w localStorage. */
export interface ExperimentSetting {
  model: string;
  prompt: string;
}

export type ExperimentSettings = Partial<Record<ExperimentId, ExperimentSetting>>;

const STORAGE_KEY = 'werdykt.experiments.settings';
/** Wyładowanie jest asynchroniczne — model znika z /api/ps po kilku sekundach. Czekamy do 20 s. */
const UNLOAD_POLL_MS = 500;
const UNLOAD_POLLS = 40;

export function outcomesOf(run: ExperimentRun | undefined): StepOutcome[] {
  return (run?.steps ?? []).flatMap((s) => (s.state ? [{ step: s.step, state: s.state }] : []));
}

export function parseExperimentSettings(value: unknown): ExperimentSettings {
  if (!isRecord(value)) return {};
  const settings: ExperimentSettings = {};
  for (const id of EXPERIMENT_IDS) {
    const item = value[id];
    if (isRecord(item) && typeof item['model'] === 'string' && typeof item['prompt'] === 'string') {
      settings[id] = { model: item['model'], prompt: item['prompt'] };
    }
  }
  return settings;
}

function loadSettings(): ExperimentSettings {
  try {
    return parseExperimentSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'));
  } catch {
    return {};
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wykonawca eksperymentów (serwis root — eksperyment trwa po zmianie widoku). Naraz działa jeden,
 * bo eksperymenty mierzą czas i równoległe żądania zaburzyłyby pomiar. Wyniki są tylko w pamięci.
 */
@Injectable({ providedIn: 'root' })
export class ExperimentRunner {
  private readonly ollama = inject(OllamaClient);
  private controller = new AbortController();

  readonly settings = signal<ExperimentSettings>(loadSettings());
  readonly runs = signal<Partial<Record<ExperimentId, ExperimentRun>>>({});
  readonly current = signal<ExperimentId | undefined>(undefined);
  readonly running = computed(() => this.current() !== undefined);

  constructor() {
    effect(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings())));
  }

  updateSetting(id: ExperimentId, setting: ExperimentSetting): void {
    this.settings.update((all) => ({ ...all, [id]: setting }));
  }

  async start(
    definition: ExperimentDefinition,
    setting: ExperimentSetting,
    wait: (ms: number) => Promise<void> = sleep,
  ): Promise<void> {
    if (this.running()) return;
    const id = definition.id;
    this.controller = new AbortController();
    const signal = this.controller.signal;
    this.current.set(id);
    this.setRun(id, {
      model: setting.model,
      status: 'running',
      note: 'Sprawdzam model…',
      steps: [],
    });
    try {
      const think = thinkOptions(await this.ollama.showModel(setting.model, signal));
      const plan = definition.plan({ model: setting.model, prompt: setting.prompt, think });
      this.patchRun(id, {
        note: undefined,
        steps: plan.steps.map((step) => ({ step, state: null })),
      });
      if (plan.unloadFirst) {
        this.patchRun(id, { note: 'Wyładowuję model i czekam, aż zniknie z /api/ps…' });
        await this.unload(setting.model, signal, wait);
        this.patchRun(id, { note: undefined });
      }
      const batches = [...new Set(plan.steps.map((s) => s.batch))].sort((a, b) => a - b);
      for (const batch of batches) {
        if (signal.aborted) break;
        await Promise.all(
          plan.steps.flatMap((step, index) =>
            step.batch === batch ? [this.runStep(id, index, step, signal)] : [],
          ),
        );
      }
      this.patchRun(id, { status: signal.aborted ? 'stopped' : 'done' });
    } catch (error) {
      this.patchRun(id, {
        status: isAbortError(error) ? 'stopped' : 'error',
        note: undefined,
        error: errorMessage(error),
      });
    } finally {
      this.current.set(undefined);
    }
  }

  stop(): void {
    this.controller.abort();
  }

  private async runStep(
    id: ExperimentId,
    index: number,
    step: ExperimentStep,
    signal: AbortSignal,
  ): Promise<void> {
    await consumeStream(
      this.ollama.streamChat(step.request, signal),
      (state) => this.setStep(id, index, state),
      () => performance.now(),
    );
  }

  /** Wyładowuje tylko model, który jest w pamięci — żądanie wyładowania niezaładowanego by go wczytało. */
  private async unload(
    model: string,
    signal: AbortSignal,
    wait: (ms: number) => Promise<void>,
  ): Promise<void> {
    const loaded = async () =>
      (await this.ollama.listRunning(signal)).some((m) => m.name === model || m.model === model);
    if (!(await loaded())) return;
    await this.ollama.unload(model);
    for (let i = 0; i < UNLOAD_POLLS && (await loaded()); i++) {
      await wait(UNLOAD_POLL_MS);
    }
  }

  private setRun(id: ExperimentId, run: ExperimentRun): void {
    this.runs.update((runs) => ({ ...runs, [id]: run }));
  }

  private patchRun(id: ExperimentId, patch: Partial<ExperimentRun>): void {
    const run = this.runs()[id];
    if (run) this.setRun(id, { ...run, ...patch });
  }

  private setStep(id: ExperimentId, index: number, state: GenerationState): void {
    const run = this.runs()[id];
    if (!run) return;
    this.setRun(id, {
      ...run,
      steps: run.steps.map((s, i) => (i === index ? { ...s, state } : s)),
    });
  }
}

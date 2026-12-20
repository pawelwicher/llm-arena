import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';
import {
  capabilityLabel,
  exactParameterCount,
  gpuShare,
  maxContextLength,
  parseModelfileParameters,
  thinkOptions,
} from '../core/model-facts';
import { errorMessage, OllamaClient } from '../core/ollama-client';
import { ExplainBox } from '../shared/explain-box';
import { formatBytes, formatExpiry, formatInteger, formatPercent } from '../shared/format';

@Component({
  selector: 'app-models-page',
  imports: [ExplainBox],
  templateUrl: './models-page.html',
  styleUrl: './models-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModelsPage {
  private readonly ollama = inject(OllamaClient);

  protected readonly installed = resource({
    loader: ({ abortSignal }) => this.ollama.listModels(abortSignal),
  });

  protected readonly running = resource({
    loader: ({ abortSignal }) => this.ollama.listRunning(abortSignal),
  });

  protected readonly selected = signal<string | undefined>(undefined);

  /** Zmiana `selected` automatycznie anuluje poprzednie żądanie i pobiera szczegóły nowego modelu. */
  protected readonly details = resource({
    params: () => this.selected(),
    loader: ({ params, abortSignal }) => this.ollama.showModel(params, abortSignal),
  });

  protected readonly unloading = signal<ReadonlySet<string>>(new Set());
  protected readonly actionError = signal<string | undefined>(undefined);

  private readonly loadedNames = computed(
    () => new Set(this.running.hasValue() ? this.running.value().map((m) => m.name) : []),
  );

  protected readonly installedRows = computed(() => {
    if (!this.installed.hasValue()) return undefined;
    return this.installed.value().map((m) => ({
      name: m.name,
      family: m.details.family,
      parameters: m.details.parameter_size,
      quantization: m.details.quantization_level,
      size: formatBytes(m.size),
      capabilities: (m.capabilities ?? []).map(capabilityLabel),
      loaded: this.loadedNames().has(m.name),
    }));
  });

  protected readonly runningRows = computed(() => {
    if (!this.running.hasValue()) return undefined;
    const now = Date.now();
    return this.running.value().map((m) => ({
      name: m.name,
      size: formatBytes(m.size),
      gpu: formatPercent(gpuShare(m)),
      partlyOnCpu: gpuShare(m) < 1,
      context: m.context_length === undefined ? '—' : formatInteger(m.context_length),
      expiresAt: new Date(m.expires_at).toLocaleTimeString('pl-PL'),
      expiresIn: formatExpiry(m.expires_at, now),
    }));
  });

  protected readonly detailsView = computed(() => {
    if (!this.details.hasValue()) return undefined;
    const show = this.details.value();
    const maxContext = maxContextLength(show);
    const exactParams = exactParameterCount(show);
    const think = thinkOptions(show);
    return {
      architecture: String(show.model_info?.['general.architecture'] ?? '—'),
      parameters:
        exactParams === undefined
          ? show.details.parameter_size
          : `${show.details.parameter_size} (${formatInteger(exactParams)})`,
      quantization: show.details.quantization_level,
      maxContext: maxContext === undefined ? '—' : `${formatInteger(maxContext)} tokenów`,
      capabilities: (show.capabilities ?? []).map(capabilityLabel),
      thinking:
        think.length === 0
          ? 'brak'
          : `wartości: ${think.join(', ')}; domyślnie: ${show.thinking?.default ?? '—'}`,
      defaults: parseModelfileParameters(show.parameters),
    };
  });

  protected async unload(name: string): Promise<void> {
    this.unloading.update((names) => new Set(names).add(name));
    this.actionError.set(undefined);
    try {
      await this.ollama.unload(name);
    } catch (error) {
      this.actionError.set(`Nie udało się wyładować ${name}: ${errorMessage(error)}`);
    } finally {
      this.unloading.update((names) => {
        const next = new Set(names);
        next.delete(name);
        return next;
      });
      this.running.reload();
    }
  }
}

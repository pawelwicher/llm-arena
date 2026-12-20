import { InstalledModel, RunningModel, ShowResponse, ThinkValue } from './ollama-api';

/**
 * Szacunek tokenów bez tokenizera. Zmierzone w Ollamie 0.40.24 na polskim tekście: ok. 2,4 znaku
 * na token (gemma3, llama3.2, qwen3; angielski ma ok. 4). Bierzemy 2,5 — lepiej przeszacować prompt
 * niż dać się zaskoczyć obcięciu.
 */
export const CHARS_PER_TOKEN = 2.5;

export function estimateTokens(chars: number): number {
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

const SIZE_SUFFIX: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 };

/** "8.2B" → 8.2e9, "566.70M" → 5.667e8. Nierozpoznany format → undefined. */
export function parseParameterSize(label: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)\s*([KMBT])?$/i.exec(label.trim());
  if (!match) return undefined;
  const multiplier = match[2] ? SIZE_SUFFIX[match[2].toUpperCase()] : 1;
  return Number(match[1]) * multiplier;
}

/**
 * Maksymalny kontekst, z jakim model był trenowany — z model_info["<architektura>.context_length"].
 * To nie jest kontekst używany domyślnie: ten ustala num_ctx (domyślnie 4096).
 */
export function maxContextLength(show: ShowResponse): number | undefined {
  const info = show.model_info;
  const arch = info?.['general.architecture'];
  if (typeof arch !== 'string') return undefined;
  const value = info?.[`${arch}.context_length`];
  return typeof value === 'number' ? value : undefined;
}

export function exactParameterCount(show: ShowResponse): number | undefined {
  const value = show.model_info?.['general.parameter_count'];
  return typeof value === 'number' ? value : undefined;
}

export interface ModelfileParameter {
  name: string;
  value: string;
}

/** Pole `parameters` z /api/show: "temperature 0.6\nstop \"<|im_end|>\"" → lista par. */
export function parseModelfileParameters(text: string | undefined): ModelfileParameter[] {
  if (!text) return [];
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const space = line.search(/\s/);
      return space < 0
        ? { name: line, value: '' }
        : { name: line.slice(0, space), value: line.slice(space).trim() };
    });
}

/** Jaka część modelu siedzi w VRAM (0–1). Poniżej 1 część warstw liczy CPU — generowanie zwalnia. */
export function gpuShare(model: RunningModel): number {
  return model.size > 0 ? model.size_vram / model.size : 0;
}

/**
 * Wartości `think`, które można wysłać temu modelowi; pusta lista = brak thinkingu.
 * Model bez thinkingu bywa opisany jako values: [false] (np. llama3.2) — `think: true` dałby wtedy HTTP 400.
 */
export function thinkOptions(show: ShowResponse): ThinkValue[] {
  if (show.thinking) {
    const values = show.thinking.values;
    return values.every((value) => value === false) ? [] : values;
  }
  return show.capabilities?.includes('thinking') ? [false, true] : [];
}

/** Modele do czatu. Brak `capabilities` (starsze serwery) = zakładamy, że model umie czatować. */
export function isChatModel(model: InstalledModel): boolean {
  return model.capabilities === undefined || model.capabilities.includes('completion');
}

const CAPABILITY_LABELS: Record<string, string> = {
  completion: 'tekst',
  tools: 'narzędzia',
  thinking: 'thinking',
  vision: 'obraz',
  embedding: 'embedding',
  insert: 'wstawianie',
};

export function capabilityLabel(capability: string): string {
  return CAPABILITY_LABELS[capability] ?? capability;
}

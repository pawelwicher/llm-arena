import { isRecord } from './guards';
import { ChatMessage, ChatOptions, ChatRequest, ThinkValue } from './ollama-api';

export const OPTION_KEYS = ['temperature', 'top_p', 'seed', 'num_ctx', 'num_predict'] as const;
export type OptionKey = (typeof OPTION_KEYS)[number];
export type ColumnOptions = Pick<ChatOptions, OptionKey>;

/**
 * Jedna konfiguracja w arenie: model + parametry.
 * Pole bez wartości nie trafia do żądania — wtedy obowiązuje wartość z Modelfile albo domyślna Ollamy.
 */
export interface ColumnConfig {
  id: string;
  model: string;
  /** Pusty = bez wiadomości systemowej. */
  system: string;
  /** Brak = model użyje swojego domyślnego trybu (qwen3 domyślnie myśli). */
  think?: ThinkValue;
  options: ColumnOptions;
}

export function createColumn(model = '', id: string = crypto.randomUUID()): ColumnConfig {
  return { id, model, system: '', options: {} };
}

/**
 * Prompt z zestawu może mieć własny system prompt (np. „odpowiadaj tylko JSON-em”). Doklejamy go
 * po system prompcie kolumny, bo oba coś znaczą: kolumna to badana konfiguracja, a prompt — zadanie.
 */
export function buildChatRequest(
  config: ColumnConfig,
  prompt: string,
  promptSystem = '',
): ChatRequest {
  const system = [config.system, promptSystem]
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join('\n\n');
  const messages: ChatMessage[] = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: prompt });

  const options: ColumnOptions = {};
  for (const key of OPTION_KEYS) {
    const value = config.options[key];
    if (value !== undefined && Number.isFinite(value)) options[key] = value;
  }

  return {
    model: config.model,
    messages,
    ...(config.think === undefined ? {} : { think: config.think }),
    ...(Object.keys(options).length > 0 ? { options } : {}),
  };
}

const OPTION_LABELS: Record<OptionKey, string> = {
  temperature: 'temp',
  top_p: 'top_p',
  seed: 'seed',
  num_ctx: 'ctx',
  num_predict: 'max',
};

/** Krótki opis ustawień, np. "temp 0 · seed 42 · think false". */
export function describeConfig(config: ColumnConfig): string {
  const parts = OPTION_KEYS.filter((key) => config.options[key] !== undefined).map(
    (key) => `${OPTION_LABELS[key]} ${config.options[key]}`,
  );
  if (config.think !== undefined) parts.push(`think ${config.think}`);
  if (config.system.trim()) parts.push('system');
  return parts.length > 0 ? parts.join(' · ') : 'ustawienia domyślne';
}

/** Te same ustawienia (wszystko poza id) — wtedy różnice w odpowiedziach wynikają z losowości. */
export function sameSettings(a: ColumnConfig, b: ColumnConfig): boolean {
  return (
    a.model === b.model &&
    a.system.trim() === b.system.trim() &&
    a.think === b.think &&
    OPTION_KEYS.every((key) => a.options[key] === b.options[key])
  );
}

/** Odczyt kolumn zapisanych w localStorage; cokolwiek podejrzanego = undefined (wracamy do domyślnych). */
export function parseStoredColumns(value: unknown): ColumnConfig[] | undefined {
  if (!Array.isArray(value) || value.length < 2 || value.length > 4) return undefined;
  const columns: ColumnConfig[] = [];
  for (const item of value) {
    const column = parseColumn(item);
    if (!column) return undefined;
    columns.push(column);
  }
  return columns;
}

export function parseColumn(item: unknown): ColumnConfig | undefined {
  if (!isRecord(item)) return undefined;
  const { id, model, system, think, options } = item;
  if (typeof id !== 'string' || typeof model !== 'string' || typeof system !== 'string') {
    return undefined;
  }
  if (think !== undefined && typeof think !== 'boolean' && typeof think !== 'string') {
    return undefined;
  }
  if (!isRecord(options)) return undefined;
  const parsedOptions: ColumnOptions = {};
  for (const key of OPTION_KEYS) {
    const value = options[key];
    if (typeof value === 'number' && Number.isFinite(value)) parsedOptions[key] = value;
  }
  return { id, model, system, ...(think === undefined ? {} : { think }), options: parsedOptions };
}

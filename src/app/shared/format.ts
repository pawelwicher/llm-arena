import { GenerationStatus } from '../core/generation';

// Formatowanie liczb po polsku (przecinek dziesiętny, spacja jako separator tysięcy).

function number(value: number, fractionDigits: number): string {
  return new Intl.NumberFormat('pl-PL', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value);
}

export function formatNumber(value: number, fractionDigits: number): string {
  return number(value, fractionDigits);
}

/** Ocena w skali 1–10 z jednym miejscem po przecinku; brak = "—". */
export function formatScore(value: number | undefined): string {
  return value === undefined ? '—' : number(value, 1);
}

/** Jednostki dziesiętne (1 GB = 10^9 B), tak jak w `ollama list`. */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${number(bytes / 1e9, 1)} GB`;
  if (bytes >= 1e6) return `${number(bytes / 1e6, 0)} MB`;
  return `${number(bytes / 1e3, 0)} kB`;
}

export function formatInteger(value: number): string {
  return number(value, 0);
}

const pluralRules = new Intl.PluralRules('pl-PL');

/** Liczba z rzeczownikiem w dobrej formie: 1 token, 4 tokeny, 5 tokenów, 504 tokeny. */
export function formatCount(
  count: number,
  forms: { one: string; few: string; many: string },
): string {
  const category = pluralRules.select(count);
  const form = category === 'one' ? forms.one : category === 'few' ? forms.few : forms.many;
  return `${number(count, 0)} ${form}`;
}

export function formatPercent(fraction: number): string {
  return `${number(fraction * 100, 0)}%`;
}

export function formatMs(ms: number | undefined): string {
  if (ms === undefined) return '—';
  if (ms < 1000) return `${number(ms, 0)} ms`;
  return `${number(ms / 1000, 1)} s`;
}

export function formatTps(tps: number | null | undefined): string {
  return tps === null || tps === undefined ? '—' : `${number(tps, 1)} tok/s`;
}

/** Ponad rok w przyszłości traktujemy jako „bez limitu” (keep_alive: -1). */
export function formatExpiry(iso: string, now: number): string {
  const diffMs = new Date(iso).getTime() - now;
  if (Number.isNaN(diffMs)) return '—';
  if (diffMs > 365 * 24 * 3600 * 1000) return 'bez limitu';
  if (diffMs <= 0) return 'zaraz';
  const rtf = new Intl.RelativeTimeFormat('pl-PL', { numeric: 'always' });
  const minutes = Math.round(diffMs / 60000);
  return minutes >= 1
    ? rtf.format(minutes, 'minute')
    : rtf.format(Math.round(diffMs / 1000), 'second');
}

/** Jedna linia, najwyżej maxLength znaków. */
export function excerpt(text: string, maxLength: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > maxLength ? `${line.slice(0, maxLength - 1)}…` : line;
}

/** Status generowania po polsku; 'waiting' = żądanie czeka na swoją kolej. */
export const STATUS_LABELS: Record<GenerationStatus | 'waiting', string> = {
  waiting: 'w kolejce',
  streaming: 'generuje…',
  done: 'gotowe',
  stopped: 'zatrzymano',
  error: 'błąd',
  incomplete: 'urwany strumień',
};

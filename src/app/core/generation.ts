import { StreamEvent } from './ndjson';
import { ChatChunk } from './ollama-api';

/**
 * - streaming: trwa odbieranie,
 * - done: przyszła ostatnia linia (done: true) z metrykami serwera,
 * - stopped: przerwane przez użytkownika,
 * - error: błąd HTTP, sieci albo linia {"error"} w strumieniu,
 * - incomplete: strumień się skończył bez done: true — odpowiedź może być ucięta.
 */
export type GenerationStatus = 'streaming' | 'done' | 'stopped' | 'error' | 'incomplete';

export interface GenerationState {
  status: GenerationStatus;
  content: string;
  thinking: string;
  /** Surowe linie NDJSON — do podglądu komunikacji. */
  rawLines: string[];
  error?: string;
  /** Ostatnia linia (done: true) — tylko w niej są metryki serwera. */
  final?: ChatChunk;
  /** Znaczniki czasu klienta (performance.now(), ms). */
  startedAt: number;
  firstTokenAt?: number;
  firstContentAt?: number;
  endedAt?: number;
}

export function startGeneration(now: number): GenerationState {
  return { status: 'streaming', content: '', thinking: '', rawLines: [], startedAt: now };
}

export function applyEvent(
  state: GenerationState,
  event: StreamEvent,
  now: number,
): GenerationState {
  if (state.status !== 'streaming') return state;
  const rawLines = [...state.rawLines, event.raw];
  if (event.type === 'error') {
    return { ...state, rawLines, status: 'error', error: event.message, endedAt: now };
  }
  const { message, done } = event.chunk;
  const thinkingPart = message.thinking ?? '';
  const contentPart = message.content;
  const hasToken = thinkingPart.length > 0 || contentPart.length > 0;
  const next: GenerationState = {
    ...state,
    rawLines,
    content: state.content + contentPart,
    thinking: state.thinking + thinkingPart,
    firstTokenAt: state.firstTokenAt ?? (hasToken ? now : undefined),
    firstContentAt: state.firstContentAt ?? (contentPart.length > 0 ? now : undefined),
  };
  return done ? { ...next, status: 'done', final: event.chunk, endedAt: now } : next;
}

export type GenerationEnd =
  { kind: 'eof' } | { kind: 'aborted' } | { kind: 'failed'; message: string };

/** Zamyka generowanie, gdy strumień się skończył, został przerwany albo fetch rzucił błąd. */
export function endGeneration(
  state: GenerationState,
  end: GenerationEnd,
  now: number,
): GenerationState {
  if (state.status !== 'streaming') return state;
  switch (end.kind) {
    case 'eof':
      return { ...state, status: 'incomplete', endedAt: now };
    case 'aborted':
      return { ...state, status: 'stopped', endedAt: now };
    case 'failed':
      return { ...state, status: 'error', error: end.message, endedAt: now };
  }
}

export interface ServerStats {
  /** Wczytanie modelu do pamięci; ~0, gdy model był już załadowany. */
  loadMs: number;
  promptTokens: number;
  promptCachedTokens?: number;
  /** Przetworzenie promptu (prefill) — wszystkie tokeny wejścia liczone równolegle. */
  promptMs: number;
  promptTps: number | null;
  /** Generowanie (decode) — tokeny powstają po jednym, każdy zależy od poprzedniego. */
  evalTokens: number;
  evalMs: number;
  evalTps: number | null;
  totalMs: number;
  doneReason?: string;
}

export interface GenerationStats {
  /** Czas od wysłania żądania do pierwszego tokena (także z thinkingu), mierzony w przeglądarce. */
  ttftMs?: number;
  /** Czas do pierwszego tokena właściwej odpowiedzi — u modeli z thinkingiem dużo dłuższy niż TTFT. */
  firstContentMs?: number;
  /** Czas „ściany” od żądania do końca strumienia, mierzony w przeglądarce. */
  wallMs?: number;
  /** Metryki serwera — brak, jeśli strumień nie dotarł do done: true. */
  server?: ServerStats;
}

export function computeStats(state: GenerationState): GenerationStats {
  const since = (t: number | undefined) => (t === undefined ? undefined : t - state.startedAt);
  return {
    ttftMs: since(state.firstTokenAt),
    firstContentMs: since(state.firstContentAt),
    wallMs: since(state.endedAt),
    server: state.final ? serverStats(state.final) : undefined,
  };
}

function serverStats(chunk: ChatChunk): ServerStats {
  const promptNs = chunk.prompt_eval_duration ?? 0;
  const evalNs = chunk.eval_duration ?? 0;
  const promptTokens = chunk.prompt_eval_count ?? 0;
  const evalTokens = chunk.eval_count ?? 0;
  return {
    loadMs: nsToMs(chunk.load_duration ?? 0),
    promptTokens,
    promptCachedTokens: chunk.prompt_eval_cached_count,
    promptMs: nsToMs(promptNs),
    promptTps: tokensPerSecond(promptTokens, promptNs),
    evalTokens,
    evalMs: nsToMs(evalNs),
    evalTps: tokensPerSecond(evalTokens, evalNs),
    totalMs: nsToMs(chunk.total_duration ?? 0),
    doneReason: chunk.done_reason,
  };
}

export function nsToMs(ns: number): number {
  return ns / 1e6;
}

export function tokensPerSecond(tokens: number, durationNs: number): number | null {
  return durationNs > 0 ? tokens / (durationNs / 1e9) : null;
}

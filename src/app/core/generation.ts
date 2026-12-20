import { StreamEvent } from './ndjson';
import { ChatChunk } from './ollama-api';
import { errorMessage, isAbortError } from './ollama-client';

/**
 * - streaming: trwa odbieranie,
 * - done: przyszła ostatnia linia (done: true) z metrykami serwera,
 * - stopped: przerwane przez użytkownika,
 * - error: błąd HTTP, sieci albo linia {"error"} w strumieniu,
 * - incomplete: strumień się skończył bez done: true — odpowiedź może być ucięta.
 */
export const GENERATION_STATUSES = ['streaming', 'done', 'stopped', 'error', 'incomplete'] as const;
export type GenerationStatus = (typeof GENERATION_STATUSES)[number];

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
  /**
   * Reszta total_duration poza ładowaniem, promptem i generowaniem. Głównie czekanie w kolejce:
   * przy OLLAMA_NUM_PARALLEL=1 drugie żądanie do tego samego modelu czeka, aż pierwsze skończy.
   */
  otherMs: number;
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

/**
 * Wynik generowania w postaci do zapisu. Linie NDJSON z pojedynczymi tokenami pomijamy
 * (zostaje ich liczba i ostatnia linia z metrykami) — z nimi jeden przebieg ważyłby megabajty.
 * Czasy klienta to odstępy w ms od wysłania żądania.
 */
export interface GenerationResult {
  status: GenerationStatus;
  content: string;
  thinking: string;
  error?: string;
  final?: ChatChunk;
  lineCount: number;
  ttftMs?: number;
  firstContentMs?: number;
  wallMs?: number;
}

export function toResult(state: GenerationState): GenerationResult {
  const since = (t: number | undefined) => (t === undefined ? undefined : t - state.startedAt);
  return {
    status: state.status,
    content: state.content,
    thinking: state.thinking,
    error: state.error,
    final: state.final,
    lineCount: state.rawLines.length,
    ttftMs: since(state.firstTokenAt),
    firstContentMs: since(state.firstContentAt),
    wallMs: since(state.endedAt),
  };
}

export function resultStats(result: GenerationResult): GenerationStats {
  return {
    ttftMs: result.ttftMs,
    firstContentMs: result.firstContentMs,
    wallMs: result.wallMs,
    server: result.final ? serverStats(result.final) : undefined,
  };
}

export function computeStats(state: GenerationState): GenerationStats {
  return resultStats(toResult(state));
}

function serverStats(chunk: ChatChunk): ServerStats {
  const loadNs = chunk.load_duration ?? 0;
  const promptNs = chunk.prompt_eval_duration ?? 0;
  const evalNs = chunk.eval_duration ?? 0;
  const totalNs = chunk.total_duration ?? 0;
  const promptTokens = chunk.prompt_eval_count ?? 0;
  const evalTokens = chunk.eval_count ?? 0;
  return {
    loadMs: nsToMs(loadNs),
    promptTokens,
    promptCachedTokens: chunk.prompt_eval_cached_count,
    promptMs: nsToMs(promptNs),
    promptTps: tokensPerSecond(promptTokens, promptNs),
    evalTokens,
    evalMs: nsToMs(evalNs),
    evalTps: tokensPerSecond(evalTokens, evalNs),
    otherMs: nsToMs(Math.max(0, totalNs - loadNs - promptNs - evalNs)),
    totalMs: nsToMs(totalNs),
    doneReason: chunk.done_reason,
  };
}

/**
 * Odbiera strumień do końca i po każdym zdarzeniu przekazuje nowy stan.
 * Strumień jest leniwy (async generator), więc żądanie HTTP rusza dopiero w pętli —
 * już po zanotowaniu startedAt. Dzięki temu TTFT obejmuje cały czas od wysłania żądania.
 */
export async function consumeStream(
  events: AsyncIterable<StreamEvent>,
  onUpdate: (state: GenerationState) => void,
  now: () => number,
): Promise<GenerationState> {
  let state = startGeneration(now());
  onUpdate(state);
  try {
    for await (const event of events) {
      state = applyEvent(state, event, now());
      onUpdate(state);
    }
    state = endGeneration(state, { kind: 'eof' }, now());
  } catch (error) {
    const end: GenerationEnd = isAbortError(error)
      ? { kind: 'aborted' }
      : { kind: 'failed', message: errorMessage(error) };
    state = endGeneration(state, end, now());
  }
  onUpdate(state);
  return state;
}

export function nsToMs(ns: number): number {
  return ns / 1e6;
}

export function tokensPerSecond(tokens: number, durationNs: number): number | null {
  return durationNs > 0 ? tokens / (durationNs / 1e9) : null;
}

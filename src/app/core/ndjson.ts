import { ChatChunk } from './ollama-api';

// NDJSON (newline-delimited JSON): każda linia to osobny obiekt JSON.
// Ollama wysyła jedną linię na każdy wygenerowany fragment (zwykle jeden token).
// Sieć nie zna linii — dzieli strumień na pakiety w dowolnych miejscach,
// także w środku linii, a nawet w środku wielobajtowego znaku UTF-8 (np. „ż” = 2 bajty).

/** Pełne linie z bufora oraz niedokończona reszta, którą dopełni następny pakiet. */
export function splitLines(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split('\n');
  const rest = parts.pop() ?? '';
  const lines = parts.map((line) => line.trim()).filter((line) => line.length > 0);
  return { lines, rest };
}

/** Zamienia strumień bajtów na kolejne linie tekstu. */
export async function* readLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  // { stream: true } — dekoder zatrzymuje niepełną sekwencję UTF-8 do następnego wywołania,
  // zamiast od razu wstawić znak zastępczy „�”.
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { lines, rest } = splitLines(buffer);
      buffer = rest;
      yield* lines;
    }
    finished = true;
    buffer += decoder.decode();
    const last = buffer.trim();
    if (last.length > 0) yield last;
  } finally {
    // Konsument przerwał pętlę wcześniej — zamykamy połączenie, żeby serwer przestał generować.
    if (!finished) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export type StreamEvent =
  | { type: 'chunk'; raw: string; chunk: ChatChunk }
  | { type: 'error'; raw: string; message: string };

/**
 * Interpretuje jedną linię odpowiedzi /api/chat.
 * Błąd w trakcie generowania przychodzi jako linia {"error": "..."} przy statusie HTTP 200,
 * bo nagłówki zostały już wysłane.
 */
export function parseChatLine(raw: string): StreamEvent {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { type: 'error', raw, message: `Niepoprawny JSON w strumieniu: ${raw.slice(0, 80)}` };
  }
  if (isRecord(value) && typeof value['error'] === 'string') {
    return { type: 'error', raw, message: value['error'] };
  }
  if (isChatChunk(value)) {
    return { type: 'chunk', raw, chunk: value };
  }
  return { type: 'error', raw, message: `Nieoczekiwany kształt linii: ${raw.slice(0, 80)}` };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isChatChunk(value: unknown): value is ChatChunk {
  return isRecord(value) && typeof value['done'] === 'boolean' && isRecord(value['message']);
}

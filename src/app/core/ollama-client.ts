import { Injectable } from '@angular/core';
import { parseChatLine, readLines, StreamEvent } from './ndjson';
import {
  ChatChunk,
  ChatRequest,
  InstalledModel,
  PsResponse,
  RunningModel,
  ShowResponse,
  TagsResponse,
} from './ollama-api';

export class OllamaError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'OllamaError';
  }
}

/** Ścieżki względne — dev server przekierowuje /api na http://localhost:11434 (proxy.conf.json). */
@Injectable({ providedIn: 'root' })
export class OllamaClient {
  async listModels(signal?: AbortSignal): Promise<InstalledModel[]> {
    const body = await this.requestJson<TagsResponse>('/api/tags', { signal });
    return body.models;
  }

  showModel(model: string, signal?: AbortSignal): Promise<ShowResponse> {
    return this.requestJson<ShowResponse>('/api/show', { method: 'POST', body: { model }, signal });
  }

  async listRunning(signal?: AbortSignal): Promise<RunningModel[]> {
    const body = await this.requestJson<PsResponse>('/api/ps', { signal });
    return body.models;
  }

  /** Puste messages + keep_alive: 0 — serwer wyładowuje model i odpowiada done_reason: "unload". */
  unload(model: string): Promise<ChatChunk> {
    return this.requestJson<ChatChunk>('/api/chat', {
      method: 'POST',
      body: { model, messages: [], keep_alive: 0 },
    });
  }

  /**
   * Wysyła żądanie ze stream: true i zwraca kolejne linie odpowiedzi.
   * Rzuca OllamaError przy błędzie HTTP (np. 404 dla nieznanego modelu) i DOMException AbortError po przerwaniu.
   */
  async *streamChat(request: ChatRequest, signal?: AbortSignal): AsyncGenerator<StreamEvent> {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(streamingBody(request)),
      signal,
    });
    if (!response.ok) throw await toOllamaError(response);
    if (!response.body) throw new OllamaError('Odpowiedź bez treści');
    for await (const line of readLines(response.body)) {
      yield parseChatLine(line);
    }
  }

  private async requestJson<T>(
    path: string,
    init: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal },
  ): Promise<T> {
    const response = await fetch(path, {
      method: init.method ?? 'GET',
      headers: init.body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    });
    if (!response.ok) throw await toOllamaError(response);
    // Ufamy kształtowi opisanemu w dokumentacji — nie walidujemy każdej odpowiedzi.
    return (await response.json()) as T;
  }
}

/** Dokładnie to, co streamChat wysyła — także do podglądu surowej komunikacji. */
export function streamingBody(request: ChatRequest): ChatRequest {
  return { ...request, stream: true };
}

/** Ollama zgłasza błędy jako {"error": "..."} z kodem 4xx/5xx. */
async function toOllamaError(response: Response): Promise<OllamaError> {
  const text = await response.text().catch(() => '');
  let message = text || response.statusText;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === 'object' && parsed !== null && 'error' in parsed) {
      message = String(parsed.error);
    }
  } catch {
    // Treść nie jest JSON-em — zostaje surowy tekst.
  }
  return new OllamaError(`HTTP ${response.status}: ${message}`, response.status);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Nie używamy instanceof DOMException — w testach (jsdom) DOMException pochodzi z innego „realmu”. */
export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  );
}

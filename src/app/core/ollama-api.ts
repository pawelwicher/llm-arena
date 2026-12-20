// Typy REST API Ollamy, sprawdzone z docs.ollama.com i z odpowiedziami serwera 0.40.24.
// Pola oznaczone „zaobserwowane” zwraca serwer 0.40.24, ale dokumentacja ich nie wymienia —
// dlatego są opcjonalne i kod musi działać bez nich.

export interface ModelDetails {
  parent_model?: string;
  format: string;
  family: string;
  families: string[] | null;
  /** Etykieta, np. "8.2B" albo "566.70M". */
  parameter_size: string;
  /** Np. "Q4_K_M" — ile bitów przypada średnio na jedną wagę modelu. */
  quantization_level: string;
  /** Zaobserwowane w /api/tags. Udokumentowane źródło: model_info w /api/show. */
  context_length?: number;
  /** Zaobserwowane w /api/tags. */
  embedding_length?: number;
}

/** Element listy z GET /api/tags. */
export interface InstalledModel {
  name: string;
  model: string;
  modified_at: string;
  /** Rozmiar pliku modelu w bajtach. */
  size: number;
  digest: string;
  details: ModelDetails;
  /** Zaobserwowane w /api/tags. Udokumentowane źródło: /api/show. */
  capabilities?: string[];
}

export interface TagsResponse {
  models: InstalledModel[];
}

/**
 * Wartość `think`: true/false albo nazwa poziomu (np. "low", "high"),
 * która musi występować w `thinking.values` z /api/show.
 */
export type ThinkValue = boolean | string;

/** Odpowiedź POST /api/show. */
export interface ShowResponse {
  /** Domyślne parametry z Modelfile, jeden na linię: "temperature 0.6". */
  parameters?: string;
  template?: string;
  details: ModelDetails;
  /** Metadane GGUF, np. "general.architecture", "qwen3.context_length". */
  model_info?: Record<string, unknown>;
  /** Np. "completion", "tools", "thinking", "vision", "embedding". */
  capabilities?: string[];
  /** Obsługiwane wartości `think` i wartość domyślna; brak = brak metadanych. */
  thinking?: { values: ThinkValue[]; default: ThinkValue };
  modified_at?: string;
}

/** Element listy z GET /api/ps — model aktualnie załadowany do pamięci. */
export interface RunningModel {
  name: string;
  model: string;
  /** Pamięć zajęta przez model (wagi + bufor kontekstu), w bajtach. */
  size: number;
  /** Część `size`, która jest w pamięci GPU. size_vram < size = część warstw liczy CPU. */
  size_vram: number;
  digest: string;
  details: ModelDetails;
  /** Kiedy model zostanie wyładowany (keep_alive). */
  expires_at: string;
  /** Kontekst faktycznie przydzielony (num_ctx), nie maksymalny z modelu. */
  context_length?: number;
}

export interface PsResponse {
  models: RunningModel[];
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  thinking?: string;
}

/** Podzbiór `options` używany w aplikacji; serwer przyjmuje też inne klucze. */
export interface ChatOptions {
  temperature?: number;
  top_p?: number;
  top_k?: number;
  seed?: number;
  num_ctx?: number;
  /** Limit generowanych tokenów — wlicza się w niego także thinking. */
  num_predict?: number;
  stop?: string[];
}

export type JsonSchema = Record<string, unknown>;

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  stream?: boolean;
  think?: ThinkValue;
  /** "json" albo JSON Schema — serwer ogranicza generowanie do tekstu zgodnego ze schematem. */
  format?: 'json' | JsonSchema;
  options?: ChatOptions;
  /** Np. "5m", liczba sekund, 0 = wyładuj po odpowiedzi, -1 = trzymaj w pamięci. */
  keep_alive?: string | number;
}

/**
 * Jedna linia NDJSON z POST /api/chat (albo cała odpowiedź przy stream: false).
 * Metryki pojawiają się tylko w ostatniej linii (done: true). Wszystkie czasy są w nanosekundach.
 */
export interface ChatChunk {
  model: string;
  created_at: string;
  message: { role: 'assistant'; content: string; thinking?: string };
  done: boolean;
  /** "stop" = model sam skończył, "length" = limit num_predict, "unload" = wyładowanie. */
  done_reason?: string;
  total_duration?: number;
  load_duration?: number;
  prompt_eval_count?: number;
  /** Zaobserwowane: ile tokenów promptu wzięto z pamięci podręcznej (bez ponownego liczenia). */
  prompt_eval_cached_count?: number;
  prompt_eval_duration?: number;
  eval_count?: number;
  eval_duration?: number;
}

import { ColumnConfig } from './column-config';
import { GenerationResult } from './generation';
import { ChatChunk, ChatOptions, ChatRequest, ThinkValue } from './ollama-api';

export type RunMode = 'sequential' | 'parallel';

/** Pola tekstowe bez wartości to '' (tak jak system prompt kolumny). */
export interface SuitePrompt {
  id: string;
  text: string;
  /** Doklejany po system prompcie kolumny. */
  system: string;
  category: string;
  /** Odpowiedź wzorcowa i kryteria nie trafiają do ocenianego modelu — dostaje je tylko sędzia. */
  reference: string;
  criteria: string;
}

export interface Suite {
  id: string;
  name: string;
  prompts: SuitePrompt[];
  createdAt: string;
  updatedAt: string;
}

export interface Generation extends GenerationResult {
  promptId: string;
  configId: string;
  request: ChatRequest;
}

/**
 * Przebieg: odpowiedzi konfiguracji na prompty. Konfiguracje i prompty są kopiami z chwili
 * uruchomienia, więc późniejsza edycja zestawu albo kolumn areny nie zmienia historii.
 */
export interface Run {
  id: string;
  createdAt: string;
  name: string;
  source: 'suite' | 'arena';
  suiteId?: string;
  mode: RunMode;
  configs: ColumnConfig[];
  prompts: SuitePrompt[];
  /** Brakująca para prompt × konfiguracja = przebieg przerwany, zanim do niej doszedł. */
  generations: Generation[];
}

export function createPrompt(id: string = crypto.randomUUID()): SuitePrompt {
  return { id, text: '', system: '', category: '', reference: '', criteria: '' };
}

export function findGeneration(
  run: Run,
  promptId: string,
  configId: string,
): Generation | undefined {
  return run.generations.find((g) => g.promptId === promptId && g.configId === configId);
}

/** Kryterium rubryki. `id` to klucz w JSON-ie sędziego (ASCII), `name` widzi użytkownik. */
export interface Criterion {
  id: string;
  name: string;
  description: string;
  weight: number;
}

/** listwise = wszystkie odpowiedzi na prompt naraz; pairwise = każda para osobno. */
export type JudgeMode = 'listwise' | 'pairwise';

export interface JudgeSettings {
  model: string;
  /** `details.family` z /api/tags, np. "gemma3", "llama", "qwen3". */
  family: string;
  /** Etykieta z /api/tags, np. "4.3B". */
  parameterSize: string;
  think?: ThinkValue;
  options: ChatOptions;
}

/** Jedna próba sędziego: surowa odpowiedź i (gdy nieudana) błąd walidacji przekazany w ponowieniu. */
export interface JudgeAttempt {
  content: string;
  thinking: string;
  final?: ChatChunk;
  error?: string;
}

/** Wynik po zmapowaniu etykiet z powrotem na konfiguracje — klucze to configId. */
export interface VerdictResult {
  comments: Record<string, string>;
  scores: Record<string, Record<string, number>>;
  comparison: string;
  /** configId zwycięzcy albo 'tie' (remis). */
  winner: string;
}

export type VerdictStatus = 'ok' | 'failed' | 'stopped';

export interface JudgeVerdict {
  promptId: string;
  /** Porównywane konfiguracje w kolejności pokazanej sędziemu (A, B, …). */
  configIds: string[];
  /** Etykieta → configId. */
  labels: Record<string, string>;
  /** Żądanie pierwszej próby; ponowienia doklejają do niego odpowiedź i opis błędu. */
  request: ChatRequest;
  attempts: JudgeAttempt[];
  status: VerdictStatus;
  result?: VerdictResult;
  error?: string;
}

export interface JudgeEvaluation {
  id: string;
  runId: string;
  createdAt: string;
  /** main = zwykła ocena; lab = część eksperymentu z laboratorium. */
  purpose: 'main' | 'lab';
  experimentId?: string;
  /** Opis wariantu w eksperymencie, np. "odwrócona kolejność". */
  variant?: string;
  judge: JudgeSettings;
  /** Rodzina każdego ocenianego modelu w chwili oceny (model → family). */
  families: Record<string, string>;
  criteria: Criterion[];
  mode: JudgeMode;
  /** Ziarno losowania kolejności odpowiedzi — ta sama wartość daje tę samą kolejność. */
  orderSeed: number;
  /** Kolejność odwrócona względem tej z ziarna (eksperyment z biasem pozycji). */
  reversed: boolean;
  /** Ile werdyktów zaplanowano; mniej zapisanych = ocena przerwana. */
  planned: number;
  verdicts: JudgeVerdict[];
}

/** Moja ocena odpowiedzi na jeden prompt; id = `${runId}:${promptId}`. */
export interface HumanRating {
  id: string;
  runId: string;
  promptId: string;
  /** Kolejność, w jakiej widziałem odpowiedzi (etykieta → configId). */
  labels: Record<string, string>;
  /** configId → ocena 1–10. */
  scores: Record<string, number>;
  ratedAt: string;
}

export const EXPERIMENT_KINDS = ['position', 'stability', 'family'] as const;
export type ExperimentKind = (typeof EXPERIMENT_KINDS)[number];

/** Eksperyment laboratorium = kilka ocen sędziego (purpose: 'lab') + opis, czym się różnią. */
export interface LabExperiment {
  id: string;
  kind: ExperimentKind;
  runId: string;
  createdAt: string;
  evaluationIds: string[];
}

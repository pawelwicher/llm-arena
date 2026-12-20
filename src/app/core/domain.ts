import { ColumnConfig } from './column-config';
import { GenerationResult } from './generation';
import { ChatRequest } from './ollama-api';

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

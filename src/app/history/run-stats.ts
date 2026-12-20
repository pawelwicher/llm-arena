import { Run } from '../core/domain';
import { resultStats } from '../core/generation';
import { LARGE_LOAD_MS } from '../arena/load-analysis';

export interface ConfigTotals {
  configId: string;
  /** Odpowiedzi zakończone przez model (status done) — tylko z nich liczymy średnie. */
  done: number;
  /** Ile promptów konfiguracja miała dostać. */
  planned: number;
  avgTtftMs?: number;
  /** Suma tokenów / suma czasu generowania. */
  evalTps?: number;
  avgEvalTokens?: number;
  loadMs: number;
  /** Ile razy model wczytywał się dłużej niż LARGE_LOAD_MS. Więcej niż raz = był wyładowywany w trakcie. */
  slowLoads: number;
  /** Czas „ściany” wszystkich odpowiedzi tej konfiguracji (klient). */
  wallMs: number;
}

export function configTotals(run: Run): ConfigTotals[] {
  return run.configs.map((config) => {
    const generations = run.generations.filter((g) => g.configId === config.id);
    const done = generations.filter((g) => g.status === 'done');
    const stats = done.map(resultStats);
    const server = stats.flatMap((s) => (s.server ? [s.server] : []));
    const evalTokens = sum(server.map((s) => s.evalTokens));
    const evalMs = sum(server.map((s) => s.evalMs));
    return {
      configId: config.id,
      done: done.length,
      planned: run.prompts.length,
      avgTtftMs: mean(stats.flatMap((s) => (s.ttftMs === undefined ? [] : [s.ttftMs]))),
      evalTps: evalMs > 0 ? evalTokens / (evalMs / 1000) : undefined,
      avgEvalTokens: mean(server.map((s) => s.evalTokens)),
      loadMs: sum(server.map((s) => s.loadMs)),
      slowLoads: server.filter((s) => s.loadMs > LARGE_LOAD_MS).length,
      wallMs: sum(generations.map((g) => g.wallMs ?? 0)),
    };
  });
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function mean(values: number[]): number | undefined {
  return values.length > 0 ? sum(values) / values.length : undefined;
}

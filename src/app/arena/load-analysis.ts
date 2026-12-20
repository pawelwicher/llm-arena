// Rozpoznawanie przeładowań modelu na podstawie load_duration.
// Pomiary na Ollamie 0.40.24 (RTX 4070, qwen3:8b):
// - model w pamięci: load_duration 2–25 ms,
// - zimny start z dysku: 2–30 s,
// - dwa równoległe żądania przy zimnym starcie: OBA mają ~2,3 s — drugie czeka na to samo ładowanie,
// - zmiana num_ctx (4096 → 8192 → 4096): każda zmiana to ponowne ładowanie ~3 s.

/**
 * - warm: model był już w pamięci,
 * - cold: pierwsze załadowanie modelu (zwykły koszt startu),
 * - reload: model był już załadowany, a mimo to ładował się znowu (inny num_ctx albo wypchnięcie przez inny model).
 */
export type LoadKind = 'warm' | 'cold' | 'reload';

export const LARGE_LOAD_MS = 500;

export interface LoadSample {
  model: string;
  /** Start żądania (performance.now(), ms). */
  startedAt: number;
  /** load_duration w ms; brak, gdy generowanie nie doszło do końca. */
  loadMs?: number;
}

/**
 * Ładowanie kończy się w chwili startedAt + loadMs. Dwa długie ładowania tego samego modelu,
 * które kończą się (prawie) jednocześnie, to jedno ładowanie widziane przez dwa żądania.
 * Jeśli jedno kończy się wyraźnie później niż drugie, model został wczytany dwa razy.
 */
export function classifyLoads(
  samples: readonly LoadSample[],
  loadedBefore: ReadonlySet<string>,
  thresholdMs = LARGE_LOAD_MS,
): (LoadKind | undefined)[] {
  const loadEnd = (s: LoadSample) => s.startedAt + (s.loadMs ?? 0);
  const isLarge = (s: LoadSample) => s.loadMs !== undefined && s.loadMs >= thresholdMs;

  return samples.map((sample, index) => {
    if (sample.loadMs === undefined) return undefined;
    if (!isLarge(sample)) return 'warm';
    if (loadedBefore.has(sample.model)) return 'reload';
    const loadedEarlierInRound = samples.some(
      (other, otherIndex) =>
        otherIndex !== index &&
        other.model === sample.model &&
        isLarge(other) &&
        loadEnd(other) + thresholdMs < loadEnd(sample),
    );
    return loadedEarlierInRound ? 'reload' : 'cold';
  });
}

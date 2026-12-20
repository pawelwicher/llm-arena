import { JudgeMode, Run } from '../core/domain';
import { createRandom, shuffle } from '../core/math';

export const LABELS = ['A', 'B', 'C', 'D'] as const;

/** Jedno wywołanie sędziego: prompt i odpowiedzi konfiguracji w kolejności, w jakiej je zobaczy. */
export interface VerdictUnit {
  promptId: string;
  configIds: string[];
}

export interface JudgePlan {
  units: VerdictUnit[];
  /** Prompty z mniej niż dwiema zakończonymi odpowiedziami — nie ma czego porównywać. */
  skippedPromptIds: string[];
}

/**
 * Plan oceny przebiegu. Sędzia ocenia tylko odpowiedzi zakończone przez model (status done).
 * Kolejność odpowiedzi losuje generator z ziarnem: to samo ziarno = ta sama kolejność, więc ocenę
 * da się powtórzyć, a `reversed` daje dokładnie odwróconą kolejność (eksperyment z biasem pozycji).
 */
export function planJudging(run: Run, mode: JudgeMode, seed: number, reversed = false): JudgePlan {
  const random = createRandom(seed);
  const units: VerdictUnit[] = [];
  const skippedPromptIds: string[] = [];
  for (const prompt of run.prompts) {
    const answered = run.configs
      .map((config) => config.id)
      .filter((configId) =>
        run.generations.some(
          (g) => g.promptId === prompt.id && g.configId === configId && g.status === 'done',
        ),
      );
    if (answered.length < 2) {
      skippedPromptIds.push(prompt.id);
      continue;
    }
    const groups = mode === 'listwise' ? [answered] : pairs(answered);
    for (const group of groups) {
      const order = shuffle(group, random);
      units.push({ promptId: prompt.id, configIds: reversed ? order.reverse() : order });
    }
  }
  return { units, skippedPromptIds };
}

/** ['x', 'y'] → { A: 'x', B: 'y' }. */
export function labelMap(configIds: readonly string[]): Record<string, string> {
  return Object.fromEntries(configIds.map((configId, i) => [LABELS[i], configId]));
}

function pairs<T>(items: readonly T[]): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) result.push([items[i], items[j]]);
  }
  return result;
}

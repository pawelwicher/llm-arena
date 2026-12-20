import { ColumnConfig, sameSettings } from '../core/column-config';
import { findGeneration, Run, SuitePrompt } from '../core/domain';

export interface PromptMatch {
  a: SuitePrompt;
  b: SuitePrompt;
}

export interface ConfigPair {
  a: ColumnConfig;
  b: ColumnConfig;
  /** Id promptu z przebiegu A → czy odpowiedzi są identyczne. Brak wpisu = któraś nie jest kompletna. */
  identical: Record<string, boolean>;
}

export interface RunComparison {
  prompts: PromptMatch[];
  onlyInA: SuitePrompt[];
  onlyInB: SuitePrompt[];
  /** Konfiguracje o identycznych ustawieniach w obu przebiegach. */
  pairs: ConfigPair[];
}

/**
 * Prompty dopasowujemy po treści (z system promptem), a nie po id — dzięki temu da się porównać
 * także rundy areny z tym samym promptem.
 */
export function compareRuns(a: Run, b: Run): RunComparison {
  const unmatched = [...b.prompts];
  const prompts: PromptMatch[] = [];
  const onlyInA: SuitePrompt[] = [];
  for (const prompt of a.prompts) {
    const index = unmatched.findIndex((other) => promptKey(other) === promptKey(prompt));
    if (index < 0) onlyInA.push(prompt);
    else prompts.push({ a: prompt, b: unmatched.splice(index, 1)[0] });
  }

  const freeConfigs = [...b.configs];
  const pairs: ConfigPair[] = [];
  for (const config of a.configs) {
    const index = freeConfigs.findIndex((other) => sameSettings(config, other));
    if (index < 0) continue;
    const other = freeConfigs.splice(index, 1)[0];
    const identical: Record<string, boolean> = {};
    for (const match of prompts) {
      const answerA = findGeneration(a, match.a.id, config.id);
      const answerB = findGeneration(b, match.b.id, other.id);
      if (answerA?.status === 'done' && answerB?.status === 'done') {
        identical[match.a.id] = answerA.content === answerB.content;
      }
    }
    pairs.push({ a: config, b: other, identical });
  }

  return { prompts, onlyInA, onlyInB: unmatched, pairs };
}

function promptKey(prompt: SuitePrompt): string {
  return `${prompt.system.trim()}\n---\n${prompt.text.trim()}`;
}

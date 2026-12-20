import { Criterion, JudgeEvaluation, JudgeMode, JudgeSettings, Run } from '../core/domain';
import { isRecord } from '../core/guards';
import { parseParameterSize } from '../core/model-facts';
import { ThinkValue } from '../core/ollama-api';
import { formatInteger, formatNumber } from '../shared/format';
import { planJudging } from './anonymize';
import { criterionKey, DEFAULT_CRITERIA } from './rubric';

/** Ustawienia sędziego zapamiętane między wizytami (localStorage). */
export interface JudgeSetup {
  model: string;
  /** Brak = domyślny tryb modelu (qwen3 domyślnie myśli). */
  think?: ThinkValue;
  temperature: number;
  seed: number;
  /** Limit tokenów odpowiedzi sędziego. Bez niego zapętlone pole tekstowe generuje się w nieskończoność. */
  numPredict: number;
  /** Prompt sędziego zawiera wszystkie odpowiedzi — domyślne 4096 tokenów potrafi nie wystarczyć. */
  numCtx: number;
  mode: JudgeMode;
  criteria: Criterion[];
}

const STORAGE_KEY = 'werdykt.judge.setup';

export function defaultJudgeSetup(): JudgeSetup {
  return {
    model: '',
    temperature: 0,
    seed: 42,
    numPredict: 1024,
    numCtx: 8192,
    mode: 'listwise',
    criteria: DEFAULT_CRITERIA.map((c) => ({ ...c })),
  };
}

export function loadJudgeSetup(): JudgeSetup {
  try {
    return parseJudgeSetup(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'));
  } catch {
    return defaultJudgeSetup();
  }
}

export function saveJudgeSetup(setup: JudgeSetup): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(setup));
}

/** Każde pole sprawdzane osobno: błędne albo brakujące wraca do wartości domyślnej. */
export function parseJudgeSetup(value: unknown): JudgeSetup {
  const defaults = defaultJudgeSetup();
  if (!isRecord(value)) return defaults;
  const number = (key: keyof JudgeSetup, fallback: number) => {
    const v = value[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  };
  const think = value['think'];
  const criteria = Array.isArray(value['criteria'])
    ? value['criteria'].flatMap((item): Criterion[] => {
        if (!isRecord(item)) return [];
        const { name, description, weight } = item;
        if (typeof name !== 'string' || typeof description !== 'string') return [];
        if (typeof weight !== 'number') return [];
        return [{ id: criterionKey(name), name, description, weight }];
      })
    : [];
  return {
    model: typeof value['model'] === 'string' ? value['model'] : defaults.model,
    ...(typeof think === 'boolean' || typeof think === 'string' ? { think } : {}),
    temperature: number('temperature', defaults.temperature),
    seed: number('seed', defaults.seed),
    numPredict: number('numPredict', defaults.numPredict),
    numCtx: number('numCtx', defaults.numCtx),
    mode: value['mode'] === 'pairwise' ? 'pairwise' : 'listwise',
    criteria: criteria.length > 0 ? criteria : defaults.criteria,
  };
}

/** Model z /api/tags w postaci potrzebnej do ostrzeżeń. */
export interface ModelIdentity {
  model: string;
  family: string;
  parameterSize: string;
}

export function judgeSettings(
  setup: JudgeSetup,
  identity: ModelIdentity,
  overrides: { seed?: number; temperature?: number } = {},
): JudgeSettings {
  return {
    ...identity,
    ...(setup.think === undefined ? {} : { think: setup.think }),
    options: {
      temperature: overrides.temperature ?? setup.temperature,
      seed: overrides.seed ?? setup.seed,
      num_predict: setup.numPredict,
      num_ctx: setup.numCtx,
    },
  };
}

/** Poniżej tej liczby parametrów sędzia jest „mały”. */
export const SMALL_JUDGE_PARAMETERS = 10e9;

/**
 * Ostrzeżenia przed oceną. Sędzia z tej samej rodziny co oceniany model może faworyzować
 * znajomy styl (self-preference), a mały sędzia słabiej trzyma się rubryki i łatwiej ulega biasom.
 */
export function judgeWarnings(
  judge: ModelIdentity,
  evaluated: readonly ModelIdentity[],
  thinking: { supported: boolean; think?: ThinkValue; numPredict: number },
): string[] {
  const warnings: string[] = [];
  const size = parseParameterSize(judge.parameterSize);
  if (size !== undefined && size < SMALL_JUDGE_PARAMETERS) {
    warnings.push(
      `Sędzia ma ${formatNumber(size / 1e9, 1)} mld parametrów (mniej niż 10 mld). Małe modele słabiej trzymają się rubryki i łatwiej ulegają biasom pozycji i długości.`,
    );
  }
  if (evaluated.some((m) => m.model === judge.model)) {
    warnings.push(`Sędzia ocenia także własne odpowiedzi (${judge.model}).`);
  }
  const sameFamily = evaluated.filter((m) => m.family === judge.family && m.model !== judge.model);
  if (sameFamily.length > 0) {
    warnings.push(
      `Sędzia jest z tej samej rodziny (${judge.family}) co ${sameFamily.map((m) => m.model).join(', ')}. Modele z jednej rodziny piszą podobnie i mogą ten styl faworyzować.`,
    );
  }
  if (thinking.supported && thinking.think !== false && thinking.numPredict < 2048) {
    warnings.push(
      `Sędzia może myśleć (thinking), a myślenie zużywa limit num_predict (${thinking.numPredict}). Może nie starczyć tokenów na JSON — wyłącz think albo zwiększ limit.`,
    );
  }
  return warnings;
}

/** Polski tekst to ok. 3 znaki na token (angielski ~4) — szacujemy ostrożnie, bez tokenizera. */
const CHARS_PER_TOKEN = 3;

/**
 * Zmierzone w Ollamie 0.40.24: prompt dłuższy niż num_ctx jest obcinany bez błędu do ok. połowy
 * kontekstu, a wiadomość systemowa z początku przepada. Dla sędziego to utrata rubryki.
 */
export function contextWarning(
  promptChars: number,
  numPredict: number,
  numCtx: number,
): string | undefined {
  const estimated = Math.ceil(promptChars / CHARS_PER_TOKEN);
  if (estimated + numPredict <= numCtx) return undefined;
  return `Najdłuższy prompt sędziego to ok. ${formatInteger(estimated)} tokenów (szacunek: znaki / 3), a razem z limitem odpowiedzi (${numPredict}) to więcej niż num_ctx (${numCtx}). Za długi prompt Ollama obcina bez błędu — zostaje ok. połowa kontekstu, a rubryka z początku przepada. Zwiększ num_ctx.`;
}

export function createEvaluation(params: {
  id: string;
  createdAt: string;
  run: Run;
  judge: JudgeSettings;
  families: Record<string, string>;
  criteria: readonly Criterion[];
  mode: JudgeMode;
  orderSeed: number;
  reversed?: boolean;
  purpose?: JudgeEvaluation['purpose'];
  experimentId?: string;
  variant?: string;
}): JudgeEvaluation {
  const reversed = params.reversed ?? false;
  return {
    id: params.id,
    runId: params.run.id,
    createdAt: params.createdAt,
    purpose: params.purpose ?? 'main',
    ...(params.experimentId === undefined ? {} : { experimentId: params.experimentId }),
    ...(params.variant === undefined ? {} : { variant: params.variant }),
    judge: params.judge,
    families: params.families,
    criteria: params.criteria.map((c) => ({ ...c })),
    mode: params.mode,
    orderSeed: params.orderSeed,
    reversed,
    planned: planJudging(params.run, params.mode, params.orderSeed, reversed).units.length,
    verdicts: [],
  };
}

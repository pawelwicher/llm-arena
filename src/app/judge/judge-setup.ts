import { isRecord } from '../core/guards';
import { estimateTokens, parseParameterSize } from '../core/model-facts';
import { ThinkValue } from '../core/ollama-api';
import { formatInteger, formatNumber } from '../shared/format';
import { JudgeModelSettings } from './judge-prompt';
import { Criterion, criterionKey, DEFAULT_CRITERIA } from './rubric';

/** Ustawienia widoku Sędzia zapamiętane między wizytami (localStorage). Wyniki nie są zapisywane. */
export interface JudgeSetup {
  /** Dwa modele, które odpowiadają na pytanie. */
  answerModels: [string, string];
  model: string;
  /** Brak = domyślny tryb modelu (qwen3 domyślnie myśli). */
  think?: ThinkValue;
  temperature: number;
  seed: number;
  /** Limit tokenów odpowiedzi sędziego. Bez niego zapętlone pole tekstowe generuje się w nieskończoność. */
  numPredict: number;
  /** Prompt sędziego zawiera obie odpowiedzi — domyślne 4096 tokenów potrafi nie wystarczyć. */
  numCtx: number;
  criteria: Criterion[];
}

const STORAGE_KEY = 'werdykt.judge.setup';

export function defaultJudgeSetup(): JudgeSetup {
  return {
    answerModels: ['', ''],
    model: '',
    temperature: 0,
    seed: 42,
    numPredict: 1024,
    numCtx: 8192,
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
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const answerModels = Array.isArray(value['answerModels']) ? value['answerModels'] : [];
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
    answerModels: [text(answerModels[0]), text(answerModels[1])],
    model: text(value['model']),
    ...(typeof think === 'boolean' || typeof think === 'string' ? { think } : {}),
    temperature: number('temperature', defaults.temperature),
    seed: number('seed', defaults.seed),
    numPredict: number('numPredict', defaults.numPredict),
    numCtx: number('numCtx', defaults.numCtx),
    criteria: criteria.length > 0 ? criteria : defaults.criteria,
  };
}

export function judgeModelSettings(setup: JudgeSetup): JudgeModelSettings {
  return {
    model: setup.model,
    ...(setup.think === undefined ? {} : { think: setup.think }),
    options: {
      temperature: setup.temperature,
      seed: setup.seed,
      num_predict: setup.numPredict,
      num_ctx: setup.numCtx,
    },
  };
}

/** Model z /api/tags w postaci potrzebnej do ostrzeżeń. */
export interface ModelIdentity {
  model: string;
  family: string;
  parameterSize: string;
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
    warnings.push(`Sędzia ocenia także własną odpowiedź (${judge.model}).`);
  }
  const sameFamily = evaluated.filter((m) => m.family === judge.family && m.model !== judge.model);
  if (sameFamily.length > 0) {
    const models = [...new Set(sameFamily.map((m) => m.model))].join(', ');
    warnings.push(
      `Sędzia jest z tej samej rodziny (${judge.family}) co ${models}. Modele z jednej rodziny piszą podobnie i mogą ten styl faworyzować.`,
    );
  }
  if (thinking.supported && thinking.think !== false && thinking.numPredict < 2048) {
    warnings.push(
      `Sędzia może myśleć (thinking), a myślenie zużywa limit num_predict (${thinking.numPredict}). Może nie starczyć tokenów na JSON — wyłącz think albo zwiększ limit.`,
    );
  }
  return warnings;
}

/**
 * Zmierzone w Ollamie 0.40.24: prompt dłuższy niż num_ctx część modeli (llama3.2, qwen3) obcina
 * bez błędu do ok. połowy kontekstu — wiadomość systemowa z początku przepada, a dla sędziego
 * to utrata rubryki. Inne (gemma3) odrzucają żądanie błędem HTTP 400.
 */
export function contextWarning(
  promptChars: number,
  numPredict: number,
  numCtx: number,
): string | undefined {
  const estimated = estimateTokens(promptChars);
  if (estimated + numPredict <= numCtx) return undefined;
  return `Prompt sędziego to ok. ${formatInteger(estimated)} tokenów (szacunek: znaki / 2,5), a razem z limitem odpowiedzi (${numPredict}) to więcej niż num_ctx (${numCtx}). Za długi prompt Ollama obcina bez błędu (zostaje ok. połowa kontekstu, a rubryka z początku przepada) albo — przy części modeli — odrzuca błędem HTTP 400. Zwiększ num_ctx.`;
}

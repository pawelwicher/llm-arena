import { OPTION_KEYS, parseColumn } from './column-config';
import {
  Criterion,
  EXPERIMENT_KINDS,
  Generation,
  HumanRating,
  JudgeAttempt,
  JudgeEvaluation,
  JudgeSettings,
  JudgeVerdict,
  LabExperiment,
  Run,
  RunMode,
  Suite,
  SuitePrompt,
  VerdictResult,
  VerdictStatus,
} from './domain';
import { GENERATION_STATUSES } from './generation';
import { isRecord } from './guards';
import { ChatChunk, ChatMessage, ChatOptions, ChatRequest, ThinkValue } from './ollama-api';

/** Wersja 2 dodała oceny sędziego, moje oceny i eksperymenty; plik w wersji 1 wczytuje się dalej. */
export const EXPORT_VERSION = 2;

/** Jeden format pliku dla zestawów i przebiegów — import przyjmuje każdy plik eksportu. */
export interface ExportFile {
  app: 'werdykt';
  version: number;
  exportedAt: string;
  suites: Suite[];
  runs: Run[];
  /** Oceny, moje oceny i eksperymenty jadą razem ze swoim przebiegiem. */
  evaluations: JudgeEvaluation[];
  ratings: HumanRating[];
  experiments: LabExperiment[];
}

/** Ocena sędziego, moje oceny i eksperymenty przebiegów — dołączane do eksportu przebiegu. */
export interface RunData {
  evaluations: JudgeEvaluation[];
  ratings: HumanRating[];
  experiments: LabExperiment[];
}

export interface ImportCount {
  added: number;
  replaced: number;
}

export interface ImportReport {
  suites: ImportCount;
  runs: ImportCount;
  evaluations: ImportCount;
  ratings: ImportCount;
  experiments: ImportCount;
}

export type ParseResult = { ok: true; data: ExportFile } | { ok: false; error: string };

export function buildExport(
  content: { suites?: Suite[]; runs?: Run[] } & Partial<RunData>,
  exportedAt: string,
): ExportFile {
  return {
    app: 'werdykt',
    version: EXPORT_VERSION,
    exportedAt,
    suites: content.suites ?? [],
    runs: content.runs ?? [],
    evaluations: content.evaluations ?? [],
    ratings: content.ratings ?? [],
    experiments: content.experiments ?? [],
  };
}

export function exportFileName(
  kind: 'zestaw' | 'zestawy' | 'przebieg' | 'przebiegi',
  date: string,
) {
  return `werdykt-${kind}-${date.slice(0, 10)}.json`;
}

/** Zestawy i przebiegi zawsze; oceny tylko wtedy, gdy były w pliku. */
export function describeImport(report: ImportReport): string {
  const part = (label: string, count: ImportCount) =>
    `${label}: dodano ${count.added}, zastąpiono ${count.replaced}`;
  const optionalParts = (
    [
      ['Oceny sędziego', report.evaluations],
      ['Moje oceny', report.ratings],
      ['Eksperymenty', report.experiments],
    ] as const
  )
    .filter(([, count]) => count.added + count.replaced > 0)
    .map(([label, count]) => part(label, count));
  return `${[part('Zestawy', report.suites), part('Przebiegi', report.runs), ...optionalParts].join(' · ')}.`;
}

export function parseExport(value: unknown): ParseResult {
  try {
    const file = asRecord(value, 'plik');
    if (file['app'] !== 'werdykt') {
      return { ok: false, error: 'To nie jest plik eksportu Werdyktu (brak "app": "werdykt").' };
    }
    const version = asNumber(file['version'], 'version');
    if (version > EXPORT_VERSION) {
      return { ok: false, error: `Plik ma nowszą wersję formatu (${version}) niż aplikacja.` };
    }
    const runs = asArray(file['runs'] ?? [], 'runs').map((r, i) => parseRun(r, `runs[${i}]`));
    const evaluations = asArray(file['evaluations'] ?? [], 'evaluations').map((e, i) =>
      parseEvaluation(e, `evaluations[${i}]`, runs),
    );
    return {
      ok: true,
      data: {
        app: 'werdykt',
        version,
        exportedAt: asString(file['exportedAt'], 'exportedAt'),
        suites: asArray(file['suites'] ?? [], 'suites').map((s, i) =>
          parseSuite(s, `suites[${i}]`),
        ),
        runs,
        evaluations,
        ratings: asArray(file['ratings'] ?? [], 'ratings').map((r, i) =>
          parseRating(r, `ratings[${i}]`, runs),
        ),
        experiments: asArray(file['experiments'] ?? [], 'experiments').map((x, i) =>
          parseExperiment(x, `experiments[${i}]`, runs, evaluations),
        ),
      },
    };
  } catch (error) {
    if (error instanceof InvalidField) return { ok: false, error: error.message };
    throw error;
  }
}

class InvalidField extends Error {}

function fail(path: string, expected: string): never {
  throw new InvalidField(`${path}: oczekiwano ${expected}.`);
}

function asRecord(value: unknown, path: string): Record<string, unknown> {
  return isRecord(value) ? value : fail(path, 'obiektu');
}

function asArray(value: unknown, path: string): unknown[] {
  return Array.isArray(value) ? value : fail(path, 'tablicy');
}

function asString(value: unknown, path: string): string {
  return typeof value === 'string' ? value : fail(path, 'tekstu');
}

function asNumber(value: unknown, path: string): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fail(path, 'liczby');
}

function optional<T>(
  value: unknown,
  path: string,
  read: (value: unknown, path: string) => T,
): T | undefined {
  return value === undefined ? undefined : read(value, path);
}

function asOneOf<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  return allowed.find((option) => option === value) ?? fail(path, allowed.join(' | '));
}

function asBoolean(value: unknown, path: string): boolean {
  return typeof value === 'boolean' ? value : fail(path, 'true albo false');
}

function asStringArray(value: unknown, path: string): string[] {
  return asArray(value, path).map((item, i) => asString(item, `${path}[${i}]`));
}

function asStringRecord(value: unknown, path: string): Record<string, string> {
  const record = asRecord(value, path);
  return Object.fromEntries(
    Object.entries(record).map(([key, item]) => [key, asString(item, `${path}.${key}`)]),
  );
}

function asNumberRecord(value: unknown, path: string): Record<string, number> {
  const record = asRecord(value, path);
  return Object.fromEntries(
    Object.entries(record).map(([key, item]) => [key, asNumber(item, `${path}.${key}`)]),
  );
}

function asThink(value: unknown, path: string): ThinkValue {
  return typeof value === 'boolean' || typeof value === 'string'
    ? value
    : fail(path, 'true, false albo poziomu');
}

function parseSuite(value: unknown, path: string): Suite {
  const suite = asRecord(value, path);
  return {
    id: asString(suite['id'], `${path}.id`),
    name: asString(suite['name'], `${path}.name`),
    prompts: asArray(suite['prompts'], `${path}.prompts`).map((p, i) =>
      parsePrompt(p, `${path}.prompts[${i}]`),
    ),
    createdAt: asString(suite['createdAt'], `${path}.createdAt`),
    updatedAt: asString(suite['updatedAt'], `${path}.updatedAt`),
  };
}

/** Pola opcjonalne mogą nie istnieć — łatwiej wtedy napisać zestaw w JSON-ie ręcznie. */
function parsePrompt(value: unknown, path: string): SuitePrompt {
  const prompt = asRecord(value, path);
  const text = (key: string) => optional(prompt[key], `${path}.${key}`, asString) ?? '';
  return {
    id: asString(prompt['id'], `${path}.id`),
    text: asString(prompt['text'], `${path}.text`),
    system: text('system'),
    category: text('category'),
    reference: text('reference'),
    criteria: text('criteria'),
  };
}

const RUN_MODES: readonly RunMode[] = ['sequential', 'parallel'];
const RUN_SOURCES: readonly Run['source'][] = ['suite', 'arena'];

function parseRun(value: unknown, path: string): Run {
  const run = asRecord(value, path);
  const configs = asArray(run['configs'], `${path}.configs`).map(
    (c, i) => parseColumn(c) ?? fail(`${path}.configs[${i}]`, 'konfiguracji kolumny'),
  );
  const prompts = asArray(run['prompts'], `${path}.prompts`).map((p, i) =>
    parsePrompt(p, `${path}.prompts[${i}]`),
  );
  const generations = asArray(run['generations'], `${path}.generations`).map((g, i) => {
    const generationPath = `${path}.generations[${i}]`;
    const generation = parseGeneration(g, generationPath);
    if (!prompts.some((p) => p.id === generation.promptId)) {
      fail(`${generationPath}.promptId`, 'id promptu z tego przebiegu');
    }
    if (!configs.some((c) => c.id === generation.configId)) {
      fail(`${generationPath}.configId`, 'id konfiguracji z tego przebiegu');
    }
    return generation;
  });
  return {
    id: asString(run['id'], `${path}.id`),
    createdAt: asString(run['createdAt'], `${path}.createdAt`),
    name: asString(run['name'], `${path}.name`),
    source: asOneOf(run['source'], RUN_SOURCES, `${path}.source`),
    suiteId: optional(run['suiteId'], `${path}.suiteId`, asString),
    mode: asOneOf(run['mode'], RUN_MODES, `${path}.mode`),
    configs,
    prompts,
    generations,
  };
}

function parseGeneration(value: unknown, path: string): Generation {
  const generation = asRecord(value, path);
  const time = (key: string) => optional(generation[key], `${path}.${key}`, asNumber);
  return {
    promptId: asString(generation['promptId'], `${path}.promptId`),
    configId: asString(generation['configId'], `${path}.configId`),
    request: parseRequest(generation['request'], `${path}.request`),
    status: asOneOf(generation['status'], GENERATION_STATUSES, `${path}.status`),
    content: asString(generation['content'], `${path}.content`),
    thinking: asString(generation['thinking'], `${path}.thinking`),
    error: optional(generation['error'], `${path}.error`, asString),
    final: optional(generation['final'], `${path}.final`, parseFinalChunk),
    lineCount: asNumber(generation['lineCount'], `${path}.lineCount`),
    ttftMs: time('ttftMs'),
    firstContentMs: time('firstContentMs'),
    wallMs: time('wallMs'),
  };
}

const ROLES: readonly ChatMessage['role'][] = ['system', 'user', 'assistant', 'tool'];

function parseRequest(value: unknown, path: string): ChatRequest {
  const request = asRecord(value, path);
  const messages = asArray(request['messages'], `${path}.messages`).map((m, i) => {
    const message = asRecord(m, `${path}.messages[${i}]`);
    return {
      role: asOneOf(message['role'], ROLES, `${path}.messages[${i}].role`),
      content: asString(message['content'], `${path}.messages[${i}].content`),
    };
  });
  const options = optional(request['options'], `${path}.options`, parseOptions);
  const format = optional(request['format'], `${path}.format`, asFormat);
  return {
    model: asString(request['model'], `${path}.model`),
    messages,
    ...(request['think'] === undefined
      ? {}
      : { think: asThink(request['think'], `${path}.think`) }),
    ...(format === undefined ? {} : { format }),
    ...(options ? { options } : {}),
  };
}

function parseOptions(value: unknown, path: string): ChatOptions {
  const options = asRecord(value, path);
  const parsed: ChatOptions = {};
  for (const key of OPTION_KEYS) {
    const option = optional(options[key], `${path}.${key}`, asNumber);
    if (option !== undefined) parsed[key] = option;
  }
  return parsed;
}

/** "json" albo JSON Schema sędziego — schematu nie sprawdzamy głębiej, to dane do podglądu. */
function asFormat(value: unknown, path: string): 'json' | Record<string, unknown> {
  return value === 'json' ? value : asRecord(value, path);
}

const CHUNK_NUMBERS = [
  'total_duration',
  'load_duration',
  'prompt_eval_count',
  'prompt_eval_cached_count',
  'prompt_eval_duration',
  'eval_count',
  'eval_duration',
] as const;

function parseFinalChunk(value: unknown, path: string): ChatChunk {
  const chunk = asRecord(value, path);
  const message = asRecord(chunk['message'], `${path}.message`);
  if (chunk['done'] !== true) fail(`${path}.done`, 'true');
  const parsed: ChatChunk = {
    model: asString(chunk['model'], `${path}.model`),
    created_at: asString(chunk['created_at'], `${path}.created_at`),
    message: {
      role: 'assistant',
      content: asString(message['content'], `${path}.message.content`),
    },
    done: true,
    done_reason: optional(chunk['done_reason'], `${path}.done_reason`, asString),
  };
  for (const key of CHUNK_NUMBERS) {
    const number = optional(chunk[key], `${path}.${key}`, asNumber);
    if (number !== undefined) parsed[key] = number;
  }
  return parsed;
}

function findRun(runs: readonly Run[], runId: string, path: string): Run {
  return runs.find((r) => r.id === runId) ?? fail(`${path}.runId`, 'id przebiegu z tego pliku');
}

const PURPOSES: readonly JudgeEvaluation['purpose'][] = ['main', 'lab'];
const JUDGE_MODES: readonly JudgeEvaluation['mode'][] = ['listwise', 'pairwise'];

function parseEvaluation(value: unknown, path: string, runs: readonly Run[]): JudgeEvaluation {
  const evaluation = asRecord(value, path);
  const run = findRun(runs, asString(evaluation['runId'], `${path}.runId`), path);
  return {
    id: asString(evaluation['id'], `${path}.id`),
    runId: run.id,
    createdAt: asString(evaluation['createdAt'], `${path}.createdAt`),
    purpose: asOneOf(evaluation['purpose'], PURPOSES, `${path}.purpose`),
    experimentId: optional(evaluation['experimentId'], `${path}.experimentId`, asString),
    variant: optional(evaluation['variant'], `${path}.variant`, asString),
    judge: parseJudgeSettings(evaluation['judge'], `${path}.judge`),
    families: asStringRecord(evaluation['families'], `${path}.families`),
    criteria: asArray(evaluation['criteria'], `${path}.criteria`).map((c, i) =>
      parseCriterion(c, `${path}.criteria[${i}]`),
    ),
    mode: asOneOf(evaluation['mode'], JUDGE_MODES, `${path}.mode`),
    orderSeed: asNumber(evaluation['orderSeed'], `${path}.orderSeed`),
    reversed: asBoolean(evaluation['reversed'], `${path}.reversed`),
    planned: asNumber(evaluation['planned'], `${path}.planned`),
    verdicts: asArray(evaluation['verdicts'], `${path}.verdicts`).map((v, i) =>
      parseVerdict(v, `${path}.verdicts[${i}]`, run),
    ),
  };
}

function parseJudgeSettings(value: unknown, path: string): JudgeSettings {
  const judge = asRecord(value, path);
  return {
    model: asString(judge['model'], `${path}.model`),
    family: asString(judge['family'], `${path}.family`),
    parameterSize: asString(judge['parameterSize'], `${path}.parameterSize`),
    ...(judge['think'] === undefined ? {} : { think: asThink(judge['think'], `${path}.think`) }),
    options: parseOptions(judge['options'], `${path}.options`),
  };
}

function parseCriterion(value: unknown, path: string): Criterion {
  const criterion = asRecord(value, path);
  return {
    id: asString(criterion['id'], `${path}.id`),
    name: asString(criterion['name'], `${path}.name`),
    description: asString(criterion['description'], `${path}.description`),
    weight: asNumber(criterion['weight'], `${path}.weight`),
  };
}

const VERDICT_STATUSES: readonly VerdictStatus[] = ['ok', 'failed', 'stopped'];

function parseVerdict(value: unknown, path: string, run: Run): JudgeVerdict {
  const verdict = asRecord(value, path);
  const promptId = asString(verdict['promptId'], `${path}.promptId`);
  if (!run.prompts.some((p) => p.id === promptId)) {
    fail(`${path}.promptId`, 'id promptu z ocenianego przebiegu');
  }
  const configIds = asStringArray(verdict['configIds'], `${path}.configIds`);
  configIds.forEach((id, i) => {
    if (!run.configs.some((c) => c.id === id)) {
      fail(`${path}.configIds[${i}]`, 'id konfiguracji z ocenianego przebiegu');
    }
  });
  return {
    promptId,
    configIds,
    labels: asStringRecord(verdict['labels'], `${path}.labels`),
    request: parseRequest(verdict['request'], `${path}.request`),
    attempts: asArray(verdict['attempts'], `${path}.attempts`).map((a, i) =>
      parseAttempt(a, `${path}.attempts[${i}]`),
    ),
    status: asOneOf(verdict['status'], VERDICT_STATUSES, `${path}.status`),
    result: optional(verdict['result'], `${path}.result`, parseVerdictResult),
    error: optional(verdict['error'], `${path}.error`, asString),
  };
}

function parseAttempt(value: unknown, path: string): JudgeAttempt {
  const attempt = asRecord(value, path);
  return {
    content: asString(attempt['content'], `${path}.content`),
    thinking: asString(attempt['thinking'], `${path}.thinking`),
    final: optional(attempt['final'], `${path}.final`, parseFinalChunk),
    error: optional(attempt['error'], `${path}.error`, asString),
  };
}

function parseVerdictResult(value: unknown, path: string): VerdictResult {
  const result = asRecord(value, path);
  const scores = asRecord(result['scores'], `${path}.scores`);
  return {
    comments: asStringRecord(result['comments'], `${path}.comments`),
    scores: Object.fromEntries(
      Object.entries(scores).map(([id, s]) => [id, asNumberRecord(s, `${path}.scores.${id}`)]),
    ),
    comparison: asString(result['comparison'], `${path}.comparison`),
    winner: asString(result['winner'], `${path}.winner`),
  };
}

function parseRating(value: unknown, path: string, runs: readonly Run[]): HumanRating {
  const rating = asRecord(value, path);
  const run = findRun(runs, asString(rating['runId'], `${path}.runId`), path);
  const promptId = asString(rating['promptId'], `${path}.promptId`);
  if (!run.prompts.some((p) => p.id === promptId)) {
    fail(`${path}.promptId`, 'id promptu z ocenianego przebiegu');
  }
  return {
    id: asString(rating['id'], `${path}.id`),
    runId: run.id,
    promptId,
    labels: asStringRecord(rating['labels'], `${path}.labels`),
    scores: asNumberRecord(rating['scores'], `${path}.scores`),
    ratedAt: asString(rating['ratedAt'], `${path}.ratedAt`),
  };
}

function parseExperiment(
  value: unknown,
  path: string,
  runs: readonly Run[],
  evaluations: readonly JudgeEvaluation[],
): LabExperiment {
  const experiment = asRecord(value, path);
  const run = findRun(runs, asString(experiment['runId'], `${path}.runId`), path);
  const evaluationIds = asStringArray(experiment['evaluationIds'], `${path}.evaluationIds`);
  evaluationIds.forEach((id, i) => {
    if (!evaluations.some((e) => e.id === id)) {
      fail(`${path}.evaluationIds[${i}]`, 'id oceny sędziego z tego pliku');
    }
  });
  return {
    id: asString(experiment['id'], `${path}.id`),
    kind: asOneOf(experiment['kind'], EXPERIMENT_KINDS, `${path}.kind`),
    runId: run.id,
    createdAt: asString(experiment['createdAt'], `${path}.createdAt`),
    evaluationIds,
  };
}

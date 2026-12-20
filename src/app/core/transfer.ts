import { OPTION_KEYS, parseColumn } from './column-config';
import { Generation, Run, RunMode, Suite, SuitePrompt } from './domain';
import { GENERATION_STATUSES } from './generation';
import { isRecord } from './guards';
import { ChatChunk, ChatMessage, ChatOptions, ChatRequest, ThinkValue } from './ollama-api';

export const EXPORT_VERSION = 1;

/** Jeden format pliku dla zestawów i przebiegów — import przyjmuje każdy plik eksportu. */
export interface ExportFile {
  app: 'werdykt';
  version: number;
  exportedAt: string;
  suites: Suite[];
  runs: Run[];
}

export interface ImportCount {
  added: number;
  replaced: number;
}

export interface ImportReport {
  suites: ImportCount;
  runs: ImportCount;
}

export type ParseResult = { ok: true; data: ExportFile } | { ok: false; error: string };

export function buildExport(
  content: { suites?: Suite[]; runs?: Run[] },
  exportedAt: string,
): ExportFile {
  return {
    app: 'werdykt',
    version: EXPORT_VERSION,
    exportedAt,
    suites: content.suites ?? [],
    runs: content.runs ?? [],
  };
}

export function exportFileName(
  kind: 'zestaw' | 'zestawy' | 'przebieg' | 'przebiegi',
  date: string,
) {
  return `werdykt-${kind}-${date.slice(0, 10)}.json`;
}

export function describeImport(report: ImportReport): string {
  const part = (label: string, count: ImportCount) =>
    `${label}: dodano ${count.added}, zastąpiono ${count.replaced}`;
  return `${part('Zestawy', report.suites)} · ${part('Przebiegi', report.runs)}.`;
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
    return {
      ok: true,
      data: {
        app: 'werdykt',
        version,
        exportedAt: asString(file['exportedAt'], 'exportedAt'),
        suites: asArray(file['suites'] ?? [], 'suites').map((s, i) =>
          parseSuite(s, `suites[${i}]`),
        ),
        runs: asArray(file['runs'] ?? [], 'runs').map((r, i) => parseRun(r, `runs[${i}]`)),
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
  const options = optional(request['options'], `${path}.options`, asRecord);
  const parsedOptions: ChatOptions = {};
  for (const key of OPTION_KEYS) {
    const option = optional(options?.[key], `${path}.options.${key}`, asNumber);
    if (option !== undefined) parsedOptions[key] = option;
  }
  return {
    model: asString(request['model'], `${path}.model`),
    messages,
    ...(request['think'] === undefined
      ? {}
      : { think: asThink(request['think'], `${path}.think`) }),
    ...(options ? { options: parsedOptions } : {}),
  };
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

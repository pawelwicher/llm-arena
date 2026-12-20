import { Page } from '@playwright/test';

// Atrapa Ollamy dla testów e2e: page.route przechwytuje /api/* w przeglądarce, zanim żądanie dotrze
// do proxy dev servera. Kształt odpowiedzi skopiowany z prawdziwego serwera 0.40.24 (czasy w ns).

interface MockModel {
  name: string;
  family: string;
  parameterSize: string;
  thinking: boolean;
}

export const MODELS: MockModel[] = [
  { name: 'qwen3:8b', family: 'qwen3', parameterSize: '8.2B', thinking: true },
  { name: 'gemma3:4b', family: 'gemma3', parameterSize: '4.3B', thinking: false },
  { name: 'llama3.2:3b', family: 'llama', parameterSize: '3.2B', thinking: false },
];

/** Treść odpowiedzi modelu — po niej atrapa sędziego rozpoznaje, czyja to odpowiedź. */
export function answerOf(model: string): string {
  return `Odpowiedź modelu ${model}: 2 + 2 = 4.`;
}

/**
 * Jak prawdziwa Ollama: przy temperature 0 tekst nie zależy od seed, przy temperature > 0
 * ten sam seed daje ten sam tekst, a inny seed — inny.
 */
function sampledAnswer(body: ChatBody): string {
  const temperature = body.options?.['temperature'] ?? 0;
  const seed = body.options?.['seed'];
  return temperature > 0 && seed !== undefined
    ? `${answerOf(body.model)} Losowanie z ziarnem ${seed}.`
    : answerOf(body.model);
}

/** Atrapa sędziego daje gemmie 9, pozostałym 5 — niezależnie od kolejności A/B. */
export const JUDGE_SCORES = { gemma: 9, other: 5 };

export interface ChatBody {
  model: string;
  messages: { role: string; content: string }[];
  think?: boolean | string;
  format?: unknown;
  options?: Record<string, number>;
  keep_alive?: number | string;
}

export interface OllamaMock {
  /** Wszystkie żądania POST /api/chat w kolejności — test może sprawdzić, co wysłała aplikacja. */
  chats: ChatBody[];
}

export interface MockOptions {
  /** Pierwsza odpowiedź sędziego to ucięty JSON — aplikacja powinna ponowić z opisem błędu. */
  brokenFirstVerdict?: boolean;
}

export async function mockOllama(page: Page, options: MockOptions = {}): Promise<OllamaMock> {
  const mock: OllamaMock = { chats: [] };
  let verdicts = 0;

  await page.route('**/api/tags', (route) => route.fulfill({ json: { models: MODELS.map(tag) } }));
  await page.route('**/api/show', (route) => {
    const body: unknown = route.request().postDataJSON();
    const name = isNamed(body) ? body.model : '';
    const model = MODELS.find((m) => m.name === name);
    return model
      ? route.fulfill({ json: show(model) })
      : route.fulfill({ status: 404, json: { error: `model '${name}' not found` } });
  });
  await page.route('**/api/ps', (route) => route.fulfill({ json: { models: [] } }));
  await page.route('**/api/chat', (route) => {
    const body = route.request().postDataJSON() as ChatBody;
    mock.chats.push(body);
    let lines: object[];
    if (body.messages.length === 0) {
      lines = [{ ...chunk(body.model, ''), done: true, done_reason: 'unload' }];
    } else if (body.format) {
      verdicts++;
      const broken = options.brokenFirstVerdict && verdicts === 1;
      lines = stream(body.model, broken ? '{"odpowiedzi": {"A": {"komentarz": "' : verdict(body));
    } else {
      lines = stream(body.model, sampledAnswer(body), body.think === true);
    }
    return route.fulfill({
      contentType: 'application/x-ndjson',
      body: lines.map((line) => JSON.stringify(line)).join('\n') + '\n',
    });
  });
  return mock;
}

function isNamed(value: unknown): value is { model: string } {
  return typeof value === 'object' && value !== null && 'model' in value;
}

function details(model: MockModel) {
  return {
    format: 'gguf',
    family: model.family,
    families: [model.family],
    parameter_size: model.parameterSize,
    quantization_level: 'Q4_K_M',
  };
}

function tag(model: MockModel) {
  return {
    name: model.name,
    model: model.name,
    modified_at: '2026-12-01T10:00:00Z',
    size: 5_000_000_000,
    digest: `digest-${model.name}`,
    details: details(model),
    capabilities: ['completion', ...(model.thinking ? ['thinking'] : [])],
  };
}

function show(model: MockModel) {
  return {
    parameters: 'temperature 0.6\ntop_k 20',
    template: '{{ .Prompt }}',
    details: details(model),
    model_info: {
      'general.architecture': model.family,
      [`${model.family}.context_length`]: 40960,
    },
    capabilities: ['completion', ...(model.thinking ? ['thinking'] : [])],
    thinking: model.thinking
      ? { values: [true, false], default: true }
      : { values: [false], default: false },
  };
}

function chunk(model: string, content: string, thinking?: string) {
  return {
    model,
    created_at: '2026-12-20T10:00:00Z',
    message: { role: 'assistant', content, ...(thinking ? { thinking } : {}) },
    done: false,
  };
}

/** Tekst w trzech kawałkach + ostatnia linia z metrykami, jak w prawdziwym strumieniu. */
function stream(model: string, text: string, thinking = false): object[] {
  const third = Math.ceil(text.length / 3);
  const parts = [text.slice(0, third), text.slice(third, 2 * third), text.slice(2 * third)];
  return [
    ...(thinking ? [chunk(model, '', 'Liczę: 2 + 2.')] : []),
    ...parts.map((part) => chunk(model, part)),
    {
      ...chunk(model, ''),
      done: true,
      done_reason: 'stop',
      total_duration: 600_000_000,
      load_duration: 20_000_000,
      prompt_eval_count: 30,
      prompt_eval_duration: 50_000_000,
      eval_count: 50,
      eval_duration: 500_000_000,
    },
  ];
}

/** Werdykt zgodny ze schematem z żądania: etykiety z enum zwycięzcy, kryteria z `required`. */
function verdict(body: ChatBody): string {
  const schema = body.format as {
    properties: {
      odpowiedzi: { properties: Record<string, { properties: { oceny: { required: string[] } } }> };
      zwyciezca: { enum: string[] };
    };
  };
  const labels = schema.properties.zwyciezca.enum.filter((label) => label !== 'remis');
  const criteria = schema.properties.odpowiedzi.properties[labels[0]].properties.oceny.required;
  const prompt = body.messages.find((m) => m.role === 'user')?.content ?? '';
  const scoreOf = (label: string) => {
    const answer = prompt.split(`[Początek odpowiedzi ${label}]`)[1]?.split('[Koniec')[0] ?? '';
    return answer.includes('gemma') ? JUDGE_SCORES.gemma : JUDGE_SCORES.other;
  };
  const best = labels.reduce((a, b) => (scoreOf(b) > scoreOf(a) ? b : a));
  return JSON.stringify({
    odpowiedzi: Object.fromEntries(
      labels.map((label) => [
        label,
        {
          komentarz: `Ocena odpowiedzi ${label}.`,
          oceny: Object.fromEntries(criteria.map((c) => [c, scoreOf(label)])),
        },
      ]),
    ),
    porownanie: 'Porównanie odpowiedzi.',
    zwyciezca: labels.every((l) => scoreOf(l) === scoreOf(best)) ? 'remis' : best,
  });
}

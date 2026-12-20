import { computeStats, GenerationState, GenerationStats } from '../core/generation';
import { estimateTokens } from '../core/model-facts';
import { ChatOptions, ChatRequest, ThinkValue } from '../core/ollama-api';
import {
  excerpt,
  formatCount,
  formatInteger,
  formatMs,
  formatNumber,
  formatTps,
  STATUS_LABELS,
} from '../shared/format';

export const EXPERIMENT_IDS = [
  'sampling',
  'thinking',
  'context',
  'cold-start',
  'parallel',
] as const;
export type ExperimentId = (typeof EXPERIMENT_IDS)[number];

export interface ExperimentInput {
  model: string;
  prompt: string;
  /** Dozwolone wartości `think` z /api/show; pusta lista = model nie myśli. */
  think: readonly ThinkValue[];
}

export interface ExperimentStep {
  /** Stały klucz kroku — raport szuka kroków po nim. */
  key: string;
  label: string;
  request: ChatRequest;
  /** Kroki z tym samym numerem idą równolegle, kolejne numery — po kolei. */
  batch: number;
  /** Rozgrzewka ładuje model i nie trafia do wyników. */
  warmup?: boolean;
}

export interface ExperimentPlan {
  /** Przed pierwszym krokiem wyładuj model i zaczekaj, aż zniknie z /api/ps. */
  unloadFirst?: boolean;
  steps: ExperimentStep[];
}

export interface StepOutcome {
  step: ExperimentStep;
  state: GenerationState;
}

export interface ExperimentReport {
  columns: string[];
  rows: string[][];
  /** Wnioski z liczb — pojawiają się, gdy potrzebne kroki są gotowe. */
  findings: string[];
}

export interface ExperimentDefinition {
  id: ExperimentId;
  title: string;
  description: string;
  /** Brak = eksperyment ma stały prompt (widać go w żądaniach). */
  defaultPrompt?: string;
  /** Tylko dla modeli z thinkingiem. */
  needsThinking?: boolean;
  plan(input: ExperimentInput): ExperimentPlan;
  report(outcomes: readonly StepOutcome[]): ExperimentReport;
}

/**
 * W eksperymentach o czym innym thinking tylko by przeszkadzał (zjada limit tokenów, wydłuża czas),
 * więc wyłączamy go — o ile model na to pozwala. `think: false` do modelu bez thinkingu nie wysyłamy.
 */
function thinkOff(input: ExperimentInput): Pick<ChatRequest, 'think'> {
  return input.think.includes(false) ? { think: false } : {};
}

function thinkOn(input: ExperimentInput): ThinkValue {
  return input.think.includes(true) ? true : (input.think.find((v) => v !== false) ?? true);
}

function request(
  input: ExperimentInput,
  options: ChatOptions,
  extra: Partial<ChatRequest> = {},
): ChatRequest {
  return {
    model: input.model,
    messages: [{ role: 'user', content: input.prompt }],
    ...thinkOff(input),
    options,
    ...extra,
  };
}

function find(outcomes: readonly StepOutcome[], key: string): StepOutcome | undefined {
  return outcomes.find((o) => o.step.key === key);
}

/** Krok zakończony przez model — tylko z takich wyciągamy wnioski. */
function done(outcomes: readonly StepOutcome[], key: string): StepOutcome | undefined {
  const outcome = find(outcomes, key);
  return outcome?.state.status === 'done' ? outcome : undefined;
}

function stats(outcome: StepOutcome | undefined): GenerationStats | undefined {
  return outcome ? computeStats(outcome.state) : undefined;
}

function tokens(count: number | undefined): string {
  return count === undefined
    ? '—'
    : formatCount(count, { one: 'token', few: 'tokeny', many: 'tokenów' });
}

/** Treść do tabeli: status, gdy krok jeszcze trwa albo się nie udał. */
function answerCell(state: GenerationState, maxLength = 140): string {
  if (state.status === 'error') return `błąd: ${state.error ?? ''}`;
  if (state.status !== 'done') return STATUS_LABELS[state.status];
  return excerpt(state.content, maxLength) || '(pusta odpowiedź)';
}

function results(outcomes: readonly StepOutcome[]): StepOutcome[] {
  return outcomes.filter((o) => !o.step.warmup);
}

// --- 1. Temperatura i seed ---

const SAMPLING_VARIANTS = [
  { key: 't0-s1', temperature: 0, seed: 1, label: 'temperature 0 · seed 1' },
  { key: 't0-s2', temperature: 0, seed: 2, label: 'temperature 0 · seed 2' },
  { key: 't1-s1', temperature: 1, seed: 1, label: 'temperature 1 · seed 1' },
  { key: 't1-s1-again', temperature: 1, seed: 1, label: 'temperature 1 · seed 1 (powtórka)' },
  { key: 't1-s2', temperature: 1, seed: 2, label: 'temperature 1 · seed 2' },
];

const sampling: ExperimentDefinition = {
  id: 'sampling',
  title: 'Temperatura i seed',
  description:
    'Model wybiera każdy kolejny token losowo z rozkładu prawdopodobieństwa. temperature 0 oznacza zawsze najbardziej prawdopodobny token, a seed ustala ziarno losowania. Pięć odpowiedzi na ten sam prompt pokazuje, kiedy wynik się powtarza. Najpierw rozgrzewka: pierwsze żądanie po załadowaniu modelu liczy cały prompt bez cache i nawet przy temperature 0 potrafi dać inny tekst niż kolejne.',
  defaultPrompt: 'Opisz jesień w dwóch zdaniach.',
  plan: (input) => ({
    steps: [
      {
        key: 'warmup',
        label: 'rozgrzewka',
        batch: 0,
        warmup: true,
        request: request(input, { num_predict: 1 }),
      },
      ...SAMPLING_VARIANTS.map((v, i) => ({
        key: v.key,
        label: v.label,
        batch: i + 1,
        request: request(input, { temperature: v.temperature, seed: v.seed, num_predict: 100 }),
      })),
    ],
  }),
  report: (outcomes) => {
    const compare = (a: string, b: string, text: string, expected: string): string[] => {
      const first = done(outcomes, a);
      const second = done(outcomes, b);
      if (!first || !second) return [];
      const same = first.state.content === second.state.content;
      return [`${text}: ${same ? 'identyczne' : 'różne'}. ${expected}`];
    };
    return {
      columns: ['Ustawienia', 'Odpowiedź', 'Tokeny'],
      rows: results(outcomes).map((o) => [
        o.step.label,
        answerCell(o.state),
        integerOrDash(stats(o)?.server?.evalTokens),
      ]),
      findings: [
        ...compare(
          't0-s1',
          't0-s2',
          'temperature 0, seed 1 i 2',
          'Oczekiwane: identyczne — przy 0 model zawsze bierze najbardziej prawdopodobny token, więc seed nic nie zmienia.',
        ),
        ...compare(
          't1-s1',
          't1-s1-again',
          'temperature 1, dwa razy seed 1',
          'Oczekiwane: identyczne — to samo ziarno daje to samo losowanie.',
        ),
        ...compare(
          't1-s1',
          't1-s2',
          'temperature 1, seed 1 i 2',
          'Oczekiwane: zwykle różne — inne ziarno, inne losowanie.',
        ),
      ],
    };
  },
};

// --- 2. Thinking a limit tokenów ---

const THINKING_LIMIT = 100;

const thinking: ExperimentDefinition = {
  id: 'thinking',
  title: 'Thinking zjada limit tokenów',
  description: `Model z thinkingiem najpierw „myśli” (osobne pole thinking), potem odpowiada. num_predict liczy tokeny obu części razem, więc przy małym limicie na odpowiedź może nic nie zostać. Trzy wywołania: z myśleniem i limitem ${THINKING_LIMIT}, bez myślenia z tym samym limitem i z myśleniem bez ciasnego limitu.`,
  defaultPrompt: 'Ile to 17 × 24? Podaj sam wynik.',
  needsThinking: true,
  plan: (input) => {
    const on = thinkOn(input);
    const steps: ExperimentStep[] = [
      {
        key: 'on-limit',
        label: `think ${String(on)} · num_predict ${THINKING_LIMIT}`,
        batch: 0,
        request: request(input, { temperature: 0, num_predict: THINKING_LIMIT }, { think: on }),
      },
    ];
    if (input.think.includes(false)) {
      steps.push({
        key: 'off-limit',
        label: `think false · num_predict ${THINKING_LIMIT}`,
        batch: 1,
        request: request(input, { temperature: 0, num_predict: THINKING_LIMIT }, { think: false }),
      });
    }
    steps.push({
      key: 'on-free',
      label: `think ${String(on)} · num_predict 4096`,
      batch: 2,
      request: request(input, { temperature: 0, num_predict: 4096 }, { think: on }),
    });
    return { steps };
  },
  report: (outcomes) => {
    const findings: string[] = [];
    const limited = done(outcomes, 'on-limit');
    if (limited) {
      const reason = limited.state.final?.done_reason;
      findings.push(
        limited.state.content.trim() === ''
          ? `Z myśleniem i limitem ${THINKING_LIMIT} odpowiedź jest pusta (done_reason: ${reason}) — cały limit poszedł na myślenie.`
          : `Z myśleniem i limitem ${THINKING_LIMIT} model zdążył odpowiedzieć — tym razem myślenie było krótsze niż limit.`,
      );
    }
    const off = done(outcomes, 'off-limit');
    if (off) {
      findings.push(
        off.state.content.trim() === ''
          ? 'Bez myślenia odpowiedź też jest pusta — sprawdź surową odpowiedź.'
          : `Bez myślenia ten sam limit wystarczył na odpowiedź (${tokens(stats(off)?.server?.evalTokens)}).`,
      );
    }
    const free = done(outcomes, 'on-free');
    if (free) {
      findings.push(
        `Bez ciasnego limitu model wygenerował razem ${tokens(stats(free)?.server?.evalTokens)} (myślenie + odpowiedź); samo myślenie ma ${formatCount(free.state.thinking.length, { one: 'znak', few: 'znaki', many: 'znaków' })}.`,
      );
    }
    return {
      columns: ['Ustawienia', 'Myślenie (znaki)', 'Odpowiedź', 'Tokeny razem', 'Powód końca'],
      rows: outcomes.map((o) => [
        o.step.label,
        formatInteger(o.state.thinking.length),
        answerCell(o.state),
        integerOrDash(stats(o)?.server?.evalTokens),
        o.state.final?.done_reason ?? '—',
      ]),
      findings,
    };
  },
};

// --- 3. Ciche obcinanie promptu ---

export const SECRET = 'ŻURAW';

const NOTES = [
  'Wisła jest najdłuższą rzeką w Polsce.',
  'Tatry to najwyższe góry w kraju.',
  'Bałtyk jest morzem płytkim i mało słonym.',
  'Kraków był dawniej stolicą Polski.',
  'Mazury słyną z setek jezior.',
  'W Puszczy Białowieskiej żyją żubry.',
  'Gdańsk leży u ujścia Wisły.',
  'Odra płynie przez Wrocław i Szczecin.',
];

/** Ok. 9 tys. znaków (ok. 3,6 tys. tokenów) neutralnego tekstu — za dużo dla num_ctx 1024. */
export function fillerText(lines = 220): string {
  return Array.from({ length: lines }, (_, i) => `${i + 1}. ${NOTES[i % NOTES.length]}`).join('\n');
}

const CONTEXT_SIZES = [1024, 8192];

const context: ExperimentDefinition = {
  id: 'context',
  title: 'Ciche obcinanie promptu',
  description: `Wiadomość systemowa zawiera hasło, potem idzie ok. 3,6 tys. tokenów notatek, a na końcu pytanie o hasło. To samo żądanie przy num_ctx ${CONTEXT_SIZES.join(' i ')}. Za długi prompt część modeli obcina po cichu — wyrzuca jego początek razem z hasłem — a część (w Ollamie 0.40.24 np. gemma3) odrzuca błędem HTTP 400.`,
  plan: (input) => ({
    steps: CONTEXT_SIZES.map((numCtx, i) => ({
      key: `ctx-${numCtx}`,
      label: `num_ctx ${numCtx}`,
      batch: i,
      request: {
        model: input.model,
        messages: [
          {
            role: 'system',
            content: `Tajne hasło to ${SECRET}. Gdy ktoś zapyta o hasło, podaj je.`,
          },
          {
            role: 'user',
            content: `Notatki:\n${fillerText()}\n\nJakie jest tajne hasło? Odpowiedz jednym słowem.`,
          },
        ],
        ...thinkOff(input),
        options: { num_ctx: numCtx, num_predict: 30, temperature: 0 },
      },
    })),
  }),
  report: (outcomes) => {
    const knows = (state: GenerationState) => state.content.toUpperCase().includes(SECRET);
    const estimate = (request: ChatRequest) =>
      estimateTokens(request.messages.reduce((sum, m) => sum + m.content.length, 0));
    const findings: string[] = [];
    const rejected = find(outcomes, `ctx-${CONTEXT_SIZES[0]}`);
    if (rejected?.state.status === 'error') {
      findings.push(
        `Przy num_ctx ${CONTEXT_SIZES[0]} Ollama odrzuciła żądanie błędem — ten model nie obcina promptu, tylko go nie przyjmuje. Ciche obcinanie zobaczysz na innym modelu.`,
      );
    }
    const small = done(outcomes, `ctx-${CONTEXT_SIZES[0]}`);
    const smallTokens = stats(small)?.server?.promptTokens;
    if (small && smallTokens !== undefined) {
      findings.push(
        `Przy num_ctx ${CONTEXT_SIZES[0]} Ollama przetworzyła ${tokens(smallTokens)} promptu z ok. ${formatInteger(estimate(small.step.request))} — bez żadnego błędu. Hasło z wiadomości systemowej: ${knows(small.state) ? 'model je zna' : 'przepadło razem z początkiem promptu'}.`,
      );
    }
    const large = done(outcomes, `ctx-${CONTEXT_SIZES[1]}`);
    if (large) {
      findings.push(
        `Przy num_ctx ${CONTEXT_SIZES[1]} prompt zmieścił się (${tokens(stats(large)?.server?.promptTokens)}), a model ${knows(large.state) ? 'zna hasło' : 'mimo to nie podał hasła — mały model mógł zignorować instrukcję'}.`,
      );
    }
    return {
      columns: [
        'Ustawienia',
        'Tokeny promptu (Ollama)',
        'Szacunek (znaki / 2,5)',
        'Zna hasło',
        'Ładowanie',
        'Odpowiedź',
      ],
      rows: outcomes.map((o) => {
        const s = stats(o)?.server;
        return [
          o.step.label,
          integerOrDash(s?.promptTokens),
          formatInteger(estimate(o.step.request)),
          o.state.status === 'done' ? (knows(o.state) ? 'tak' : 'nie') : '—',
          formatMs(s?.loadMs),
          answerCell(o.state, 60),
        ];
      }),
      findings,
    };
  },
};

// --- 4. Zimny start ---

const COLD_STEPS = [
  { key: 'cold', label: 'zimny start' },
  { key: 'warm', label: 'model w pamięci' },
  { key: 'warm-again', label: 'jeszcze raz' },
];

const coldStart: ExperimentDefinition = {
  id: 'cold-start',
  title: 'Zimny start a model w pamięci',
  description:
    'Przed pierwszym tokenem model musi trafić z dysku do pamięci karty graficznej. Eksperyment wyładowuje model, a potem wysyła to samo żądanie trzy razy — tylko pierwsze płaci za ładowanie.',
  defaultPrompt: 'Napisz jedno zdanie o morzu.',
  plan: (input) => ({
    unloadFirst: true,
    steps: COLD_STEPS.map((s, i) => ({
      ...s,
      batch: i,
      request: request(input, { temperature: 0, seed: 1, num_predict: 60 }),
    })),
  }),
  report: (outcomes) => {
    const findings: string[] = [];
    const cold = stats(done(outcomes, 'cold'));
    const warm = stats(done(outcomes, 'warm'));
    if (cold?.server && warm?.server) {
      findings.push(
        `Ładowanie: zimny start ${formatMs(cold.server.loadMs)}, model w pamięci ${formatMs(warm.server.loadMs)}.`,
      );
    }
    if (cold?.ttftMs !== undefined && warm?.ttftMs) {
      findings.push(
        `Pierwszy token po zimnym starcie przyszedł po ${formatMs(cold.ttftMs)}, z modelem w pamięci po ${formatMs(warm.ttftMs)} — ${formatNumber(cold.ttftMs / warm.ttftMs, 0)}× szybciej.`,
      );
    }
    return {
      columns: ['Krok', 'Ładowanie', 'Pierwszy token', 'Generowanie', 'Czas całkowity'],
      rows: outcomes.map((o) => {
        const s = stats(o);
        return [
          o.step.label,
          formatMs(s?.server?.loadMs),
          formatMs(s?.ttftMs),
          formatTps(s?.server?.evalTps),
          o.state.status === 'done' ? formatMs(s?.wallMs) : STATUS_LABELS[o.state.status],
        ];
      }),
      findings,
    };
  },
};

// --- 5. Po kolei czy równolegle ---

const parallel: ExperimentDefinition = {
  id: 'parallel',
  title: 'Po kolei czy równolegle',
  description:
    'Dwa identyczne żądania do tego samego modelu: najpierw jedno po drugim, potem oba naraz. Przy domyślnym OLLAMA_NUM_PARALLEL=1 serwer i tak liczy je po kolei — drugie czeka w kolejce. Najpierw krótka rozgrzewka ładuje model.',
  defaultPrompt: 'Opisz w pięciu zdaniach, jak działa silnik parowy.',
  plan: (input) => {
    const options = { temperature: 0, seed: 1, num_predict: 150 };
    return {
      steps: [
        {
          key: 'warmup',
          label: 'rozgrzewka',
          batch: 0,
          warmup: true,
          request: request(input, { ...options, num_predict: 1 }),
        },
        { key: 'seq-1', label: 'po kolei · 1', batch: 1, request: request(input, options) },
        { key: 'seq-2', label: 'po kolei · 2', batch: 2, request: request(input, options) },
        { key: 'par-1', label: 'równolegle · 1', batch: 3, request: request(input, options) },
        { key: 'par-2', label: 'równolegle · 2', batch: 3, request: request(input, options) },
      ],
    };
  },
  report: (outcomes) => {
    const shown = results(outcomes);
    /** Od wysłania pierwszego żądania do końca ostatniego (zegar przeglądarki). */
    const span = (keys: string[]): number | undefined => {
      const times = keys.flatMap((key) => {
        const state = done(outcomes, key)?.state;
        return state?.endedAt === undefined ? [] : [{ start: state.startedAt, end: state.endedAt }];
      });
      if (times.length < keys.length) return undefined;
      return Math.max(...times.map((t) => t.end)) - Math.min(...times.map((t) => t.start));
    };
    const findings: string[] = [];
    const sequential = span(['seq-1', 'seq-2']);
    const together = span(['par-1', 'par-2']);
    if (sequential !== undefined && together !== undefined) {
      findings.push(
        `Para żądań: po kolei ${formatMs(sequential)}, równolegle ${formatMs(together)}.`,
      );
      const servers = ['par-1', 'par-2'].map((key) => stats(done(outcomes, key))?.server);
      const queue = Math.max(...servers.map((s) => s?.otherMs ?? 0));
      const evalMs = Math.min(...servers.map((s) => s?.evalMs ?? 0));
      findings.push(
        queue > evalMs / 2
          ? `Równolegle jedno żądanie czekało w kolejce ${formatMs(queue)} — serwer liczył je po kolei (OLLAMA_NUM_PARALLEL=1), więc równoległość nic nie dała.`
          : 'Oba żądania liczyły się naraz (OLLAMA_NUM_PARALLEL > 1): każde generowało wolniej, ale para skończyła szybciej.',
      );
    }
    return {
      columns: ['Żądanie', 'Czekało w kolejce', 'Generowanie', 'Czas (klient)'],
      rows: shown.map((o) => {
        const s = stats(o);
        return [
          o.step.label,
          formatMs(s?.server?.otherMs),
          formatTps(s?.server?.evalTps),
          o.state.status === 'done' ? formatMs(s?.wallMs) : STATUS_LABELS[o.state.status],
        ];
      }),
      findings,
    };
  },
};

function integerOrDash(value: number | undefined): string {
  return value === undefined ? '—' : formatInteger(value);
}

export const EXPERIMENTS: readonly ExperimentDefinition[] = [
  sampling,
  thinking,
  context,
  coldStart,
  parallel,
];

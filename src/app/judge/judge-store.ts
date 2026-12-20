import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { consumeStream, GenerationState } from '../core/generation';
import { StreamEvent } from '../core/ndjson';
import { ChatChunk, ChatRequest } from '../core/ollama-api';
import { OllamaClient } from '../core/ollama-client';
import { buildJudgeRequest, JudgeQuestion, LABELS, retryMessages } from './judge-prompt';
import { judgeModelSettings, JudgeSetup, loadJudgeSetup, saveJudgeSetup } from './judge-setup';
import { parseVerdict, toVerdictResult, VerdictResult } from './judge-validation';
import { Criterion } from './rubric';

/** Pierwsza próba + 2 ponowienia. */
export const MAX_ATTEMPTS = 3;

/** Przykład z błędem, który łatwo wychwycić: małe modele często podają złe miasto. */
export const DEFAULT_QUESTION: JudgeQuestion = {
  question:
    'W którym roku i w jakim mieście ukazało się pierwsze wydanie dzieła Mikołaja Kopernika „O obrotach sfer niebieskich”?',
  reference: 'W 1543 roku w Norymberdze.',
};

/** Jedna próba sędziego: surowa odpowiedź i (gdy nieudana) błąd walidacji przekazany w ponowieniu. */
export interface JudgeAttempt {
  content: string;
  thinking: string;
  final?: ChatChunk;
  error?: string;
}

export type VerdictStatus = 'ok' | 'failed' | 'stopped';

export interface JudgeVerdict {
  /** Etykieta → id odpowiedzi ('1' = model 1, '2' = model 2). */
  labels: Record<string, string>;
  /** Rubryka z chwili oceny — późniejsza edycja nie zmienia pokazanego werdyktu. */
  criteria: Criterion[];
  /** Żądanie pierwszej próby; ponowienia doklejają do niego odpowiedź i opis błędu. */
  request: ChatRequest;
  attempts: JudgeAttempt[];
  status: VerdictStatus;
  result?: VerdictResult;
  error?: string;
}

export interface VerdictDeps {
  stream: (request: ChatRequest) => AsyncIterable<StreamEvent>;
  onUpdate: (attempt: number, state: GenerationState) => void;
  now: () => number;
}

/**
 * Jeden werdykt: żądanie do sędziego, walidacja i do dwóch ponowień z opisem błędu.
 * Błąd HTTP albo przerwanie kończą od razu — ponowienie nic by nie zmieniło.
 */
export async function runVerdict(
  request: ChatRequest,
  labels: Record<string, string>,
  criteria: readonly Criterion[],
  deps: VerdictDeps,
): Promise<JudgeVerdict> {
  const attempts: JudgeAttempt[] = [];
  const verdict = { labels, criteria: [...criteria], request, attempts };
  let messages = request.messages;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const state = await consumeStream(
      deps.stream({ ...request, messages }),
      (current) => deps.onUpdate(attempt, current),
      deps.now,
    );
    const base: JudgeAttempt = {
      content: state.content,
      thinking: state.thinking,
      ...(state.final ? { final: state.final } : {}),
    };
    if (state.status === 'stopped') {
      attempts.push(base);
      return { ...verdict, status: 'stopped', error: 'Przerwano.' };
    }
    if (state.status !== 'done') {
      const error = state.error ?? 'Strumień urwał się przed końcem odpowiedzi.';
      attempts.push({ ...base, error });
      return { ...verdict, status: 'failed', error };
    }
    const parsed = parseVerdict(
      state.content,
      Object.keys(labels),
      criteria,
      state.final?.done_reason,
    );
    if (parsed.ok) {
      attempts.push(base);
      return { ...verdict, status: 'ok', result: toVerdictResult(parsed.verdict, labels) };
    }
    attempts.push({ ...base, error: parsed.errors.join('\n') });
    messages = [...messages, ...retryMessages(state.content, parsed.errors)];
  }
  return {
    ...verdict,
    status: 'failed',
    error: `Brak poprawnego werdyktu po ${MAX_ATTEMPTS} próbach.`,
  };
}

export interface JudgeAnswer {
  /** '1' albo '2' — który model z formularza. */
  id: string;
  /** Etykieta, pod którą odpowiedź widzą sędzia i Ty. */
  label: string;
  model: string;
  request: ChatRequest;
  /** null = czeka na swoją kolej. */
  state: GenerationState | null;
}

export interface JudgeSession {
  question: JudgeQuestion;
  /** W kolejności etykiet (A, B) — w tej kolejności też powstają, więc strumień niczego nie zdradza. */
  answers: JudgeAnswer[];
  verdict?: JudgeVerdict;
  /** Trwające wywołanie sędziego: numer próby i stan strumienia. */
  live?: { attempt: number; state: GenerationState };
}

/**
 * Losowa kolejność odpowiedzi pod etykietami A i B. Sędziowie LLM bywają stronniczy wobec
 * pozycji (częściej wybierają pierwszą albo ostatnią), więc stała kolejność faworyzowałaby model 1.
 */
export function labelOrder(random: () => number): string[] {
  return random() < 0.5 ? ['1', '2'] : ['2', '1'];
}

export function answerRequest(model: string, question: string): ChatRequest {
  return { model, messages: [{ role: 'user', content: question }] };
}

/** Żądanie do sędziego dla gotowych odpowiedzi — także do podglądu przed oceną. */
export function judgeRequest(session: JudgeSession, setup: JudgeSetup): ChatRequest {
  return buildJudgeRequest(
    judgeModelSettings(setup),
    session.question,
    session.answers.map((a) => a.label),
    session.answers.map((a) => a.state?.content ?? ''),
    setup.criteria,
  );
}

/**
 * Stan widoku Sędzia w serwisie root: generowanie i ocena trwają po przejściu na inny widok.
 * Wyniki są tylko w pamięci — odświeżenie strony je kasuje. Ustawienia zostają w localStorage.
 */
@Injectable({ providedIn: 'root' })
export class JudgeStore {
  private readonly ollama = inject(OllamaClient);
  private controller = new AbortController();

  readonly setup = signal(loadJudgeSetup());
  readonly question = signal(DEFAULT_QUESTION.question);
  readonly reference = signal(DEFAULT_QUESTION.reference);
  readonly session = signal<JudgeSession | undefined>(undefined);
  /** Twój typ przed odsłonięciem: etykieta albo 'remis'. */
  readonly myPick = signal<string | undefined>(undefined);
  readonly running = signal(false);

  /** Obie odpowiedzi zakończone przez model — dopiero wtedy jest co oceniać. */
  readonly answersReady = computed(
    () => !!this.session()?.answers.every((a) => a.state?.status === 'done'),
  );

  constructor() {
    effect(() => saveJudgeSetup(this.setup()));
  }

  async generateAnswers(random: () => number = Math.random): Promise<void> {
    const question = this.question().trim();
    const models = this.setup().answerModels;
    if (!question || models.some((m) => !m) || this.running()) return;
    const answers = labelOrder(random).map((id, i): JudgeAnswer => {
      const model = models[Number(id) - 1];
      return { id, label: LABELS[i], model, request: answerRequest(model, question), state: null };
    });
    this.session.set({ question: { question, reference: this.reference() }, answers });
    this.myPick.set(undefined);
    this.controller = new AbortController();
    const signal = this.controller.signal;
    this.running.set(true);
    try {
      // Po kolei: dwa modele naraz konkurowałyby o GPU.
      for (const answer of answers) {
        await consumeStream(
          this.ollama.streamChat(answer.request, signal),
          (state) => this.setAnswer(answer.id, state),
          () => performance.now(),
        );
      }
    } finally {
      this.running.set(false);
    }
  }

  async judge(): Promise<void> {
    const session = this.session();
    if (!session || !this.answersReady() || this.running() || !this.setup().model) return;
    const setup = this.setup();
    const labels = Object.fromEntries(session.answers.map((a) => [a.label, a.id]));
    this.session.set({ ...session, verdict: undefined, live: undefined });
    this.controller = new AbortController();
    const signal = this.controller.signal;
    this.running.set(true);
    try {
      const verdict = await runVerdict(judgeRequest(session, setup), labels, setup.criteria, {
        stream: (request) => this.ollama.streamChat(request, signal),
        onUpdate: (attempt, state) =>
          this.session.update((s) => s && { ...s, live: { attempt, state } }),
        now: () => performance.now(),
      });
      this.session.update((s) => s && { ...s, verdict, live: undefined });
    } finally {
      this.running.set(false);
    }
  }

  stop(): void {
    this.controller.abort();
  }

  private setAnswer(id: string, state: GenerationState): void {
    this.session.update(
      (session) =>
        session && {
          ...session,
          answers: session.answers.map((a) => (a.id === id ? { ...a, state } : a)),
        },
    );
  }
}

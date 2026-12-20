import { inject, Injectable, signal } from '@angular/core';
import { Database } from '../core/db';
import { JudgeAttempt, JudgeEvaluation, JudgeVerdict, Run } from '../core/domain';
import { consumeStream, GenerationState } from '../core/generation';
import { StreamEvent } from '../core/ndjson';
import { ChatRequest } from '../core/ollama-api';
import { errorMessage, OllamaClient } from '../core/ollama-client';
import { labelMap, planJudging, VerdictUnit } from './anonymize';
import { JudgeModelSettings, requestForUnit, retryMessages } from './judge-prompt';
import { parseVerdict, toVerdictResult } from './judge-validation';

/** Pierwsza próba + 2 ponowienia. */
export const MAX_ATTEMPTS = 3;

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
  run: Run,
  unit: VerdictUnit,
  settings: JudgeModelSettings,
  evaluation: Pick<JudgeEvaluation, 'criteria'>,
  deps: VerdictDeps,
): Promise<JudgeVerdict> {
  const labels = labelMap(unit.configIds);
  const labelList = Object.keys(labels);
  const request = requestForUnit(run, unit, settings, evaluation.criteria);
  const attempts: JudgeAttempt[] = [];
  const verdict = { promptId: unit.promptId, configIds: unit.configIds, labels, request, attempts };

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
      labelList,
      evaluation.criteria,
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

/**
 * Oceny z bazy uzupełnione o wersje z wykonawcy: ta sama ocena zastępuje starszą migawkę z bazy,
 * nowa (jeszcze nieodczytana z bazy) trafia na początek listy.
 */
export function withLive(
  stored: readonly JudgeEvaluation[],
  live: readonly (JudgeEvaluation | undefined)[],
): JudgeEvaluation[] {
  let result = [...stored];
  for (const evaluation of live) {
    if (!evaluation) continue;
    result = result.some((e) => e.id === evaluation.id)
      ? result.map((e) => (e.id === evaluation.id ? evaluation : e))
      : [evaluation, ...result];
  }
  return result;
}

export interface LiveVerdict {
  evaluationId: string;
  unit: VerdictUnit;
  /** Numer próby od 0. */
  attempt: number;
  state: GenerationState;
}

/**
 * Wykonawca ocen sędziego (serwis root — ocena trwa po zmianie widoku). Przyjmuje kolejkę ocen:
 * zwykła ocena to jedna pozycja, eksperyment laboratorium kilka. Zapis po każdym werdykcie.
 */
@Injectable({ providedIn: 'root' })
export class JudgeRunner {
  private readonly ollama = inject(OllamaClient);
  private readonly db = inject(Database);
  private controller = new AbortController();

  /** Ocena, która właśnie trwa (albo ostatnia zakończona). */
  readonly evaluation = signal<JudgeEvaluation | undefined>(undefined);
  readonly live = signal<LiveVerdict | undefined>(undefined);
  readonly running = signal(false);
  /** Pozycja w kolejce: która ocena z ilu. */
  readonly queue = signal({ index: 0, total: 0 });
  /** Oceny z bieżącej kolejki, które już się skończyły (laboratorium pokazuje je przed odświeżeniem bazy). */
  readonly finished = signal<JudgeEvaluation[]>([]);
  readonly saveError = signal<string | undefined>(undefined);

  async start(run: Run, evaluations: JudgeEvaluation[]): Promise<void> {
    if (this.running() || evaluations.length === 0) return;
    this.controller = new AbortController();
    const signal = this.controller.signal;
    this.running.set(true);
    this.saveError.set(undefined);
    this.finished.set([]);
    try {
      for (const [index, evaluation] of evaluations.entries()) {
        if (signal.aborted) break;
        this.queue.set({ index, total: evaluations.length });
        this.evaluation.set(evaluation);
        await this.save();
        const settings: JudgeModelSettings = evaluation.judge;
        const plan = planJudging(run, evaluation.mode, evaluation.orderSeed, evaluation.reversed);
        for (const unit of plan.units) {
          if (signal.aborted) break;
          const verdict = await runVerdict(run, unit, settings, evaluation, {
            stream: (request) => this.ollama.streamChat(request, signal),
            onUpdate: (attempt, state) =>
              this.live.set({ evaluationId: evaluation.id, unit, attempt, state }),
            now: () => performance.now(),
          });
          this.live.set(undefined);
          this.evaluation.update((e) => e && { ...e, verdicts: [...e.verdicts, verdict] });
          await this.save();
        }
        const done = this.evaluation();
        if (done) this.finished.update((list) => [...list, done]);
      }
    } finally {
      this.live.set(undefined);
      this.running.set(false);
    }
  }

  stop(): void {
    this.controller.abort();
  }

  /** Po usunięciu ocen z bazy — żeby widoki nie pokazywały dalej ostatniej z nich. */
  forget(evaluationIds: readonly string[]): void {
    const current = this.evaluation();
    if (!this.running() && current && evaluationIds.includes(current.id)) {
      this.evaluation.set(undefined);
    }
  }

  private async save(): Promise<void> {
    const evaluation = this.evaluation();
    if (!evaluation) return;
    try {
      await this.db.putEvaluation(evaluation);
    } catch (error) {
      this.saveError.set(`Nie udało się zapisać oceny: ${errorMessage(error)}`);
    }
  }
}

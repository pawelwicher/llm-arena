import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { ArenaStore } from '../arena/arena-store';
import { ExperimentRunner } from '../experiments/experiment-runner';
import { isChatModel, thinkOptions } from '../core/model-facts';
import { ThinkValue } from '../core/ollama-api';
import { OllamaClient, streamingBody } from '../core/ollama-client';
import { ExplainBox } from '../shared/explain-box';
import { STATUS_LABELS } from '../shared/format';
import { LABELS, requestLength, TIE } from './judge-prompt';
import { contextWarning, judgeWarnings, ModelIdentity } from './judge-setup';
import { judgeRequest, JudgeStore } from './judge-store';
import { Criterion, rubricProblems } from './rubric';
import { RubricEditor } from './rubric-editor';
import { VerdictCard } from './verdict-card';

type NumberSetting = 'temperature' | 'seed' | 'numPredict' | 'numCtx';

interface NumberField {
  key: NumberSetting;
  label: string;
  step: number;
  min?: number;
  hint: string;
}

const NUMBER_FIELDS: NumberField[] = [
  {
    key: 'temperature',
    label: 'temperature',
    step: 0.1,
    min: 0,
    hint: 'Sędzia domyślnie ma 0: ta sama ocena przy każdym uruchomieniu.',
  },
  {
    key: 'seed',
    label: 'seed',
    step: 1,
    hint: 'Ziarno losowania tokenów (ma znaczenie przy temperature > 0).',
  },
  {
    key: 'numPredict',
    label: 'num_predict',
    step: 128,
    min: 128,
    hint: 'Limit tokenów odpowiedzi sędziego (z thinkingiem). Bez limitu zapętlone pole tekstowe mogłoby generować się minutami.',
  },
  {
    key: 'numCtx',
    label: 'num_ctx',
    step: 1024,
    min: 2048,
    hint: 'Kontekst sędziego: rubryka + pytanie + obie odpowiedzi. Domyślne 4096 tokenów łatwo przekroczyć.',
  },
];

@Component({
  selector: 'app-judge-page',
  imports: [ExplainBox, RubricEditor, VerdictCard],
  templateUrl: './judge-page.html',
  styleUrl: './judge-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class JudgePage {
  private readonly ollama = inject(OllamaClient);
  protected readonly store = inject(JudgeStore);
  private readonly arena = inject(ArenaStore);
  private readonly experiments = inject(ExperimentRunner);

  protected readonly fields = NUMBER_FIELDS;
  protected readonly picks = [...LABELS, TIE];
  protected readonly slots = [0, 1] as const;
  protected readonly setup = this.store.setup;

  // --- modele ---

  private readonly installed = resource({
    loader: ({ abortSignal }) => this.ollama.listModels(abortSignal),
  });
  protected readonly modelsError = computed(() => this.installed.error()?.message);
  protected readonly chatModels = computed(() =>
    this.installed.hasValue() ? this.installed.value().filter(isChatModel) : [],
  );

  private identity(model: string): ModelIdentity {
    const found = this.chatModels().find((m) => m.name === model);
    return {
      model,
      family: found?.details.family ?? 'nieznana',
      parameterSize: found?.details.parameter_size ?? '?',
    };
  }

  protected readonly judgeIdentity = computed(() => {
    const model = this.setup().model;
    return this.chatModels().some((m) => m.name === model) ? this.identity(model) : undefined;
  });

  private readonly judgeDetails = resource({
    params: () => this.judgeIdentity()?.model,
    loader: ({ params, abortSignal }) => this.ollama.showModel(params, abortSignal),
  });

  protected readonly thinkChoices = computed(() =>
    this.judgeDetails.hasValue() ? thinkOptions(this.judgeDetails.value()) : [],
  );

  // --- podgląd i ostrzeżenia ---

  private readonly previewRequest = computed(() => {
    const session = this.store.session();
    return session && this.store.answersReady() ? judgeRequest(session, this.setup()) : undefined;
  });

  protected readonly preview = computed(() => {
    const request = this.previewRequest();
    if (!request) return undefined;
    return {
      system: request.messages[0].content,
      user: request.messages[1].content,
      json: JSON.stringify(streamingBody(request), null, 2),
    };
  });

  protected readonly warnings = computed(() => {
    const judge = this.judgeIdentity();
    if (!judge) return [];
    const setup = this.setup();
    const request = this.previewRequest();
    const context = request
      ? contextWarning(requestLength(request), setup.numPredict, setup.numCtx)
      : undefined;
    return [
      ...judgeWarnings(
        judge,
        setup.answerModels.filter(Boolean).map((m) => this.identity(m)),
        {
          supported: this.thinkChoices().length > 0,
          think: setup.think,
          numPredict: setup.numPredict,
        },
      ),
      ...(context ? [context] : []),
    ];
  });

  // --- odpowiedzi i werdykt ---

  private readonly otherWork = computed(() => {
    if (this.arena.running()) return 'Trwa runda w arenie.';
    if (this.experiments.running()) return 'Trwa eksperyment.';
    return undefined;
  });

  protected readonly generateBlocker = computed(() => {
    if (this.store.running()) return 'Trwa praca — zaczekaj albo zatrzymaj.';
    const other = this.otherWork();
    if (other) return other;
    if (!this.store.question().trim()) return 'Wpisz pytanie.';
    if (this.setup().answerModels.some((m) => !m)) return 'Wybierz oba modele.';
    return undefined;
  });

  protected readonly judgeBlocker = computed(() => {
    if (this.store.running()) return 'Trwa praca — zaczekaj albo zatrzymaj.';
    const other = this.otherWork();
    if (other) return other;
    if (!this.store.answersReady()) return 'Obie odpowiedzi muszą być gotowe.';
    if (!this.judgeIdentity()) return 'Wybierz model sędziego.';
    if (rubricProblems(this.setup().criteria).length > 0) return 'Popraw rubrykę.';
    return undefined;
  });

  /** Modele odsłaniają się dopiero po werdykcie — wcześniej widać tylko etykiety. */
  protected readonly revealed = computed(() => !!this.store.session()?.verdict);

  protected readonly answers = computed(() =>
    (this.store.session()?.answers ?? []).map((answer) => {
      const state = answer.state;
      return {
        label: answer.label,
        badgeClass: `badge ${state?.status ?? 'waiting'}`,
        statusLabel: STATUS_LABELS[state?.status ?? 'waiting'],
        content: state?.content ?? '',
        error: state?.error,
        model: `model ${answer.id}: ${answer.model}`,
        color: `var(--series-${answer.id})`,
      };
    }),
  );

  protected readonly live = computed(() => this.store.session()?.live);

  protected readonly judgeButton = computed(() =>
    this.store.session()?.verdict ? 'Oceń ponownie' : 'Oceń',
  );

  /** Twój typ obok werdyktu sędziego. */
  protected readonly agreement = computed(() => {
    const session = this.store.session();
    const winner = session?.verdict?.result?.winner;
    const pick = this.store.myPick();
    if (!session || !winner || !pick) return undefined;
    const judgePick =
      winner === 'tie' ? TIE : (session.answers.find((a) => a.id === winner)?.label ?? '?');
    return pick === judgePick
      ? `Twój typ (${pick}) zgadza się z sędzią.`
      : `Twój typ: ${pick}, sędzia: ${judgePick}.`;
  });

  // --- akcje ---

  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected setAnswerModel(index: 0 | 1, model: string): void {
    this.setup.update((s) => {
      const answerModels: [string, string] = [...s.answerModels];
      answerModels[index] = model;
      return { ...s, answerModels };
    });
  }

  protected setModel(model: string): void {
    // Inny model może nie obsługiwać thinkingu — wracamy do jego domyślnego trybu.
    this.setup.update(({ think: _think, ...rest }) => ({ ...rest, model }));
  }

  protected setThink(raw: string): void {
    const think: ThinkValue | undefined =
      raw === '' ? undefined : raw === 'true' ? true : raw === 'false' ? false : raw;
    this.setup.update(({ think: _think, ...rest }) =>
      think === undefined ? rest : { ...rest, think },
    );
  }

  protected setNumber(key: NumberSetting, raw: string): void {
    const value = Number(raw);
    if (raw.trim() === '' || !Number.isFinite(value)) return;
    this.setup.update((s) => ({ ...s, [key]: value }));
  }

  protected setCriteria(criteria: Criterion[]): void {
    this.setup.update((s) => ({ ...s, criteria }));
  }

  protected generate(): void {
    if (!this.generateBlocker()) void this.store.generateAnswers();
  }

  protected judge(): void {
    if (!this.judgeBlocker()) void this.store.judge();
  }
}

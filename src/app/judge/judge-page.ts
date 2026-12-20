import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ArenaStore } from '../arena/arena-store';
import { Criterion, JudgeMode } from '../core/domain';
import { randomSeed } from '../core/math';
import { isChatModel, thinkOptions } from '../core/model-facts';
import { ThinkValue } from '../core/ollama-api';
import { errorMessage, OllamaClient, streamingBody } from '../core/ollama-client';
import { ExplainBox } from '../shared/explain-box';
import { formatDateTime } from '../shared/format';
import { SuiteRunner } from '../suites/suite-runner';
import { Database } from '../core/db';
import { LABELS, planJudging } from './anonymize';
import { EvaluationView } from './evaluation-view';
import { requestForUnit, requestLength } from './judge-prompt';
import { JudgeRunner } from './judge-runner';
import {
  contextWarning,
  createEvaluation,
  judgeSettings,
  judgeWarnings,
  loadJudgeSetup,
  ModelIdentity,
  saveJudgeSetup,
} from './judge-setup';
import { rubricProblems } from './rubric';
import { RubricEditor } from './rubric-editor';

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
    hint: 'Sędzia domyślnie ma 0: ta sama ocena przy każdym uruchomieniu. Stabilność przy wyższej temperaturze bada laboratorium.',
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
    hint: 'Kontekst sędziego: rubryka + pytanie + wszystkie odpowiedzi. Domyślne 4096 tokenów łatwo przekroczyć.',
  },
];

@Component({
  selector: 'app-judge-page',
  imports: [ExplainBox, RouterLink, RubricEditor, EvaluationView],
  templateUrl: './judge-page.html',
  styleUrl: './judge-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class JudgePage {
  /** Z adresu: /judge?run=<id>. */
  readonly run = input<string>();

  private readonly db = inject(Database);
  private readonly ollama = inject(OllamaClient);
  private readonly router = inject(Router);
  protected readonly runner = inject(JudgeRunner);
  private readonly suiteRunner = inject(SuiteRunner);
  private readonly arena = inject(ArenaStore);

  protected readonly fields = NUMBER_FIELDS;
  protected readonly setup = signal(loadJudgeSetup());

  constructor() {
    effect(() => saveJudgeSetup(this.setup()));
  }

  // --- przebieg ---

  private readonly runs = resource({ loader: () => this.db.listRuns() });
  protected readonly runsError = computed(() => this.runs.error()?.message);

  /** Sędzia porównuje odpowiedzi — przebieg musi mieć co najmniej dwie konfiguracje. */
  protected readonly runOptions = computed(() =>
    (this.runs.hasValue() ? this.runs.value() : [])
      .filter((run) => run.configs.length >= 2)
      .map((run) => ({
        id: run.id,
        label: `${run.name} · ${formatDateTime(run.createdAt)} · ${run.configs.map((c) => c.model).join(' / ')}`,
        run,
      })),
  );

  protected readonly selectedRun = computed(() => {
    const options = this.runOptions();
    return (options.find((o) => o.id === this.run()) ?? options[0])?.run;
  });

  protected selectRun(id: string): void {
    void this.router.navigate([], { queryParams: { run: id }, replaceUrl: true });
  }

  // --- modele ---

  private readonly installed = resource({
    loader: ({ abortSignal }) => this.ollama.listModels(abortSignal),
  });
  protected readonly modelsError = computed(() => this.installed.error()?.message);
  protected readonly chatModels = computed(() =>
    this.installed.hasValue() ? this.installed.value().filter(isChatModel) : [],
  );

  private identity(model: string): ModelIdentity {
    const found = this.installed.hasValue()
      ? this.installed.value().find((m) => m.name === model)
      : undefined;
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

  protected readonly evaluatedModels = computed(() =>
    (this.selectedRun()?.configs ?? []).map((c) => this.identity(c.model)),
  );

  protected readonly warnings = computed(() => {
    const judge = this.judgeIdentity();
    if (!judge || !this.selectedRun()) return [];
    const setup = this.setup();
    const context = contextWarning(this.longestPrompt(), setup.numPredict, setup.numCtx);
    return [
      ...judgeWarnings(judge, this.evaluatedModels(), {
        supported: this.thinkChoices().length > 0,
        think: setup.think,
        numPredict: setup.numPredict,
      }),
      ...(context ? [context] : []),
    ];
  });

  // --- plan i podgląd ---

  /** Ziarno kolejności następnej oceny — to samo ziarno = ta sama kolejność (np. dla innego sędziego). */
  protected readonly orderSeed = signal(randomSeed());

  protected readonly plan = computed(() => {
    const run = this.selectedRun();
    return run ? planJudging(run, this.setup().mode, this.orderSeed()) : undefined;
  });

  protected readonly planText = computed(() => {
    const run = this.selectedRun();
    const plan = this.plan();
    if (!run || !plan) return '';
    const skipped = plan.skippedPromptIds.map(
      (id) => run.prompts.findIndex((p) => p.id === id) + 1,
    );
    return [
      `Wywołań sędziego: ${plan.units.length}.`,
      skipped.length > 0
        ? `Pominięte prompty (mniej niż 2 odpowiedzi zakończone przez model): ${skipped.join(', ')}.`
        : '',
    ]
      .filter(Boolean)
      .join(' ');
  });

  protected readonly previewIndex = linkedSignal({ source: this.plan, computation: () => 0 });

  protected readonly previewOptions = computed(() => {
    const run = this.selectedRun();
    return (this.plan()?.units ?? []).map((unit, i) => {
      const number = (run?.prompts.findIndex((p) => p.id === unit.promptId) ?? 0) + 1;
      return {
        index: i,
        label: `Prompt ${number} · ${unit.configIds.map((_, k) => LABELS[k]).join(', ')}`,
      };
    });
  });

  /** Żądania wszystkich wywołań z planu — do podglądu i do sprawdzenia, czy zmieszczą się w num_ctx. */
  private readonly requests = computed(() => {
    const run = this.selectedRun();
    if (!run) return [];
    const settings = judgeSettings(this.setup(), this.identity(this.setup().model));
    return (this.plan()?.units ?? []).map((unit) =>
      requestForUnit(run, unit, settings, this.setup().criteria),
    );
  });

  private readonly longestPrompt = computed(() =>
    Math.max(0, ...this.requests().map(requestLength)),
  );

  protected readonly preview = computed(() => {
    const request = this.requests()[this.previewIndex()];
    if (!request) return undefined;
    return {
      system: request.messages[0].content,
      user: request.messages[1].content,
      json: JSON.stringify(streamingBody(request), null, 2),
    };
  });

  // --- oceny ---

  private readonly stored = resource({
    params: () => this.selectedRun()?.id,
    loader: ({ params }) => this.db.listEvaluations(params),
  });

  /** Trwającą ocenę bierzemy z wykonawcy (na żywo), resztę z bazy. */
  protected readonly evaluations = computed(() => {
    const runId = this.selectedRun()?.id;
    const stored = (this.stored.hasValue() ? this.stored.value() : []).filter(
      (e) => e.purpose === 'main',
    );
    const live = this.runner.evaluation();
    if (!live || live.runId !== runId || live.purpose !== 'main') return stored;
    return stored.some((e) => e.id === live.id)
      ? stored.map((e) => (e.id === live.id ? live : e))
      : [live, ...stored];
  });

  protected readonly evaluationOptions = computed(() =>
    this.evaluations().map((e) => ({
      id: e.id,
      label: `${formatDateTime(e.createdAt)} · ${e.judge.model} · ${e.mode === 'listwise' ? 'naraz' : 'parami'} · ${e.verdicts.filter((v) => v.status === 'ok').length}/${e.planned}`,
    })),
  );

  protected readonly evaluationId = linkedSignal({
    source: this.evaluations,
    computation: (list, previous?: { value: string | undefined }) =>
      list.some((e) => e.id === previous?.value) ? previous?.value : list[0]?.id,
  });

  protected readonly evaluation = computed(() =>
    this.evaluations().find((e) => e.id === this.evaluationId()),
  );

  protected readonly live = computed(() => {
    const live = this.runner.live();
    return live?.evaluationId === this.evaluationId() ? live : undefined;
  });

  protected readonly evaluationRunning = computed(
    () => this.runner.running() && this.runner.evaluation()?.id === this.evaluationId(),
  );

  protected readonly actionError = signal<string | undefined>(undefined);

  protected readonly runBlocker = computed(() => {
    if (this.runner.running()) return 'Trwa ocena sędziego.';
    if (this.suiteRunner.running()) return 'Trwa przebieg zestawu — zaczekaj, aż się skończy.';
    if (this.arena.running()) return 'Trwa runda w arenie.';
    if (!this.selectedRun()) return 'Wybierz przebieg.';
    if (!this.judgeIdentity()) return 'Wybierz model sędziego.';
    if (rubricProblems(this.setup().criteria).length > 0) return 'Popraw rubrykę.';
    if ((this.plan()?.units.length ?? 0) === 0) {
      return 'Ten przebieg nie ma promptu z co najmniej dwiema zakończonymi odpowiedziami.';
    }
    return undefined;
  });

  // --- akcje ---

  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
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

  protected setMode(mode: JudgeMode): void {
    this.setup.update((s) => ({ ...s, mode }));
  }

  protected setCriteria(criteria: Criterion[]): void {
    this.setup.update((s) => ({ ...s, criteria }));
  }

  protected rerollOrder(): void {
    this.orderSeed.set(randomSeed());
  }

  protected async start(): Promise<void> {
    const run = this.selectedRun();
    const judge = this.judgeIdentity();
    if (!run || !judge || this.runBlocker()) return;
    const setup = this.setup();
    const evaluation = createEvaluation({
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      run,
      judge: judgeSettings(setup, judge),
      families: Object.fromEntries(this.evaluatedModels().map((m) => [m.model, m.family])),
      criteria: setup.criteria,
      mode: setup.mode,
      orderSeed: this.orderSeed(),
    });
    const done = this.runner.start(run, [evaluation]);
    this.evaluationId.set(evaluation.id);
    await done;
    this.stored.reload();
  }

  protected async removeEvaluation(): Promise<void> {
    const evaluation = this.evaluation();
    if (!evaluation || this.evaluationRunning()) return;
    if (!confirm('Usunąć tę ocenę sędziego?')) return;
    try {
      await this.db.deleteEvaluation(evaluation.id);
      this.runner.forget([evaluation.id]);
      this.stored.reload();
    } catch (error) {
      this.actionError.set(`Usuwanie nie powiodło się: ${errorMessage(error)}`);
    }
  }
}

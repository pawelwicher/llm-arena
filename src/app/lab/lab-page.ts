import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
  WritableSignal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { ArenaStore } from '../arena/arena-store';
import { Database } from '../core/db';
import { ExperimentKind, JudgeEvaluation, LabExperiment, Run } from '../core/domain';
import { randomSeed } from '../core/math';
import { errorMessage, OllamaClient } from '../core/ollama-client';
import { isChatModel } from '../core/model-facts';
import { planJudging } from '../judge/anonymize';
import { JudgeRunner, withLive } from '../judge/judge-runner';
import {
  createEvaluation,
  judgeSettings,
  loadJudgeSetup,
  ModelIdentity,
} from '../judge/judge-setup';
import { rubricProblems } from '../judge/rubric';
import { ExplainBox } from '../shared/explain-box';
import { formatCount, formatDateTime } from '../shared/format';
import { runSelection } from '../shared/run-selection';
import { SuiteRunner } from '../suites/suite-runner';
import { FamilyResult, LengthResult, PositionResult, StabilityResult } from './lab-results';

/** Wariant oceny kontrolnej w eksperymencie ze stabilnością (temperature 0). */
const CONTROL_VARIANT = 'kontrola';

@Component({
  selector: 'app-lab-page',
  imports: [ExplainBox, RouterLink, PositionResult, LengthResult, StabilityResult, FamilyResult],
  templateUrl: './lab-page.html',
  styleUrl: './lab-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LabPage {
  /** Z adresu: /lab?run=<id>. */
  readonly run = input<string>();

  private readonly db = inject(Database);
  private readonly ollama = inject(OllamaClient);
  protected readonly runner = inject(JudgeRunner);
  private readonly suiteRunner = inject(SuiteRunner);
  private readonly arena = inject(ArenaStore);

  protected readonly runs = runSelection(() => this.run());
  protected readonly selectedRun = this.runs.selected;
  /** Sędzia i rubryka z widoku Sędzia (zmienia się je tam). */
  protected readonly setup = loadJudgeSetup();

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

  protected readonly judgeInstalled = computed(() =>
    this.chatModels().some((m) => m.name === this.setup.model),
  );

  protected readonly setupText = computed(() => {
    const s = this.setup;
    return [
      s.model || '(nie wybrano)',
      `temp ${s.temperature}`,
      `seed ${s.seed}`,
      `max ${s.numPredict}`,
      `ctx ${s.numCtx}`,
      s.think === undefined ? '' : `think ${s.think}`,
      s.mode === 'listwise' ? 'wszystkie naraz' : 'parami',
      `rubryka: ${s.criteria.map((c) => c.name).join(', ')}`,
    ]
      .filter(Boolean)
      .join(' · ');
  });

  // --- dane przebiegu ---

  private readonly experiments = resource({
    params: () => this.selectedRun()?.id,
    loader: ({ params }) => this.db.listExperiments(params),
  });

  private readonly storedEvaluations = resource({
    params: () => this.selectedRun()?.id,
    loader: ({ params }) => this.db.listEvaluations(params),
  });

  private readonly ratings = resource({
    params: () => this.selectedRun()?.id,
    loader: ({ params }) => this.db.listRatings(params),
  });
  protected readonly ratingList = computed(() =>
    this.ratings.hasValue() ? this.ratings.value() : [],
  );

  /** Oceny przebiegu: z bazy + ukończone i trwająca z wykonawcy (wyniki rosną na żywo). */
  private readonly evaluations = computed(() => {
    const runId = this.selectedRun()?.id;
    const stored = this.storedEvaluations.hasValue() ? this.storedEvaluations.value() : [];
    return withLive(stored, [...this.runner.finished(), this.runner.evaluation()]).filter(
      (e) => e.runId === runId,
    );
  });

  private readonly evaluationsById = computed(
    () => new Map(this.evaluations().map((e) => [e.id, e])),
  );

  // --- parametry eksperymentów ---

  protected readonly repeats = signal(5);
  protected readonly stabilityTemperature = signal(0.7);
  /** Sędziowie w eksperymencie z rodziną — domyślnie wszystkie modele do czatu. */
  protected readonly familyJudges = linkedSignal(
    () => new Set(this.chatModels().map((m) => m.name)),
  );

  /** Wywołań sędziego na jedną ocenę przebiegu. */
  protected readonly unitsPerEvaluation = computed(() => {
    const run = this.selectedRun();
    return run ? planJudging(run, this.setup.mode, 0).units.length : 0;
  });

  protected readonly calls = computed(() => {
    const units = this.unitsPerEvaluation();
    const forms = { one: 'wywołanie', few: 'wywołania', many: 'wywołań' };
    return {
      perEvaluation: formatCount(units, forms),
      position: formatCount(units * 2, forms),
      stability: formatCount(units * (this.repeats() + 2), forms),
      family: formatCount(units * this.familyJudges().size, forms),
    };
  });

  protected readonly blocker = computed(() => {
    if (this.runner.running()) return 'Trwa ocena sędziego.';
    if (this.suiteRunner.running()) return 'Trwa przebieg zestawu.';
    if (this.arena.running()) return 'Trwa runda w arenie.';
    if (!this.selectedRun()) return 'Wybierz przebieg.';
    if (!this.judgeInstalled()) return 'Wybierz model sędziego w widoku Sędzia.';
    if (rubricProblems(this.setup.criteria).length > 0) return 'Popraw rubrykę w widoku Sędzia.';
    if (this.unitsPerEvaluation() === 0) {
      return 'Przebieg nie ma promptu z co najmniej dwiema zakończonymi odpowiedziami.';
    }
    return undefined;
  });

  // --- wybrane eksperymenty ---

  private experimentsOf(kind: ExperimentKind): LabExperiment[] {
    return (this.experiments.hasValue() ? this.experiments.value() : []).filter(
      (e) => e.kind === kind,
    );
  }

  private selection(kind: ExperimentKind) {
    return linkedSignal({
      source: () => this.experimentsOf(kind),
      computation: (list: LabExperiment[], previous?: { value: string | undefined }) =>
        list.some((e) => e.id === previous?.value) ? previous?.value : list[0]?.id,
    });
  }

  protected readonly selectedId: Record<ExperimentKind, WritableSignal<string | undefined>> = {
    position: this.selection('position'),
    stability: this.selection('stability'),
    family: this.selection('family'),
  };

  protected options(kind: ExperimentKind): { id: string; label: string }[] {
    return this.experimentsOf(kind).map((experiment) => {
      const first = this.evaluationsById().get(experiment.evaluationIds[0]);
      return {
        id: experiment.id,
        label: `${formatDateTime(experiment.createdAt)} · ${first?.judge.model ?? '?'} · ocen: ${experiment.evaluationIds.length}`,
      };
    });
  }

  protected selectedExperiment(kind: ExperimentKind): LabExperiment | undefined {
    return this.experimentsOf(kind).find((e) => e.id === this.selectedId[kind]());
  }

  private evaluationsOf(kind: ExperimentKind):
    | {
        experiment: LabExperiment;
        evaluations: JudgeEvaluation[];
      }
    | undefined {
    const experiment = this.selectedExperiment(kind);
    if (!experiment) return undefined;
    const evaluations = experiment.evaluationIds.flatMap((id) => {
      const evaluation = this.evaluationsById().get(id);
      return evaluation ? [evaluation] : [];
    });
    return { experiment, evaluations };
  }

  protected readonly position = computed(() => {
    const selected = this.evaluationsOf('position');
    const [original, reversed] = selected?.evaluations ?? [];
    return selected && original && reversed ? { ...selected, original, reversed } : undefined;
  });

  protected readonly stability = computed(() => {
    const selected = this.evaluationsOf('stability');
    if (!selected) return undefined;
    const isControl = (e: JudgeEvaluation) => e.variant?.startsWith(CONTROL_VARIANT) ?? false;
    return {
      ...selected,
      repeats: selected.evaluations.filter((e) => !isControl(e)),
      controls: selected.evaluations.filter(isControl),
    };
  });

  protected readonly family = computed(() => this.evaluationsOf('family'));

  protected readonly mainEvaluations = computed(() =>
    this.evaluations().filter(
      (e) => e.purpose === 'main' && e.verdicts.some((v) => v.status === 'ok'),
    ),
  );
  protected readonly lengthEvaluationId = linkedSignal(() => this.mainEvaluations()[0]?.id);
  protected readonly lengthEvaluation = computed(() =>
    this.mainEvaluations().find((e) => e.id === this.lengthEvaluationId()),
  );
  protected readonly mainEvaluationOptions = computed(() =>
    this.mainEvaluations().map((e) => ({
      id: e.id,
      label: `${formatDateTime(e.createdAt)} · ${e.judge.model} · ${e.mode === 'listwise' ? 'naraz' : 'parami'}`,
    })),
  );

  /** Postęp trwającego eksperymentu albo informacja, że został przerwany. */
  protected statusOf(experiment: LabExperiment): string | undefined {
    const current = this.runner.evaluation();
    if (current && this.isRunning(experiment)) {
      const { index, total } = this.runner.queue();
      return `Trwa: ocena ${index + 1} z ${total}, werdykt ${current.verdicts.length + 1} z ${current.planned}.`;
    }
    const complete = experiment.evaluationIds.filter((id) => {
      const evaluation = this.evaluationsById().get(id);
      return evaluation !== undefined && evaluation.verdicts.length >= evaluation.planned;
    }).length;
    if (complete === experiment.evaluationIds.length) return undefined;
    return `Eksperyment przerwany: kompletne oceny ${complete} z ${experiment.evaluationIds.length}. Wynik liczy się z tego, co zapisano — usuń go i uruchom ponownie.`;
  }

  private isRunning(experiment: LabExperiment): boolean {
    const current = this.runner.evaluation();
    return this.runner.running() && !!current && experiment.evaluationIds.includes(current.id);
  }

  // --- uruchamianie ---

  protected readonly actionError = signal<string | undefined>(undefined);

  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  protected setNumber(target: WritableSignal<number>, raw: string, min: number, max: number): void {
    const value = Number(raw);
    if (Number.isFinite(value)) target.set(Math.min(max, Math.max(min, value)));
  }

  protected toggleJudge(model: string, checked: boolean): void {
    this.familyJudges.update((set) => {
      const next = new Set(set);
      if (checked) next.add(model);
      else next.delete(model);
      return next;
    });
  }

  private newEvaluation(
    run: Run,
    experimentId: string,
    params: {
      model?: string;
      seed?: number;
      temperature?: number;
      orderSeed: number;
      reversed?: boolean;
      variant: string;
    },
  ): JudgeEvaluation {
    const model = params.model ?? this.setup.model;
    // Inny sędzia niż ustawiony w widoku Sędzia: thinking wyłączamy, jeśli model go ma —
    // inaczej zużyłby limit num_predict (think: true do modelu bez thinkingu dałby HTTP 400).
    const think =
      model === this.setup.model
        ? this.setup.think
        : this.chatModels()
              .find((m) => m.name === model)
              ?.capabilities?.includes('thinking')
          ? false
          : undefined;
    const setup = { ...this.setup, model, think };
    return createEvaluation({
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      run,
      judge: judgeSettings(setup, this.identity(model), {
        seed: params.seed,
        temperature: params.temperature,
      }),
      families: Object.fromEntries(
        run.configs.map((c) => [c.model, this.identity(c.model).family]),
      ),
      criteria: this.setup.criteria,
      mode: this.setup.mode,
      orderSeed: params.orderSeed,
      reversed: params.reversed,
      purpose: 'lab',
      experimentId,
      variant: params.variant,
    });
  }

  private async launch(
    kind: ExperimentKind,
    build: (run: Run, experimentId: string) => JudgeEvaluation[],
  ): Promise<void> {
    const run = this.selectedRun();
    if (!run || this.blocker()) return;
    const id = crypto.randomUUID();
    const evaluations = build(run, id);
    const experiment: LabExperiment = {
      id,
      kind,
      runId: run.id,
      createdAt: new Date().toISOString(),
      evaluationIds: evaluations.map((e) => e.id),
    };
    try {
      await this.db.putExperiment(experiment);
    } catch (error) {
      this.actionError.set(`Nie udało się zapisać eksperymentu: ${errorMessage(error)}`);
      return;
    }
    this.actionError.set(undefined);
    this.experiments.reload();
    this.selectedId[kind].set(id);
    await this.runner.start(run, evaluations);
    this.storedEvaluations.reload();
  }

  protected startPosition(): Promise<void> {
    return this.launch('position', (run, id) => {
      const orderSeed = randomSeed();
      return [
        this.newEvaluation(run, id, { orderSeed, variant: 'kolejność z ziarna' }),
        this.newEvaluation(run, id, { orderSeed, reversed: true, variant: 'kolejność odwrócona' }),
      ];
    });
  }

  protected startStability(): Promise<void> {
    return this.launch('stability', (run, id) => {
      const orderSeed = randomSeed();
      const temperature = this.stabilityTemperature();
      const repeats = Array.from({ length: this.repeats() }, (_, i) =>
        this.newEvaluation(run, id, {
          orderSeed,
          seed: i + 1,
          temperature,
          variant: `temp ${temperature}, seed ${i + 1}`,
        }),
      );
      const controls = [1, 2].map((seed) =>
        this.newEvaluation(run, id, {
          orderSeed,
          seed,
          temperature: 0,
          variant: `${CONTROL_VARIANT}: temp 0, seed ${seed}`,
        }),
      );
      return [...repeats, ...controls];
    });
  }

  protected startFamily(): Promise<void> {
    return this.launch('family', (run, id) => {
      const orderSeed = randomSeed();
      return [...this.familyJudges()].map((model) =>
        this.newEvaluation(run, id, { model, orderSeed, variant: `sędzia ${model}` }),
      );
    });
  }

  protected async remove(kind: ExperimentKind): Promise<void> {
    const experiment = this.selectedExperiment(kind);
    if (!experiment || this.isRunning(experiment)) return;
    if (!confirm('Usunąć ten eksperyment razem z jego ocenami?')) return;
    try {
      await this.db.deleteExperiment(experiment);
      this.runner.forget(experiment.evaluationIds);
      this.experiments.reload();
      this.storedEvaluations.reload();
    } catch (error) {
      this.actionError.set(`Usuwanie nie powiodło się: ${errorMessage(error)}`);
    }
  }
}

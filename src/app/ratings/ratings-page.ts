import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { Database } from '../core/db';
import { findGeneration, HumanRating } from '../core/domain';
import { randomSeed } from '../core/math';
import { errorMessage } from '../core/ollama-client';
import { labelMap, planJudging } from '../judge/anonymize';
import { ExplainBox } from '../shared/explain-box';
import {
  excerpt,
  formatDateTime,
  formatNumber,
  formatPercent,
  formatScore,
} from '../shared/format';
import { runSelection } from '../shared/run-selection';
import { ScatterChart, ScatterPoint } from '../shared/scatter-chart';
import { agreement, judgeAnswerScores } from './agreement';

const SCALE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

@Component({
  selector: 'app-ratings-page',
  imports: [ExplainBox, RouterLink, ScatterChart],
  templateUrl: './ratings-page.html',
  styleUrl: './ratings-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RatingsPage {
  /** Z adresu: /ratings?run=<id>. */
  readonly run = input<string>();

  private readonly db = inject(Database);
  protected readonly runs = runSelection(() => this.run());
  protected readonly selectedRun = this.runs.selected;
  protected readonly scale = SCALE;

  private readonly ratings = resource({
    params: () => this.selectedRun()?.id,
    loader: ({ params }) => this.db.listRatings(params),
  });
  private readonly ratingList = computed(() =>
    this.ratings.hasValue() ? this.ratings.value() : [],
  );

  private readonly evaluations = resource({
    params: () => this.selectedRun()?.id,
    loader: async ({ params }) =>
      (await this.db.listEvaluations(params)).filter(
        (e) => e.purpose === 'main' && e.verdicts.some((v) => v.status === 'ok'),
      ),
  });

  // --- ocena na ślepo ---

  /** Moja kolejność odpowiedzi jest losowana osobno — nie ta sama, którą widział sędzia. */
  private readonly blindSeed = randomSeed();

  /** Prompty z co najmniej dwiema zakończonymi odpowiedziami, z kolejnością do oceny na ślepo. */
  private readonly units = computed(() => {
    const run = this.selectedRun();
    return run ? planJudging(run, 'listwise', this.blindSeed).units : [];
  });

  protected readonly tabs = computed(() => {
    const run = this.selectedRun();
    const rated = new Set(this.ratingList().map((r) => r.promptId));
    return this.units().map((unit) => {
      const index = (run?.prompts.findIndex((p) => p.id === unit.promptId) ?? 0) + 1;
      return { promptId: unit.promptId, label: `${index}`, rated: rated.has(unit.promptId) };
    });
  });

  protected readonly ratedCount = computed(() => this.tabs().filter((t) => t.rated).length);

  /** Wybrany prompt zostaje, dopóki istnieje; inaczej pierwszy nieoceniony. */
  protected readonly promptId = linkedSignal({
    source: this.tabs,
    computation: (tabs, previous?: { value: string | undefined }) =>
      tabs.some((t) => t.promptId === previous?.value)
        ? previous?.value
        : (tabs.find((t) => !t.rated) ?? tabs[0])?.promptId,
  });

  /** Robocze oceny (configId → 1–10); czyszczone przy zmianie promptu. */
  protected readonly draft = linkedSignal<string | undefined, Record<string, number>>({
    source: this.promptId,
    computation: () => ({}),
  });

  private readonly judgeEvaluationId = linkedSignal(() => this.evaluations.value()?.[0]?.id);
  protected readonly judgeEvaluation = computed(() =>
    this.evaluations.value()?.find((e) => e.id === this.judgeEvaluationId()),
  );

  protected readonly current = computed(() => {
    const run = this.selectedRun();
    const promptId = this.promptId();
    const prompt = run?.prompts.find((p) => p.id === promptId);
    const unit = this.units().find((u) => u.promptId === promptId);
    if (!run || !prompt || !unit) return undefined;
    const rating = this.ratingList().find((r) => r.promptId === promptId);
    const labels = rating?.labels ?? labelMap(unit.configIds);
    const judge = this.judgeFor(promptId ?? '');
    const answers = Object.entries(labels).map(([label, configId]) => {
      const index = run.configs.findIndex((c) => c.id === configId);
      const score = rating?.scores[configId] ?? this.draft()[configId];
      return {
        label,
        configId,
        content: findGeneration(run, prompt.id, configId)?.content ?? '',
        model: `#${index + 1} ${run.configs[index]?.model ?? '?'}`,
        color: `var(--series-${index + 1})`,
        score,
        judge: judge.get(configId),
      };
    });
    return {
      prompt,
      number: run.prompts.indexOf(prompt) + 1,
      labels,
      answers,
      rating,
      ratedAt: rating ? formatDateTime(rating.ratedAt) : '',
      complete: answers.every((a) => a.score !== undefined),
    };
  });

  /** Ocena sędziego dla odpowiedzi na prompt — pokazywana dopiero po mojej ocenie. */
  private judgeFor(promptId: string): Map<string, { score: string; comment: string }> {
    const evaluation = this.judgeEvaluation();
    if (!evaluation) return new Map();
    return new Map(
      judgeAnswerScores(evaluation)
        .filter((a) => a.promptId === promptId)
        .map((a) => [a.configId, { score: formatScore(a.score), comment: a.comment }]),
    );
  }

  protected readonly saveError = signal<string | undefined>(undefined);

  protected setScore(configId: string, score: number): void {
    if (this.current()?.rating) return;
    this.draft.update((draft) => ({ ...draft, [configId]: score }));
  }

  protected async save(): Promise<void> {
    const run = this.selectedRun();
    const current = this.current();
    if (!run || !current?.complete || current.rating) return;
    const rating: HumanRating = {
      id: `${run.id}:${current.prompt.id}`,
      runId: run.id,
      promptId: current.prompt.id,
      labels: current.labels,
      scores: Object.fromEntries(current.answers.map((a) => [a.configId, a.score ?? 0])),
      ratedAt: new Date().toISOString(),
    };
    try {
      await this.db.putRating(rating);
      this.saveError.set(undefined);
      this.ratings.reload();
    } catch (error) {
      this.saveError.set(`Nie udało się zapisać oceny: ${errorMessage(error)}`);
    }
  }

  protected nextUnrated(): void {
    const tabs = this.tabs();
    const start = tabs.findIndex((t) => t.promptId === this.promptId());
    const next = [...tabs.slice(start + 1), ...tabs.slice(0, start)].find((t) => !t.rated);
    if (next) this.promptId.set(next.promptId);
  }

  protected async rateAgain(): Promise<void> {
    const rating = this.current()?.rating;
    if (!rating) return;
    if (
      !confirm(
        'Usunąć moją ocenę tego promptu? Modele są już odsłonięte, więc nowa ocena nie będzie ślepa.',
      )
    ) {
      return;
    }
    await this.db.deleteRating(rating.id);
    this.ratings.reload();
  }

  // --- zgodność z sędzią ---

  protected readonly evaluationOptions = computed(() =>
    (this.evaluations.value() ?? []).map((e) => ({
      id: e.id,
      label: `${formatDateTime(e.createdAt)} · ${e.judge.model} · ${e.mode === 'listwise' ? 'naraz' : 'parami'}`,
    })),
  );

  protected selectEvaluation(id: string): void {
    this.judgeEvaluationId.set(id);
  }

  protected readonly agreement = computed(() => {
    const evaluation = this.judgeEvaluation();
    const run = this.selectedRun();
    if (!evaluation || !run) return undefined;
    const result = agreement(this.ratingList(), evaluation);
    const configName = (id: string) => {
      const index = run.configs.findIndex((c) => c.id === id);
      return `#${index + 1} ${run.configs[index]?.model ?? '?'}`;
    };
    const winnerName = (id: string) => (id === 'tie' ? 'remis' : configName(id));
    const promptName = (id: string) => {
      const index = run.prompts.findIndex((p) => p.id === id);
      return `${index + 1}. ${excerpt(run.prompts[index]?.text ?? '', 50)}`;
    };
    const agreeCount = result.winners.filter((w) => w.agree).length;
    return {
      winnerText:
        result.winnerAgreement === undefined
          ? '—'
          : `${formatPercent(result.winnerAgreement)} (${agreeCount} z ${result.winners.length})`,
      spearmanText: result.spearman === undefined ? '—' : formatNumber(result.spearman, 2),
      pairCount: result.pairs.length,
      meanDiffText: result.meanAbsDiff === undefined ? '—' : formatNumber(result.meanAbsDiff, 1),
      points: result.pairs.map((p): ScatterPoint => ({
        x: p.human,
        y: p.judge,
        series: run.configs.findIndex((c) => c.id === p.configId),
        label: `${configName(p.configId)} · ${promptName(p.promptId)} · moja ${p.human}, sędzia ${formatScore(p.judge)}`,
      })),
      series: run.configs.map((c, i) => ({ name: `#${i + 1} ${c.model}`, series: i })),
      disagreements: result.disagreements.map((p) => ({
        prompt: promptName(p.promptId),
        model: configName(p.configId),
        human: p.human,
        judge: formatScore(p.judge),
        diff: formatNumber(p.judge - p.human, 1),
        comment: p.comment,
      })),
      winners: result.winners.map((w) => ({
        prompt: promptName(w.promptId),
        compared:
          w.configIds.length === run.configs.length
            ? 'wszystkie'
            : w.configIds.map(configName).join(' vs '),
        human: winnerName(w.human),
        judge: winnerName(w.judge),
        agree: w.agree,
      })),
    };
  });

  protected readonly formatScore = formatScore;

  protected value(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }
}

import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { ArenaStore } from '../arena/arena-store';
import { isChatModel } from '../core/model-facts';
import { OllamaClient, streamingBody } from '../core/ollama-client';
import { JudgeStore } from '../judge/judge-store';
import { ExplainBox } from '../shared/explain-box';
import { ExperimentRunner, outcomesOf } from './experiment-runner';
import { ExperimentDefinition, EXPERIMENTS } from './experiments';

const RUN_STATUS = {
  running: 'trwa',
  done: 'gotowe',
  stopped: 'przerwano',
  error: 'błąd',
} as const;

@Component({
  selector: 'app-experiments-page',
  imports: [ExplainBox],
  templateUrl: './experiments-page.html',
  styleUrl: './experiments-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExperimentsPage {
  private readonly ollama = inject(OllamaClient);
  protected readonly runner = inject(ExperimentRunner);
  private readonly arena = inject(ArenaStore);
  private readonly judge = inject(JudgeStore);

  private readonly installed = resource({
    loader: ({ abortSignal }) => this.ollama.listModels(abortSignal),
  });
  protected readonly modelsError = computed(() => this.installed.error()?.message);

  private readonly chatModels = computed(() =>
    this.installed.hasValue()
      ? this.installed
          .value()
          .filter(isChatModel)
          .map((m) => ({ name: m.name, thinking: !!m.capabilities?.includes('thinking') }))
      : [],
  );

  /** Inna praca na Ollamie zaburzyłaby pomiary czasu. */
  private readonly otherWork = computed(() => {
    if (this.arena.running()) return 'Trwa runda w arenie — pomiary byłyby zaburzone.';
    if (this.judge.running()) return 'Sędzia pracuje — pomiary byłyby zaburzone.';
    return undefined;
  });

  protected readonly cards = computed(() =>
    EXPERIMENTS.map((definition) => {
      const models = this.chatModels()
        .filter((m) => !definition.needsThinking || m.thinking)
        .map((m) => m.name);
      const saved = this.runner.settings()[definition.id];
      const model = saved && models.includes(saved.model) ? saved.model : (models[0] ?? '');
      const prompt = saved?.prompt || definition.defaultPrompt || '';
      const run = this.runner.runs()[definition.id];
      const outcomes = outcomesOf(run);
      const counted = (run?.steps ?? []).filter((s) => !s.step.warmup);
      const finished = counted.filter((s) => s.state && s.state.status !== 'streaming').length;
      return {
        definition,
        models,
        model,
        prompt,
        hasPrompt: definition.defaultPrompt !== undefined,
        running: this.runner.current() === definition.id,
        status: run
          ? `${RUN_STATUS[run.status]} · kroki ${finished}/${counted.length} · ${run.model}`
          : '',
        note: run?.note,
        error: run?.status === 'error' ? run.error : undefined,
        report: outcomes.length > 0 ? definition.report(outcomes) : undefined,
        raw: (run?.steps ?? []).map((s) => ({
          label: s.step.label,
          request: JSON.stringify(streamingBody(s.step.request), null, 2),
          final: s.state?.final ? JSON.stringify(s.state.final, null, 2) : '(brak)',
        })),
        blocker: this.blocker(definition, model, prompt),
      };
    }),
  );

  private blocker(definition: ExperimentDefinition, model: string, prompt: string) {
    if (this.runner.running()) return 'Trwa inny eksperyment.';
    const other = this.otherWork();
    if (other) return other;
    if (!model) {
      return definition.needsThinking
        ? 'Nie masz modelu z thinkingiem (np. qwen3).'
        : 'Brak modelu do czatu.';
    }
    if (definition.defaultPrompt !== undefined && !prompt.trim()) return 'Wpisz prompt.';
    return undefined;
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  protected save(definition: ExperimentDefinition, model: string, prompt: string): void {
    this.runner.updateSetting(definition.id, { model, prompt });
  }

  protected start(definition: ExperimentDefinition, model: string, prompt: string): void {
    if (this.blocker(definition, model, prompt)) return;
    void this.runner.start(definition, { model, prompt });
  }
}

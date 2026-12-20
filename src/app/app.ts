import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { JudgeRunner } from './judge/judge-runner';
import { SuiteRunner } from './suites/suite-runner';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  private readonly runner = inject(SuiteRunner);
  private readonly judge = inject(JudgeRunner);

  protected readonly links = [
    { path: '/models', label: 'Modele' },
    { path: '/arena', label: 'Arena' },
    { path: '/suites', label: 'Zestawy' },
    { path: '/history', label: 'Historia' },
    { path: '/judge', label: 'Sędzia' },
    { path: '/ratings', label: 'Moje oceny' },
    { path: '/lab', label: 'Laboratorium' },
    { path: '/summary', label: 'Podsumowanie' },
  ];

  /** Przebieg zestawu trwa także wtedy, gdy oglądasz inny widok. */
  protected readonly suiteProgress = computed(() => {
    const run = this.runner.run();
    if (!this.runner.running() || !run) return undefined;
    const total = run.prompts.length * run.configs.length;
    return { id: run.id, text: `${run.name}: ${run.generations.length}/${total}` };
  });

  /** Ocena sędziego (albo eksperyment laboratorium) też trwa w tle. */
  protected readonly judgeProgress = computed(() => {
    const evaluation = this.judge.evaluation();
    if (!this.judge.running() || !evaluation) return undefined;
    const { index, total } = this.judge.queue();
    const queue = total > 1 ? ` (ocena ${index + 1}/${total})` : '';
    return {
      runId: evaluation.runId,
      lab: evaluation.purpose === 'lab',
      text: `Sędzia: ${evaluation.verdicts.length}/${evaluation.planned}${queue}`,
    };
  });
}

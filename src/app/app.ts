import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ArenaStore } from './arena/arena-store';
import { ExperimentRunner } from './experiments/experiment-runner';
import { EXPERIMENTS } from './experiments/experiments';
import { JudgeStore } from './judge/judge-store';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  private readonly arena = inject(ArenaStore);
  private readonly judge = inject(JudgeStore);
  private readonly experiments = inject(ExperimentRunner);

  protected readonly links = [
    { path: '/models', label: 'Modele' },
    { path: '/arena', label: 'Arena' },
    { path: '/judge', label: 'Sędzia' },
    { path: '/experiments', label: 'Eksperymenty' },
  ];

  /** Generowanie trwa także wtedy, gdy oglądasz inny widok — pasek pokazuje, co pracuje. */
  protected readonly activity = computed(() => {
    if (this.arena.running()) return { path: '/arena', text: 'Arena generuje' };
    if (this.judge.running()) return { path: '/judge', text: 'Sędzia pracuje' };
    const current = this.experiments.current();
    if (current) {
      const title = EXPERIMENTS.find((e) => e.id === current)?.title ?? current;
      return { path: '/experiments', text: `Eksperyment: ${title}` };
    }
    return undefined;
  });
}

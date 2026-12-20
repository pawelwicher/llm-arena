import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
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

  protected readonly links = [
    { path: '/models', label: 'Modele' },
    { path: '/arena', label: 'Arena' },
    { path: '/suites', label: 'Zestawy' },
    { path: '/history', label: 'Historia' },
  ];

  /** Przebieg zestawu trwa także wtedy, gdy oglądasz inny widok. */
  protected readonly suiteProgress = computed(() => {
    const run = this.runner.run();
    if (!this.runner.running() || !run) return undefined;
    const total = run.prompts.length * run.configs.length;
    return { id: run.id, text: `${run.name}: ${run.generations.length}/${total}` };
  });
}

import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Zwijana ramka „Co tu widać?” z krótkim wyjaśnieniem pojęcia, którego dotyczy widok. */
@Component({
  selector: 'app-explain-box',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details>
      <summary>Co tu widać?</summary>
      <div class="body"><ng-content /></div>
    </details>
  `,
  styles: `
    details {
      border: 1px solid var(--accent-border);
      background: var(--accent-bg);
      border-radius: var(--radius);
      padding: 0.5rem 0.9rem;
      margin-block: 0.75rem 1.25rem;
    }
    summary {
      cursor: pointer;
      font-weight: 600;
      color: var(--accent);
    }
    .body {
      max-width: 75ch;
      line-height: 1.55;
    }
  `,
})
export class ExplainBox {}

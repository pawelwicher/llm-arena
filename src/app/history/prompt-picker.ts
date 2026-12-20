import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { SuitePrompt } from '../core/domain';
import { excerpt } from '../shared/format';

/** Wybór promptu przebiegu i jego pełna treść (z system promptem, wzorcem i kryteriami). */
@Component({
  selector: 'app-prompt-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (tabs().length > 1) {
      <div class="tabs" role="tablist">
        @for (tab of tabs(); track tab.id) {
          <button
            type="button"
            role="tab"
            [attr.aria-selected]="tab.active"
            [class.active]="tab.active"
            [title]="tab.title"
            (click)="selected.emit(tab.id)"
          >
            {{ tab.label }}
          </button>
        }
      </div>
    }
    @if (prompt(); as prompt) {
      <div class="prompt">
        @if (prompt.category) {
          <span class="chip">{{ prompt.category }}</span>
        }
        <pre>{{ prompt.text }}</pre>
        @if (prompt.system) {
          <p class="extra"><strong>System prompt promptu:</strong> {{ prompt.system }}</p>
        }
        @if (prompt.reference || prompt.criteria) {
          <details>
            <summary>Odpowiedź wzorcowa i kryteria (dla sędziego)</summary>
            @if (prompt.reference) {
              <p class="extra"><strong>Wzorzec:</strong></p>
              <pre>{{ prompt.reference }}</pre>
            }
            @if (prompt.criteria) {
              <p class="extra"><strong>Kryteria:</strong> {{ prompt.criteria }}</p>
            }
          </details>
        }
      </div>
    }
  `,
  styles: `
    .tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
      margin-bottom: 0.75rem;
    }
    .tabs button {
      font-size: 0.85rem;
      padding: 0.2rem 0.6rem;
    }
    .tabs button.active {
      background: var(--accent-bg);
      border-color: var(--accent);
      font-weight: 600;
    }
    .prompt pre {
      font-family: inherit;
      font-size: 0.95rem;
      margin: 0.4rem 0;
    }
    .extra {
      font-size: 0.85rem;
      margin: 0.4rem 0;
    }
    summary {
      cursor: pointer;
      color: var(--accent);
      font-size: 0.85rem;
    }
  `,
})
export class PromptPicker {
  readonly prompts = input.required<SuitePrompt[]>();
  readonly selectedId = input<string>();
  readonly selected = output<string>();

  protected readonly tabs = computed(() =>
    this.prompts().map((prompt, i) => ({
      id: prompt.id,
      label: `${i + 1}. ${prompt.category || excerpt(prompt.text, 20)}`,
      title: excerpt(prompt.text, 160),
      active: prompt.id === this.selectedId(),
    })),
  );

  protected readonly prompt = computed(() =>
    this.prompts().find((prompt) => prompt.id === this.selectedId()),
  );
}

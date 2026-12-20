import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { createPrompt, Suite, SuitePrompt } from '../core/domain';

type PromptField = Exclude<keyof SuitePrompt, 'id'>;

const CATEGORY_SUGGESTIONS = [
  'fakt',
  'matematyka',
  'logika',
  'kod',
  'streszczenie',
  'format',
  'kreatywne',
  'podchwytliwe',
  'nie wiem',
];

/** Edycja kopii zestawu: każda zmiana emituje nowy obiekt, zapis należy do strony. */
@Component({
  selector: 'app-suite-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <label for="suite-name">Nazwa zestawu</label>
    <input id="suite-name" [value]="suite().name" (input)="setName(value($event))" />

    <datalist id="prompt-categories">
      @for (category of categories(); track category) {
        <option [value]="category"></option>
      }
    </datalist>

    <ol class="prompts">
      @for (row of rows(); track row.prompt.id; let i = $index, first = $first, last = $last) {
        <li>
          <div class="head">
            <span class="index">{{ i + 1 }}.</span>
            <input
              class="category"
              list="prompt-categories"
              placeholder="kategoria"
              aria-label="Kategoria"
              [value]="row.prompt.category"
              (input)="update(i, 'category', value($event))"
            />
            <button type="button" (click)="move(i, -1)" [disabled]="first" aria-label="W górę">
              ↑
            </button>
            <button type="button" (click)="move(i, 1)" [disabled]="last" aria-label="W dół">
              ↓
            </button>
            <button type="button" (click)="remove(i)">Usuń</button>
          </div>
          <textarea
            rows="3"
            placeholder="Treść promptu"
            aria-label="Treść promptu"
            [value]="row.prompt.text"
            (input)="update(i, 'text', value($event))"
          ></textarea>
          <details [open]="row.hasExtras">
            <summary>System prompt, odpowiedź wzorcowa, kryteria</summary>
            <label [for]="row.prompt.id + '-system'">
              System prompt — doklejany po system prompcie kolumny
            </label>
            <textarea
              rows="2"
              [id]="row.prompt.id + '-system'"
              [value]="row.prompt.system"
              (input)="update(i, 'system', value($event))"
            ></textarea>
            <label [for]="row.prompt.id + '-reference'">
              Odpowiedź wzorcowa — model jej nie widzi, dostanie ją sędzia
            </label>
            <textarea
              rows="2"
              [id]="row.prompt.id + '-reference'"
              [value]="row.prompt.reference"
              (input)="update(i, 'reference', value($event))"
            ></textarea>
            <label [for]="row.prompt.id + '-criteria'"
              >Kryteria oceny — też tylko dla sędziego</label
            >
            <textarea
              rows="2"
              [id]="row.prompt.id + '-criteria'"
              [value]="row.prompt.criteria"
              (input)="update(i, 'criteria', value($event))"
            ></textarea>
          </details>
        </li>
      }
    </ol>
    <button type="button" (click)="add()">Dodaj prompt</button>
  `,
  styles: `
    #suite-name {
      font-size: 1.05rem;
      font-weight: 600;
      margin-bottom: 1rem;
    }
    .prompts {
      list-style: none;
      padding: 0;
      margin: 0 0 0.75rem;
    }
    li {
      border-top: 1px solid var(--border);
      padding: 0.75rem 0;
    }
    .head {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin-bottom: 0.4rem;
    }
    .index {
      font-weight: 600;
      min-width: 1.5rem;
    }
    .category {
      max-width: 12rem;
      margin-right: auto;
    }
    .head button {
      font-size: 0.8rem;
      padding: 0.15rem 0.5rem;
    }
    details {
      margin-top: 0.4rem;
    }
    summary {
      cursor: pointer;
      color: var(--accent);
      font-size: 0.85rem;
    }
    details label {
      margin-top: 0.5rem;
    }
  `,
})
export class SuiteEditor {
  readonly suite = input.required<Suite>();
  readonly changed = output<Suite>();

  protected readonly rows = computed(() =>
    this.suite().prompts.map((prompt) => ({
      prompt,
      hasExtras: !!(prompt.system || prompt.reference || prompt.criteria),
    })),
  );

  protected readonly categories = computed(() =>
    [
      ...new Set([...CATEGORY_SUGGESTIONS, ...this.suite().prompts.map((p) => p.category.trim())]),
    ].filter((category) => category.length > 0),
  );

  protected setName(name: string): void {
    this.changed.emit({ ...this.suite(), name });
  }

  protected update(index: number, field: PromptField, value: string): void {
    this.emitPrompts(
      this.suite().prompts.map((p, i) => (i === index ? { ...p, [field]: value } : p)),
    );
  }

  protected move(index: number, delta: number): void {
    const prompts = [...this.suite().prompts];
    const [prompt] = prompts.splice(index, 1);
    prompts.splice(index + delta, 0, prompt);
    this.emitPrompts(prompts);
  }

  protected remove(index: number): void {
    this.emitPrompts(this.suite().prompts.filter((_, i) => i !== index));
  }

  protected add(): void {
    this.emitPrompts([...this.suite().prompts, createPrompt()]);
  }

  protected value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  private emitPrompts(prompts: SuitePrompt[]): void {
    this.changed.emit({ ...this.suite(), prompts });
  }
}

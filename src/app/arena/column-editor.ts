import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  resource,
} from '@angular/core';
import { ColumnConfig, OptionKey } from '../core/column-config';
import { maxContextLength, parseModelfileParameters, thinkOptions } from '../core/model-facts';
import { InstalledModel, ThinkValue } from '../core/ollama-api';
import { OllamaClient } from '../core/ollama-client';
import { formatInteger } from '../shared/format';

interface OptionField {
  key: OptionKey;
  label: string;
  step: number;
  min?: number;
  max?: number;
  /** Krótkie wyjaśnienie parametru (dymek). */
  hint: string;
}

const OPTION_FIELDS: OptionField[] = [
  {
    key: 'temperature',
    label: 'temperature',
    step: 0.1,
    min: 0,
    max: 2,
    hint: 'Losowość wyboru tokenów. 0 = zawsze najbardziej prawdopodobny token — wtedy seed nic nie zmienia.',
  },
  {
    key: 'top_p',
    label: 'top_p',
    step: 0.05,
    min: 0,
    max: 1,
    hint: 'Losowanie tylko spośród najbardziej prawdopodobnych tokenów, których prawdopodobieństwa sumują się do top_p.',
  },
  {
    key: 'seed',
    label: 'seed',
    step: 1,
    hint: 'Ziarno losowania. Ten sam seed przy temperature > 0 powtarza odpowiedź (ten sam sprzęt, wersja i ustawienia).',
  },
  {
    key: 'num_ctx',
    label: 'num_ctx',
    step: 1024,
    min: 512,
    hint: 'Okno kontekstu w tokenach (prompt + odpowiedź). Zmiana wymaga ponownego załadowania modelu.',
  },
  {
    key: 'num_predict',
    label: 'num_predict',
    step: 64,
    min: -1,
    hint: 'Limit generowanych tokenów — wlicza się w niego także thinking. Za mały limit = pusta odpowiedź.',
  },
];

@Component({
  selector: 'app-column-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="head">
      <span class="swatch" [style.background]="'var(--series-' + (index() + 1) + ')'"></span>
      <h2>Kolumna {{ index() + 1 }}</h2>
      <button type="button" (click)="duplicated.emit()" [disabled]="disabled() || !canDuplicate()">
        Duplikuj
      </button>
      <button type="button" (click)="removed.emit()" [disabled]="disabled() || !canRemove()">
        Usuń
      </button>
    </div>
    <fieldset [disabled]="disabled()">
      <label>
        Model
        <select (change)="setModel(selectValue($event))">
          <option value="" [selected]="!config().model" disabled>— wybierz model —</option>
          @for (model of models(); track model.name) {
            <option [value]="model.name" [selected]="model.name === config().model">
              {{ model.name }} ({{ model.details.parameter_size }})
            </option>
          }
        </select>
      </label>

      @if (thinkChoices().length > 0) {
        <label title="Czy model ma najpierw „pomyśleć” (osobny tekst thinking), zanim odpowie.">
          think
          <select (change)="setThink(selectValue($event))">
            <option value="" [selected]="config().think === undefined">
              domyślnie modelu ({{ thinkDefault() }})
            </option>
            @for (value of thinkChoices(); track value) {
              <option [value]="value" [selected]="config().think === value">{{ value }}</option>
            }
          </select>
        </label>
      }

      <div class="options">
        @for (field of fields; track field.key) {
          <label [title]="field.hint">
            {{ field.label }}
            <input
              type="number"
              [step]="field.step"
              [attr.min]="field.min"
              [attr.max]="field.max"
              [value]="config().options[field.key] ?? ''"
              [placeholder]="placeholders()[field.key]"
              (change)="setOption(field.key, inputValue($event))"
            />
          </label>
        }
      </div>
      <p class="muted defaults-note">
        Puste pole = wartość z Modelfile (podpowiedź w polu) albo domyślna Ollamy.
        @if (maxContext(); as max) {
          Model obsługuje kontekst do {{ max }} tokenów.
        }
      </p>

      <label>
        System prompt
        <textarea
          rows="2"
          [value]="config().system"
          placeholder="(brak)"
          (change)="setSystem(inputValue($event))"
        ></textarea>
      </label>
    </fieldset>
  `,
  styles: `
    :host {
      display: block;
    }
    .head {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin-bottom: 0.6rem;
    }
    .head h2 {
      flex: 1;
    }
    .head button {
      font-size: 0.8rem;
      padding: 0.15rem 0.5rem;
    }
    .swatch {
      width: 12px;
      height: 12px;
      border-radius: 3px;
    }
    fieldset > label,
    .options {
      margin-bottom: 0.5rem;
    }
    .options {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(6.5rem, 1fr));
      gap: 0.4rem 0.5rem;
    }
    .defaults-note {
      font-size: 0.78rem;
      margin: -0.2rem 0 0.5rem;
    }
  `,
})
export class ColumnEditor {
  private readonly ollama = inject(OllamaClient);

  readonly config = input.required<ColumnConfig>();
  readonly index = input.required<number>();
  readonly models = input.required<InstalledModel[]>();
  readonly disabled = input(false);
  readonly canRemove = input(true);
  readonly canDuplicate = input(true);

  readonly changed = output<ColumnConfig>();
  readonly removed = output<void>();
  readonly duplicated = output<void>();

  protected readonly fields = OPTION_FIELDS;

  /** Szczegóły wybranego modelu: obsługiwane wartości think i domyślne parametry z Modelfile. */
  private readonly details = resource({
    params: () => this.config().model || undefined,
    loader: ({ params, abortSignal }) => this.ollama.showModel(params, abortSignal),
  });

  protected readonly thinkChoices = computed(() =>
    this.details.hasValue() ? thinkOptions(this.details.value()) : [],
  );

  protected readonly thinkDefault = computed(() =>
    this.details.hasValue() ? String(this.details.value().thinking?.default ?? '?') : '?',
  );

  protected readonly placeholders = computed((): Record<OptionKey, string> => {
    const show = this.details.hasValue() ? this.details.value() : undefined;
    const defaults = new Map(
      parseModelfileParameters(show?.parameters).map((p) => [p.name, p.value]),
    );
    return {
      temperature: defaults.get('temperature') ?? 'domyślnie',
      top_p: defaults.get('top_p') ?? 'domyślnie',
      seed: 'losowy',
      num_ctx: 'domyślnie',
      num_predict: 'bez limitu',
    };
  });

  protected readonly maxContext = computed(() => {
    const value = this.details.hasValue() ? maxContextLength(this.details.value()) : undefined;
    return value === undefined ? undefined : formatInteger(value);
  });

  protected selectValue(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }

  protected inputValue(event: Event): string {
    return (event.target as HTMLInputElement | HTMLTextAreaElement).value;
  }

  protected setModel(model: string): void {
    // Nowy model może nie obsługiwać thinkingu (think: true dałby HTTP 400) — wracamy do domyślnego.
    const { think: _think, ...rest } = this.config();
    this.changed.emit({ ...rest, model });
  }

  protected setThink(raw: string): void {
    const { think: _think, ...rest } = this.config();
    this.changed.emit(raw === '' ? rest : { ...rest, think: parseThink(raw) });
  }

  protected setOption(key: OptionKey, raw: string): void {
    const value = raw.trim() === '' ? undefined : Number(raw);
    const options = { ...this.config().options };
    if (value === undefined || !Number.isFinite(value)) delete options[key];
    else options[key] = value;
    this.changed.emit({ ...this.config(), options });
  }

  protected setSystem(system: string): void {
    this.changed.emit({ ...this.config(), system });
  }
}

function parseThink(raw: string): ThinkValue {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return raw;
}

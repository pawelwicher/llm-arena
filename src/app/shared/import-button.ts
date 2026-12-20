import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { Database } from '../core/db';
import { errorMessage } from '../core/ollama-client';
import { describeImport, ImportReport, parseExport } from '../core/transfer';

/** Import pliku eksportu (zestawy, przebiegi i ich oceny). Rekord o tym samym id zastępuje istniejący. */
@Component({
  selector: 'app-import-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <input #file type="file" accept=".json,application/json" hidden (change)="read($event)" />
    <button type="button" (click)="file.click()">Importuj JSON</button>
    @if (message(); as message) {
      <p [class]="message.ok ? 'muted' : 'error'">{{ message.text }}</p>
    }
  `,
  styles: `
    p {
      margin: 0.5rem 0 0;
      font-size: 0.85rem;
    }
  `,
})
export class ImportButton {
  private readonly db = inject(Database);
  readonly imported = output<ImportReport>();
  protected readonly message = signal<{ ok: boolean; text: string } | undefined>(undefined);

  protected async read(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    let value: unknown;
    try {
      value = JSON.parse(await file.text());
    } catch {
      this.message.set({ ok: false, text: `${file.name}: to nie jest poprawny JSON.` });
      return;
    }
    const parsed = parseExport(value);
    if (!parsed.ok) {
      this.message.set({ ok: false, text: `${file.name}: ${parsed.error}` });
      return;
    }
    try {
      const report = await this.db.importData(parsed.data);
      this.message.set({ ok: true, text: describeImport(report) });
      this.imported.emit(report);
    } catch (error) {
      this.message.set({
        ok: false,
        text: `Zapis do bazy nie powiódł się: ${errorMessage(error)}`,
      });
    }
  }
}

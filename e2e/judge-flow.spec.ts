import { expect, test } from '@playwright/test';
import { mockOllama } from './ollama-mock';

// Kolumny areny są konfiguracjami zestawu — ustawiamy je w localStorage, zanim aplikacja wystartuje.
const COLUMNS = [
  { id: 'c-gemma', model: 'gemma3:4b', system: '', options: {} },
  { id: 'c-llama', model: 'llama3.2:3b', system: '', options: {} },
];

test('suite run → judge with a retry → my blind rating → summary', async ({ page }) => {
  const ollama = await mockOllama(page, { brokenFirstVerdict: true });
  await page.addInitScript((columns) => {
    if (!localStorage.getItem('werdykt.arena.columns')) {
      localStorage.setItem('werdykt.arena.columns', columns);
    }
  }, JSON.stringify(COLUMNS));

  // 1. Przykładowy zestaw (8 promptów) na dwóch konfiguracjach.
  await page.goto('/suites');
  await page.getByRole('button', { name: 'Uruchom (16 odpowiedzi)' }).click();
  await expect(page.getByRole('heading', { name: /16 z 16/ })).toBeVisible();
  await page.getByRole('link', { name: 'Otwórz przebieg w historii' }).click();

  // 2. Sędzia: qwen3:8b ocenia obie odpowiedzi na każdy prompt naraz.
  await page.getByRole('link', { name: 'Oceń sędzią' }).click();
  await page.getByRole('combobox', { name: /^Model/ }).selectOption('qwen3:8b');
  await page.getByRole('button', { name: 'Oceń przebieg' }).click();

  const evaluation = page.locator('app-evaluation-view');
  await expect(evaluation.locator('.progress')).toContainText('Werdykty: 8 udanych z 8');
  await expect(evaluation.locator('.progress')).toContainText('ponowienia: 1');
  const rows = evaluation.locator('table').first().locator('tbody tr');
  await expect(rows.filter({ hasText: 'gemma3:4b' })).toContainText('9,0');
  await expect(rows.filter({ hasText: 'llama3.2:3b' })).toContainText('5,0');

  // Ponowienie dokleja do rozmowy zepsutą odpowiedź i opis błędu — przy temperature 0
  // identyczne żądanie dałoby ten sam zły wynik.
  const judgeCalls = ollama.chats.filter((chat) => chat.format !== undefined);
  expect(judgeCalls).toHaveLength(9);
  const retry = judgeCalls[1];
  expect(retry.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
  expect(retry.messages[3].content).toContain('JSON');

  // 3. Moja ocena na ślepo: modele odsłaniają się dopiero po zapisaniu.
  await page.getByRole('link', { name: 'Moje oceny' }).click();
  const answers = page.locator('article');
  await expect(answers).toHaveCount(2);
  // Treść atrapy zawiera nazwę modelu (po niej ocenia atrapa sędziego), więc sprawdzamy nagłówki.
  await expect(answers.locator('header')).toHaveCount(2);
  await expect(answers.locator('header').filter({ hasText: /gemma|llama/ })).toHaveCount(0);
  await page
    .getByRole('radiogroup', { name: 'Ocena odpowiedzi A' })
    .getByRole('radio', { name: '7' })
    .click();
  await page
    .getByRole('radiogroup', { name: 'Ocena odpowiedzi B' })
    .getByRole('radio', { name: '4' })
    .click();
  await page.getByRole('button', { name: 'Zapisz i odsłoń modele' }).click();
  await expect(answers.filter({ hasText: 'gemma3:4b' })).toContainText('Sędzia: 9,0');
  await expect(answers.filter({ hasText: 'llama3.2:3b' })).toContainText('Sędzia: 5,0');

  // 4. Podsumowanie łączy sędziego, moją ocenę i szybkość.
  await page.getByRole('link', { name: 'Podsumowanie' }).click();
  const summary = page.locator('app-summary-page tbody tr');
  await expect(summary.filter({ hasText: 'gemma3:4b' })).toContainText('100% z 8 werdyktów');
  await expect(summary.filter({ hasText: 'llama3.2:3b' })).toContainText('0% z 8 werdyktów');
  await expect(summary.filter({ hasText: 'gemma3:4b' })).toContainText('100,0 tok/s');
});

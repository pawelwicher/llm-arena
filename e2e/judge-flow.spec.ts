import { expect, Page, test } from '@playwright/test';
import { mockOllama } from './ollama-mock';

function section(page: Page, heading: string) {
  return page.locator('section', { has: page.getByRole('heading', { name: heading }) });
}

test('two models answer → my blind pick → judge with a retry reveals the models', async ({
  page,
}) => {
  const ollama = await mockOllama(page, { brokenFirstVerdict: true });
  await page.goto('/judge');

  // 1. Pytanie, dwa modele odpowiadające i sędzia.
  const question = section(page, 'Pytanie i modele');
  await question.getByLabel('Pytanie — dostają je oba modele').fill('Ile to 2+2?');
  await question.getByRole('combobox', { name: /^Model 1/ }).selectOption('gemma3:4b');
  await question.getByRole('combobox', { name: /^Model 2/ }).selectOption('llama3.2:3b');
  await section(page, 'Model sędziego')
    .getByRole('combobox', { name: /^Model/ })
    .selectOption('qwen3:8b');
  await question.getByRole('button', { name: 'Generuj odpowiedzi' }).click();

  // 2. Odpowiedzi A i B bez nazw modeli. Treść atrapy zawiera nazwę modelu (po niej ocenia
  //    atrapa sędziego), więc sprawdzamy nagłówki, a etykietę gemmy odczytujemy z treści.
  const answers = section(page, 'Odpowiedzi').locator('article');
  await expect(answers).toHaveCount(2);
  await expect(answers.locator('header').filter({ hasText: 'gotowe' })).toHaveCount(2);
  await expect(answers.locator('header').filter({ hasText: /gemma|llama/ })).toHaveCount(0);
  const gemmaHeader = await answers
    .filter({ hasText: 'gemma3:4b' })
    .locator('header strong')
    .innerText();
  const gemmaLabel = gemmaHeader.replace('Odpowiedź ', '');

  await page
    .getByRole('radiogroup', { name: 'Twój typ' })
    .getByRole('radio', { name: gemmaLabel, exact: true })
    .check();
  await page.getByRole('button', { name: 'Oceń', exact: true }).click();

  // 3. Werdykt po ponowieniu: atrapa daje gemmie 9, llamie 5; modele są już odsłonięte.
  const verdict = section(page, 'Werdykt');
  await expect(verdict).toContainText('prób: 2');
  const rows = verdict.locator('tbody tr');
  await expect(rows.filter({ hasText: 'gemma3:4b' })).toContainText('9,0');
  await expect(rows.filter({ hasText: 'llama3.2:3b' })).toContainText('5,0');
  await expect(rows.filter({ hasText: 'gemma3:4b' })).toContainText('zwycięzca');
  await expect(verdict).toContainText(`Twój typ (${gemmaLabel}) zgadza się z sędzią.`);
  await expect(answers.locator('header').filter({ hasText: /gemma3:4b|llama3.2:3b/ })).toHaveCount(
    2,
  );

  // Odpowiadające modele dostały samo pytanie; sędzia — oba teksty i JSON Schema w `format`.
  const answerCalls = ollama.chats.filter((chat) => chat.messages.length > 0 && !chat.format);
  expect(answerCalls.map((chat) => chat.model).sort()).toEqual(['gemma3:4b', 'llama3.2:3b']);
  expect(answerCalls[0].messages).toEqual([{ role: 'user', content: 'Ile to 2+2?' }]);

  // Ponowienie dokleja do rozmowy zepsutą odpowiedź i opis błędu — przy temperature 0
  // identyczne żądanie dałoby ten sam zły wynik.
  const judgeCalls = ollama.chats.filter((chat) => chat.format !== undefined);
  expect(judgeCalls).toHaveLength(2);
  expect(judgeCalls[1].messages.map((m) => m.role)).toEqual([
    'system',
    'user',
    'assistant',
    'user',
  ]);
  expect(judgeCalls[1].messages[3].content).toContain('JSON');
});

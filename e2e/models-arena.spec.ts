import { expect, test } from '@playwright/test';
import { answerOf, mockOllama } from './ollama-mock';

test('lists installed models and shows facts from /api/show', async ({ page }) => {
  await mockOllama(page);
  await page.goto('/models');

  for (const name of ['qwen3:8b', 'gemma3:4b', 'llama3.2:3b']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'qwen3:8b', exact: true }).click();

  const details = page.locator('section', { has: page.getByRole('heading', { name: /qwen3:8b/ }) });
  await expect(details).toContainText('40 960');
  await expect(details).toContainText('temperature');
});

test('streams two models side by side and shows stats and the raw exchange', async ({ page }) => {
  const ollama = await mockOllama(page);
  await page.goto('/arena');

  const editors = page.locator('app-column-editor');
  await editors.nth(0).getByLabel('Model').selectOption('gemma3:4b');
  await editors.nth(1).getByLabel('Model').selectOption('llama3.2:3b');
  await page.getByLabel('Prompt — ten sam dla wszystkich kolumn').fill('Ile to 2+2?');
  await page.getByRole('button', { name: 'Uruchom', exact: true }).click();

  const outputs = page.locator('app-column-output');
  await expect(outputs.nth(0).locator('pre.answer')).toHaveText(answerOf('gemma3:4b'));
  await expect(outputs.nth(1).locator('pre.answer')).toHaveText(answerOf('llama3.2:3b'));
  await expect(outputs.nth(0)).toContainText('gotowe');
  // 50 tokenów w 500 ms czasu generowania (eval_duration w ns).
  await expect(outputs.nth(0)).toContainText('100,0 tok/s');

  await outputs
    .nth(0)
    .getByText(/Surowa komunikacja/)
    .click();
  await expect(outputs.nth(0)).toContainText('POST /api/chat');
  await expect(outputs.nth(0)).toContainText('"done_reason":"stop"');

  const sent = ollama.chats.filter((chat) => chat.messages.length > 0);
  expect(sent.map((chat) => chat.model).sort()).toEqual(['gemma3:4b', 'llama3.2:3b']);
  expect(sent[0].messages.at(-1)).toEqual({ role: 'user', content: 'Ile to 2+2?' });
});

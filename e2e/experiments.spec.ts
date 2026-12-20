import { expect, test } from '@playwright/test';
import { mockOllama } from './ollama-mock';

test('temperature and seed experiment sends five requests and explains the results', async ({
  page,
}) => {
  const ollama = await mockOllama(page);
  await page.goto('/experiments');

  const card = page.locator('section', {
    has: page.getByRole('heading', { name: 'Temperatura i seed' }),
  });
  await card.getByRole('combobox', { name: /^Model/ }).selectOption('gemma3:4b');
  await card.getByRole('button', { name: 'Uruchom' }).click();

  await expect(card.locator('tbody tr')).toHaveCount(5);
  await expect(card).toContainText('temperature 0, seed 1 i 2: identyczne');
  await expect(card).toContainText('temperature 1, dwa razy seed 1: identyczne');
  await expect(card).toContainText('temperature 1, seed 1 i 2: różne');

  // Najpierw rozgrzewka (1 token), potem żądania różniące się tylko temperaturą i ziarnem;
  // gemma3 nie myśli, więc bez `think`.
  const [warmup, ...sent] = ollama.chats.filter((chat) => chat.messages.length > 0);
  expect(warmup.options).toEqual({ num_predict: 1 });
  expect(sent.map((chat) => [chat.options?.['temperature'], chat.options?.['seed']])).toEqual([
    [0, 1],
    [0, 2],
    [1, 1],
    [1, 1],
    [1, 2],
  ]);
  expect([warmup, ...sent].every((chat) => chat.think === undefined)).toBe(true);

  await card.getByText('Surowe żądania i ostatnie linie odpowiedzi').click();
  await expect(card).toContainText('"seed": 2');
});

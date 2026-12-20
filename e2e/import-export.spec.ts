import { expect, Page, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { mockOllama } from './ollama-mock';

/** Najmniejszy poprawny plik: przebieg z jednym promptem, dwiema odpowiedziami i jedną oceną sędziego. */
function exportFile(status = 'done') {
  const configs = [
    { id: 'a', model: 'gemma3:4b', system: '', options: {} },
    { id: 'b', model: 'llama3.2:3b', system: '', options: {} },
  ];
  const generation = (configId: string, model: string) => ({
    promptId: 'p1',
    configId,
    request: { model, messages: [{ role: 'user', content: 'Ile to 2+2?' }] },
    status,
    content: '4',
    thinking: '',
    lineCount: 3,
  });
  return {
    app: 'werdykt',
    version: 2,
    exportedAt: '2026-12-20T12:00:00.000Z',
    suites: [],
    runs: [
      {
        id: 'run-import',
        createdAt: '2026-12-20T11:00:00.000Z',
        name: 'Przebieg z pliku',
        source: 'arena',
        mode: 'parallel',
        configs,
        prompts: [{ id: 'p1', text: 'Ile to 2+2?' }],
        generations: [generation('a', 'gemma3:4b'), generation('b', 'llama3.2:3b')],
      },
    ],
    evaluations: [
      {
        id: 'eval-import',
        runId: 'run-import',
        createdAt: '2026-12-20T11:30:00.000Z',
        purpose: 'main',
        judge: { model: 'qwen3:8b', family: 'qwen3', parameterSize: '8.2B', options: {} },
        families: {},
        criteria: [{ id: 'poprawnosc', name: 'Poprawność', description: '', weight: 1 }],
        mode: 'listwise',
        orderSeed: 1,
        reversed: false,
        planned: 1,
        verdicts: [],
      },
    ],
  };
}

async function importJson(page: Page, content: unknown): Promise<void> {
  await page.locator('app-import-button input[type=file]').setInputFiles({
    name: 'werdykt.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(content)),
  });
}

test('imports a run with its evaluation, replaces it on re-import and exports it back', async ({
  page,
}) => {
  await mockOllama(page);
  await page.goto('/history');

  await importJson(page, exportFile());
  await expect(
    page.getByText('Przebiegi: dodano 1, zastąpiono 0 · Oceny sędziego: dodano 1'),
  ).toBeVisible();
  const row = page.locator('tr', { hasText: 'Przebieg z pliku' });
  await expect(row).toBeVisible();

  await importJson(page, exportFile());
  await expect(
    page.getByText('Przebiegi: dodano 0, zastąpiono 1 · Oceny sędziego: dodano 0, zastąpiono 1'),
  ).toBeVisible();
  await expect(page.locator('tr', { hasText: 'Przebieg z pliku' })).toHaveCount(1);

  const downloading = page.waitForEvent('download');
  await row.getByRole('button', { name: 'eksport' }).click();
  const download = await downloading;
  const path = await download.path();
  const exported: unknown = JSON.parse(await readFile(path, 'utf8'));
  expect(exported).toMatchObject({
    version: 2,
    runs: [{ id: 'run-import' }],
    evaluations: [{ id: 'eval-import' }],
  });
});

test('rejects a broken file and names the wrong field', async ({ page }) => {
  await mockOllama(page);
  await page.goto('/history');

  await importJson(page, exportFile('finished'));

  await expect(page.getByText('runs[0].generations[0].status: oczekiwano')).toBeVisible();
  await expect(page.locator('tr', { hasText: 'Przebieg z pliku' })).toHaveCount(0);
});

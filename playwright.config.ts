import { defineConfig } from '@playwright/test';

// Testy e2e: osobny dev server na porcie 4311 (4200 zostaje do pracy), Ollama zamockowana przez page.route,
// przeglądarka = zainstalowany Chrome (bez pobierania przeglądarek Playwrighta).
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4311',
    channel: 'chrome',
    locale: 'pl-PL',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npx ng serve --port 4311',
    url: 'http://localhost:4311',
    reuseExistingServer: true,
    timeout: 180_000,
  },
});

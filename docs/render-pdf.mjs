// Renderuje docs/architektura.html do PDF w zainstalowanym Chrome: node docs/render-pdf.mjs
import { chromium } from '@playwright/test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const html = fileURLToPath(new URL('./architektura.html', import.meta.url));
const pdf = fileURLToPath(new URL('./architektura.pdf', import.meta.url));

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
await page.goto(pathToFileURL(html).href);
await page.pdf({
  path: pdf,
  format: 'A4',
  printBackground: true,
  preferCSSPageSize: true,
  displayHeaderFooter: true,
  headerTemplate: '<span></span>',
  footerTemplate:
    '<div style="width:100%;font:8px Segoe UI,sans-serif;color:#5f6b7a;padding:0 15mm;display:flex;justify-content:space-between">' +
    '<span>Werdykt — opis architektury</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
});
await browser.close();
console.log(pdf);

// Renderuje dokument z docs/ do PDF w zainstalowanym Chrome:
//   node docs/render-pdf.mjs              → architektura.pdf
//   node docs/render-pdf.mjs przewodnik   → przewodnik.pdf
// Stopka bierze tekst z <title> dokumentu.
import { chromium } from '@playwright/test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const name = process.argv[2] ?? 'architektura';
const html = fileURLToPath(new URL(`./${name}.html`, import.meta.url));
const pdf = fileURLToPath(new URL(`./${name}.pdf`, import.meta.url));

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
await page.goto(pathToFileURL(html).href, { waitUntil: 'load' });
const title = await page.title();
await page.pdf({
  path: pdf,
  format: 'A4',
  printBackground: true,
  preferCSSPageSize: true,
  displayHeaderFooter: true,
  headerTemplate: '<span></span>',
  footerTemplate:
    '<div style="width:100%;font:8px Segoe UI,sans-serif;color:#5f6b7a;padding:0 15mm;display:flex;justify-content:space-between">' +
    `<span>${title}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
});
await browser.close();
console.log(pdf);

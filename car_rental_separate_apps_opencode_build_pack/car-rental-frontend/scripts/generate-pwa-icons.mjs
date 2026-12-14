// Regenerates the PNG icon set from public/favicon.svg using the local Chrome
// install via Playwright (free, no external design tools).
//   node scripts/generate-pwa-icons.mjs
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { join } from 'path';

const svg = readFileSync(fileURLToPath(new URL('../public/favicon.svg', import.meta.url)), 'utf8');
const outDir = fileURLToPath(new URL('../public/icons/', import.meta.url));
mkdirSync(outDir, { recursive: true });

// "any" = mark fills most of the canvas; "maskable"/apple = padded safe zone.
const jobs = [
  { file: 'icon-192.png', size: 192, pad: 0 },
  { file: 'icon-512.png', size: 512, pad: 0 },
  { file: 'maskable-512.png', size: 512, pad: 0.2 },
  { file: 'apple-touch-180.png', size: 180, pad: 0.12 },
];

const browser = await chromium.launch({ channel: 'chrome', headless: true });
for (const job of jobs) {
  const page = await browser.newPage({ viewport: { width: job.size, height: job.size } });
  const inner = Math.round(job.size * (1 - job.pad * 2));
  await page.setContent(
    '<html><body style="margin:0;background:#0b665d;display:grid;place-items:center;width:' +
      job.size + 'px;height:' + job.size + 'px">' +
      '<div style="width:' + inner + 'px;height:' + inner + 'px">' + svg + '</div></body></html>',
  );
  await page.screenshot({ path: join(outDir, job.file), omitBackground: false });
  await page.close();
  console.log(job.file, job.size + 'px', job.pad ? 'padded' : '');
}
await browser.close();

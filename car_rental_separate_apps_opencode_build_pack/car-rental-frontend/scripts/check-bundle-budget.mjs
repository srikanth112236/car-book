// Mobile performance budget for the built bundle (free, no Lighthouse needed).
// Phase 10 recalibrated the baseline after the marketplace phases (entry and
// total include the routed app shell); budgets are frozen here and can only
// tighten. Split/lazy-load before raising these again.
//   node scripts/check-bundle-budget.mjs
import { readdirSync, statSync } from 'fs';
import { fileURLToPath } from 'url';
import { join } from 'path';

const assetsDir = fileURLToPath(new URL('../dist/assets/', import.meta.url));
const KB = 1024;

// name pattern -> max bytes
const budgets = [
  { match: /^index-.*\.js$/, max: 550 * KB, label: 'entry (index)' },
  { match: /^pdf-.*\.js$/, max: 1000 * KB, label: 'pdf' },
  { match: /^charts-.*\.js$/, max: 400 * KB, label: 'charts' },
  { match: /^markdown-.*\.js$/, max: 180 * KB, label: 'markdown' },
  { match: /^react-.*\.js$/, max: 160 * KB, label: 'react' },
  { match: /^motion-.*\.js$/, max: 140 * KB, label: 'motion' },
  { match: /^query-.*\.js$/, max: 110 * KB, label: 'query' },
];
const totalJsBudget = 6800 * KB;

const files = readdirSync(assetsDir).filter((file) => file.endsWith('.js'));
const sizes = new Map(files.map((file) => [file, statSync(join(assetsDir, file)).size]));

let failed = false;
const rows = [];
for (const budget of budgets) {
  const matched = [...sizes.entries()].filter(([file]) => budget.match.test(file));
  const largest = matched.sort((a, b) => b[1] - a[1])[0];
  if (!largest) {
    rows.push(`${budget.label.padEnd(14)} no chunk (skipped)`);
    continue;
  }
  const oversize = largest[1] > budget.max;
  if (oversize) failed = true;
  rows.push(
    `${budget.label.padEnd(14)} ${(largest[1] / KB).toFixed(0).padStart(6)} kB / ${(budget.max / KB).toFixed(0)} kB  ${oversize ? 'OVER BUDGET' : 'ok'}  ${largest[0]}`,
  );
}
const totalJs = [...sizes.values()].reduce((sum, size) => sum + size, 0);
if (totalJs > totalJsBudget) failed = true;
rows.push(`${'total js'.padEnd(14)} ${(totalJs / KB).toFixed(0).padStart(6)} kB / ${(totalJsBudget / KB).toFixed(0)} kB  ${totalJs > totalJsBudget ? 'OVER BUDGET' : 'ok'}`);

console.log('Bundle budget (dist/assets):');
for (const row of rows) console.log('  ' + row);
if (failed) {
  console.error('Bundle budget exceeded. Split/lazy-load before shipping.');
  process.exit(1);
}

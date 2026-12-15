#!/usr/bin/env node
/**
 * Summarises Playwright's JSON report (test-results/results.json) into a
 * per-spec markdown table for release evidence.
 *
 * Usage: node scripts/e2e-report.mjs [reportPath] [outputPath]
 */
import fs from 'node:fs';
import path from 'node:path';

const reportPath = process.argv[2] || path.resolve('test-results/results.json');
const outputPath = process.argv[3] || path.resolve('test-results/e2e-summary.md');
const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));

const entries = [];
function walk(suite, file) {
  const currentFile = suite.file || file || '';
  for (const spec of suite.specs || []) {
    const specFile = spec.file || currentFile;
    for (const test of spec.tests || []) {
      const results = test.results || [];
      const final = results[results.length - 1];
      const anyFailed = results.some((r) => ['failed', 'timedOut', 'interrupted'].includes(r.status));
      let status = final?.status || test.status || 'unknown';
      if (status === 'passed' && anyFailed) status = 'flaky';
      entries.push({
        file: specFile.replace(/^e2e[\\/]/, ''),
        title: spec.title,
        status: status === 'passed' ? 'passed' : status === 'flaky' ? 'flaky' : ['skipped', 'expected'].includes(status) ? 'skipped' : 'failed',
        durationMs: results.reduce((sum, r) => sum + (r.duration || 0), 0),
        retries: Math.max(0, results.length - 1),
      });
    }
  }
  for (const child of suite.suites || []) walk(child, currentFile);
}

for (const suite of report.suites || []) walk(suite, '');

const byFile = new Map();
for (const entry of entries) {
  const row = byFile.get(entry.file) || { passed: 0, failed: 0, flaky: 0, skipped: 0, durationMs: 0, tests: [] };
  row[entry.status] += 1;
  row.durationMs += entry.durationMs;
  row.tests.push(entry);
  byFile.set(entry.file, row);
}

const totals = entries.reduce(
  (acc, e) => {
    acc[e.status] += 1;
    acc.durationMs += e.durationMs;
    return acc;
  },
  { passed: 0, failed: 0, flaky: 0, skipped: 0, durationMs: 0 },
);

const lines = [];
lines.push('| Spec | Passed | Failed | Flaky | Skipped | Duration (s) |');
lines.push('|---|---:|---:|---:|---:|---:|');
for (const [file, row] of [...byFile.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
  lines.push(
    `| \`${file}\` | ${row.passed} | ${row.failed} | ${row.flaky} | ${row.skipped} | ${(row.durationMs / 1000).toFixed(1)} |`,
  );
}
lines.push(
  `| **Total (${byFile.size} specs)** | **${totals.passed}** | **${totals.failed}** | **${totals.flaky}** | **${totals.skipped}** | **${(totals.durationMs / 1000).toFixed(1)}** |`,
);

const flaky = entries.filter((e) => e.status === 'flaky');
const failed = entries.filter((e) => e.status === 'failed');
if (flaky.length) {
  lines.push('', '### Flaky (passed on retry)', '');
  for (const e of flaky) lines.push(`- \`${e.file}\` — ${e.title}`);
}
if (failed.length) {
  lines.push('', '### Failed', '');
  for (const e of failed) lines.push(`- \`${e.file}\` — ${e.title}`);
}

const markdown = `${lines.join('\n')}\n`;
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, markdown);
console.log(markdown);
console.log(`Report stats:`, JSON.stringify(report.stats || {}, null, 2));

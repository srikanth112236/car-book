#!/usr/bin/env node
/**
 * Marketplace search/suggestions p95 benchmark (Chunk 1.9).
 *
 * Run against a staging sample (README in docs/delivery/GEO-ETA-RANKING.md):
 *   node scripts/bench-marketplace-search-p95.mjs \
 *     --base-url https://staging.example.com/api/v1 \
 *     --company-id comp_demo_seed01 \
 *     --samples 50
 *
 * Targets (plan Track 1.9):
 *   - suggestions p95 < 200 ms
 *   - search p95      < 500 ms
 *
 * Exits non-zero when either p95 exceeds its target or requests fail.
 */
const args = process.argv.slice(2);
function argValue(name, fallback) {
  const index = args.indexOf(`--${name}`);
  if (index >= 0 && args[index + 1] && !args[index + 1].startsWith('--')) return args[index + 1];
  const inline = args.find((arg) => arg.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : fallback;
}

const baseUrl = String(
  argValue('base-url', process.env.MARKETPLACE_BENCH_BASE_URL || 'http://localhost:3000/api/v1'),
).replace(/\/+$/, '');
const companyId = argValue('company-id', process.env.MARKETPLACE_BENCH_COMPANY_ID || 'comp_demo_seed01');
const samples = Math.max(5, Math.min(500, Number(argValue('samples', '50')) || 50));
const warmup = Math.max(0, Math.min(100, Number(argValue('warmup', '5')) || 0));
const timeoutMs = Math.max(1000, Math.min(30_000, Number(argValue('timeout-ms', '10000')) || 10000));
const suggestTargetMs = 200;
const searchTargetMs = 500;

const suggestQueries = [
  'bangalore',
  'gachibowli',
  'mumbai',
  'truck',
  '560001',
  'vizag',
  'inova',
  'gachiboli',
];
const searchQueries = [
  `companyId=${encodeURIComponent(companyId)}&lat=12.9716&lng=77.5946&radiusKm=10`,
  `companyId=${encodeURIComponent(companyId)}&lat=12.9716&lng=77.5946&radiusKm=10&sort=nearby`,
  `companyId=${encodeURIComponent(companyId)}&lat=12.9716&lng=77.5946&radiusKm=20&sort=recommended`,
  `companyId=${encodeURIComponent(companyId)}&city=Bengaluru&assetClass=car`,
  `companyId=${encodeURIComponent(companyId)}&city=Hyderabad&priceUnit=day&allIn=1`,
];

async function fetchTimed(url) {
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } });
    const elapsed = performance.now() - started;
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`HTTP ${response.status} ${url} ${body.slice(0, 160)}`);
    }
    await response.arrayBuffer();
    return elapsed;
  } finally {
    clearTimeout(timer);
  }
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1));
  return sorted[index];
}

function summarize(label, durations, targetMs) {
  const sorted = [...durations].sort((a, b) => a - b);
  const p50 = percentile(sorted, 0.5);
  const p95 = percentile(sorted, 0.95);
  const max = sorted[sorted.length - 1] ?? 0;
  const avg = durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : 0;
  const ok = p95 < targetMs;
  console.log(
    `${label.padEnd(11)} n=${String(durations.length).padStart(3)}  p50=${p50.toFixed(1)}ms  p95=${p95.toFixed(1)}ms  max=${max.toFixed(1)}ms  avg=${avg.toFixed(1)}ms  target<${targetMs}ms  ${ok ? 'PASS' : 'FAIL'}`,
  );
  return { p50, p95, max, avg, targetMs, ok };
}

async function bench(kind, urls) {
  for (let i = 0; i < warmup; i += 1) {
    await fetchTimed(urls[i % urls.length]);
  }
  const durations = [];
  for (let i = 0; i < samples; i += 1) {
    durations.push(await fetchTimed(urls[i % urls.length]));
  }
  return summarize(kind, durations, kind === 'suggest' ? suggestTargetMs : searchTargetMs);
}

console.log(`Marketplace p95 benchmark`);
console.log(`  base-url  : ${baseUrl}`);
console.log(`  companyId : ${companyId}`);
console.log(`  samples   : ${samples} (warmup ${warmup})`);
console.log('');

const suggestUrls = suggestQueries.map(
  (q) => `${baseUrl}/public/marketplace/suggest?q=${encodeURIComponent(q)}&companyId=${encodeURIComponent(companyId)}`,
);
const searchUrls = searchQueries.map((qs) => `${baseUrl}/public/marketplace/listings?${qs}`);

try {
  const suggest = await bench('suggest', suggestUrls);
  const search = await bench('search', searchUrls);
  console.log('');
  console.log(
    JSON.stringify(
      {
        baseUrl,
        companyId,
        samples,
        suggest: { ...suggest, unit: 'ms', targetMs: suggestTargetMs },
        search: { ...search, unit: 'ms', targetMs: searchTargetMs },
        pass: suggest.ok && search.ok,
      },
      null,
      2,
    ),
  );
  if (!suggest.ok || !search.ok) process.exit(1);
} catch (error) {
  console.error(`Benchmark failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

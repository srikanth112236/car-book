#!/usr/bin/env node
/**
 * Phase 10 — continuous quality gate for the WheelHouse marketplace build pack.
 *
 * Usage (from car_rental_separate_apps_opencode_build_pack):
 *   node scripts/quality-gate.mjs static
 *   node scripts/quality-gate.mjs unit
 *   node scripts/quality-gate.mjs build
 *   node scripts/quality-gate.mjs e2e
 *   node scripts/quality-gate.mjs runtime
 *   node scripts/quality-gate.mjs all
 *
 * Flags:
 *   --verbose        stream full child output (default: tail only)
 *   --no-report      do not write docs/quality-gate-latest.json
 *
 * The script fails closed (non-zero exit) on any failed check or command.
 * Runtime mode expects the seeded demo backend on QUALITY_API_URL or
 * http://localhost:4100/api/v1. E2E mode expects the built frontend preview on
 * http://localhost:5174 (Playwright's webServer can start it if absent).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.join(ROOT, 'quality-gate.config.json');
const REPORT_PATH = path.join(ROOT, 'docs', 'quality-gate-latest.json');
const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));

const args = process.argv.slice(2);
const flags = new Set(args.filter((arg) => arg.startsWith('--')));
const requestedModes = args.filter((arg) => !arg.startsWith('--'));
const verbose = flags.has('--verbose');
const writeReport = !flags.has('--no-report');
const ALL_MODES = ['static', 'unit', 'build', 'e2e', 'runtime'];
const modes = requestedModes.includes('all')
  ? ALL_MODES
  : requestedModes.length
    ? requestedModes
    : ['static'];
for (const mode of modes) {
  if (!ALL_MODES.includes(mode)) {
    console.error(`Unknown quality gate mode "${mode}". Use: ${ALL_MODES.join(', ')}, all`);
    process.exit(2);
  }
}

const isWindows = process.platform === 'win32';
const npm = isWindows ? 'npm.cmd' : 'npm';
const npx = isWindows ? 'npx.cmd' : 'npx';
const FRONTEND = path.join(ROOT, config.frontendRoot);
const BACKEND = path.join(ROOT, config.backendRoot);

const startedAt = Date.now();
const gates = [];
const staticChecks = [];

function record(gate) {
  gates.push(gate);
  const icon = gate.ok ? 'PASS' : 'FAIL';
  console.log(`[${icon}] ${gate.mode}/${gate.id} (${gate.durationMs}ms)${gate.detail ? ` — ${gate.detail}` : ''}`);
}

function check(id, ok, detail) {
  staticChecks.push({ id, ok: Boolean(ok), detail });
  console.log(`  ${ok ? '✓' : '✗'} ${id}: ${detail}`);
  return Boolean(ok);
}

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function lineCount(text) {
  if (!text) return 0;
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.length;
}

function walkFiles(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, predicate, out);
    else if (predicate(full)) out.push(full);
  }
  return out;
}

/** Expand simple pack-relative globs (`*`, `**`) into file paths relative to ROOT. */
function expandGlobs(globs) {
  const results = new Set();
  for (const glob of globs) {
    const normalized = toPosix(glob);
    if (!normalized.includes('*')) {
      if (fs.existsSync(path.join(ROOT, normalized))) results.add(normalized);
      continue;
    }
    const parts = normalized.split('/');
    let base = ROOT;
    let index = 0;
    while (index < parts.length && !parts[index].includes('*')) {
      base = path.join(base, parts[index]);
      index += 1;
    }
    const pattern = parts.slice(index).join('/');
    const regexSource = pattern
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*\//g, '::OPTIONAL_DIRS::')
      .replace(/\*\*/g, '::DOUBLE_STAR::')
      .replace(/\*/g, '[^/]*')
      .replace(/::OPTIONAL_DIRS::/g, '(?:.*/)?')
      .replace(/::DOUBLE_STAR::/g, '.*');
    const regex = new RegExp(`^${regexSource}$`);
    const prefix = toPosix(path.relative(ROOT, base));
    const files = walkFiles(base, (file) => /\.(tsx?|jsx?)$/.test(file));
    for (const file of files) {
      const rel = toPosix(path.relative(base, file));
      if (regex.test(rel)) results.add(prefix ? `${prefix}/${rel}` : rel);
    }
  }
  return [...results].sort();
}

function runCommand(id, mode, label, command, commandArgs, cwd) {
  console.log(`\n▶ ${label}\n  ${command} ${commandArgs.join(' ')}`);
  const started = Date.now();
  const result = isWindows
    ? spawnSync(
        process.env.ComSpec || 'cmd.exe',
        ['/d', '/s', '/c', `${command} ${commandArgs.join(' ')}`],
        {
          cwd,
          encoding: 'utf8',
          env: { ...process.env, FORCE_COLOR: '0', CI: process.env.CI || '1' },
          maxBuffer: 128 * 1024 * 1024,
        },
      )
    : spawnSync(command, commandArgs, {
        cwd,
        encoding: 'utf8',
        env: { ...process.env, FORCE_COLOR: '0', CI: process.env.CI || '1' },
        maxBuffer: 128 * 1024 * 1024,
      });
  const durationMs = Date.now() - started;
  const output = [result.stdout || '', result.stderr || ''].filter(Boolean).join('\n').trim();
  const lines = output ? output.split(/\r?\n/) : [];
  if (lines.length) {
    const shown = verbose ? lines : lines.slice(result.status === 0 ? -12 : -60);
    console.log(lines.length > shown.length ? `  ... (${lines.length - shown.length} earlier lines suppressed)` : '');
    console.log(shown.map((line) => `  ${line}`).join('\n'));
  }
  const ok = result.status === 0 && !result.error;
  record({
    id,
    mode,
    label,
    command: `${command} ${commandArgs.join(' ')}`,
    cwd: toPosix(path.relative(ROOT, cwd)),
    ok,
    exitCode: result.status ?? null,
    durationMs,
    detail: ok ? '' : result.error ? String(result.error.message || result.error) : `exit ${result.status}`,
  });
  if (!ok && result.error && lines.length === 0) {
    console.log(`  ${result.error.message || result.error}`);
  }
  return ok;
}

function runStaticChecks() {
  const failures = [];
  const requireCheck = (id, ok, detail) => {
    if (!check(id, ok, detail)) failures.push(id);
  };

  // 1) Config sanity
  requireCheck(
    'config-version',
    config.version === 1 && Array.isArray(config.e2e?.globs) && config.e2e.globs.length > 0,
    `config v${config.version}, ${config.e2e?.globs?.length ?? 0} e2e glob group(s)`,
  );

  // 2) Frontend marketplace file-size budget with explicit grandfather list
  const sizeGlobs = expandGlobs(config.fileSize.globs);
  const grandfathered = config.fileSize.grandfathered || {};
  const oversized = [];
  const grown = [];
  for (const rel of sizeGlobs) {
    const lines = lineCount(read(rel));
    const baseline = grandfathered[rel];
    if (lines <= config.fileSize.maxLines) continue;
    if (typeof baseline === 'number') {
      if (lines > baseline) grown.push(`${rel} ${baseline}→${lines}`);
    } else {
      oversized.push(`${rel} ${lines}`);
    }
  }
  requireCheck(
    'file-size-guard',
    oversized.length === 0 && grown.length === 0,
    oversized.length || grown.length
      ? `new oversize: [${oversized.join(', ')}] grown: [${grown.join(', ')}]`
      : `${sizeGlobs.length} marketplace files checked (max ${config.fileSize.maxLines} lines; ${Object.keys(grandfathered).length} grandfathered may only shrink)`,
  );
  const staleGrandfathered = Object.entries(grandfathered)
    .filter(([rel, baseline]) => fs.existsSync(path.join(ROOT, rel)) && lineCount(read(rel)) <= config.fileSize.maxLines);
  if (staleGrandfathered.length) {
    console.log(`  note: these grandfathered files are now within budget and can be removed from the list: ${staleGrandfathered.map(([rel]) => rel).join(', ')}`);
  }

  // 3) No native select/date inputs inside public marketplace surfaces
  const nativeGlobs = expandGlobs(config.noNativeControls.globs);
  const nativeFindings = [];
  for (const rel of nativeGlobs) {
    const source = read(rel)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*\/\/.*$/, ''))
      .join('\n');
    for (const pattern of config.noNativeControls.forbidden) {
      if (new RegExp(pattern, 'i').test(source)) nativeFindings.push(`${rel} matches ${pattern}`);
    }
  }
  requireCheck(
    'no-native-marketplace-controls',
    nativeFindings.length === 0,
    nativeFindings.length ? nativeFindings.join('; ') : `${nativeGlobs.length} marketplace files free of native select/date inputs`,
  );

  // 4) Accessible names / contract strings that existing Playwright specs depend on
  const missingSnippets = [];
  for (const contract of config.accessibleContracts) {
    const source = read(contract.file);
    for (const snippet of contract.snippets) {
      if (!source.includes(snippet)) missingSnippets.push(`${contract.file} missing "${snippet}"`);
    }
  }
  requireCheck(
    'accessible-name-contracts',
    missingSnippets.length === 0,
    missingSnippets.length ? missingSnippets.join('; ') : `${config.accessibleContracts.reduce((sum, c) => sum + c.snippets.length, 0)} contract strings present`,
  );

  // 5) Public / portal / console route contract
  const routerSource = read(config.routes.file);
  const missingRoutes = config.routes.required.filter((route) => !routerSource.includes(route));
  requireCheck(
    'route-contracts',
    missingRoutes.length === 0,
    missingRoutes.length ? `missing routes: ${missingRoutes.join(', ')}` : `${config.routes.required.length} key marketplace/portal routes present`,
  );

  // 6) Backend guard coverage + 12 canonical roles
  const guardSource = read(config.backend.guardSpec);
  const missingControllers = config.backend.requiredControllers.filter((name) => !guardSource.includes(name));
  const missingRoles = [];
  for (const file of config.backend.capabilityFiles) {
    const source = read(file);
    for (const role of config.backend.canonicalRoles) {
      if (!source.includes(role)) missingRoles.push(`${file} missing ${role}`);
    }
  }
  const systemRoleText = (config.backend.systemRoleFiles || []).map(read).join('\n');
  const missingSystemRoleMarkers = (config.backend.systemRoleMarkers || []).filter(
    (marker) => !systemRoleText.includes(marker),
  );
  const guardFileSource = read(config.backend.guardFile);
  const guardExports =
    guardFileSource.includes('MarketplaceCapabilityGuard') && guardFileSource.includes('RequireMarketplaceCapability');
  requireCheck(
    'backend-guard-and-role-contracts',
    missingControllers.length === 0 && missingRoles.length === 0 && missingSystemRoleMarkers.length === 0 && guardExports,
    missingControllers.length || missingRoles.length || missingSystemRoleMarkers.length || !guardExports
      ? [
          missingControllers.length ? `guard spec missing ${missingControllers.join(', ')}` : '',
          ...missingRoles,
          missingSystemRoleMarkers.length ? `system role markers missing ${missingSystemRoleMarkers.join(', ')}` : '',
          !guardExports ? 'guard file missing exports' : '',
        ]
          .filter(Boolean)
          .join('; ')
      : `${config.backend.requiredControllers.length} guarded controllers + ${config.backend.canonicalRoles.length} canonical roles + 12 system roles present`,
  );
  const guardReadme = read('docs/MARKETPLACE-E2E-MATRIX.md');
  requireCheck(
    'marketplace-e2e-matrix-current',
    !guardReadme.includes('No automated browser E2E in CI for marketplace yet'),
    'E2E matrix no longer claims browser E2E is absent from CI',
  );

  // 7) Fresh demo seed parity (CI/nightly seed must produce the 12 system roles)
  const seedSource = read(config.seed.file);
  const missingSeedRoles = config.seed.requiredRoles.filter(
    (role) => !seedSource.includes(`name: '${role}'`),
  );
  const missingSeedScripts = [config.seed.file, config.seed.marketplaceSeed].filter(
    (rel) => !fs.existsSync(path.join(ROOT, rel)),
  );
  requireCheck(
    'demo-seed-role-parity',
    missingSeedRoles.length === 0 && missingSeedScripts.length === 0,
    missingSeedRoles.length || missingSeedScripts.length
      ? [
          missingSeedScripts.length ? `missing seed scripts: ${missingSeedScripts.join(', ')}` : '',
          missingSeedRoles.length ? `seed missing system roles: ${missingSeedRoles.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('; ')
      : `demo seed declares all ${config.seed.requiredRoles.length} canonical system roles`,
  );

  // 8) Automation wiring: workflows + quality docs + e2e specs exist
  const workflowProblems = [];
  for (const rel of config.workflows) {
    if (!fs.existsSync(path.join(ROOT, rel))) workflowProblems.push(`${rel} missing`);
    else {
      const source = read(rel);
      if (!source.includes('quality-gate.mjs') && !source.includes('quality-gate')) {
        workflowProblems.push(`${rel} does not invoke quality-gate`);
      }
    }
  }
  requireCheck(
    'workflow-wiring',
    workflowProblems.length === 0,
    workflowProblems.length ? workflowProblems.join('; ') : `${config.workflows.length} workflow files wired`,
  );
  const missingDocs = config.docs.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
  requireCheck(
    'quality-docs',
    missingDocs.length === 0,
    missingDocs.length ? `missing docs: ${missingDocs.join(', ')}` : `${config.docs.length} quality docs present`,
  );
  const e2eSpecs = expandGlobs(config.e2e.globs.map((glob) => `car-rental-frontend/e2e/${glob}`));
  const missingSpecs = e2eSpecs.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
  requireCheck(
    'e2e-spec-inventory',
    e2eSpecs.length >= 20 && missingSpecs.length === 0,
    `${e2eSpecs.length} marketplace/quality e2e specs discovered`,
  );

  // 9) Delivery multi-context E2E, manual slow tour and bundle-budget wiring
  const deliveryConfig = config.deliveryQuality || {};
  const deliveryGlob = deliveryConfig.specGlob || 'ui-delivery*.spec.ts';
  const deliverySpecs = expandGlobs([`car-rental-frontend/e2e/${deliveryGlob}`]);
  const e2eSpecSet = new Set(e2eSpecs);
  const deliveryMissingFromGate = deliverySpecs.filter((rel) => !e2eSpecSet.has(rel));
  const multiContextRel = `car-rental-frontend/e2e/${deliveryConfig.multiContextSpec || 'ui-delivery-multi-context.spec.ts'}`;
  const manualTourRel = `car-rental-frontend/e2e/${deliveryConfig.manualTourSpec || 'manual-delivery-multi-context-tour.spec.ts'}`;
  const bundleBudgetRel =
    deliveryConfig.bundleBudgetScript || 'car-rental-frontend/scripts/check-bundle-budget.mjs';
  const multiContextSource = fs.existsSync(path.join(ROOT, multiContextRel)) ? read(multiContextRel) : '';
  const manualTourSource = fs.existsSync(path.join(ROOT, manualTourRel)) ? read(manualTourRel) : '';
  const bundleBudgetSource = fs.existsSync(path.join(ROOT, bundleBudgetRel)) ? read(bundleBudgetRel) : '';
  const deliveryMarkers = [
    'newContext',
    'delivery-tracking-status',
    'Loading live ops',
    'manifest-rider.webmanifest',
    'rider-offline-banner',
  ];
  const missingDeliveryMarkers = deliveryMarkers.filter((marker) => !multiContextSource.includes(marker));
  const manualTourMarkers = ['page.screenshot', String(deliveryConfig.tourScreenshotDir || 'test-results/delivery-tour')];
  const missingTourMarkers = manualTourMarkers.filter((marker) => !manualTourSource.includes(marker));
  const deliveryProblems = [
    ...(!(config.e2e?.globs || []).includes(deliveryGlob) ? [`e2e.globs missing ${deliveryGlob}`] : []),
    ...(deliverySpecs.length === 0 ? ['no delivery e2e specs discovered'] : []),
    ...deliveryMissingFromGate.map((rel) => `${rel} not in quality gate e2e`),
    ...(!multiContextSource ? [`missing ${multiContextRel}`] : missingDeliveryMarkers.map((m) => `${multiContextRel} missing ${m}`)),
    ...(!manualTourSource ? [`missing ${manualTourRel}`] : missingTourMarkers.map((m) => `${manualTourRel} missing ${m}`)),
    ...(e2eSpecSet.has(manualTourRel) ? [`${manualTourRel} must stay manual (excluded from automated globs)`] : []),
    ...(!bundleBudgetSource || !bundleBudgetSource.includes('totalJsBudget')
      ? [`missing bundle budget script ${bundleBudgetRel}`]
      : []),
  ];
  requireCheck(
    'delivery-e2e-quality-wiring',
    deliveryProblems.length === 0,
    deliveryProblems.length
      ? deliveryProblems.join('; ')
      : `${deliverySpecs.length} delivery specs in quality gate + multi-context + manual tour + bundle budget wired`,
  );

  record({
    id: 'static-contracts',
    mode: 'static',
    label: 'Marketplace static contracts',
    ok: failures.length === 0,
    durationMs: 0,
    detail: failures.length ? `failed: ${failures.join(', ')}` : `${staticChecks.length} checks passed`,
  });
  if (failures.length) {
    console.error(`\nStatic check failures: ${failures.join(', ')}`);
  }
}

async function runRuntimeChecks() {
  const apiBase = String(process.env.QUALITY_API_URL || config.runtime.defaultApiBase).replace(/\/+$/, '');
  const started = Date.now();
  const checks = [];
  const fail = [];
  const runCheck = async (id, fn) => {
    try {
      const detail = await fn();
      checks.push({ id, ok: true, detail });
      console.log(`  ✓ ${id}: ${detail}`);
    } catch (error) {
      const detail = String(error?.message || error);
      checks.push({ id, ok: false, detail });
      fail.push(id);
      console.log(`  ✗ ${id}: ${detail}`);
    }
  };
  const expect = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const fetchText = async (url, init) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000), ...init });
    const text = await res.text();
    return { res, text };
  };

  console.log(`\n▶ Runtime probes against ${apiBase}`);
  await runCheck('health-live', async () => {
    const { res, text } = await fetchText(`${apiBase}/health`);
    expect(res.status === 200, `expected 200, got ${res.status}`);
    expect(text.includes('ok') || text.includes('success'), 'health body missing ok/success');
    return `GET /health ${res.status}`;
  });
  await runCheck('health-ready', async () => {
    const { res, text } = await fetchText(`${apiBase}/health/ready`);
    expect(res.status === 200, `expected 200, got ${res.status}`);
    const body = JSON.parse(text);
    expect(body.ready === true, `ready=${body.ready}`);
    expect(body.checks?.mongo?.ok === true, 'mongo check not ok');
    return `ready=true mongo=ok failedRequired=${(body.failedRequired || []).length}`;
  });
  await runCheck('metrics-exposition', async () => {
    const { res, text } = await fetchText(`${apiBase}/health/metrics`);
    expect(res.status === 200, `expected 200, got ${res.status}`);
    expect(text.includes('car_rental_http_requests_total'), 'request counter metric missing');
    expect(text.includes('car_rental_http_request_duration_ms'), 'duration metric missing');
    return 'Prometheus metrics expose request counter, duration and uptime';
  });
  await runCheck('storefront-public-projection', async () => {
    const { res, text } = await fetchText(
      `${apiBase}/public/marketplace/storefront/${config.runtime.demoStorefrontSlug}`,
    );
    expect(res.status === 200, `expected 200, got ${res.status}`);
    const body = JSON.parse(text);
    expect(body.slug === config.runtime.demoStorefrontSlug, `slug=${body.slug}`);
    expect(body.companyId === config.runtime.demoCompanyId, `companyId=${body.companyId}`);
    expect(body.seo?.canonicalPath === `/t/${config.runtime.demoStorefrontSlug}/marketplace`, 'canonicalPath mismatch');
    expect(body.marketplace?.liveListings > 0, 'no live listings in storefront');
    expect(!/paymentSettings|secretKey|integrations/.test(text), 'storefront leaked settings');
    return `${body.name}: ${body.marketplace.liveListings} live listings, ${body.marketplace.sellers} sellers`;
  });
  await runCheck('sitemap-xml', async () => {
    const { res, text } = await fetchText(`${apiBase}/public/marketplace/sitemap.xml`);
    expect(res.status === 200, `expected 200, got ${res.status}`);
    expect(text.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'), 'not a sitemap');
    expect(text.includes(`/t/${config.runtime.demoStorefrontSlug}/marketplace</loc>`), 'storefront URL missing');
    expect(text.includes('/marketplace/rides/'), 'ride URL missing');
    return `${(text.match(/<url>/g) || []).length} sitemap URLs`;
  });
  await runCheck('enterprise-report-and-export', async () => {
    const loginRes = await fetch(`${apiBase}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: process.env.QUALITY_TENANT_EMAIL || config.runtime.tenantEmail,
        password: process.env.QUALITY_TENANT_PASSWORD || config.runtime.tenantPassword,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    expect(loginRes.ok, `login failed (${loginRes.status})`);
    const login = await loginRes.json();
    const token = login.accessToken;
    expect(Boolean(token), 'no access token');
    const overviewRes = await fetch(`${apiBase}/marketplace/enterprise/overview`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    expect(overviewRes.ok, `overview failed (${overviewRes.status})`);
    const overview = await overviewRes.json();
    expect(overview.scope?.type === 'tenant', `scope=${JSON.stringify(overview.scope)}`);
    expect(overview.currency === 'INR', `currency=${overview.currency}`);
    expect(typeof overview.totals?.gmv === 'number', 'GMV missing');
    const csvRes = await fetch(`${apiBase}/marketplace/enterprise/bookings.csv`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    expect(csvRes.ok, `csv failed (${csvRes.status})`);
    const csv = await csvRes.text();
    expect(csv.includes('Total (INR),Commission (INR)'), 'CSV settlement header missing');
    return `tenant scope ${overview.scope.companyId}, GMV ${overview.totals.gmv} ${overview.currency}, CSV header ok`;
  });

  record({
    id: 'runtime-probes',
    mode: 'runtime',
    label: 'Runtime readiness, storefront, sitemap and enterprise export',
    ok: fail.length === 0,
    durationMs: Date.now() - started,
    detail: fail.length ? `failed: ${fail.join(', ')}` : `${checks.length} probes passed`,
  });
}

function runE2E() {
  const specs = expandGlobs(config.e2e.globs.map((glob) => `car-rental-frontend/e2e/${glob}`)).map(
    (rel) => `e2e/${rel.split('/').pop()}`,
  );
  runCommand(
    'marketplace-e2e',
    'e2e',
    'Playwright marketplace, FX, API readiness and quality gate suite',
    npx,
    ['playwright', 'test', ...specs, '--project=desktop-chrome', '--reporter=line', '--retries=0'],
    FRONTEND,
  );
  return specs;
}

function buildReport(e2eSpecs) {
  const failed = gates.filter((gate) => !gate.ok);
  return {
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    modes,
    configVersion: config.version,
    ok: failed.length === 0,
    summary: {
      gates: gates.length,
      passed: gates.length - failed.length,
      failed: failed.length,
      durationMs: Date.now() - startedAt,
    },
    staticChecks,
    e2eSpecs: e2eSpecs || [],
    gates,
    failed: failed.map((gate) => `${gate.mode}/${gate.id}`),
  };
}

async function main() {
  console.log(`WheelHouse quality gate — modes: ${modes.join(', ')}`);

  if (modes.includes('static')) {
    const started = Date.now();
    runStaticChecks();
    const staticGate = gates.find((gate) => gate.mode === 'static');
    if (staticGate) staticGate.durationMs = Date.now() - started;
    // Lint is part of the static gate (warnings are allowed; errors fail).
    runCommand('backend-lint', 'static', 'Backend ESLint gate', npm, ['run', 'lint'], BACKEND);
    runCommand('frontend-lint', 'static', 'Frontend ESLint gate', npm, ['run', 'lint'], FRONTEND);
  }

  if (modes.includes('unit')) {
    runCommand('backend-jest', 'unit', 'Backend Jest suite', npx, ['jest', '--runInBand'], BACKEND);
    runCommand('frontend-vitest', 'unit', 'Frontend Vitest suite', npm, ['test', '--', '--run'], FRONTEND);
  }

  if (modes.includes('build')) {
    runCommand('backend-build', 'build', 'Backend Nest build', npm, ['run', 'build'], BACKEND);
    runCommand('frontend-typecheck', 'build', 'Frontend TypeScript check', npx, ['tsc', '--noEmit'], FRONTEND);
    runCommand('frontend-build', 'build', 'Frontend production build', npm, ['run', 'build'], FRONTEND);
    runCommand('frontend-bundle-budget', 'build', 'Frontend bundle budget', npm, ['run', 'check:bundle'], FRONTEND);
  }

  let discoveredE2E = [];
  if (modes.includes('e2e')) {
    discoveredE2E = runE2E();
  }

  if (modes.includes('runtime')) {
    await runRuntimeChecks();
  }

  const report = buildReport(discoveredE2E);
  if (writeReport) {
    fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
    fs.writeFileSync(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  const failed = report.failed;
  console.log(`\nQuality gate summary — ${report.summary.passed}/${report.summary.gates} gates passed in ${Math.round(report.summary.durationMs / 1000)}s`);
  if (failed.length) {
    console.error(`Failed gates: ${failed.join(', ')}`);
    process.exitCode = 1;
  } else {
    console.log('Quality gate GREEN');
  }
}

await main();

#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Controlled production finance reference registry CLI.
 *
 * Commands:
 *   packet      - blank checklists/template for finance, GST/tax, Route/PA,
 *                 escrow/refund, reconciliation and optional exception refs.
 *   record      - validate one real approval entry JSON and add/replace it in
 *                 the registry after explicit human confirmation. Never
 *                 fabricates approvals/advice/activation.
 *   validate    - validate complete registry against policy/cross-domain rules
 *                 and existing zone launchConfig normalizer.
 *   export-refs - export env refs + zone launchConfig approval map JSON.
 *
 * Usage:
 *   node scripts/rides-production-finance-refs.js packet --company=<id> --zone-id=<zone> --environment=production --json
 *   node scripts/rides-production-finance-refs.js record --registry=backups/rides-production-finance-refs.json \
 *     --entry-file=<domain-entry.json> --confirm=production-finance-refs-attached
 *   node scripts/rides-production-finance-refs.js validate --registry=backups/rides-production-finance-refs.json --json
 *   node scripts/rides-production-finance-refs.js export-refs --registry=backups/rides-production-finance-refs.json \
 *     --out=backups/rides-production-finance-export.json
 *
 * Exit: 0 ok; 1 validation/conflict; 2 setup/IO/usage/confirmation error.
 */
require('dotenv').config();
require('reflect-metadata');
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');
const { ROOT, argValue, hasFlag, parseNowArg, writeEvidence } = require('./lib/rides-pilot-store');
const {
  RIDE_PRODUCTION_FINANCE_REFS_SCHEMA_VERSION,
  RIDE_PRODUCTION_FINANCE_DOMAINS,
  buildRideProductionFinanceRefsExport,
  buildRideProductionFinanceRefsPacket,
  validateRideProductionFinanceRefEntry,
  validateRideProductionFinanceRefsRegistry,
} = require(path.join(
  ROOT,
  'src',
  'rides',
  'finance',
  'rides-production-finance-refs.rules.ts',
));

const CONFIRMATION_PHRASE = 'production-finance-refs-attached';

function clean(value) {
  return typeof value === 'string'
    ? value.trim()
    : value === undefined || value === null
      ? ''
      : String(value).trim();
}

function resolveInputPath(input) {
  if (!input) return '';
  return path.isAbsolute(input) ? input : path.resolve(process.cwd(), input);
}

function readJson(file, label) {
  const resolved = resolveInputPath(file);
  if (!resolved || !fs.existsSync(resolved)) {
    throw new Error(`${label} file not found: ${file || '(missing)'}`);
  }
  try {
    return { raw: JSON.parse(fs.readFileSync(resolved, 'utf8')), path: resolved };
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error.message}`);
  }
}

function writeJsonAtomic(target, payload) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2));
  fs.renameSync(tmp, target);
}

function maxAgeDaysFromArg() {
  const raw = clean(argValue('max-age-days', ''));
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 3650) {
    throw new Error('--max-age-days must be an integer between 1 and 3650');
  }
  return parsed;
}

function contextOptions(now) {
  return {
    now,
    env: process.env,
    maxAgeDays: maxAgeDaysFromArg(),
    expectedCompanyId: clean(argValue('company', '')) || undefined,
    expectedZoneId: clean(argValue('zone-id', '')) || undefined,
    expectedEnvironment: clean(argValue('environment', '')).toLowerCase() || undefined,
  };
}

function printValidation(result) {
  console.log(
    `Production finance refs registry: ${result.ok ? 'OK' : 'OPEN/FAIL'} | present=${result.presentDomains.length}/${RIDE_PRODUCTION_FINANCE_DOMAINS.length} missingRequired=${result.missingRequiredDomains.join(',') || '(none)'} registryHash=${result.registryHash}`,
  );
  for (const domain of result.domains) {
    console.log(
      `  [${domain.gateStatus || 'n/a'}] ${domain.domain}${domain.required ? '' : ' (optional)'} status=${domain.status || 'n/a'} ref=${domain.approvalRef || 'n/a'} role=${domain.authorityRole || 'n/a'}`,
    );
    for (const blocker of domain.blockers) console.log(`    - ${blocker}`);
  }
  if (result.blockers.length) console.log(`  blockers: ${result.blockers.join(', ')}`);
}

function commandPacket(opts) {
  const built = buildRideProductionFinanceRefsPacket({
    companyId: opts.companyId,
    zoneId: opts.zoneId,
    environment: opts.environment,
    now: opts.now,
  });
  const result = {
    gate: 'RIDES-PRODUCTION-FINANCE-REFS-PACKET',
    generatedAt: opts.now.toISOString(),
    ok: built.ok,
    blockers: built.blockers,
    packet: built.packet ?? null,
    note:
      'Checklist/blank template only; it is not finance/CA/Route/escrow approval. Real external refs/metadata must be supplied by authorized humans.',
  };
  const { file } = writeEvidence(opts.evidenceDir, 'rides-production-finance-refs-packet', result);
  if (opts.asJson) {
    console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
  } else {
    console.log(`Production finance refs packet: ${built.ok ? 'READY' : 'FAILED'}`);
    if (built.packet) {
      console.log(
        `  companyId=${built.packet.companyId} zoneId=${built.packet.zoneId} environment=${built.packet.environment}`,
      );
      console.log(`  requiredDomains=${built.packet.requiredDomains.join(', ')}`);
      console.log(`  optionalDomains=${built.packet.optionalDomains.join(', ')}`);
      console.log('  next: capture each domain with scripts/rides-production-finance-refs.js record --entry-file=<file>');
    }
    if (built.blockers.length) console.log(`  blockers: ${built.blockers.join(', ')}`);
    console.log(`Evidence: ${file}`);
  }
  return built.ok ? 0 : 1;
}

function commandRecord(opts) {
  const confirm = clean(argValue('confirm', ''));
  if (confirm !== CONFIRMATION_PHRASE) {
    console.error(
      `Refusing to record finance refs without --confirm=${CONFIRMATION_PHRASE} (explicit external evidence confirmation required).`,
    );
    return 2;
  }
  if (!opts.registry) {
    console.error('--registry=<path> is required');
    return 2;
  }
  if (!opts.entryFile) {
    console.error('--entry-file=<path> is required');
    return 2;
  }
  const { raw: entryRaw } = readJson(opts.entryFile, 'Entry');
  if (!entryRaw || typeof entryRaw !== 'object' || Array.isArray(entryRaw)) {
    console.error('Entry JSON must be an object');
    return 2;
  }
  const requestedDomain =
    clean(argValue('domain', '')).toLowerCase() || clean(entryRaw.domain).toLowerCase();
  if (!(RIDE_PRODUCTION_FINANCE_DOMAINS || []).includes(requestedDomain)) {
    console.error(`Entry domain must be one of ${RIDE_PRODUCTION_FINANCE_DOMAINS.join(', ')}`);
    return 2;
  }
  if (
    clean(argValue('domain', '')) &&
    clean(entryRaw.domain) &&
    requestedDomain !== clean(entryRaw.domain).toLowerCase()
  ) {
    console.error('--domain does not match entry.domain');
    return 2;
  }

  let registry;
  let registryPath;
  if (fs.existsSync(resolveInputPath(opts.registry))) {
    const read = readJson(opts.registry, 'Registry');
    registry = read.raw;
    registryPath = read.path;
    if (!registry || typeof registry !== 'object' || Array.isArray(registry)) {
      console.error('Registry JSON must be an object');
      return 2;
    }
    if (!registry.approvals || typeof registry.approvals !== 'object' || Array.isArray(registry.approvals)) {
      registry.approvals = {};
    }
  } else {
    registryPath = resolveInputPath(opts.registry);
    registry = {
      schemaVersion: RIDE_PRODUCTION_FINANCE_REFS_SCHEMA_VERSION,
      companyId: opts.companyId,
      zoneId: opts.zoneId,
      environment: opts.environment,
      approvals: {},
    };
  }

  const blockers = [];
  const existing = registry.approvals[requestedDomain];
  if (existing && !opts.replace) blockers.push(`FINANCE_APPROVAL_DOMAIN_EXISTS:${requestedDomain}`);

  const context = {
    now: opts.now,
    env: process.env,
    companyId: clean(registry.companyId || opts.companyId),
    zoneId: clean(registry.zoneId || opts.zoneId),
    environment: clean(registry.environment || opts.environment).toLowerCase(),
    maxAgeDays: maxAgeDaysFromArg(),
  };
  const entryValidation = validateRideProductionFinanceRefEntry(requestedDomain, entryRaw, context);
  if (!entryValidation.ok) blockers.push(...entryValidation.blockers);

  const candidateRegistry = {
    schemaVersion: clean(registry.schemaVersion) || RIDE_PRODUCTION_FINANCE_REFS_SCHEMA_VERSION,
    companyId: context.companyId,
    zoneId: context.zoneId,
    environment: context.environment,
    approvals: {
      ...registry.approvals,
      ...(entryValidation.normalized ? { [requestedDomain]: entryValidation.normalized } : {}),
    },
  };
  if (!blockers.length) {
    const partial = validateRideProductionFinanceRefsRegistry(candidateRegistry, {
      ...context,
      requireAll: false,
      expectedCompanyId: opts.companyId || undefined,
      expectedZoneId: opts.zoneId || undefined,
      expectedEnvironment: opts.environment || undefined,
    });
    if (!partial.ok) blockers.push(...partial.blockers);
  }
  const uniqueBlockers = [...new Set(blockers)];
  const relativeRegistry = path.relative(ROOT, registryPath).replace(/\\/g, '/');
  if (uniqueBlockers.length) {
    const result = {
      gate: 'RIDES-PRODUCTION-FINANCE-REFS-RECORD',
      capturedAt: opts.now.toISOString(),
      ok: false,
      domain: requestedDomain,
      registryRef: relativeRegistry,
      blockers: uniqueBlockers,
      note: 'Finance approval entry was not written; resolve blockers and record again with real evidence refs.',
    };
    const { file } = writeEvidence(opts.evidenceDir, 'rides-production-finance-refs-record', result);
    if (opts.asJson) console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
    else {
      console.log(`Production finance refs record (${requestedDomain}): FAILED (not written)`);
      console.log(`  blockers: ${uniqueBlockers.join(', ')}`);
      console.log(`Evidence: ${file}`);
    }
    return 1;
  }

  candidateRegistry.updatedAt = opts.now.toISOString();
  writeJsonAtomic(registryPath, candidateRegistry);
  const after = validateRideProductionFinanceRefsRegistry(candidateRegistry, {
    ...context,
    requireAll: false,
    expectedCompanyId: opts.companyId || undefined,
    expectedZoneId: opts.zoneId || undefined,
    expectedEnvironment: opts.environment || undefined,
  });
  const result = {
    gate: 'RIDES-PRODUCTION-FINANCE-REFS-RECORD',
    capturedAt: opts.now.toISOString(),
    ok: true,
    domain: requestedDomain,
    status: entryValidation.normalized?.status ?? null,
    approvalRef: entryValidation.normalized?.approvalRef ?? null,
    authority: entryValidation.normalized?.authority ?? null,
    issuedAt: entryValidation.normalized?.issuedAt ?? null,
    expiresAt: entryValidation.normalized?.expiresAt ?? null,
    registryRef: relativeRegistry,
    registryHash: after.registryHash,
    presentDomains: after.presentDomains,
    remainingRequiredDomains: after.missingRequiredDomains,
    gateStatus: after.domains.find((entry) => entry.domain === requestedDomain)?.gateStatus ?? null,
    note:
      'External finance refs/metadata recorded after explicit confirmation. This does not authenticate external advice/approvals or enable live money; validate/export/apply refs separately.',
  };
  const { file } = writeEvidence(opts.evidenceDir, 'rides-production-finance-refs-record', result);
  if (opts.asJson) {
    console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
  } else {
    console.log(
      `Recorded production finance ref domain=${requestedDomain} status=${result.status} gate=${result.gateStatus} present=${after.presentDomains.length}/${RIDE_PRODUCTION_FINANCE_DOMAINS.length}`,
    );
    console.log(`  remaining required domains: ${after.missingRequiredDomains.join(', ') || '(none)'}`);
    console.log(`  registry: ${registryPath}`);
    console.log(`Evidence: ${file}`);
  }
  return 0;
}

function commandValidate(opts) {
  if (!opts.registry) {
    console.error('--registry=<path> is required');
    return 2;
  }
  const { raw: registry } = readJson(opts.registry, 'Registry');
  const result = validateRideProductionFinanceRefsRegistry(registry, contextOptions(opts.now));
  const evidence = {
    gate: 'RIDES-PRODUCTION-FINANCE-REFS-VALIDATION',
    generatedAt: opts.now.toISOString(),
    registryRef: path.relative(process.cwd(), resolveInputPath(opts.registry)).replace(/\\/g, '/'),
    ...result,
    envRefs: undefined,
    zoneLaunchApprovals: undefined,
    note:
      'Validates finance refs/metadata and launchConfig compatibility. Actual external approvals/advice/provider activation remain external human evidence; no live money flag is enabled by this CLI.',
  };
  const { file } = writeEvidence(opts.evidenceDir, 'rides-production-finance-refs-validation', evidence);
  if (opts.asJson) {
    console.log(JSON.stringify({ ...evidence, evidenceFile: file }, null, 2));
  } else {
    printValidation(result);
    console.log(`Evidence: ${file}`);
  }
  return result.ok ? 0 : 1;
}

function commandExportRefs(opts) {
  if (!opts.registry) {
    console.error('--registry=<path> is required');
    return 2;
  }
  if (!opts.out) {
    console.error('--out=<path> is required');
    return 2;
  }
  const { raw: registry } = readJson(opts.registry, 'Registry');
  const exported = buildRideProductionFinanceRefsExport(registry, contextOptions(opts.now));
  const outPath = resolveInputPath(opts.out);
  if (!exported.ok || !exported.envRefs || !exported.zoneLaunchApprovals) {
    const evidence = {
      gate: 'RIDES-PRODUCTION-FINANCE-REFS-EXPORT',
      generatedAt: opts.now.toISOString(),
      ok: false,
      registryHash: exported.registryHash,
      blockers: exported.blockers,
      note: 'No finance refs export file was written because registry validation failed/incomplete.',
    };
    const { file } = writeEvidence(opts.evidenceDir, 'rides-production-finance-refs-export', evidence);
    if (opts.asJson) console.log(JSON.stringify({ ...evidence, evidenceFile: file }, null, 2));
    else {
      console.log('Production finance refs export: FAILED/INCOMPLETE');
      console.log(`  blockers: ${exported.blockers.join(', ')}`);
      console.log(`Evidence: ${file}`);
    }
    return 1;
  }
  const payload = {
    schemaVersion: RIDE_PRODUCTION_FINANCE_REFS_SCHEMA_VERSION,
    companyId: clean(registry.companyId),
    zoneId: clean(registry.zoneId),
    environment: clean(registry.environment).toLowerCase(),
    registryHash: exported.registryHash,
    exportedAt: opts.now.toISOString(),
    envRefs: exported.envRefs,
    zoneLaunchApprovals: exported.zoneLaunchApprovals,
  };
  writeJsonAtomic(outPath, payload);
  const evidence = {
    gate: 'RIDES-PRODUCTION-FINANCE-REFS-EXPORT',
    generatedAt: opts.now.toISOString(),
    ok: true,
    registryHash: exported.registryHash,
    outFile: path.relative(process.cwd(), outPath).replace(/\\/g, '/'),
    envKeys: Object.keys(exported.envRefs).sort(),
    zoneLaunchApprovalFields: Object.keys(exported.zoneLaunchApprovals).sort(),
    note:
      'Exported env refs and zone launchConfig approvals for deployment/zone update. Live money flags/launch mode/provider credentials remain separate fail-closed config; export does not enable or fabricate approvals.',
  };
  const { file } = writeEvidence(opts.evidenceDir, 'rides-production-finance-refs-export', evidence);
  if (opts.asJson) console.log(JSON.stringify({ ...evidence, evidenceFile: file }, null, 2));
  else {
    console.log(`Exported production finance refs: ${outPath}`);
    console.log(`  registryHash=${exported.registryHash}`);
    console.log(`  envKeys=${Object.keys(exported.envRefs).sort().join(',')}`);
    console.log(`  zoneLaunchApprovalFields=${Object.keys(exported.zoneLaunchApprovals).sort().join(',')}`);
    console.log(`Evidence: ${file}`);
  }
  return 0;
}

function main() {
  const command = process.argv.slice(2).find((arg) => !arg.startsWith('--')) || '';
  if (!['packet', 'record', 'validate', 'export-refs'].includes(command)) {
    console.error(
      'Usage: node scripts/rides-production-finance-refs.js packet|record|validate|export-refs [options]',
    );
    process.exit(2);
  }
  const opts = {
    command,
    companyId: clean(argValue('company', '')),
    zoneId: clean(argValue('zone-id', '')),
    environment: clean(argValue('environment', '')).toLowerCase(),
    registry: clean(argValue('registry', '')),
    entryFile: clean(argValue('entry-file', '')),
    out: clean(argValue('out', '')),
    replace: hasFlag('replace'),
    asJson: hasFlag('json'),
    now: parseNowArg(),
    evidenceDir: path.resolve(ROOT, argValue('evidence-dir', 'backups')),
  };
  let code = 2;
  if (command === 'packet') code = commandPacket(opts);
  else if (command === 'record') code = commandRecord(opts);
  else if (command === 'validate') code = commandValidate(opts);
  else code = commandExportRefs(opts);
  process.exit(code);
}

try {
  main();
} catch (error) {
  console.error(`rides-production-finance-refs failed: ${error?.message || error}`);
  process.exit(2);
}

#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Controlled security & operations evidence registry CLI.
 *
 * Commands:
 *   packet       - blank checklists/template for pen-test, secrets, production
 *                  edge/monitoring, on-call rota and deployed verification.
 *   record       - validate one real evidence entry JSON (refs + attestor
 *                  metadata + fields) and add/replace it after explicit human
 *                  confirmation. Never fabricates evidence/credentials/tests.
 *   validate     - validate complete five-domain registry against existing
 *                  pen-test/gate/hardening policy rules.
 *   export-input - export penTest + secrets gate-input JSON for
 *                  `scripts/rides-security-legal-gate.js --input=<file>`.
 *
 * Usage:
 *   node scripts/rides-security-ops-evidence.js packet --company=<id> --zone-id=<zone> --environment=staging --json
 *   node scripts/rides-security-ops-evidence.js record --registry=backups/rides-security-ops-evidence.json \
 *     --entry-file=<domain-entry.json> --confirm=security-ops-evidence-attached
 *   node scripts/rides-security-ops-evidence.js validate --registry=backups/rides-security-ops-evidence.json --json
 *   node scripts/rides-security-ops-evidence.js export-input --registry=backups/rides-security-ops-evidence.json \
 *     --out=backups/rides-security-ops-gate-input.json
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
  RIDE_SECURITY_OPS_EVIDENCE_SCHEMA_VERSION,
  RIDE_SECURITY_OPS_EVIDENCE_DOMAINS,
  buildRideSecurityOpsEvidencePacket,
  validateRideSecurityOpsEvidenceEntry,
  validateRideSecurityOpsEvidenceRegistry,
} = require(path.join(
  ROOT,
  'src',
  'rides',
  'security',
  'rides-security-ops-evidence.rules.ts',
));

const CONFIRMATION_PHRASE = 'security-ops-evidence-attached';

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
    `Security/ops evidence registry: ${result.ok ? 'OK' : 'OPEN/FAIL'} | present=${result.presentDomains.length}/${RIDE_SECURITY_OPS_EVIDENCE_DOMAINS.length} missing=${result.missingDomains.join(',') || '(none)'} registryHash=${result.registryHash}`,
  );
  for (const domain of result.domains) {
    console.log(
      `  [${domain.gateStatus || 'n/a'}] ${domain.domain} status=${domain.status || 'n/a'} ref=${domain.evidenceRef || 'n/a'} role=${domain.attestorRole || 'n/a'}`,
    );
    for (const blocker of domain.blockers) console.log(`    - ${blocker}`);
  }
  if (result.blockers.length) console.log(`  blockers: ${result.blockers.join(', ')}`);
}

function commandPacket(opts) {
  const built = buildRideSecurityOpsEvidencePacket({
    companyId: opts.companyId,
    zoneId: opts.zoneId,
    environment: opts.environment,
    now: opts.now,
  });
  const result = {
    gate: 'RIDES-SECURITY-OPS-EVIDENCE-PACKET',
    generatedAt: opts.now.toISOString(),
    ok: built.ok,
    blockers: built.blockers,
    packet: built.packet ?? null,
    note:
      'Checklist/blank template only; it is not evidence or approval. Real external/operations evidence refs and attestor metadata must be supplied by authorized humans.',
  };
  const { file } = writeEvidence(opts.evidenceDir, 'rides-security-ops-evidence-packet', result);
  if (opts.asJson) {
    console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
  } else {
    console.log(`Security/ops evidence packet: ${built.ok ? 'READY' : 'FAILED'}`);
    if (built.packet) {
      console.log(
        `  companyId=${built.packet.companyId} zoneId=${built.packet.zoneId} environment=${built.packet.environment}`,
      );
      console.log(`  requiredDomains=${built.packet.requiredDomains.join(', ')}`);
      console.log('  next: capture each domain with scripts/rides-security-ops-evidence.js record --entry-file=<file>');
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
      `Refusing to record evidence without --confirm=${CONFIRMATION_PHRASE} (explicit evidence confirmation required).`,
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
  if (!(RIDE_SECURITY_OPS_EVIDENCE_DOMAINS || []).includes(requestedDomain)) {
    console.error(`Entry domain must be one of ${RIDE_SECURITY_OPS_EVIDENCE_DOMAINS.join(', ')}`);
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
    if (!registry.evidence || typeof registry.evidence !== 'object' || Array.isArray(registry.evidence)) {
      registry.evidence = {};
    }
  } else {
    registryPath = resolveInputPath(opts.registry);
    registry = {
      schemaVersion: RIDE_SECURITY_OPS_EVIDENCE_SCHEMA_VERSION,
      companyId: opts.companyId,
      zoneId: opts.zoneId,
      environment: opts.environment,
      evidence: {},
    };
  }

  const blockers = [];
  const existing = registry.evidence[requestedDomain];
  if (existing && !opts.replace) blockers.push(`OPS_EVIDENCE_DOMAIN_EXISTS:${requestedDomain}`);

  const context = {
    now: opts.now,
    env: process.env,
    companyId: clean(registry.companyId || opts.companyId),
    zoneId: clean(registry.zoneId || opts.zoneId),
    environment: clean(registry.environment || opts.environment).toLowerCase(),
    maxAgeDays: maxAgeDaysFromArg(),
  };
  const entryValidation = validateRideSecurityOpsEvidenceEntry(requestedDomain, entryRaw, context);
  if (!entryValidation.ok) blockers.push(...entryValidation.blockers);

  const candidateRegistry = {
    schemaVersion: clean(registry.schemaVersion) || RIDE_SECURITY_OPS_EVIDENCE_SCHEMA_VERSION,
    companyId: context.companyId,
    zoneId: context.zoneId,
    environment: context.environment,
    evidence: {
      ...registry.evidence,
      ...(entryValidation.normalized ? { [requestedDomain]: entryValidation.normalized } : {}),
    },
  };
  if (!blockers.length) {
    const partial = validateRideSecurityOpsEvidenceRegistry(candidateRegistry, {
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
      gate: 'RIDES-SECURITY-OPS-EVIDENCE-RECORD',
      capturedAt: opts.now.toISOString(),
      ok: false,
      domain: requestedDomain,
      registryRef: relativeRegistry,
      blockers: uniqueBlockers,
      note: 'Evidence entry was not written; resolve blockers and record again with real evidence refs.',
    };
    const { file } = writeEvidence(opts.evidenceDir, 'rides-security-ops-evidence-record', result);
    if (opts.asJson) console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
    else {
      console.log(`Security/ops evidence record (${requestedDomain}): FAILED (not written)`);
      console.log(`  blockers: ${uniqueBlockers.join(', ')}`);
      console.log(`Evidence: ${file}`);
    }
    return 1;
  }

  candidateRegistry.updatedAt = opts.now.toISOString();
  writeJsonAtomic(registryPath, candidateRegistry);
  const after = validateRideSecurityOpsEvidenceRegistry(candidateRegistry, {
    ...context,
    requireAll: false,
    expectedCompanyId: opts.companyId || undefined,
    expectedZoneId: opts.zoneId || undefined,
    expectedEnvironment: opts.environment || undefined,
  });
  const result = {
    gate: 'RIDES-SECURITY-OPS-EVIDENCE-RECORD',
    capturedAt: opts.now.toISOString(),
    ok: true,
    domain: requestedDomain,
    status: entryValidation.normalized?.status ?? null,
    evidenceRef: entryValidation.normalized?.evidenceRef ?? null,
    attestedBy: entryValidation.normalized?.attestedBy ?? null,
    verifiedAt: entryValidation.normalized?.verifiedAt ?? null,
    expiresAt: entryValidation.normalized?.expiresAt ?? null,
    registryRef: relativeRegistry,
    registryHash: after.registryHash,
    presentDomains: after.presentDomains,
    remainingDomains: after.missingDomains,
    gateStatus: after.domains.find((entry) => entry.domain === requestedDomain)?.gateStatus ?? null,
    note:
      'External/operations evidence refs/metadata recorded after explicit confirmation. This does not fabricate or authenticate tests, credentials, dashboards, paging or drills; validate/export/run gate CLI next.',
  };
  const { file } = writeEvidence(opts.evidenceDir, 'rides-security-ops-evidence-record', result);
  if (opts.asJson) {
    console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
  } else {
    console.log(
      `Recorded security/ops evidence domain=${requestedDomain} status=${result.status} gate=${result.gateStatus} present=${after.presentDomains.length}/${RIDE_SECURITY_OPS_EVIDENCE_DOMAINS.length}`,
    );
    console.log(`  remaining domains: ${after.missingDomains.join(', ') || '(none)'}`);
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
  const result = validateRideSecurityOpsEvidenceRegistry(registry, {
    ...contextOptions(opts.now),
    requireAll: true,
  });
  const evidence = {
    gate: 'RIDES-SECURITY-OPS-EVIDENCE-VALIDATION',
    generatedAt: opts.now.toISOString(),
    registryRef: path.relative(process.cwd(), resolveInputPath(opts.registry)).replace(/\\/g, '/'),
    ...result,
    gateInput: undefined,
    note:
      'Validates evidence refs/metadata and policy-backed pen-test/ops fields. Actual evidence authenticity and deployment secrets/scans remain external checks; security/legal gate CLI still evaluates secret env groups/scans separately.',
  };
  const { file } = writeEvidence(opts.evidenceDir, 'rides-security-ops-evidence-validation', evidence);
  if (opts.asJson) {
    console.log(JSON.stringify({ ...evidence, evidenceFile: file }, null, 2));
  } else {
    printValidation(result);
    console.log(`Evidence: ${file}`);
  }
  return result.ok ? 0 : 1;
}

function commandExportInput(opts) {
  if (!opts.registry) {
    console.error('--registry=<path> is required');
    return 2;
  }
  if (!opts.out) {
    console.error('--out=<path> is required');
    return 2;
  }
  const { raw: registry } = readJson(opts.registry, 'Registry');
  const result = validateRideSecurityOpsEvidenceRegistry(registry, {
    ...contextOptions(opts.now),
    requireAll: true,
  });
  if (!result.ok || !result.gateInput) {
    const evidence = {
      gate: 'RIDES-SECURITY-OPS-EVIDENCE-EXPORT-INPUT',
      generatedAt: opts.now.toISOString(),
      ok: false,
      registryHash: result.registryHash,
      blockers: result.blockers,
      missingDomains: result.missingDomains,
      note: 'No gate input file was exported because registry validation failed/incomplete.',
    };
    const { file } = writeEvidence(opts.evidenceDir, 'rides-security-ops-evidence-export', evidence);
    if (opts.asJson) console.log(JSON.stringify({ ...evidence, evidenceFile: file }, null, 2));
    else {
      console.log('Security/ops evidence export-input: FAILED/INCOMPLETE');
      console.log(`  blockers: ${result.blockers.join(', ')}`);
      console.log(`Evidence: ${file}`);
    }
    return 1;
  }
  const outPath = resolveInputPath(opts.out);
  writeJsonAtomic(outPath, result.gateInput);
  const evidence = {
    gate: 'RIDES-SECURITY-OPS-EVIDENCE-EXPORT-INPUT',
    generatedAt: opts.now.toISOString(),
    ok: true,
    registryHash: result.registryHash,
    outFile: path.relative(process.cwd(), outPath).replace(/\\/g, '/'),
    exportedGateInputKeys: Object.keys(result.gateInput),
    domains: result.domains.map((entry) => ({
      domain: entry.domain,
      status: entry.status,
      gateStatus: entry.gateStatus,
      evidenceRef: entry.evidenceRef,
      verifiedAt: entry.verifiedAt,
      expiresAt: entry.expiresAt,
    })),
    note:
      'Exported penTest/secrets gate input for scripts/rides-security-legal-gate.js --input=<file>. Ops-only evidence domains remain recorded in the evidence registry; gate CLI still checks actual deployment secret env groups/scans and other gates (legal/DPDP/etc.) separately.',
  };
  const { file } = writeEvidence(opts.evidenceDir, 'rides-security-ops-evidence-export', evidence);
  if (opts.asJson) console.log(JSON.stringify({ ...evidence, evidenceFile: file }, null, 2));
  else {
    console.log(`Exported security/ops gate input: ${outPath}`);
    console.log(`  registryHash=${result.registryHash} domains=${result.presentDomains.join(', ')}`);
    console.log(
      '  next: node scripts/rides-security-legal-gate.js --input=' + opts.out + ' [--fail-on-open]',
    );
    console.log(`Evidence: ${file}`);
  }
  return 0;
}

function main() {
  const command = process.argv.slice(2).find((arg) => !arg.startsWith('--')) || '';
  if (!['packet', 'record', 'validate', 'export-input'].includes(command)) {
    console.error(
      'Usage: node scripts/rides-security-ops-evidence.js packet|record|validate|export-input [options]',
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
  else code = commandExportInput(opts);
  process.exit(code);
}

try {
  main();
} catch (error) {
  console.error(`rides-security-ops-evidence failed: ${error?.message || error}`);
  process.exit(2);
}

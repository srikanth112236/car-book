#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Controlled external legal/DPDP/insurance/state approval registry CLI.
 *
 * Commands:
 *   packet       - generate blank checklists/template for the five external
 *                  legal/DPDP/DPIA/insurance/state approval domains.
 *   record       - validate one real external approval entry (from an entry
 *                  JSON file containing refs + issuer metadata + gate input)
 *                  and add/replace it in the registry after explicit human
 *                  confirmation. Never fabricates refs/approvals.
 *   validate     - validate the complete registry against the existing
 *                  security/legal gate rules and cross-domain consistency.
 *   export-input - export validated registry gate input JSON for
 *                  `scripts/rides-security-legal-gate.js --input=<file>`.
 *
 * Usage:
 *   node scripts/rides-legal-approvals.js packet --company=<id> --zone-id=<zone> --state-code=<ST> --json
 *   node scripts/rides-legal-approvals.js record --registry=backups/rides-legal-approvals.json \
 *     --entry-file=<domain-entry.json> --confirm=external-approval-evidence-attached
 *   node scripts/rides-legal-approvals.js validate --registry=backups/rides-legal-approvals.json --json
 *   node scripts/rides-legal-approvals.js export-input --registry=backups/rides-legal-approvals.json \
 *     --out=backups/rides-legal-gate-input.json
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
  RIDE_LEGAL_APPROVAL_REGISTRY_SCHEMA_VERSION,
  RIDE_LEGAL_APPROVAL_DOMAINS,
  buildRidesLegalApprovalPacket,
  validateRideLegalApprovalEntry,
  validateRidesLegalApprovalRegistry,
} = require(path.join(
  ROOT,
  'src',
  'rides',
  'security',
  'rides-legal-approval-registry.rules.ts',
));

const CONFIRMATION_PHRASE = 'external-approval-evidence-attached';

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

function baseOptions(now) {
  return {
    now,
    env: process.env,
    maxAgeDays: maxAgeDaysFromArg(),
    expectedCompanyId: clean(argValue('company', '')) || undefined,
    expectedZoneId: clean(argValue('zone-id', '')) || undefined,
    expectedStateCode: clean(argValue('state-code', '')).toUpperCase() || undefined,
  };
}

function printValidation(result) {
  console.log(
    `Approval registry validation: ${result.ok ? 'OK' : 'OPEN/FAIL'} | present=${result.presentDomains.length}/${RIDE_LEGAL_APPROVAL_DOMAINS.length} missing=${result.missingDomains.join(',') || '(none)'} registryHash=${result.registryHash}`,
  );
  for (const domain of result.domains) {
    console.log(
      `  [${domain.gateStatus || 'n/a'}] ${domain.domain} status=${domain.status || 'n/a'} ref=${domain.approvalRef || 'n/a'} role=${domain.authorityRole || 'n/a'}`,
    );
    for (const blocker of domain.blockers) console.log(`    - ${blocker}`);
  }
  if (result.blockers.length) console.log(`  blockers: ${result.blockers.join(', ')}`);
}

function commandPacket(opts) {
  const built = buildRidesLegalApprovalPacket({
    companyId: opts.companyId,
    zoneId: opts.zoneId,
    stateCode: opts.stateCode,
    now: opts.now,
  });
  const result = {
    gate: 'RIDES-LEGAL-APPROVALS-PACKET',
    generatedAt: opts.now.toISOString(),
    ok: built.ok,
    blockers: built.blockers,
    packet: built.packet ?? null,
    note:
      'Checklist/blank template only; it is not an approval. Real external evidence refs/issuer metadata must be supplied by authorized humans.',
  };
  const { file } = writeEvidence(opts.evidenceDir, 'rides-legal-approval-packet', result);
  if (opts.asJson) {
    console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
  } else {
    console.log(`Legal/DPDP/insurance/state approvals packet: ${built.ok ? 'READY' : 'FAILED'}`);
    if (built.packet) {
      console.log(`  companyId=${built.packet.companyId} zoneId=${built.packet.zoneId} stateCode=${built.packet.stateCode}`);
      console.log(`  requiredDomains=${built.packet.requiredDomains.join(', ')}`);
      console.log(`  next: capture each domain with scripts/rides-legal-approvals.js record --entry-file=<file>`);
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
      `Refusing to record approval without --confirm=${CONFIRMATION_PHRASE} (explicit external evidence confirmation required).`,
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
  const requestedDomain = clean(argValue('domain', '')).toLowerCase() || clean(entryRaw.domain).toLowerCase();
  if (!(RIDE_LEGAL_APPROVAL_DOMAINS || []).includes(requestedDomain)) {
    console.error(`Entry domain must be one of ${RIDE_LEGAL_APPROVAL_DOMAINS.join(', ')}`);
    return 2;
  }
  if (clean(argValue('domain', '')) && clean(entryRaw.domain) && requestedDomain !== clean(entryRaw.domain).toLowerCase()) {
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
      schemaVersion: RIDE_LEGAL_APPROVAL_REGISTRY_SCHEMA_VERSION,
      companyId: opts.companyId,
      zoneId: opts.zoneId,
      stateCode: opts.stateCode,
      approvals: {},
    };
  }

  const blockers = [];
  const existing = registry.approvals[requestedDomain];
  if (existing && !opts.replace) blockers.push(`APPROVAL_DOMAIN_EXISTS:${requestedDomain}`);

  const context = {
    now: opts.now,
    env: process.env,
    companyId: clean(registry.companyId || opts.companyId),
    zoneId: clean(registry.zoneId || opts.zoneId),
    stateCode: clean(registry.stateCode || opts.stateCode).toUpperCase(),
    maxAgeDays: maxAgeDaysFromArg(),
  };
  const entryValidation = validateRideLegalApprovalEntry(requestedDomain, entryRaw, context);
  if (!entryValidation.ok) blockers.push(...entryValidation.blockers);

  const candidateRegistry = {
    schemaVersion: clean(registry.schemaVersion) || RIDE_LEGAL_APPROVAL_REGISTRY_SCHEMA_VERSION,
    companyId: context.companyId,
    zoneId: context.zoneId,
    stateCode: context.stateCode,
    approvals: {
      ...registry.approvals,
      ...(entryValidation.normalized ? { [requestedDomain]: entryValidation.normalized } : {}),
    },
  };
  if (!blockers.length) {
    const partial = validateRidesLegalApprovalRegistry(candidateRegistry, {
      ...context,
      requireAll: false,
      expectedCompanyId: opts.companyId || undefined,
      expectedZoneId: opts.zoneId || undefined,
      expectedStateCode: opts.stateCode ? opts.stateCode.toUpperCase() : undefined,
    });
    if (!partial.ok) blockers.push(...partial.blockers);
  }
  const uniqueBlockers = [...new Set(blockers)];
  const relativeRegistry = path.relative(ROOT, registryPath).replace(/\\/g, '/');
  if (uniqueBlockers.length) {
    const result = {
      gate: 'RIDES-LEGAL-APPROVAL-RECORD',
      capturedAt: opts.now.toISOString(),
      ok: false,
      domain: requestedDomain,
      registryRef: relativeRegistry,
      blockers: uniqueBlockers,
      note: 'Approval entry was not written; resolve blockers and record again with real external evidence.',
    };
    const { file } = writeEvidence(opts.evidenceDir, 'rides-legal-approval-record', result);
    if (opts.asJson) console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
    else {
      console.log(`Legal approval record (${requestedDomain}): FAILED (not written)`);
      console.log(`  blockers: ${uniqueBlockers.join(', ')}`);
      console.log(`Evidence: ${file}`);
    }
    return 1;
  }

  candidateRegistry.updatedAt = opts.now.toISOString();
  writeJsonAtomic(registryPath, candidateRegistry);
  const after = validateRidesLegalApprovalRegistry(candidateRegistry, {
    ...context,
    requireAll: false,
    expectedCompanyId: opts.companyId || undefined,
    expectedZoneId: opts.zoneId || undefined,
    expectedStateCode: opts.stateCode ? opts.stateCode.toUpperCase() : undefined,
  });
  const result = {
    gate: 'RIDES-LEGAL-APPROVAL-RECORD',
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
    remainingDomains: after.missingDomains,
    gateStatus: after.domains.find((entry) => entry.domain === requestedDomain)?.gateStatus ?? null,
    note:
      'External approval evidence refs/metadata recorded after explicit confirmation. This does not authenticate external documents or replace legal/DPO/insurer/state authority; validate/export/run the security-legal gate next.',
  };
  const { file } = writeEvidence(opts.evidenceDir, 'rides-legal-approval-record', result);
  if (opts.asJson) {
    console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
  } else {
    console.log(
      `Recorded legal approval domain=${requestedDomain} status=${result.status} gate=${result.gateStatus} present=${after.presentDomains.length}/${RIDE_LEGAL_APPROVAL_DOMAINS.length}`,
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
  const result = validateRidesLegalApprovalRegistry(registry, {
    ...baseOptions(opts.now),
    requireAll: true,
  });
  const evidence = {
    gate: 'RIDES-LEGAL-APPROVAL-REGISTRY-VALIDATION',
    generatedAt: opts.now.toISOString(),
    registryRef: path.relative(process.cwd(), resolveInputPath(opts.registry)).replace(/\\/g, '/'),
    ...result,
    gateInput: undefined,
    note:
      'Validates approval metadata, evidence-ref format, per-domain gate rules and cross-domain consistency. Actual external approvals/evidence authenticity remain an external human/governance responsibility.',
  };
  const { file } = writeEvidence(opts.evidenceDir, 'rides-legal-approval-validation', evidence);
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
  const result = validateRidesLegalApprovalRegistry(registry, {
    ...baseOptions(opts.now),
    requireAll: true,
  });
  if (!result.ok || !result.gateInput) {
    const evidence = {
      gate: 'RIDES-LEGAL-APPROVAL-EXPORT-INPUT',
      generatedAt: opts.now.toISOString(),
      ok: false,
      registryHash: result.registryHash,
      blockers: result.blockers,
      missingDomains: result.missingDomains,
      note: 'No gate input file was exported because registry validation failed/incomplete.',
    };
    const { file } = writeEvidence(opts.evidenceDir, 'rides-legal-approval-export', evidence);
    if (opts.asJson) console.log(JSON.stringify({ ...evidence, evidenceFile: file }, null, 2));
    else {
      console.log(`Legal approval export-input: FAILED/INCOMPLETE`);
      console.log(`  blockers: ${result.blockers.join(', ')}`);
      console.log(`Evidence: ${file}`);
    }
    return 1;
  }
  const outPath = resolveInputPath(opts.out);
  writeJsonAtomic(outPath, result.gateInput);
  const evidence = {
    gate: 'RIDES-LEGAL-APPROVAL-EXPORT-INPUT',
    generatedAt: opts.now.toISOString(),
    ok: true,
    registryHash: result.registryHash,
    outFile: path.relative(process.cwd(), outPath).replace(/\\/g, '/'),
    domains: result.domains.map((entry) => ({
      domain: entry.domain,
      status: entry.status,
      gateStatus: entry.gateStatus,
      approvalRef: entry.approvalRef,
      issuedAt: entry.issuedAt,
      expiresAt: entry.expiresAt,
    })),
    note:
      'Exported gate input for scripts/rides-security-legal-gate.js --input=<file>. Exported refs are supplied external evidence only; gate CLI still reports other OPEN gates (pen-test/secrets/etc.) and never fabricates approvals.',
  };
  const { file } = writeEvidence(opts.evidenceDir, 'rides-legal-approval-export', evidence);
  if (opts.asJson) console.log(JSON.stringify({ ...evidence, evidenceFile: file }, null, 2));
  else {
    console.log(`Exported legal/DPDP/insurance/state gate input: ${outPath}`);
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
      'Usage: node scripts/rides-legal-approvals.js packet|record|validate|export-input [options]',
    );
    process.exit(2);
  }
  const opts = {
    command,
    companyId: clean(argValue('company', '')),
    zoneId: clean(argValue('zone-id', '')),
    stateCode: clean(argValue('state-code', '')).toUpperCase(),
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
  console.error(`rides-legal-approvals failed: ${error?.message || error}`);
  process.exit(2);
}

#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Local Rides human UAT review packet generator.
 *
 * Reads hash-bound technical UAT evidence (from scripts/rides-pilot-uat.js)
 * and emits a review packet with role checklists and blank sign-off template.
 * It never creates approvals or fills signatures; stale/failed evidence fails.
 *
 * Usage:
 *   node scripts/rides-pilot-uat-packet.js [--evidence=<file>] [--now=<ISO>] \
 *     [--evidence-dir=backups] [--json]
 *
 * Exit: 0 packet generated; 1 evidence invalid/stale; 2 setup/IO error.
 */
require('dotenv').config();
require('reflect-metadata');
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');
const { ROOT, argValue, hasFlag, parseNowArg, writeEvidence } = require('./lib/rides-pilot-store');
const { buildRidePilotUatReviewPacket } = require(path.join(
  ROOT,
  'src',
  'rides',
  'launch',
  'rides-pilot-uat-review.rules.ts',
));

function latestTechnicalEvidence(dir) {
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter(
      (name) =>
        /^rides-pilot-uat-.*\.json$/i.test(name) &&
        !/signoff|packet|capture|record|failed/i.test(name),
    )
    .map((name) => path.join(dir, name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return files[0] || null;
}

function resolveInputPath(input, cwd) {
  if (!input) return null;
  return path.isAbsolute(input) ? input : path.resolve(cwd, input);
}

function main() {
  const now = parseNowArg();
  const evidenceDir = path.resolve(ROOT, argValue('evidence-dir', 'backups'));
  const evidencePath =
    resolveInputPath(argValue('evidence', ''), process.cwd()) || latestTechnicalEvidence(evidenceDir);
  if (!evidencePath || !fs.existsSync(evidencePath)) {
    console.error(
      'No technical UAT evidence file found. Run scripts/rides-pilot-uat.js first or pass --evidence=<path>.',
    );
    process.exit(2);
  }
  const evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
  const built = buildRidePilotUatReviewPacket(evidence, now);
  const relativeEvidence = path.relative(ROOT, evidencePath).replace(/\\/g, '/');
  const result = {
    gate: 'RIDES-PILOT-UAT-PACKET',
    generatedAt: now.toISOString(),
    ok: built.ok,
    blockers: built.blockers,
    sourceEvidenceRef: relativeEvidence,
    packet: built.packet ?? null,
    note:
      'Review packet only: blank sign-offs are not approvals. Real humans must review and record their own role sign-offs via scripts/rides-pilot-uat-signoff-record.js; technical evidence expires after the packet freshness window.',
  };
  const { file } = writeEvidence(evidenceDir, 'rides-pilot-uat-packet', result);
  if (hasFlag('json')) {
    console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
  } else {
    console.log(`Pilot UAT review packet: ${built.ok ? 'READY' : 'FAILED/OPEN'}`);
    if (built.packet) {
      console.log(`  technicalEvidenceHash=${built.packet.technicalEvidenceHash}`);
      console.log(`  evidenceGeneratedAt=${built.packet.evidenceGeneratedAt}`);
      console.log(`  liveSupplyReady=${built.packet.liveSupplyReady} syntheticSupplyIncluded=${built.packet.syntheticSupplyIncluded}`);
      console.log(`  requiredRoles=${built.packet.requiredRoles.map((entry) => entry.role).join(', ')}`);
      console.log('  next: humans review the packet, then record each role with scripts/rides-pilot-uat-signoff-record.js');
    }
    if (built.blockers.length) console.log(`  blockers: ${built.blockers.join(', ')}`);
    console.log(`Evidence: ${file}`);
  }
  process.exit(built.ok ? 0 : 1);
}

try {
  main();
} catch (error) {
  console.error(`rides-pilot-uat-packet failed: ${error?.message || error}`);
  process.exit(2);
}

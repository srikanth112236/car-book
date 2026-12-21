#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Local Rides human UAT sign-off capture helper.
 *
 * Records ONE real human role declaration into a sign-offs JSON file bound to
 * hash-verified technical UAT evidence. This tool never invents signer names,
 * titles, decisions or conditions: a person must explicitly pass their own
 * fields plus `--confirm=reviewed-technical-evidence`. Validation failures do
 * not write the file. Verification remains separate
 * (`scripts/rides-pilot-uat-signoff.js`).
 *
 * Usage:
 *   node scripts/rides-pilot-uat-signoff-record.js \
 *     --evidence=backups/rides-pilot-uat-<ts>.json \
 *     --signoffs=backups/rides-pilot-uat-signoffs.json \
 *     --role=ops_lead --decision=approved \
 *     --signer-name="Real Name" --signer-title="Head of Operations" \
 *     --confirm=reviewed-technical-evidence
 *
 * Optional: --signed-at=<ISO> (defaults now), --conditions-json='["..."]',
 * --replace (replace an existing sign-off for the same role),
 * --now=<ISO> (evaluation time), --evidence-dir=backups, --json.
 *
 * Exit: 0 sign-off validated and recorded; 1 validation/conflict (no write);
 * 2 setup/IO/usage error.
 */
require('dotenv').config();
require('reflect-metadata');
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');
const { ROOT, argValue, hasFlag, parseNowArg, writeEvidence, rules } = require('./lib/rides-pilot-store');
const {
  RIDE_PILOT_UAT_REQUIRED_ROLES,
  RIDE_PILOT_UAT_ALLOWED_DECISIONS,
  evaluateRidePilotUatSignoff,
} = rules();

const CONFIRMATION_PHRASE = 'reviewed-technical-evidence';

function clean(value) {
  return typeof value === 'string' ? value.trim() : value === undefined || value === null ? '' : String(value).trim();
}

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

function extractSignoffs(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object' && Array.isArray(raw.signoffs)) return raw.signoffs;
  throw new Error('Sign-offs file must be an array or an object with a signoffs array');
}

function parseConditions(raw) {
  const text = clean(raw);
  if (!text) return [];
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('--conditions-json must be a JSON array of strings');
  }
  if (!Array.isArray(parsed) || parsed.some((entry) => typeof entry !== 'string')) {
    throw new Error('--conditions-json must be a JSON array of strings');
  }
  return parsed.map((entry) => entry.trim()).filter(Boolean);
}

function writeJsonAtomic(target, payload) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2));
  fs.renameSync(tmp, target);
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

  const confirm = clean(argValue('confirm', ''));
  if (confirm !== CONFIRMATION_PHRASE) {
    console.error(
      `Refusing to record sign-off without --confirm=${CONFIRMATION_PHRASE} (explicit human confirmation required).`,
    );
    process.exit(2);
  }

  const role = clean(argValue('role', '')).toLowerCase();
  if (!(RIDE_PILOT_UAT_REQUIRED_ROLES || []).includes(role)) {
    console.error(`--role must be one of ${RIDE_PILOT_UAT_REQUIRED_ROLES.join(', ')}`);
    process.exit(2);
  }
  const decision = clean(argValue('decision', '')).toLowerCase();
  if (!(RIDE_PILOT_UAT_ALLOWED_DECISIONS || []).includes(decision)) {
    console.error(`--decision must be one of ${RIDE_PILOT_UAT_ALLOWED_DECISIONS.join(', ')}`);
    process.exit(2);
  }
  const signerName = clean(argValue('signer-name', ''));
  const signerTitle = clean(argValue('signer-title', ''));
  const signedAtInput = clean(argValue('signed-at', ''));
  const signedAt = signedAtInput || now.toISOString();
  if (Number.isNaN(new Date(signedAt).getTime())) {
    console.error('--signed-at must be a valid ISO date');
    process.exit(2);
  }
  let conditions;
  try {
    conditions = parseConditions(argValue('conditions-json', ''));
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }

  const signoffsArg =
    argValue('signoffs', '') || process.env.RIDES_PILOT_UAT_SIGNOFFS_REF || '';
  const signoffsPath =
    resolveInputPath(signoffsArg, process.cwd()) ||
    path.join(evidenceDir, 'rides-pilot-uat-signoffs.json');
  if (!signoffsPath) {
    console.error('Unable to resolve --signoffs path');
    process.exit(2);
  }

  let existing = [];
  if (fs.existsSync(signoffsPath)) {
    existing = extractSignoffs(JSON.parse(fs.readFileSync(signoffsPath, 'utf8')));
  }
  const evidenceHash = clean(evidence.technicalEvidenceHash);
  const mismatched = existing.some(
    (entry) => entry && typeof entry === 'object' && clean(entry.technicalEvidenceHash) !== evidenceHash,
  );
  const existingRoleRows = existing.filter(
    (entry) => entry && typeof entry === 'object' && clean(entry.role).toLowerCase() === role,
  );
  const blockers = [];
  if (mismatched) blockers.push('SIGNOFF_EXISTING_EVIDENCE_HASH_MISMATCH');
  if (existingRoleRows.length > 0 && !hasFlag('replace')) blockers.push(`SIGNOFF_ROLE_EXISTS:${role}`);

  const candidate = {
    role,
    decision,
    signerName,
    signerTitle,
    signedAt,
    technicalEvidenceHash: evidenceHash,
    conditions,
  };
  const base = existing.filter(
    (entry) => !(entry && typeof entry === 'object' && clean(entry.role).toLowerCase() === role),
  );
  const merged = [...base, candidate];
  const entryEvaluation = evaluateRidePilotUatSignoff(
    { evidence, signoffs: merged, requiredRoles: [role] },
    now,
  );
  if (!entryEvaluation.ok) blockers.push(...entryEvaluation.blockers);
  const uniqueBlockers = [...new Set(blockers)];
  const relativeEvidence = path.relative(ROOT, evidencePath).replace(/\\/g, '/');
  const relativeSignoffs = path.relative(ROOT, signoffsPath).replace(/\\/g, '/');

  if (uniqueBlockers.length > 0) {
    const result = {
      gate: 'RIDES-PILOT-UAT-SIGNOFF-CAPTURE',
      capturedAt: now.toISOString(),
      ok: false,
      role,
      decision,
      technicalEvidenceHash: evidenceHash,
      evidenceRef: relativeEvidence,
      signoffsRef: relativeSignoffs,
      blockers: uniqueBlockers,
      note: 'No sign-off was written; resolve blockers and record again with a real human declaration.',
    };
    const { file } = writeEvidence(evidenceDir, 'rides-pilot-uat-signoff-capture', result);
    if (hasFlag('json')) console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
    else {
      console.log(`Pilot UAT sign-off capture for ${role}: FAILED (not written)`);
      console.log(`  blockers: ${uniqueBlockers.join(', ')}`);
      console.log(`Evidence: ${file}`);
    }
    process.exit(1);
  }

  const overall = evaluateRidePilotUatSignoff({ evidence, signoffs: merged }, now);
  writeJsonAtomic(signoffsPath, {
    schemaVersion: 'rides-pilot-uat-signoffs/v1',
    technicalEvidenceHash: evidenceHash,
    updatedAt: now.toISOString(),
    signoffs: merged,
  });
  const result = {
    gate: 'RIDES-PILOT-UAT-SIGNOFF-CAPTURE',
    capturedAt: now.toISOString(),
    ok: true,
    role,
    decision,
    signedAt,
    technicalEvidenceHash: evidenceHash,
    evidenceRef: relativeEvidence,
    signoffsRef: relativeSignoffs,
    entryOk: true,
    overallOk: overall.ok,
    approvedRoles: overall.approvedRoles,
    remainingRoles: overall.missingRoles,
    blockers: overall.blockers,
    note:
      'Declared role sign-off recorded only after explicit confirmation. This does not authenticate identity or replace the separate verifier/external approvals; run scripts/rides-pilot-uat-signoff.js after all roles sign.',
  };
  const { file } = writeEvidence(evidenceDir, 'rides-pilot-uat-signoff-capture', result);
  if (hasFlag('json')) {
    console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
  } else {
    console.log(`Recorded UAT sign-off: role=${role} decision=${decision} entryOk=true overallOk=${overall.ok}`);
    console.log(`  approved roles: ${overall.approvedRoles.join(', ') || '(none)'}`);
    console.log(`  remaining roles: ${overall.missingRoles.join(', ') || '(none)'}`);
    console.log(`  signoffs file: ${signoffsPath}`);
    console.log(`Evidence: ${file}`);
  }
  process.exit(0);
}

try {
  main();
} catch (error) {
  console.error(`rides-pilot-uat-signoff-record failed: ${error?.message || error}`);
  process.exit(2);
}

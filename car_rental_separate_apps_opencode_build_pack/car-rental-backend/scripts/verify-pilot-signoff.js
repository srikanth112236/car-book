#!/usr/bin/env node
/**
 * E6 human pilot UAT sign-off verifier.
 *
 * - Loads the five active role signatures for the pilot.
 * - Requires approved / approved-with-conditions for every role.
 * - Confirms each signature is bound to the current technical UAT evidence hash.
 * - Writes gate evidence and exits non-zero until all five humans sign.
 *
 * Usage:
 *   node scripts/verify-pilot-signoff.js
 *
 * Evidence: backups/pilot-signoff-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { createHash } = require('crypto');

const ROLES = ['owner', 'branch_manager', 'fleet_manager', 'finance', 'support_lead'];
const PILOT_ID = String(process.env.PILOT_UAT_ID || 'hsr-pilot-2026-11-20').trim();
const EVIDENCE_DIR = path.resolve(process.cwd(), process.env.EVIDENCE_DIR || 'backups');

function currentTechnicalEvidence() {
  const configured = String(process.env.PILOT_UAT_EVIDENCE_REF || '').trim();
  let file = configured ? path.resolve(process.cwd(), configured) : null;
  if (!file && fs.existsSync(EVIDENCE_DIR)) {
    const candidates = fs
      .readdirSync(EVIDENCE_DIR)
      .filter((name) => /^pilot-uat-.*\.json$/i.test(name))
      .sort()
      .reverse();
    if (candidates.length) file = path.join(EVIDENCE_DIR, candidates[0]);
  }
  if (!file || !fs.existsSync(file)) {
    return { available: false, ref: configured || null, hash: null };
  }
  const raw = fs.readFileSync(file);
  const parsed = JSON.parse(raw.toString('utf8'));
  return {
    available: true,
    ref: file.startsWith(process.cwd())
      ? file.slice(process.cwd().length + 1).replace(/\\/g, '/')
      : path.basename(file),
    hash: createHash('sha256').update(raw).digest('hex'),
    passed: Number(parsed.passed ?? 0),
    failed: Number(parsed.failed ?? 0),
    branch: parsed.branch ?? null,
    executedAt: parsed.startedAt ?? null,
  };
}

(async () => {
  const uri = String(process.env.MONGODB_URI || '').trim();
  if (!uri) throw new Error('MONGODB_URI is required');

  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const technical = currentTechnicalEvidence();
  const rows = await db
    .collection('pilotuatsignoffs')
    .find({ pilotId: PILOT_ID, status: 'signed' })
    .sort({ signedAt: -1 })
    .toArray();

  const byRole = new Map();
  for (const row of rows) {
    if (!byRole.has(row.role)) byRole.set(row.role, row);
  }

  const signoffs = ROLES.map((role) => {
    const row = byRole.get(role);
    const approved = row?.decision === 'approved' || row?.decision === 'approved_with_conditions';
    const hashMatches =
      Boolean(row?.technicalEvidenceHash) &&
      Boolean(technical.hash) &&
      row.technicalEvidenceHash === technical.hash;
    return {
      role,
      signed: Boolean(row),
      approved: Boolean(approved),
      decision: row?.decision ?? null,
      signerName: row?.signerName ?? null,
      signerTitle: row?.signerTitle ?? null,
      signedAt: row?.signedAt ?? null,
      conditions: row?.conditions ?? [],
      payloadHash: row?.payloadHash ?? null,
      technicalEvidenceHash: row?.technicalEvidenceHash ?? null,
      hashMatches,
    };
  });

  const missingRoles = signoffs.filter((row) => !row.signed).map((row) => row.role);
  const rejectedRoles = signoffs.filter((row) => row.decision === 'rejected').map((row) => row.role);
  const staleRoles = signoffs.filter((row) => row.signed && !row.hashMatches).map((row) => row.role);
  const ok =
    missingRoles.length === 0 &&
    rejectedRoles.length === 0 &&
    staleRoles.length === 0 &&
    technical.available &&
    technical.failed === 0;

  const evidence = {
    gate: 'E6',
    ok,
    pilotId: PILOT_ID,
    verifiedAt: new Date().toISOString(),
    technicalEvidence: technical,
    requiredRoles: ROLES,
    signedRoles: signoffs.filter((row) => row.signed).map((row) => row.role),
    approvedRoles: signoffs.filter((row) => row.approved).map((row) => row.role),
    missingRoles,
    rejectedRoles,
    staleRoles,
    signoffs,
    note: 'Signatures must match the current pilot-uat evidence hash. Re-sign if the technical evidence changes.',
  };

  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const out = path.join(
    EVIDENCE_DIR,
    `pilot-signoff-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
  );
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));

  console.log(
    `${ok ? '[PASS]' : '[FAIL]'} E6 ${PILOT_ID}: ${evidence.approvedRoles.length}/5 approved, ` +
      `missing=${missingRoles.length}, rejected=${rejectedRoles.length}, stale=${staleRoles.length}`,
  );
  if (missingRoles.length) console.log(`Missing: ${missingRoles.join(', ')}`);
  if (rejectedRoles.length) console.log(`Rejected: ${rejectedRoles.join(', ')}`);
  if (staleRoles.length) console.log(`Signed against older evidence: ${staleRoles.join(', ')}`);
  console.log(`Evidence: ${path.relative(process.cwd(), out).replace(/\\/g, '/')}`);

  await mongoose.disconnect();
  process.exit(ok ? 0 : 1);
})().catch(async (error) => {
  console.error(error);
  try {
    await mongoose.disconnect();
  } catch {
    /* ignore */
  }
  process.exit(1);
});

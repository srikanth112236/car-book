#!/usr/bin/env node
/**
 * Release readiness evidence. This does not create a release; it fails closed
 * until the tree is clean, a tag exists and required environment gates are set.
 */
const { execSync } = require('child_process');

const run = (cmd) => {
  try {
    return execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (err) {
    return String(err?.stdout || err?.message || '').trim();
  }
};

const status = run('git status --porcelain');
const branch = run('git rev-parse --abbrev-ref HEAD') || 'unknown';
const commit = run('git rev-parse --short HEAD') || 'unknown';
const tags = run('git tag --points-at HEAD');
const clean = status.length === 0;
const tagged = tags.length > 0;
const productionGates = [
  'MONGO_URI',
  'JWT_ACCESS_SECRET',
  'JWT_REFRESH_SECRET',
  'WEB_URL',
  'CORS_EXTRA_ORIGINS',
  'OBSERVABILITY_APPROVED',
  'ONCALL_ROTA_REF',
  'DPDP_LEGAL_APPROVED',
  'DPDP_SIGNOFF_REF',
  'CAPACITY_TEST_REF',
  'PILOT_SIGNOFF_REF',
];
const missingGates = productionGates.filter((key) => !process.env[key]);

const report = {
  generatedAt: new Date().toISOString(),
  branch,
  commit,
  tagged,
  tags: tags ? tags.split(/\r?\n/) : [],
  clean,
  dirtyFileCount: status ? status.split(/\r?\n/).filter(Boolean).length : 0,
  missingProductionEnv: missingGates,
  ready: clean && tagged && missingGates.length === 0,
};

console.log(JSON.stringify(report, null, 2));
if (!report.ready) process.exitCode = 1;

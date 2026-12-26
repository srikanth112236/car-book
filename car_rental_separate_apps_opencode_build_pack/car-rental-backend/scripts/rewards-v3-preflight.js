#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Rewards v3 Phase 0 pre-flight snapshot (read-only).
 *
 * Captures:
 *  - OpenAPI artifact hashes/sizes (backend openapi.json + delivery contract)
 *  - Current seed script version markers (baseline before v3 seed change)
 *  - Reward program/rules + collection counts/indexes for the pilot company
 *
 * Writes `backups/rewards-v3-preflight-<timestamp>.json` and never mutates DB.
 *
 * Usage:
 *   node scripts/rewards-v3-preflight.js
 *   node scripts/rewards-v3-preflight.js --companyId=comp_demo_seed01 --skip-db
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

function loadEnv() {
  const envPath = path.resolve(__dirname, '../.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const i = line.indexOf('=');
    const key = line.slice(0, i).trim();
    if (!process.env[key]) process.env[key] = line.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
  }
}

function argValue(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function hasFlag(name) {
  return process.argv.slice(2).includes(`--${name}`);
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function snapshotFile(filePath, label) {
  if (!fs.existsSync(filePath)) return { label, exists: false, path: filePath };
  const stat = fs.statSync(filePath);
  return {
    label,
    exists: true,
    path: filePath,
    bytes: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    sha256: sha256File(filePath),
  };
}

function readSeedBaseline() {
  const seedPath = path.resolve(__dirname, './seed-reward-program.mjs');
  if (!fs.existsSync(seedPath)) return null;
  const source = fs.readFileSync(seedPath, 'utf8');
  const version = source.match(/const\s+PROGRAM_VERSION\s*=\s*(\d+)/);
  const ruleVersion = source.match(/const\s+RULE_VERSION\s*=\s*(\d+)/);
  return {
    path: seedPath,
    programVersion: version ? Number(version[1]) : null,
    ruleVersion: ruleVersion ? Number(ruleVersion[1]) : null,
  };
}

function gitSnapshot() {
  const repoRoot = path.resolve(__dirname, '../../..');
  try {
    const head = execFileSync('git', ['-C', repoRoot, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
    const status = execFileSync('git', ['-C', repoRoot, 'status', '--porcelain'], {
      encoding: 'utf8',
    });
    const dirtyCount = status.split(/\r?\n/).filter(Boolean).length;
    return { repoRoot, head, dirtyCount };
  } catch (error) {
    return { repoRoot, error: String(error && error.message ? error.message : error) };
  }
}

async function snapshotDb(companyId) {
  const mongoose = require('mongoose');
  const mongoUri =
    process.env.MONGODB_URI || process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/wheelhouse';
  try {
    await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 2500 });
  } catch (error) {
    return {
      connected: false,
      error: String(error && error.message ? error.message : error),
    };
  }
  try {
    const db = mongoose.connection.db;
    const collectionNames = [
      'reward_programs',
      'reward_rules',
      'commission_slab_configs',
      'reward_grants',
      'free_day_credits',
      'customer_cashback_wallets',
      'customer_discount_usages',
      'milestone_progress',
      'milestone_outbox',
    ];
    const existing = new Set(
      (await db.listCollections().toArray()).map((entry) => String(entry.name)),
    );
    const collections = {};
    for (const name of collectionNames) {
      if (!existing.has(name)) {
        collections[name] = { exists: false };
        continue;
      }
      const collection = db.collection(name);
      let total = null;
      let companyCount = null;
      let indexes = [];
      try {
        total = await collection.estimatedDocumentCount();
      } catch {
        total = null;
      }
      try {
        companyCount = await collection.countDocuments({ companyId });
      } catch {
        companyCount = null;
      }
      try {
        indexes = (await collection.indexes()).map((index) => ({
          name: index.name,
          key: index.key,
          unique: index.unique === true,
          sparse: index.sparse === true,
          partialFilterExpression: index.partialFilterExpression || undefined,
          expireAfterSeconds: index.expireAfterSeconds,
        }));
      } catch (error) {
        indexes = [{ error: String(error && error.message ? error.message : error) }];
      }
      collections[name] = { exists: true, total, companyCount, indexes };
    }

    const programs = await db
      .collection('reward_programs')
      .find({ companyId })
      .project({
        _id: 0,
        programId: 1,
        companyId: 1,
        code: 1,
        status: 1,
        version: 1,
        monthlyBudgetCapPaise: 1,
        monthlyCashbackBudgetCapPaise: 1,
        settleRemainderAtMonthEnd: 1,
        creditExpiryDays: 1,
        updatedBy: 1,
        updatedAt: 1,
      })
      .toArray();
    const rules = await db
      .collection('reward_rules')
      .find({ companyId })
      .project({
        _id: 0,
        ruleId: 1,
        code: 1,
        audience: 1,
        metric: 1,
        periodType: 1,
        threshold: 1,
        rewardType: 1,
        rewardValuePaise: 1,
        rewardDays: 1,
        minRides: 1,
        maxRides: 1,
        requiresPass: 1,
        minAcceptanceRateBps: 1,
        maxCancelRateBps: 1,
        creditExpiryDays: 1,
        active: 1,
        version: 1,
      })
      .sort({ audience: 1, displayOrder: 1, code: 1 })
      .toArray();
    return {
      connected: true,
      database: db.databaseName,
      collections,
      programs,
      rules,
    };
  } finally {
    await mongoose.disconnect().catch(() => undefined);
  }
}

async function main() {
  loadEnv();
  const companyId = argValue('companyId', process.env.SEED_COMPANY_ID || 'comp_demo_seed01');
  const outDir = path.resolve(process.cwd(), String(argValue('out-dir', 'backups')));
  const skipDb = hasFlag('skip-db');
  const backendRoot = path.resolve(__dirname, '..');
  const docsRoot = path.resolve(backendRoot, '../docs');

  const openapi = [
    snapshotFile(path.resolve(backendRoot, 'openapi.json'), 'backend-openapi'),
    snapshotFile(path.resolve(docsRoot, 'delivery/openapi-delivery.json'), 'delivery-openapi'),
    snapshotFile(path.resolve(docsRoot, 'openapi.json'), 'docs-openapi'),
  ];
  const report = {
    generatedAt: new Date().toISOString(),
    phase: 'v3-phase-0-preflight',
    companyId,
    git: gitSnapshot(),
    seedBaseline: readSeedBaseline(),
    openapi,
    db: skipDb ? { connected: false, skipped: true } : await snapshotDb(companyId),
    rolloutFlags: {
      REWARDS_CUSTOMER_DISCOUNT_ENABLED: process.env.REWARDS_CUSTOMER_DISCOUNT_ENABLED || '(unset; default false)',
      REWARDS_LEGACY_CASHBACK_READONLY: process.env.REWARDS_LEGACY_CASHBACK_READONLY || '(unset; default true)',
    },
  };

  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `rewards-v3-preflight-${Date.now()}.json`);
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    `Rewards v3 preflight snapshot written: ${outPath} (company=${companyId}, dbConnected=${report.db.connected === true})`,
  );
  if (report.db.connected === true) {
    console.log(
      `DB snapshot: programs=${report.db.programs.length}, rules=${report.db.rules.length}, collections=${Object.keys(report.db.collections).length}`,
    );
  } else if (report.db.error) {
    console.log(`DB snapshot skipped/unavailable: ${report.db.error}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

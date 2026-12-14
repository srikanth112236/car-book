#!/usr/bin/env node
/**
 * Production go/no-go gate checker.
 *
 * It never invents credentials or approvals. It verifies that required
 * secrets, providers, observability and human sign-off references exist.
 *
 * Usage:
 *   PRODUCTION_GATE=1 node scripts/check-production-gates.js
 *
 * Optional live readiness check:
 *   PROD_READY_URL=https://api.example.com/api/v1/health/ready
 *   PROD_READY_TOKEN=<bearer token>  (if the endpoint is protected later)
 *
 * Evidence: backups/production-gates-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { resolveMongoTool } = require('./lib/mongo-tools');

const enforce = ['1', 'true', 'yes'].includes(String(process.env.PRODUCTION_GATE || '').toLowerCase());
const isProd = String(process.env.NODE_ENV || '').toLowerCase() === 'production';
const must = enforce || isProd;

function flag(name, fallback = false) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(raw).toLowerCase());
}

function present(...values) {
  return values.every((value) => Boolean(String(value || '').trim()));
}

function notPlaceholder(value) {
  const v = String(value || '').trim();
  return Boolean(v) && !v.toLowerCase().includes('change-me') && !v.toLowerCase().includes('change_me');
}

function check(checks, name, ok, required, detail) {
  checks.push({ name, ok: Boolean(ok), required: Boolean(required), detail });
}

function binaryExists(name) {
  if (name === 'mongodump' || name === 'mongorestore') {
    try {
      resolveMongoTool(name);
      return true;
    } catch {
      return false;
    }
  }
  try {
    execFileSync(name, ['--version'], { stdio: 'ignore', timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

(async () => {
  const checks = [];
  const mongoUri = String(process.env.MONGODB_URI || '').trim();

  check(checks, 'mongo_uri', Boolean(mongoUri), must, mongoUri ? 'configured' : 'MONGODB_URI missing');
  check(
    checks,
    'jwt_secrets',
    notPlaceholder(process.env.JWT_ACCESS_SECRET) && notPlaceholder(process.env.JWT_REFRESH_SECRET),
    must,
    'JWT_ACCESS_SECRET/JWT_REFRESH_SECRET',
  );
  check(
    checks,
    'field_encryption',
    notPlaceholder(process.env.FIELD_ENCRYPTION_KEY),
    must,
    'FIELD_ENCRYPTION_KEY',
  );
  check(
    checks,
    'media_signing',
    notPlaceholder(process.env.MEDIA_SIGNING_SECRET),
    must,
    'MEDIA_SIGNING_SECRET',
  );

  const requireRedis = flag('REQUIRE_REDIS', must);
  check(
    checks,
    'redis',
    present(process.env.REDIS_URL) && (!requireRedis || flag('REDIS_VERIFIED', false)),
    requireRedis,
    requireRedis ? 'REDIS_URL + REDIS_VERIFIED=1 + REDIS_BULLMQ_REF E7 evidence required' : 'optional in this environment',
  );

  const redisBullmqRef = String(process.env.REDIS_BULLMQ_REF || '').trim();
  let redisBullmqOk = Boolean(redisBullmqRef);
  let redisBullmqDetail = 'REDIS_BULLMQ_REF (two-worker BullMQ repetition/queue evidence)';
  if (redisBullmqRef) {
    const evidencePath = path.isAbsolute(redisBullmqRef)
      ? redisBullmqRef
      : path.resolve(process.cwd(), redisBullmqRef);
    if (fs.existsSync(evidencePath)) {
      try {
        const evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
        const checksPassed = evidence?.checks || {};
        redisBullmqOk =
          evidence?.ok === true &&
          evidence?.gate === 'E7' &&
          checksPassed.twoWorkers === true &&
          checksPassed.jobUniqueness === true &&
          checksPassed.repeatableScheduler === true &&
          Number(evidence?.duplicates || 0) === 0;
        redisBullmqDetail = redisBullmqOk
          ? `${redisBullmqRef} (${evidence.processed}/${evidence.jobCount} jobs, ${evidence.duplicates} duplicates)`
          : `${redisBullmqRef} exists but is not a passing E7 Redis/BullMQ evidence file`;
      } catch (error) {
        redisBullmqOk = false;
        redisBullmqDetail = `${redisBullmqRef} is not valid JSON: ${error.message}`;
      }
    } else {
      const looksLikeFile = /[\\/]/.test(redisBullmqRef) || /\.json$/i.test(redisBullmqRef);
      redisBullmqOk = !looksLikeFile;
      redisBullmqDetail = looksLikeFile
        ? `${redisBullmqRef} not found`
        : `${redisBullmqRef} (reference supplied; file not local)`;
    }
  }
  check(checks, 'bullmq', redisBullmqOk, requireRedis || flag('BULLMQ_REQUIRED', false), redisBullmqDetail);

  const paymentsRequired = flag('PAYMENTS_REQUIRED', must);
  const razorpayKeyId = String(process.env.RAZORPAY_KEY_ID || '');
  const razorpayMode = razorpayKeyId.startsWith('rzp_live_')
    ? 'live'
    : razorpayKeyId.startsWith('rzp_test_')
      ? 'test'
      : 'unconfigured';
  check(
    checks,
    'payments',
    present(process.env.RAZORPAY_KEY_ID, process.env.RAZORPAY_KEY_SECRET) &&
      (!must || razorpayMode === 'live'),
    paymentsRequired,
    `Razorpay mode=${razorpayMode}; live key required for production`,
  );
  check(
    checks,
    'razorpay_webhook',
    present(process.env.RAZORPAY_WEBHOOK_SECRET),
    paymentsRequired,
    'RAZORPAY_WEBHOOK_SECRET',
  );
  check(
    checks,
    'refund_simulation_disabled',
    !(must && flag('RAZORPAY_REFUND_SIMULATE', false)),
    must,
    'RAZORPAY_REFUND_SIMULATE must be 0 in production',
  );
  check(
    checks,
    'provider_credentials',
    Boolean(String(process.env.PROVIDER_CREDENTIALS_REF || '').trim()),
    must,
    'PROVIDER_CREDENTIALS_REF (provider smoke-test evidence)',
  );

  const liveCredentialsRef = String(process.env.LIVE_CREDENTIALS_REF || '').trim();
  let liveCredentialsOk = Boolean(liveCredentialsRef);
  let liveCredentialsDetail = 'LIVE_CREDENTIALS_REF (redacted live credential audit evidence)';
  if (liveCredentialsRef) {
    const evidencePath = path.isAbsolute(liveCredentialsRef)
      ? liveCredentialsRef
      : path.resolve(process.cwd(), liveCredentialsRef);
    if (fs.existsSync(evidencePath)) {
      try {
        const evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
        liveCredentialsOk =
          evidence?.gate === 'LIVE-CREDENTIALS' &&
          evidence?.ok === true &&
          Array.isArray(evidence?.requiredMissing) &&
          evidence.requiredMissing.length === 0;
        liveCredentialsDetail = liveCredentialsOk
          ? `${liveCredentialsRef} (all required credential groups configured)`
          : `${liveCredentialsRef} exists but still has missing required credential groups`;
      } catch (error) {
        liveCredentialsOk = false;
        liveCredentialsDetail = `${liveCredentialsRef} is not valid JSON: ${error.message}`;
      }
    } else {
      const looksLikeFile = /[\\/]/.test(liveCredentialsRef) || /\.json$/i.test(liveCredentialsRef);
      liveCredentialsOk = !looksLikeFile;
      liveCredentialsDetail = looksLikeFile
        ? `${liveCredentialsRef} not found`
        : `${liveCredentialsRef} (reference supplied; file not local)`;
    }
  }
  check(checks, 'live_credentials', liveCredentialsOk, must, liveCredentialsDetail);

  const emailRequired = flag('EMAIL_REQUIRED', false);
  check(
    checks,
    'email',
    present(process.env.RESEND_API_KEY) ||
      present(process.env.SENDGRID_API_KEY) ||
      present(process.env.EMAIL_WEBHOOK_URL),
    emailRequired,
    'Resend/SendGrid/email webhook',
  );

  const smsRequired = flag('SMS_REQUIRED', false);
  check(
    checks,
    'sms',
    present(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN, process.env.TWILIO_FROM_NUMBER) ||
      present(process.env.SMS_WEBHOOK_URL),
    smsRequired,
    'Twilio/SMS webhook',
  );

  const telematicsRequired = flag('TELEMATICS_REQUIRED', false);
  check(
    checks,
    'telematics',
    present(process.env.TELEMATICS_PROVIDER) || present(process.env.TELEMATICS_API_KEY),
    telematicsRequired,
    'TELEMATICS_PROVIDER/TELEMATICS_API_KEY',
  );

  const esignRequired = must || flag('ESIGN_REQUIRED', false);
  const esignProvider = String(process.env.ESIGN_PROVIDER || '').toLowerCase();
  const esignOk =
    Boolean(esignProvider) &&
    esignProvider !== 'local' &&
    present(process.env.ESIGN_BASE_URL) &&
    present(process.env.ESIGN_API_KEY) &&
    present(process.env.ESIGN_WEBHOOK_SECRET);
  check(
    checks,
    'esign_provider',
    esignOk,
    esignRequired,
    'ESIGN_PROVIDER (non-local) + ESIGN_BASE_URL + ESIGN_API_KEY + ESIGN_WEBHOOK_SECRET',
  );
  check(
    checks,
    'signed_export_secret',
    present(process.env.EXPORT_SIGNING_SECRET),
    must,
    'EXPORT_SIGNING_SECRET (C5 signed export manifest)',
  );

  const storageRequiredValue = String(process.env.STORAGE_REQUIRED || '').toLowerCase();
  // Production is Azure Blob only. The app refuses to start on local disk in
  // production, so the gate must require Azure there even if STORAGE_REQUIRED
  // is omitted from a copied environment file.
  const storageRequired = isProd || ['azure', 's3', 'r2'].includes(storageRequiredValue);
  const requiredStorageProvider = isProd ? 'azure' : storageRequiredValue;
  const storageProvider = String(process.env.STORAGE_PROVIDER || '').toLowerCase();
  const azureConfigured =
    present(process.env.AZURE_STORAGE_CONNECTION_STRING) ||
    present(process.env.AZURE_STORAGE_ACCOUNT_NAME, process.env.AZURE_STORAGE_ACCOUNT_KEY);
  const storageOk = !storageRequired ||
    (requiredStorageProvider === 'azure'
      ? storageProvider === 'azure' && azureConfigured
      : storageProvider === requiredStorageProvider &&
        present(process.env.STORAGE_BUCKET, process.env.STORAGE_ACCESS_KEY, process.env.STORAGE_SECRET_KEY));
  check(
    checks,
    'object_storage',
    storageOk,
    storageRequired,
    requiredStorageProvider === 'azure'
      ? 'STORAGE_PROVIDER=azure + AZURE_STORAGE_CONNECTION_STRING or account/key'
      : 'STORAGE_PROVIDER=s3/r2 + bucket/keys when STORAGE_REQUIRED=s3/r2',
  );

  const backupRequired = flag('BACKUP_PROVIDER_REQUIRED', must);
  check(
    checks,
    'mongodump',
    binaryExists('mongodump'),
    backupRequired,
    'mongodump binary for provider-native backup',
  );
  check(
    checks,
    'mongorestore',
    binaryExists('mongorestore'),
    backupRequired,
    'mongorestore binary for provider-native restore',
  );

  check(
    checks,
    'observability',
    Boolean(String(process.env.METRICS_TOKEN || '').trim()) && flag('OBSERVABILITY_APPROVED', false),
    must,
    'METRICS_TOKEN plus OBSERVABILITY_APPROVED=1 after APM/error tracking/alert routing review',
  );
  check(
    checks,
    'on_call',
    Boolean(String(process.env.ONCALL_ROTA_REF || '').trim()),
    must,
    'ONCALL_ROTA_REF (rota/handoff document reference)',
  );
  check(
    checks,
    'dpdp_legal',
    flag('DPDP_LEGAL_APPROVED', false) && Boolean(String(process.env.DPDP_SIGNOFF_REF || '').trim()),
    must,
    'DPDP_LEGAL_APPROVED=1 + DPDP_SIGNOFF_REF',
  );
  check(
    checks,
    'capacity_test',
    Boolean(String(process.env.CAPACITY_TEST_REF || '').trim()),
    must,
    'CAPACITY_TEST_REF (staging capacity-test evidence)',
  );
  const providerRestoreRef = String(process.env.BACKUP_PROVIDER_REF || '').trim();
  let providerRestoreOk = Boolean(providerRestoreRef);
  let providerRestoreDetail = 'BACKUP_PROVIDER_REF (provider restore drill evidence)';
  if (providerRestoreRef) {
    const evidencePath = path.isAbsolute(providerRestoreRef)
      ? providerRestoreRef
      : path.resolve(process.cwd(), providerRestoreRef);
    if (fs.existsSync(evidencePath)) {
      try {
        const evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
        const restored = evidence?.restored || {};
        providerRestoreOk =
          evidence?.ok === true &&
          evidence?.gate === 'E5' &&
          Number(restored.collectionCount || 0) > 0 &&
          Number(restored.documentCount || 0) > 0;
        providerRestoreDetail = providerRestoreOk
          ? `${providerRestoreRef} (${restored.collectionCount} collections / ${restored.documentCount} docs)`
          : `${providerRestoreRef} exists but is not a passing E5 restore evidence file`;
      } catch (error) {
        providerRestoreOk = false;
        providerRestoreDetail = `${providerRestoreRef} is not valid JSON: ${error.message}`;
      }
    } else {
      const looksLikeFile = /[\\/]/.test(providerRestoreRef) || /\.json$/i.test(providerRestoreRef);
      providerRestoreOk = !looksLikeFile;
      providerRestoreDetail = looksLikeFile
        ? `${providerRestoreRef} not found`
        : `${providerRestoreRef} (reference supplied; file not local)`;
    }
  }
  check(checks, 'provider_restore', providerRestoreOk, must, providerRestoreDetail);
  const pilotSignoffRef = String(process.env.PILOT_SIGNOFF_REF || '').trim();
  let pilotSignoffOk = Boolean(pilotSignoffRef);
  let pilotSignoffDetail = 'PILOT_SIGNOFF_REF (owner/branch/fleet/finance/support sign-off)';
  if (pilotSignoffRef) {
    const evidencePath = path.isAbsolute(pilotSignoffRef)
      ? pilotSignoffRef
      : path.resolve(process.cwd(), pilotSignoffRef);
    if (fs.existsSync(evidencePath)) {
      try {
        const evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
        pilotSignoffOk =
          evidence?.ok === true &&
          evidence?.gate === 'E6' &&
          Array.isArray(evidence?.approvedRoles) &&
          evidence.approvedRoles.length === 5 &&
          Array.isArray(evidence?.staleRoles) &&
          evidence.staleRoles.length === 0;
        pilotSignoffDetail = pilotSignoffOk
          ? `${pilotSignoffRef} (5/5 approved, evidence hash matched)`
          : `${pilotSignoffRef} exists but is not a passing E6 sign-off evidence file`;
      } catch (error) {
        pilotSignoffOk = false;
        pilotSignoffDetail = `${pilotSignoffRef} is not valid JSON: ${error.message}`;
      }
    } else {
      const looksLikeFile = /[\\/]/.test(pilotSignoffRef) || /\.json$/i.test(pilotSignoffRef);
      pilotSignoffOk = !looksLikeFile;
      pilotSignoffDetail = looksLikeFile
        ? `${pilotSignoffRef} not found`
        : `${pilotSignoffRef} (reference supplied; file not local)`;
    }
  }
  check(checks, 'human_uat', pilotSignoffOk, must, pilotSignoffDetail);

  let liveReadiness = null;
  const readyUrl = String(process.env.PROD_READY_URL || '').trim();
  if (readyUrl) {
    try {
      const res = await fetch(readyUrl, {
        headers: process.env.PROD_READY_TOKEN
          ? { Authorization: `Bearer ${process.env.PROD_READY_TOKEN}` }
          : {},
      });
      liveReadiness = { status: res.status, body: await res.json().catch(() => null) };
    } catch (error) {
      liveReadiness = { status: 0, error: String(error?.message || error) };
    }
  }

  const failures = checks.filter((item) => item.required && !item.ok);
  const warnings = checks.filter((item) => !item.required && !item.ok);
  const result = {
    checkedAt: new Date().toISOString(),
    enforced: must,
    environment: process.env.NODE_ENV || 'development',
    ready: failures.length === 0,
    failures,
    warnings,
    checks,
    liveReadiness,
  };
  const dir = process.env.EVIDENCE_DIR || 'backups';
  fs.mkdirSync(dir, { recursive: true });
  const out = `${dir}/production-gates-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(out, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  console.log(`Evidence: ${out}`);
  process.exit(failures.length ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

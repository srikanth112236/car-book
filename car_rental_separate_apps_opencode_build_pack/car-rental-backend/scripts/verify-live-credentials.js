#!/usr/bin/env node
/**
 * Live credential and provider configuration audit.
 *
 * This script never prints secret values and never calls providers. It checks
 * that the names required for live operation are configured, distinguishes
 * local/test values from live production values, and writes redacted evidence.
 *
 * Usage:
 *   node scripts/verify-live-credentials.js
 *
 * Evidence: backups/live-credentials-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');

const EVIDENCE_DIR = path.resolve(process.cwd(), process.env.EVIDENCE_DIR || 'backups');
const startedAt = new Date().toISOString();
const env = process.env;

function flag(name, fallback = false) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(raw).toLowerCase());
}

function present(name) {
  const value = String(env[name] || '').trim();
  return Boolean(value) && !/change[-_]?me/i.test(value);
}

function localUrl(name) {
  const value = String(env[name] || '').trim();
  return /(^|[@/])(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(value);
}

function anyConfigured(options) {
  return options.find((option) => option.keys.every(present)) ?? null;
}

const groups = [
  {
    id: 'LC1',
    name: 'Razorpay live payments',
    gate: 'E1 / C4',
    required: true,
    keys: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'],
    check: () =>
      present('RAZORPAY_KEY_ID') &&
      present('RAZORPAY_KEY_SECRET') &&
      present('RAZORPAY_WEBHOOK_SECRET') &&
      String(env.RAZORPAY_KEY_ID || '').startsWith('rzp_live_') &&
      String(env.RAZORPAY_MODE || '').toLowerCase() === 'live',
    note: 'Requires rzp_live_* key, secret and webhook secret; test keys are rejected in production.',
  },
  {
    id: 'LC2',
    name: 'Email delivery',
    gate: 'E1',
    required: true,
    keys: ['EMAIL_PROVIDER', 'EMAIL_FROM'],
    anyOf: [
      { label: 'Resend', keys: ['RESEND_API_KEY'] },
      { label: 'SendGrid', keys: ['SENDGRID_API_KEY'] },
      { label: 'Generic webhook', keys: ['EMAIL_WEBHOOK_URL', 'EMAIL_WEBHOOK_TOKEN'] },
    ],
  },
  {
    id: 'LC3',
    name: 'SMS delivery',
    gate: 'E1',
    required: true,
    keys: ['SMS_PROVIDER'],
    anyOf: [
      { label: 'Twilio', keys: ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER'] },
      { label: 'Generic SMS webhook', keys: ['SMS_WEBHOOK_URL', 'SMS_WEBHOOK_TOKEN'] },
    ],
  },
  {
    id: 'LC4',
    name: 'WhatsApp / Meta',
    gate: 'E1',
    required: flag('WHATSAPP_REQUIRED', false),
    keys: ['META_APP_SECRET', 'META_WEBHOOK_VERIFY_TOKEN'],
    anyOf: [
      { label: 'WhatsApp Cloud API', keys: ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID'] },
      { label: 'WhatsApp webhook', keys: ['WHATSAPP_WEBHOOK_URL', 'WHATSAPP_WEBHOOK_TOKEN'] },
    ],
  },
  {
    id: 'LC5',
    name: 'Push notifications',
    gate: 'E1',
    required: flag('PUSH_REQUIRED', false),
    keys: [],
    anyOf: [
      { label: 'Expo / push key', keys: ['PUSH_KEY'] },
      { label: 'Push webhook', keys: ['PUSH_WEBHOOK_URL', 'PUSH_WEBHOOK_TOKEN'] },
    ],
  },
  {
    id: 'LC6',
    name: 'Telematics provider',
    gate: 'E1',
    required: true,
    keys: ['TELEMATICS_PROVIDER', 'TELEMATICS_API_KEY', 'TELEMATICS_HEALTH_URL'],
    note: 'Provider must be a real telematics vendor, not the local simulator.',
  },
  {
    id: 'LC7',
    name: 'Azure Blob media storage',
    gate: 'C1',
    required: true,
    keys: ['STORAGE_PROVIDER', 'AZURE_STORAGE_CONTAINER', 'MEDIA_SIGNING_SECRET'],
    anyOf: [
      { label: 'Connection string', keys: ['AZURE_STORAGE_CONNECTION_STRING'] },
      { label: 'Account name + key', keys: ['AZURE_STORAGE_ACCOUNT_NAME', 'AZURE_STORAGE_ACCOUNT_KEY'] },
    ],
    check: () => String(env.STORAGE_PROVIDER || '').toLowerCase() === 'azure',
    note: 'Container must be private; local disk is refused in production.',
  },
  {
    id: 'LC8',
    name: 'Managed Redis / BullMQ',
    gate: 'E7',
    required: true,
    keys: ['REDIS_URL', 'REDIS_BULLMQ_REF'],
    check: () => present('REDIS_URL') && !localUrl('REDIS_URL') && flag('REDIS_VERIFIED', false),
    note: 'Use the managed TLS/private endpoint and set REDIS_BULLMQ_REF after the two-worker drill.',
  },
  {
    id: 'LC9',
    name: 'MongoDB Atlas / managed MongoDB',
    gate: 'E5',
    required: true,
    keys: ['MONGODB_URI'],
    check: () => present('MONGODB_URI') && !localUrl('MONGODB_URI'),
    note: 'Production URI must not point at localhost; use a managed cluster/user with least privilege.',
  },
  {
    id: 'LC10',
    name: 'Provider backup / restore',
    gate: 'E5',
    required: true,
    keys: ['BACKUP_PROVIDER_REF'],
    check: () => present('BACKUP_PROVIDER_REF'),
    note: 'Atlas Cloud Backup/retention plus a passing provider-native restore drill.',
  },
  {
    id: 'LC11',
    name: 'AI / DeepSeek',
    gate: 'AI',
    required: flag('AI_REQUIRED', false),
    keys: ['DEEPSEEK_API_KEY'],
  },
  {
    id: 'LC12',
    name: 'Turnstile bot protection',
    gate: 'Public signup',
    required: flag('TURNSTILE_REQUIRED', false),
    keys: ['TURNSTILE_SECRET', 'TURNSTILE_HOSTNAMES'],
    note: 'Also set the public VITE_TURNSTILE_SITE_KEY in the frontend deployment.',
  },
  {
    id: 'LC13',
    name: 'APM / error tracking / alert routing',
    gate: 'E3',
    required: true,
    keys: ['ALERT_WEBHOOK_URL'],
    anyOf: [
      { label: 'Application Insights', keys: ['APPLICATIONINSIGHTS_CONNECTION_STRING'] },
      { label: 'Sentry', keys: ['SENTRY_DSN'] },
      { label: 'OpenTelemetry collector', keys: ['OTEL_EXPORTER_OTLP_ENDPOINT'] },
    ],
  },
  {
    id: 'LC14',
    name: 'Legal e-sign provider',
    gate: 'C3',
    required: flag('ESIGN_REQUIRED', true),
    keys: ['ESIGN_PROVIDER', 'ESIGN_BASE_URL', 'ESIGN_API_KEY', 'ESIGN_WEBHOOK_SECRET'],
    check: () =>
      present('ESIGN_PROVIDER') &&
      String(env.ESIGN_PROVIDER || '').toLowerCase() !== 'local' &&
      present('ESIGN_BASE_URL') &&
      present('ESIGN_API_KEY'),
    note: 'C3 contract archive code is complete; live legal provider credentials are still required.',
  },
  {
    id: 'LC15',
    name: 'GST e-invoice / IRP / e-way / GSTR',
    gate: 'C5',
    required: flag('GST_REQUIRED', false),
    keys: ['GST_GSP_CLIENT_ID', 'GST_GSP_CLIENT_SECRET'],
    anyOf: [
      { label: 'IRP credentials', keys: ['IRP_CLIENT_ID', 'IRP_CLIENT_SECRET', 'IRP_USERNAME', 'IRP_PASSWORD'] },
      { label: 'GSP credentials', keys: ['GST_GSP_CLIENT_ID', 'GST_GSP_CLIENT_SECRET'] },
    ],
    note: 'e-invoice/e-way/GSTR code is still in C5.',
  },
  {
    id: 'LC16',
    name: 'Platform secrets',
    gate: 'Security',
    required: true,
    keys: [
      'JWT_ACCESS_SECRET',
      'JWT_REFRESH_SECRET',
      'FIELD_ENCRYPTION_KEY',
      'MEDIA_SIGNING_SECRET',
      'EXPORT_SIGNING_SECRET',
      'PUBLIC_BOOKING_SECRET',
      'QUOTE_SIGNING_SECRET',
      'PUBLIC_LEAD_API_KEY',
      'METRICS_TOKEN',
    ],
  },
  {
    id: 'LC17',
    name: 'Platform legal / billing identity',
    gate: 'E2',
    required: true,
    keys: [
      'PLATFORM_LEGAL_NAME',
      'PLATFORM_ADDRESS',
      'PLATFORM_GSTIN',
      'PLATFORM_STATE_CODE',
      'PLATFORM_SUPPORT_EMAIL',
    ],
  },
];

const results = groups.map((group) => {
  const allPresent = (group.keys || []).every(present);
  const option = group.anyOf ? anyConfigured(group.anyOf) : null;
  const anyOk = group.anyOf ? Boolean(option) : true;
  const customOk = group.check ? Boolean(group.check()) : true;
  const ok = allPresent && anyOk && customOk;
  const missing = (group.keys || []).filter((key) => !present(key));
  if (group.anyOf && !option) {
    missing.push(
      group.anyOf
        .map((candidate) => `${candidate.label}: ${candidate.keys.join(' + ')}`)
        .join(' | '),
    );
  }
  return {
    id: group.id,
    name: group.name,
    gate: group.gate,
    required: group.required,
    ok,
    configuredOption: option?.label ?? null,
    missing,
    note: group.note ?? null,
  };
});

const requiredMissing = results.filter((row) => row.required && !row.ok);
const optionalMissing = results.filter((row) => !row.required && !row.ok);
const evidence = {
  gate: 'LIVE-CREDENTIALS',
  startedAt,
  finishedAt: new Date().toISOString(),
  ok: requiredMissing.length === 0,
  requiredGroups: results.filter((row) => row.required).length,
  requiredMissing: requiredMissing.map((row) => ({ id: row.id, name: row.name, missing: row.missing })),
  optionalMissing: optionalMissing.map((row) => ({ id: row.id, name: row.name, missing: row.missing })),
  groups: results,
  note: 'No secret values are recorded. Set values in the hosting secret manager, never in source control.',
};

fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
const out = path.join(EVIDENCE_DIR, `live-credentials-${startedAt.replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(out, JSON.stringify(evidence, null, 2));

for (const row of results) {
  console.log(
    `${row.ok ? '[OK]' : row.required ? '[MISSING]' : '[OPTIONAL]'} ${row.id} ${row.name}` +
      (row.missing.length ? ` — ${row.missing.join('; ')}` : ''),
  );
}
console.log(`\n${evidence.ok ? '[PASS]' : '[FAIL]'} live credentials: ${requiredMissing.length} required group(s) missing`);
console.log(`Evidence: ${path.relative(process.cwd(), out).replace(/\\/g, '/')}`);
process.exit(evidence.ok ? 0 : 1);

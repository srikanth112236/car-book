#!/usr/bin/env node
/**
 * E1 provider credential check.
 *
 * Default: validates configuration only (no external calls, no messages sent).
 * PROVIDER_SMOKE=1: performs read-only provider API checks where possible.
 *
 * Usage:
 *   PROVIDER_GATE=1 PROVIDER_SMOKE=1 node scripts/check-provider-credentials.js
 *
 * Evidence: backups/provider-credentials-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');

const enforce = ['1', 'true', 'yes'].includes(String(process.env.PROVIDER_GATE || '').toLowerCase());
const smoke = ['1', 'true', 'yes'].includes(String(process.env.PROVIDER_SMOKE || '').toLowerCase());
const isProd = String(process.env.NODE_ENV || '').toLowerCase() === 'production';
const must = enforce || isProd;

function present(...values) {
  return values.every((value) => Boolean(String(value || '').trim()));
}

function flag(name, fallback = false) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(raw).toLowerCase());
}

function httpUrl(value) {
  try {
    const u = new URL(String(value));
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function check(checks, name, ok, required, detail) {
  checks.push({ name, ok: Boolean(ok), required: Boolean(required), detail });
}

async function smokeFetch(url, options, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text().catch(() => '');
    return { ok: res.ok, status: res.status, body: text.slice(0, 300) };
  } catch (error) {
    return { ok: false, status: 0, error: String(error?.message || error) };
  } finally {
    clearTimeout(timer);
  }
}

(async () => {
  const checks = [];
  const smokeResults = {};

  const razorpayKeyId = String(process.env.RAZORPAY_KEY_ID || '');
  const razorpayMode = razorpayKeyId.startsWith('rzp_live_')
    ? 'live'
    : razorpayKeyId.startsWith('rzp_test_')
      ? 'test'
      : 'unconfigured';
  const razorpayOk = present(process.env.RAZORPAY_KEY_ID, process.env.RAZORPAY_KEY_SECRET) &&
    (!must || razorpayMode === 'live');
  check(
    checks,
    'razorpay',
    razorpayOk,
    flag('PAYMENTS_REQUIRED', must),
    `mode=${razorpayMode}; ${razorpayMode === 'live' ? 'live key' : 'test/unconfigured key'}`,
  );
  check(
    checks,
    'razorpay_webhook_secret',
    present(process.env.RAZORPAY_WEBHOOK_SECRET),
    flag('PAYMENTS_REQUIRED', must),
    'RAZORPAY_WEBHOOK_SECRET',
  );

  const emailProvider = present(process.env.RESEND_API_KEY)
    ? 'resend'
    : present(process.env.SENDGRID_API_KEY)
      ? 'sendgrid'
      : present(process.env.EMAIL_WEBHOOK_URL)
        ? 'webhook'
        : 'none';
  check(
    checks,
    'email',
    emailProvider !== 'none' &&
      (emailProvider !== 'webhook' || httpUrl(process.env.EMAIL_WEBHOOK_URL)),
    flag('EMAIL_REQUIRED', false),
    `provider=${emailProvider}`,
  );

  const smsProvider = present(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN, process.env.TWILIO_FROM_NUMBER)
    ? 'twilio'
    : present(process.env.SMS_WEBHOOK_URL)
      ? 'webhook'
      : 'none';
  check(
    checks,
    'sms',
    smsProvider !== 'none' &&
      (smsProvider !== 'webhook' || httpUrl(process.env.SMS_WEBHOOK_URL)),
    flag('SMS_REQUIRED', false),
    `provider=${smsProvider}`,
  );

  const telematicsProvider = String(process.env.TELEMATICS_PROVIDER || '').toLowerCase() || 'none';
  const telematicsOk = telematicsProvider !== 'none' && present(process.env.TELEMATICS_API_KEY);
  check(
    checks,
    'telematics',
    telematicsOk,
    flag('TELEMATICS_REQUIRED', false),
    `provider=${telematicsProvider}`,
  );

  if (smoke) {
    if (razorpayOk) {
      smokeResults.razorpay = await smokeFetch('https://api.razorpay.com/v1/payments?count=1', {
        headers: {
          authorization: `Basic ${Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64')}`,
        },
      });
      check(checks, 'razorpay_smoke', smokeResults.razorpay.ok, flag('PAYMENTS_REQUIRED', must), `HTTP ${smokeResults.razorpay.status}`);
    }

    if (emailProvider === 'resend') {
      smokeResults.resend = await smokeFetch('https://api.resend.com/domains', {
        headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}` },
      });
      check(checks, 'email_smoke', smokeResults.resend.ok, flag('EMAIL_REQUIRED', false), `HTTP ${smokeResults.resend.status}`);
    } else if (emailProvider === 'sendgrid') {
      smokeResults.sendgrid = await smokeFetch('https://api.sendgrid.com/v3/scopes', {
        headers: { authorization: `Bearer ${process.env.SENDGRID_API_KEY}` },
      });
      check(checks, 'email_smoke', smokeResults.sendgrid.ok, flag('EMAIL_REQUIRED', false), `HTTP ${smokeResults.sendgrid.status}`);
    }

    if (smsProvider === 'twilio') {
      smokeResults.twilio = await smokeFetch(
        `https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}.json`,
        {
          headers: {
            authorization: `Basic ${Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}`,
          },
        },
      );
      check(checks, 'sms_smoke', smokeResults.twilio.ok, flag('SMS_REQUIRED', false), `HTTP ${smokeResults.twilio.status}`);
    }

    if (telematicsOk && httpUrl(process.env.TELEMATICS_HEALTH_URL)) {
      smokeResults.telematics = await smokeFetch(process.env.TELEMATICS_HEALTH_URL, {
        headers: { authorization: `Bearer ${process.env.TELEMATICS_API_KEY}` },
      });
      check(
        checks,
        'telematics_smoke',
        smokeResults.telematics.ok,
        flag('TELEMATICS_REQUIRED', false),
        `HTTP ${smokeResults.telematics.status}`,
      );
    }
  }

  const failures = checks.filter((item) => item.required && !item.ok);
  const warnings = checks.filter((item) => !item.required && !item.ok);
  const result = {
    checkedAt: new Date().toISOString(),
    enforced: must,
    smoke,
    environment: process.env.NODE_ENV || 'development',
    ready: failures.length === 0,
    failures,
    warnings,
    checks,
    smokeResults,
    note: 'Smoke checks are read-only. No email, SMS, WhatsApp or push messages are sent.',
  };
  const dir = process.env.EVIDENCE_DIR || 'backups';
  fs.mkdirSync(dir, { recursive: true });
  const out = `${dir}/provider-credentials-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(out, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  console.log(`Evidence: ${out}`);
  process.exit(failures.length ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});

# E1 — Live Provider Credentials Runbook

## Status

**Open.** The code-side gate is implemented; live credentials and provider smoke evidence are not supplied in this environment.

The complete live-credential matrix — payments, email, SMS, WhatsApp/Meta, push, telematics, Azure Blob, managed Redis, MongoDB Atlas, backup, APM, e-sign, GST/IRP, Turnstile and platform secrets — is section 0 of `PRODUCTION-PENDING-MASTER-2026-11-20.html`. Run `npm run verify:live-credentials` for a redacted missing/present audit and set `LIVE_CREDENTIALS_REF` only after it passes.

## Required production credentials

### Payments — Razorpay

```env
PAYMENTS_REQUIRED=true
RAZORPAY_MODE=live
RAZORPAY_KEY_ID=rzp_live_...
RAZORPAY_KEY_SECRET=...
RAZORPAY_WEBHOOK_SECRET=...
```

Rules now enforced:

- Production rejects `rzp_test_...` keys.
- Production refuses order creation, payment signature verification and webhook verification without a live key.
- Webhook HMAC uses `RAZORPAY_WEBHOOK_SECRET` when configured, otherwise the key secret.
- Development can still use test keys.

### Email

Choose one:

```env
EMAIL_REQUIRED=true
EMAIL_PROVIDER=resend
RESEND_API_KEY=...
EMAIL_FROM=...
```

or:

```env
EMAIL_PROVIDER=sendgrid
SENDGRID_API_KEY=...
EMAIL_FROM=...
```

or a webhook:

```env
EMAIL_PROVIDER=webhook
EMAIL_WEBHOOK_URL=https://...
EMAIL_WEBHOOK_TOKEN=...
```

Also verify the sending domain/sender in the provider dashboard.

### SMS

Twilio:

```env
SMS_REQUIRED=true
SMS_PROVIDER=twilio
TWILIO_ACCOUNT_SID=...
TWILIO_AUTH_TOKEN=...
TWILIO_FROM_NUMBER=...
```

or webhook:

```env
SMS_PROVIDER=webhook
SMS_WEBHOOK_URL=https://...
SMS_WEBHOOK_TOKEN=...
```

### Telematics

```env
TELEMATICS_REQUIRED=true
TELEMATICS_PROVIDER=<vendor>
TELEMATICS_API_KEY=...
TELEMATICS_HEALTH_URL=https://...
```

The current telematics path is webhook ingestion only. An OEM/provider adapter remains a separate code gap.

### WhatsApp / push (if enabled)

```env
META_APP_SECRET=...
META_WEBHOOK_VERIFY_TOKEN=...
WHATSAPP_WEBHOOK_URL=...
WHATSAPP_WEBHOOK_TOKEN=...
# or
WHATSAPP_TOKEN=...
WHATSAPP_PHONE_NUMBER_ID=...
```

```env
PUSH_WEBHOOK_URL=...
PUSH_WEBHOOK_TOKEN=...
# or
PUSH_KEY=...
```

## Verification commands

Configuration-only check:

```bash
npm run verify:provider-credentials
```

Enforced check:

```bash
PROVIDER_GATE=1 npm run verify:provider-credentials
```

Full live-credential audit (no provider calls, no secret values in output):

```bash
npm run verify:live-credentials
```

Read-only provider API smoke:

```bash
PROVIDER_GATE=1 PROVIDER_SMOKE=1 npm run verify:provider-credentials
```

The smoke test performs read-only calls only. It does not send email, SMS, WhatsApp or push messages.

Examples:

- Razorpay: `GET /v1/payments?count=1` with basic auth.
- Resend: `GET /domains`.
- SendGrid: `GET /v3/scopes`.
- Twilio: `GET /Accounts/{sid}.json`.
- Telematics: `GET TELEMATICS_HEALTH_URL` with bearer token.

## Evidence

- `backups/provider-credentials-<timestamp>.json`
- `backups/live-credentials-<timestamp>.json`
- After success, set:

```env
PROVIDER_CREDENTIALS_REF=backups/provider-credentials-<timestamp>.json
LIVE_CREDENTIALS_REF=backups/live-credentials-<timestamp>.json
```

- Then run:

```bash
PRODUCTION_GATE=1 npm run verify:production-gates
```

`PROVIDER_CREDENTIALS_REF` is a required production gate.

## Current local result

- Razorpay: **test mode** — fails production live-key gate.
- Email: **not configured**.
- SMS: **not configured**.
- Telematics: **not configured**.
- Provider gate: **expected FAIL**.

That is intentional. Do not set `PAYMENTS_REQUIRED=false`, `EMAIL_REQUIRED=false`, `SMS_REQUIRED=false` or `TELEMATICS_REQUIRED=false` just to force green; only do so if the business has explicitly approved that provider as out of scope.

## Acceptance for E1

E1 is closed only when:

1. Live Razorpay keys and webhook secret are installed.
2. Email/SMS/telematics credentials are installed where required.
3. `PROVIDER_GATE=1 PROVIDER_SMOKE=1 npm run verify:provider-credentials` exits `0`.
4. `PROVIDER_CREDENTIALS_REF` points to the evidence file.
5. `PRODUCTION_GATE=1 npm run verify:production-gates` has no provider failures.
6. A real booking payment and a provider webhook are verified in the approved environment.

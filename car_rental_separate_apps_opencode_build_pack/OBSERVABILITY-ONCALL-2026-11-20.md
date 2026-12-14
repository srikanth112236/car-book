# Observability & On-Call Runbook — 20 Nov 2026

## Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/health` | Liveness only. |
| `GET /api/v1/health/ready` | Readiness with Mongo, Redis, secrets, storage and provider checks. Returns `503` when a required check fails. |
| `GET /api/v1/health/metrics` | Prometheus text metrics: request counts, latency histogram, uptime, RSS and heap. |

In production set `METRICS_TOKEN` and scrape with header:

```bash
curl -H "x-metrics-token: $METRICS_TOKEN" \
  https://api.example.com/api/v1/health/metrics
```

## Required production knobs

```env
NODE_ENV=production
REQUIRE_REDIS=true
REDIS_URL=redis://...
REDIS_VERIFIED=1
PAYMENTS_REQUIRED=true
RAZORPAY_KEY_ID=...
RAZORPAY_KEY_SECRET=...
FIELD_ENCRYPTION_KEY=...
JWT_ACCESS_SECRET=...
JWT_REFRESH_SECRET=...
MEDIA_SIGNING_SECRET=...
METRICS_TOKEN=...
```

Optional provider gates:

```env
EMAIL_REQUIRED=true
RESEND_API_KEY=...
SMS_REQUIRED=true
TWILIO_ACCOUNT_SID=...
TWILIO_AUTH_TOKEN=...
TWILIO_FROM_NUMBER=...
TELEMATICS_REQUIRED=true
TELEMATICS_PROVIDER=...
TELEMATICS_API_KEY=...
STORAGE_REQUIRED=azure
STORAGE_PROVIDER=azure
AZURE_STORAGE_CONNECTION_STRING=...
# or AZURE_STORAGE_ACCOUNT_NAME=... + AZURE_STORAGE_ACCOUNT_KEY=...
AZURE_STORAGE_CONTAINER=car-rental-media
```

## Go/no-go gate

```bash
PRODUCTION_GATE=1 npm run verify:production-gates
```

This script never invents credentials or approvals. It checks secrets, providers, Redis verification, storage, backup binaries and human evidence references.

Run the E5 restore drill against staging before setting the backup reference:

```bash
MONGODB_URI="$STAGING_MONGODB_URI" npm run verify:provider-restore
```

Collect all five E6 signatures at `/admin/pilot-uat`, then run:

```bash
npm run verify:pilot-signoff
```

Run the E7 Redis/BullMQ drill against the managed Redis endpoint:

```bash
REDIS_URL="$REDIS_URL" npm run verify:redis
```

Then set:

```env
LIVE_CREDENTIALS_REF=backups/live-credentials-<timestamp>.json
OBSERVABILITY_APPROVED=1
ONCALL_ROTA_REF=...
DPDP_LEGAL_APPROVED=1
DPDP_SIGNOFF_REF=...
CAPACITY_TEST_REF=...
BACKUP_PROVIDER_REF=backups/provider-restore-<staging-timestamp>.json
PILOT_SIGNOFF_REF=...
REQUIRE_REDIS=true
REDIS_VERIFIED=1
REDIS_BULLMQ_REF=backups/redis-bullmq-<managed-redis-timestamp>.json
BULLMQ_ENABLED=1
```

Evidence is written to `backups/production-gates-<timestamp>.json`.

## Suggested alerts

| Alert | Condition | Severity |
|---|---|---|
| API not ready | `/health/ready` returns `503` for 2 minutes | Critical |
| 5xx rate | `5xx / total > 1%` for 5 minutes | Critical |
| Latency | p95 > 1,500 ms for 10 minutes | Warning |
| Latency critical | p95 > 3,000 ms for 10 minutes | Critical |
| Redis required but down | `checks.redis.required=true` and `ok=false` | Critical |
| Request error burst | any 5xx on `/bookings`, `/payments`, `/invoices` | Critical |
| Queue/job lag | scheduled job heartbeat older than 2 intervals | Critical |
| Storage | local storage in a multi-instance deployment | Warning |
| Encryption | `FIELD_ENCRYPTION_KEY` missing in production | Critical |

## On-call ownership

| Area | Primary | Escalation |
|---|---|---|
| API / DB / Redis | Platform on-call | Engineering lead |
| Payments / invoices | Finance + platform on-call | Finance lead |
| Fleet / compliance / dispatch | Fleet ops | Branch manager |
| Customer / SMS / email | Support lead | Platform on-call |
| Security / privacy incident | Security owner | DPO/legal |

## Incident checks

1. `/health/ready` and `/health/metrics`.
2. Recent API 5xx and p95 by route.
3. MongoDB connection and replica/provider health.
4. Redis readiness if `REQUIRE_REDIS=true`.
5. Payment/provider webhook failures.
6. Queue/job heartbeat.
7. Audit trail for the affected company/branch.
8. If data integrity is at risk, stop writes and follow the backup/restore runbook.

## Known external observability gaps

- No OpenTelemetry exporter / distributed tracing yet.
- No hosted error tracker (Sentry/alternate) yet.
- No alert-routing provider or on-call rota tool configured yet.
- Metrics are in-process only; restarting the API resets counters. Use a Prometheus scrape and long-term store in production.

These are intentional production gates, not silently claimed as complete.

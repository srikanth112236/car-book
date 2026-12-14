# Phase 18 — Scale, observability, release and UAT

Date: 20 Nov 2026

Status: **code-side baseline complete; production launch gate NOT met.**

## Implemented

### Redis cache invalidation

- Tenant cache invalidation now publishes to Redis channel `tenant-cache-invalidate`
- Other API instances subscribe and clear their local tenant cache
- Whole-cache invalidation uses `*`
- Redis remains optional; without Redis the local invalidation path continues

### Metrics, SLOs and alerts

- Existing Prometheus `/health/metrics` retained:
  - Request counters by method/route/status
  - Latency histogram
  - Uptime
  - RSS and heap
- Added `GET /health/slo`:
  - Request/error totals
  - Error rate
  - Approximate p95
  - SLO pass/fail
  - Alert entries for latency and 5xx threshold breach
- Added `GET /health/release`:
  - Version and commit metadata
  - Environment
  - Readiness checks
  - SLO snapshot
  - Timestamp
- SLO thresholds configurable with `SLO_P95_MS` and `SLO_ERROR_RATE`

### Traces and correlation

- Existing request correlation interceptor retained:
  - Accepts or generates `x-correlation-id`
  - Returns the ID on the response
  - Logs method, URL, status and duration with the correlation ID

### Load and concurrency scripts

Added k6 scripts:

- `scripts/k6-10x.js` — sustained 10× read-path load
- `scripts/k6-soak.js` — 24-hour soak scenario
- `scripts/k6-same-slot.js` — 100 writers against the same booking slot

Package scripts:

- `load:k6:10x`
- `load:k6:soak`
- `load:k6:same-slot`

These scripts are evidence generators. No staging run was performed in this environment.

### Release and UAT readiness

- `release:check` now requires:
  - Clean tree
  - Tag at HEAD
  - Core production env
  - Observability approval
  - On-call rota reference
  - DPDP/legal approval and sign-off reference
  - Capacity test reference
  - Pilot UAT sign-off reference
- Existing Pilot UAT signature flow retained at `/admin/pilot-uat`
- Existing observability/on-call and rollback runbooks retained

## Release gate evidence

`npm run release:check` currently fails:

- Branch: `main`
- Commit: `c33247f`
- Tagged: **false**
- Clean tree: **false**
- Dirty files: **535**
- Missing production env/gates: core secrets, observability approval, on-call reference, DPDP legal, capacity reference, pilot sign-off reference

This is the correct fail-closed result. No commit, tag, deploy or rollback drill is claimed.

## External/human work still required

- k6 10× run and evidence
- 24-hour soak run and evidence
- 100-same-slot concurrency run and evidence
- Multi-region DR failover drill with RTO/RPO
- Penetration test
- DPDP/legal sign-off
- Five-role pilot UAT signatures
- On-call rota and alert-routing provider
- Clean tree, commit, protected-main merge, tag, deploy and rollback drill
- OpenTelemetry/App Insights exporter and hosted error tracking

## Files

- `src/redis/redis.service.ts`
- `src/common/security/tenant-cache.ts`
- `src/common/metrics/metrics.service.ts`
- `src/health/health.controller.ts`
- `scripts/k6-10x.js`
- `scripts/k6-soak.js`
- `scripts/k6-same-slot.js`
- `scripts/release-readiness.js`
- `package.json`
- `openapi.json` regenerated

## Verification

- Backend build: green.
- Backend tests: **22 suites / 95 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI contract: **512 paths**, **17 critical routes verified**.
- Release gate: **NOT READY** (dirty tree, no tag, missing production/human gates).

## Phase 18 exit

**Not met.** The code-side observability, cache invalidation and evidence-generator work is complete, but a signed launch decision requires external load/DR/security/legal/UAT evidence and a clean tagged release. Those items must not be marked fixed.

## Notes

Phase 8 code-side driver safety/duty work was completed after this report; see `PHASE-8-DRIVER-SAFETY-2026-11-20.md`. P2/S11 distributed cache and per-instance health work was also closed code-side; see `S11-DISTRIBUTED-CACHE-METRICS-CLOSURE-2026-11-20.md`. Payroll disbursement, driver-console inspection media, role-account UAT and M9 release evidence remain partial/external.

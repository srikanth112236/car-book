# Deployed-Environment Verification (Read-Only Probe Workflow)

Date: 21 Dec 2026
Status: **READ-ONLY DEPLOYED-ENVIRONMENT PROBE RULES + CLI + LOCAL FIXTURE TESTS COMPLETE; REAL STAGING/PRODUCTION DEPLOYED VERIFICATION EVIDENCE REMAINS OPEN.** No deployed URL was contacted, no probe result was fabricated, and no local-fixture run counts as deployed-environment verification.

No new HTTP route, DTO, collection, index or migration was added. Contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest remains **24 collections / 98 indexes / 122 migration ops**.

## 1. What landed

| Area | Files / behavior |
|---|---|
| Pure verification rules | `src/rides/security/rides-deployed-verification.rules.ts` |
| Rules tests | `src/rides/security/rides-deployed-verification.rules.spec.ts` (4 tests) |
| Probe CLI | `scripts/rides-deployed-verification.js` |
| Documentation | this file + `SECURITY-OPERATIONS-EVIDENCE.md` and `PILOT-LAUNCH-AND-STAGED-RAMP.md` links |

`evaluateRideDeployedVerification(input, options)` is pure/deterministic (no I/O, no network, no DB) and fail-closed. The CLI performs read-only HTTP probes against an explicit deployed API base URL, feeds the raw probe results into the pure evaluator, and writes a timestamped report to `backups/rides-deployed-verification-<timestamp>.json` (or `--evidence-dir=<dir>`).

## 2. Safety / truthfulness contract

- **Read-only probes only**: every probe is `GET`, except `POST /api/v1/public/rides/serviceability`, which is a non-mutating public quote/serviceability check. No booking, payment, refund, webhook, admin mutation or auth/login mutation is performed.
- **Deployed target guard**: requires `environment=staging|production`, a valid HTTPS URL, and a non-local host. Localhost/`.local` URLs or plain HTTP fail with `BASE_URL_LOCAL_NOT_ALLOWED` / `BASE_URL_INSECURE`.
- **Explicit release identity**: requires non-placeholder `--expected-commit` and `--expected-version`. The deployed `/health/release` response must report `ready=true`, the same environment and the exact expected commit/version (`COMMIT_MISMATCH` / `VERSION_MISMATCH` otherwise).
- **Freshness / latency**: rejects reports older than 10 minutes (`VERIFICATION_REPORT_STALE`), future timestamps, probe latency above the limit (default 5000ms) and failed/error/timeout probes.
- **Local fixture mode is never deployed evidence**: `--local-fixture` only permits a local base URL for tool tests and always sets `localFixtureOnly=true` and `deployedEnvironmentVerified=false` (even when every probe passes). The CLI and evidence note explicitly state it is NOT deployed-environment verification.
- **No secret or PII leakage**: tokens are sent in memory only and never printed or stored; probe response bodies are summarized/sanitized before writing evidence (metrics text becomes length + gauge-presence flag only; authenticated rider/admin responses keep only minimal presence/count summaries; unknown/denial bodies keep only top-level key names). Tokens come from `--metrics-token` / `--admin-token` / `--rider-token` or env `RIDES_DEPLOY_METRICS_TOKEN`, `METRICS_TOKEN`, `RIDES_DEPLOY_ADMIN_TOKEN`, `RIDES_DEPLOY_RIDER_TOKEN`.
- **Does not replace external evidence**: passing this CLI only verifies the probed deployment surface at that moment. It does not replace full E2E booking/payment journeys, 24h target-peak soak, backup/restore/PITR, rollback, fault injection, staffing/on-call, human UAT sign-off or external approvals.

## 3. Probe plan (`rides-deployed-verification/v1`)

| Probe id | Required? | Request | Pass criteria |
|---|---|---|---|
| `health_live` | yes | `GET /health` | `200`, JSON `success=true`, `status=ok`, timestamp within 5 min of local `now` |
| `health_ready` | yes | `GET /health/ready` | `200`, `ready=true`, `success` not false, no `failedRequired`, `environment` present and matching target |
| `health_release` | yes | `GET /health/release` | `200`, `ready=true`, matching environment, non-placeholder commit/version matching expected values |
| `health_slo` | yes | `GET /health/slo` | `200`, `ready=true`, `rides` snapshot with `generatedAt`, `instance`, `counters`, `gauges`, `timings` |
| `health_metrics` | yes | `GET /health/metrics` | `200`, `text/plain`, `cache-control` includes `no-store`, contains `rides_metrics_uptime_seconds` series, not HTML |
| `public_rides_serviceability` | yes | `POST /public/rides/serviceability` | `200`, `X-API-Version: 1`, `X-Correlation-Id`, valid serviceability body (`serviceable` boolean, `distanceSource`, `enabledVehicleClasses`) |
| `portal_rides_unauthorized` | yes | `GET /portal/rides` (no auth) | `401` or `403` |
| `rider_me_unauthorized` | yes | `GET /rider/me` (no auth) | `401` or `403` |
| `admin_rides_live_unauthorized` | yes | `GET /admin/rides/live` (no auth) | `401` or `403` |
| `rider_me_authenticated` | optional | `GET /rider/me` with bearer token | `200`, `riderId` present, `phoneMasked` not an unmasked 10-digit number |
| `admin_rides_live_authenticated` | optional | `GET /admin/rides/live` with bearer token | `200`, object or array body |

All required probes must be present exactly once. Missing/duplicate/unknown probes, missing `checkedAt`, invalid context or blockers fail closed. Optional authenticated probes are skipped when tokens are not supplied and are evaluated strictly when supplied.

## 4. CLI usage

```powershell
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend

# Real staging/production read-only verification (requires deployed URL + expected release identity)
node scripts/rides-deployed-verification.js \
  --base-url=https://api.staging.example.com \
  --environment=staging \
  --expected-commit=<40-char-sha> \
  --expected-version=<APP_VERSION> \
  --metrics-token=$env:RIDES_DEPLOY_METRICS_TOKEN \
  --rider-token=$env:RIDES_DEPLOY_RIDER_TOKEN \
  --admin-token=$env:RIDES_DEPLOY_ADMIN_TOKEN \
  --json

# Local fixture self-test only (never counts as deployed verification)
node scripts/rides-deployed-verification.js \
  --base-url=http://127.0.0.1:4010 --environment=staging \
  --expected-commit=<fixture-sha> --expected-version=<fixture-version> \
  --local-fixture --json
```

Options: `--base-url`, `--environment`, `--expected-commit`, `--expected-version`, `--local-fixture`, `--timeout-ms` (default 10000, bounded 500-120000), `--max-latency-ms` (default 5000), `--now=<ISO>`, `--json`, `--evidence-dir=backups`, and optional token flags. Env equivalents: `RIDES_DEPLOY_BASE_URL`, `RIDES_DEPLOY_ENVIRONMENT`, `RIDES_DEPLOY_EXPECTED_COMMIT`, `RIDES_DEPLOY_EXPECTED_VERSION`, `RIDES_DEPLOY_TIMEOUT_MS`, `RIDES_DEPLOY_MAX_LATENCY_MS`, `RIDES_DEPLOY_METRICS_TOKEN` / `METRICS_TOKEN`, `RIDES_DEPLOY_RIDER_TOKEN`, `RIDES_DEPLOY_ADMIN_TOKEN`.

Exit codes: `0` all checks passed (`ok=true`); `1` blockers/check failures; `2` usage/setup/IO error.

Report fields include `gate: 'RIDES-DEPLOYED-VERIFICATION'`, `schemaVersion`, `generatedAt`, `target`, `localFixtureOnly`, `authenticatedProbes` (booleans only), `ok`, `deployedEnvironmentVerified` (`true` only for `ok` on a non-fixture HTTPS staging/production target), `blockers`, `checks`, `summary` (environment/baseUrl/expected+reported commit/version/requiredPassed/optionalChecked), sanitized `probes`, and `evidenceFile` in the `--json` output.

## 5. Integration with the security/ops evidence registry

`scripts/rides-deployed-verification.js` evidence may be attached as an additional evidence ref in the `deployed_verification` domain of `scripts/rides-security-ops-evidence.js` (see `SECURITY-OPERATIONS-EVIDENCE.md`). That domain still requires its own real E2E/soak/backup-restore/PITR/rollback/fault-injection refs, measured RTO/RPO within policy targets, 24h target-peak soak duration and attested booleans. This probe report alone cannot satisfy `deployed_verification` and never turns a local-fixture run into real deployed evidence.

Recommended CI/deploy gate flow: after a real staging deployment, run the CLI with the deployed commit/version and real read-only tokens; archive the report; then execute the remaining manual/operational verification gates (full E2E/payment sandbox, 24h soak, backup/PITR restore, rollback, fault injection, staffing) and record attested evidence in the security/ops registry.

## 6. Local fixture smoke (21 Dec 2026)

A temporary local HTTP fixture server on `127.0.0.1` implemented the documented endpoints and returned synthetic fixture bodies only (test tokens/metrics/commit/version; temporary evidence directory deleted after the run). The fixture included fake admin ride PII (`customerPhone`, `pickupAddress`) to verify redaction.

- Valid fixture run with `--local-fixture`: exit `0`, `ok=true`, `deployedEnvironmentVerified=false`, `localFixtureOnly=true`, `requiredPassed=9/9`, `optionalChecked=2`, `blockers=[]`. Evidence note explicitly says NOT deployed-environment verification.
- Token/PII redaction check: none of the test metrics/rider/admin tokens or fixture PII appeared in CLI stdout or the evidence JSON; sanitized admin probe summary recorded `ridesCount=1` only.
- Mismatched expected commit: exit `1`, `ok=false`, blocker `PROBE:health_release:COMMIT_MISMATCH`.
- Local URL without `--local-fixture`: exit `1`, `ok=false`, blockers `BASE_URL_INSECURE`, `BASE_URL_LOCAL_NOT_ALLOWED`, `deployedEnvironmentVerified=false`.

These smoke results validate the tool against a local fixture only; no real deployed environment was verified.

## 7. Verification

- New rules spec `rides-deployed-verification.rules.spec.ts`: **4 tests passed** (valid staging probe set + optional auth checks; URL/context/staleness/missing-duplicate/unknown/latency/error fail-closed checks; health/release/SLO/metrics/serviceability/auth body & expected-release validation; local-fixture disclosure and non-deployed guarantee).
- Full backend rides Jest: **128 suites / 729 tests passed**.
- `npx tsc --noEmit` clean; ESLint changed/new files 0 errors; `node --check scripts/rides-deployed-verification.js` exit 0; `npm run build` green.
- Contract/manifest counts unchanged (84 routes / 73 paths / 104 schemas / 33 global error codes; 24 collections / 98 indexes / 122 migration ops).

## 8. OPEN external/deployed gates (not claimed)

- Real staging and production read-only probe run against actual deployed URLs, real `APP_VERSION`/`GIT_COMMIT` env values and real read-only metrics/rider/admin tokens (no fabricated URL/report/credential exists here).
- Full deployed API/browser E2E for booking, dispatch, tracking, OTP, payment/refund/webhook/Route sandbox scenarios across all payment modes.
- 24h target-peak staging soak, deployed multi-pod/network load and fault injection, provider-native backup/restore + PITR, real rollback rehearsal and measured production RTO/RPO.
- Staffed support/on-call rota, production WAF/CDN/edge/shared throttler, dashboards/alert routing, independent penetration test, production secrets management, human five-role UAT sign-off and all external legal/DPDP/insurance/state/finance approvals remain separately OPEN.

# Local Rides Observability, SLO Dashboards, Alerts, Runbooks and On-Call (Phase 8.6)

Date: 21 Dec 2026
Status: **Phase 8.6 backend observability complete** (internal telemetry + read-only aggregation/report + rules/runbooks; no HTTP route, DTO, schema, manifest, OpenAPI or frontend change). Contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest remains **24 collections / 98 indexes / 122 migration ops**. Live paging-provider integration, deployed dashboard/APM routing, production metrics capture and external operations/legal sign-offs remain **OPEN**.

## Scope

P8.6 adds end-to-end Local Rides observability and SLO/alert evaluation:

- **In-process Rides metrics registry** (`RidesMetricsService`) with low-cardinality counters, gauges and bounded latency summaries, rendered into the existing `GET /health/metrics` Prometheus endpoint (`rides_*` series) and exposed as `rides` in `GET /health/slo`.
- **Read-only tenant aggregation** (`RidesObservabilityService`) for dispatch funnel, match rate, accept rate, cancel rate, stale GPS, payment success, webhook lag/DLQ backlog, settlement variance, ledger drift and audit hash chain.
- **Pure SLO/alert/runbook rules** (`rides-observability.rules.ts`) with env-clamped thresholds, warning/critical severities, runbook mapping and role-based on-call escalation policy (no fabricated contacts).
- **Dashboard/report CLI** (`scripts/rides-observability-report.js`) producing human or JSON summaries and evidence files, with optional `--fail-on-warning` for scheduler/alerting use.
- **Runbooks + on-call policy** published in the rules and this document; paging integration itself remains an external configuration/ops gate.

No new Mongo collection/index/field, no new rides HTTP endpoint and no frontend change. The health endpoints are platform endpoints (not part of the locked rides API manifest) and are extended additively.

## Metrics exported

`GET /health/metrics` now appends the `rides_*` Prometheus text (scraped/aggregated by the platform Prometheus/Grafana stack; process-local registry per pod, like the delivery registry). `GET /health/slo` includes `rides: RidesMetricsService.snapshot()` alongside existing global HTTP/realtime/delivery snapshots.

| Series | Type | Labels / meaning |
| --- | --- | --- |
| `rides_dispatch_offers_total` | counter | `event=sent|accepted` — offers created by dispatch / accepted by drivers |
| `rides_dispatch_time_to_first_offer_ms` | summary | Ride created -> first offer sent latency (p50/p95/p99 + count/sum) |
| `rides_dispatch_time_to_assign_ms` | summary | Ride created -> driver assigned latency (p50/p95/p99 + count/sum) |
| `rides_metrics_uptime_seconds` | gauge | Uptime of this Rides metrics registry instance |

Instrumentation points: `RideDispatchService` records sent offers + time-to-first-offer; `RideAcceptService` records accepted offers + time-to-assign. Both are optional/best-effort and never block dispatch/accept on metric failure. Labels are sorted, truncated and sanitized; never include phone/email/address/token/raw payloads.

Tenant/global KPI signals are computed read-only from Mongo in `RidesObservabilityService` (and therefore do not require re-instrumenting every service):

- **Dispatch funnel**: window `rides` counts created/assigned/completed/cancelled, `ride_offers` counts sent/accepted/declined/expired/cancelled, and p95 created->assigned latency from persisted timestamps.
- **Rates**: `matchRate = assigned/created`, `acceptRate = accepted/sent`, `cancelRate = cancelled/created`, `staleGpsRate = staleRiders/knownActiveRiders`, `paymentSuccessRate = paid/(paid+failed+pending)`.
- **Stale GPS**: `rideravailability` rows in ONLINE/IDLE/BUSY counts stale flags/mock flags/missing or older-than-`RIDE_STALE_LOCATION_SECONDS` (default 60s, clamp 10-600, same rule as live ops). OFFLINE/PAUSED riders excluded.
- **Payment success**: `ride_payment_intents` in window by status paid/failed/pending (cancelled/expired excluded from attempts).
- **Webhook lag**: `ride_webhook_events` queued/processing/failed/deferred counts, dead count, oldest pending `receivedAt` age in seconds, last `processedAt`.
- **Settlement variance**: daily reconciliation report via `RideSettlementReconciliationService.buildDailyReport` when wired, otherwise the same raw collections + pure `buildRideSettlementDailyReport` (provider report vs transfers vs financials vs settlement ledger vs bank credits) for today's IST report date. Exposes `unexplainedVariancePaise`, `exceptionCount` and availability/error.
- **Ledger drift**: `RideLedgerReconciliationService.reconcileAll` + `RidePaymentReconciliationService.reconcileAll` when wired, otherwise raw rider-balance-vs-ledger verification and payment completion posting reconciliation using the existing pure rule. Exposes rider/payment drift counts + checked counts and availability/error.
- **Audit chain**: `AuditLogService.verifyChainComplete` read-only when wired, otherwise raw `auditlogs` canonical SHA-256 chain verification. Exposes valid/invalid/checked/reason and availability/error. Never mutates or repairs the ledger/audit data.

Subsystem failures (settlement/ledger/audit unavailable, missing DB connection) degrade gracefully to `available:false` + warning alert instead of throwing or fabricating healthy zeros. Per-tenant results are cached for `RIDES_OBS_CACHE_MS` (default 15s, clamp 0-300,000ms; 0 disables).

## SLOs and alert thresholds

All thresholds are env-clamped in `resolveRidesObservabilityPolicy`. Rate-based rules use `RIDES_OBS_MIN_SAMPLES` (default 5) before firing; below min samples SLO currently reports `unknown` and no alert fires.

| SLO key | Target / env default | Alert code + runbook | Severity rule |
| --- | --- | --- | --- |
| `dispatch_match_rate` | `>= 0.75` (`RIDES_SLO_MATCH_RATE`), critical `< 0.5` (`RIDES_OBS_MATCH_RATE_CRITICAL`) | `match_rate_low` -> `match-rate-low` | warning below target, critical below critical |
| `offer_accept_rate` | `>= 0.25` (`RIDES_SLO_ACCEPT_RATE`), critical `< 0.1` (`RIDES_OBS_ACCEPT_RATE_CRITICAL`) | `accept_rate_low` -> `accept-rate-low` | warning/critical |
| `ride_cancel_rate` | `<= 0.2` (`RIDES_SLO_CANCEL_RATE_WARN`), critical `> 0.35` (`RIDES_SLO_CANCEL_RATE_CRITICAL`) | `cancel_rate_high` -> `cancel-rate-high` | warning/critical |
| `stale_gps_rate` | `<= 0.25` (`RIDES_SLO_STALE_GPS_RATE_WARN`), critical `> 0.5` (`RIDES_OBS_STALE_GPS_RATE_CRITICAL`) | `stale_gps_rate_high` -> `stale-gps` | warning/critical |
| `payment_success_rate` | `>= 0.9` (`RIDES_SLO_PAYMENT_SUCCESS_RATE`), critical `< 0.75` (`RIDES_OBS_PAYMENT_SUCCESS_CRITICAL`) | `payment_success_low` -> `payment-success-low` | warning/critical |
| `dispatch_assign_latency_p95` | `<= 90,000ms` (`RIDES_SLO_ASSIGN_P95_MS`), critical `> 180,000ms` (`RIDES_OBS_ASSIGN_P95_CRITICAL_MS`) | `assignment_p95_high` -> `dispatch-funnel` | warning/critical with min samples |
| `webhook_lag_seconds` | `<= 60s` (`RIDES_SLO_WEBHOOK_LAG_SEC`), critical `> 300s` (`RIDES_OBS_WEBHOOK_LAG_CRITICAL_SEC`) | `webhook_lag_high` -> `webhook-lag` | warning/critical when oldest pending exists |
| `webhook_dead_letters_zero` | `<= 0` (`RIDES_SLO_WEBHOOK_DEAD_MAX`, clamp 0-10,000) | `webhook_dlq_nonzero` -> `webhook-lag` | critical when dead > max; backlog >= `RIDES_OBS_WEBHOOK_BACKLOG_WARN` (default 100) emits `webhook_backlog_high` warning |
| `settlement_variance_zero` | `<= 0 paise` (`RIDES_SLO_SETTLEMENT_VARIANCE_PAISE`, clamp 0-1e9) | `settlement_variance_detected` -> `settlement-variance` | critical when unexplained variance > max |
| `ledger_drift_zero` | `<= 0` (`RIDES_SLO_LEDGER_DRIFT_MAX`, clamp 0-1,000,000) | `ledger_drift_detected` -> `ledger-drift` | critical when rider+payment drift count > max |
| `audit_chain_valid` | valid=true (`RIDES_OBS_AUDIT_CHAIN_REQUIRED=true`) | `audit_chain_invalid` -> `audit-chain` / `audit_chain_unavailable` | invalid critical; required+unavailable warning |

Additional degradation alerts: `settlement_reconciliation_unavailable` and `ledger_reconciliation_unavailable` (warning with runbooks `settlement-variance` / `ledger-drift`). Overall status is `critical` if any critical alert, else `warning` if any alert, else `healthy`.

## Runbooks and on-call

Runbooks are published in `RIDES_OBSERVABILITY_RUNBOOKS` (returned in every snapshot/report) and documented here:

| Runbook id | Purpose / first actions |
| --- | --- |
| `dispatch-funnel` | Ride funnel drop: check health/ready/slo/metrics, searching rides with zero offers, zone/permit/supply gates, backbone worker/DLQ and delayed job promotion. |
| `match-rate-low` | Match rate below target: compare created/assigned counts, zone-specific supply, offer wave/TTL/eligibility failures; escalate to Ops for supply; never weaken safety gates. |
| `accept-rate-low` | Offer acceptance low: inspect sent/accepted/declined/expired, time-to-assign, rider offer push/realtime and stale/offline riders; no auto-accept/fabricated acceptance. |
| `cancel-rate-high` | Cancellation spike: break down actor/reason/zone, compare arrival/waiting SLA and ETA, check deploy/provider/stale GPS incidents; fees/refunds remain server-derived and audited. |
| `stale-gps` | Stale GPS/presence: check app foreground GPS/network, Redis presence keys/TTLs, `RIDE_STALE_LOCATION_SECONDS`, live stale list; never fabricate location or weaken spoof/accuracy guards. |
| `payment-success-low` | Payment failures: intent statuses, gateway/provider fail-closed 503, webhook queue/DLQ, amount/order validation; never manually mark paid. |
| `webhook-lag` | Webhook lag/DLQ: inspect queue counts/oldest age/lock timeout/backoff, use `scripts/rides-replay-webhooks.js` inspect then replay specific dead rows after health restored; never delete history. |
| `settlement-variance` | Daily variance exceptions: inspect provider/bank imports, transfers, financials, ledger postings; correct via compensating audited workflows, freeze unexplained payouts, escalate Finance/Ops. |
| `ledger-drift` | Rider/payment ledger drift: run reconciliations, inspect missing/duplicate postings, correct via compensating/reversal entries only, freeze affected payouts, escalate Finance/Ops. |
| `audit-chain` | Audit chain break/unavailable: verify chain, find first broken row/reason, inspect multi-replica lock/restore/manual edits, preserve evidence and engage security lead; never silently rewrite hashes. |
| `on-call-escalation` | Critical pages acknowledged within target; escalate to secondary then incident commander; scope/impact/incident lead/scribe/communication; follow metric runbook; preserve evidence; verify recovery before close. |

### On-call policy (role refs, no fabricated contacts)

`resolveRidesOnCallPolicy(env)` returns refs from deployment secret/config and never invents names/numbers:

| Env | Meaning |
| --- | --- |
| `RIDES_ONCALL_PRIMARY_REF` | Primary on-call rota/pager reference |
| `RIDES_ONCALL_SECONDARY_REF` | Secondary/escalation rota reference |
| `RIDES_ONCALL_INCIDENT_COMMANDER_REF` | Incident commander rota reference |
| `RIDES_ONCALL_PAGING_PROVIDER_REF` | Paging provider integration/reference |
| `RIDES_ONCALL_ACK_TARGET_MIN` | Critical acknowledgement target, default 5 min (clamp 1-60, max escalation window) |
| `RIDES_ONCALL_ESCALATION_MIN` | Escalate if unacknowledged, default 10 min (clamp 1-120) |

Routing policy in rules: critical alerts page primary immediately; warnings create ticket/queue items; unacknowledged criticals escalate primary -> secondary -> incident commander. Local/report-only deployments show `configured.allRequired=false` until all four refs are set; actual paging-provider dispatch is external and not claimed here.

## Dashboards / report CLI

Script: `car-rental-backend/scripts/rides-observability-report.js` (read-only, uses `ts-node/register`).

```powershell
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend
node scripts/rides-observability-report.js
node scripts/rides-observability-report.js --company=comp_demo_seed01 --window-minutes=60
node scripts/rides-observability-report.js --json --fail-on-warning
node scripts/rides-observability-report.js --uri=mongodb://127.0.0.1:27017/car-rental --company=comp_demo_seed01
```

Options/env: `--company`/`RIDES_OBS_COMPANY` (default: distinct company ids from rides/payment intents/webhook events), `--window-minutes`/`RIDES_OBS_WINDOW_MINUTES`, `--uri`/`MONGODB_URI`, `--json`, `--fail-on-warning`, `--evidence-dir` (default `backups`). Exit codes: `0` no critical (or warnings allowed), `1` critical (or warning/on-call unconfigured with `--fail-on-warning`), `2` MongoDB unavailable. Evidence: `backups/rides-observability-<timestamp>.json`.

Dashboard views:
- **Prometheus/Grafana** scrapes `GET /health/metrics` (`x-metrics-token` via `METRICS_TOKEN` if configured). Suggested queries: `sum(rate(rides_dispatch_offers_total{event="sent"}[5m]))`, `sum(rate(rides_dispatch_offers_total{event="accepted"}[5m]))`, `histogram_quantile`/summary p95 panels on `rides_dispatch_time_to_assign_ms{quantile="0.95"}`, and per-pod `rides_metrics_uptime_seconds`.
- **Tenant/global SLO report** via `RidesObservabilityService.getCompanyDashboard(companyId, options)` (injectable in Nest or callable directly with a connection) or the CLI JSON above.
- **Health SLO JSON**: `GET /health/slo` includes `rides` metrics registry snapshot; `/health/ready`, `/health/metrics` unchanged contract/behavior beyond additive rides series.

### Local report smoke evidence (21 Dec 2026)

Command: `node scripts/rides-observability-report.js --json` against local `mongodb://localhost:27017/car-rental` at 13:04 UTC. Evidence: `backups/rides-observability-2026-12-21T13-04-24-870Z.json`.

- Discovered tenants `comp_demo_seed01` and `comp_srikanth_mtvfvgs8`; overall `healthy`, 0 alerts in the 60m window; 11 runbooks available; audit chain verified read-only (**35,039 hashed entries** on the demo tenant, valid).
- This local DB had 0 ride/payment/webhook events in the last 60m, so the smoke demonstrates read-only aggregation/health and audit verification, not production traffic signal. On-call refs were unset (`configured.allRequired=false`), as expected locally. Synthetic alert/threshold behavior is covered by the unit/service specs below.

## Environment defaults and clamps

| Env | Default | Clamp / notes |
| --- | --- | --- |
| `RIDES_OBS_WINDOW_MINUTES` | `60` | 5..1,440 |
| `RIDES_OBS_MIN_SAMPLES` | `5` | 1..1,000 |
| `RIDES_OBS_CACHE_MS` | `15000` | 0..300,000 (0 disables per-tenant cache) |
| `RIDES_OBS_TIMING_SAMPLES` | `2000` | 50..10,000 samples per timing series |
| `RIDES_SLO_MATCH_RATE` / `RIDES_OBS_MATCH_RATE_CRITICAL` | `0.75` / `0.5` | 0..1; critical clamped <= warn |
| `RIDES_SLO_ACCEPT_RATE` / `RIDES_OBS_ACCEPT_RATE_CRITICAL` | `0.25` / `0.1` | 0..1; critical <= warn |
| `RIDES_SLO_CANCEL_RATE_WARN` / `RIDES_SLO_CANCEL_RATE_CRITICAL` | `0.2` / `0.35` | 0..1; warn <= critical |
| `RIDES_SLO_STALE_GPS_RATE_WARN` / `RIDES_OBS_STALE_GPS_RATE_CRITICAL` | `0.25` / `0.5` | 0..1 |
| `RIDES_SLO_PAYMENT_SUCCESS_RATE` / `RIDES_OBS_PAYMENT_SUCCESS_CRITICAL` | `0.9` / `0.75` | 0..1 |
| `RIDES_SLO_ASSIGN_P95_MS` / `RIDES_OBS_ASSIGN_P95_CRITICAL_MS` | `90000` / `180000` | 1,000..600,000 / 1,000..1,200,000 ms |
| `RIDES_SLO_WEBHOOK_LAG_SEC` / `RIDES_OBS_WEBHOOK_LAG_CRITICAL_SEC` | `60` / `300` | 5..86,400 / 5..172,800 s |
| `RIDES_SLO_WEBHOOK_DEAD_MAX` | `0` | 0..10,000 |
| `RIDES_OBS_WEBHOOK_BACKLOG_WARN` | `100` | 1..1,000,000 |
| `RIDES_SLO_SETTLEMENT_VARIANCE_PAISE` | `0` | 0..1,000,000,000 paise |
| `RIDES_SLO_LEDGER_DRIFT_MAX` | `0` | 0..1,000,000 |
| `RIDES_OBS_AUDIT_CHAIN_REQUIRED` | `true` | boolean; false suppresses unavailable warning (invalid still critical) |
| `RIDE_STALE_LOCATION_SECONDS` | `60` | Existing clamp 10..600, reused by live ops + stale GPS metric |
| `RIDES_ONCALL_PRIMARY_REF`, `RIDES_ONCALL_SECONDARY_REF`, `RIDES_ONCALL_INCIDENT_COMMANDER_REF`, `RIDES_ONCALL_PAGING_PROVIDER_REF` | unset | Deployment refs only; no contacts fabricated |
| `RIDES_ONCALL_ACK_TARGET_MIN` / `RIDES_ONCALL_ESCALATION_MIN` | `5` / `10` | 1..60 (<= escalation) / 1..120 min |

`car-rental-backend/.env.example` and `package.json` are concurrently modified by other work in this workspace and were intentionally not edited for P8.6; supply these env keys through deployment configuration or invoke the CLI with flags/env.

## Files

- `src/rides/observability/rides-observability.rules.ts` — pure policy/on-call/runbooks, rates, SLOs, alerts, evaluator.
- `src/rides/observability/rides-metrics.service.ts` — in-process counters/gauges/timings + Prometheus text.
- `src/rides/observability/rides-observability.service.ts` — read-only tenant aggregation + optional wired reconciliation/audit services + raw fallbacks.
- `src/rides/observability/rides-observability.module.ts` — global module imported by `AppModule`.
- `scripts/rides-observability-report.js` — dashboard/alert report CLI.
- Wiring: `HealthController` adds `rides` Prometheus text/`/health/slo` snapshot; `RideDispatchService`/`RideAcceptService` record dispatch/accept/timing metrics; `AppModule` registers the observability module.
- Tests: `rides-observability.rules.spec.ts`, `rides-observability.service.spec.ts`.

## Verification

- New `rides-observability.rules.spec.ts` (**5 tests**): policy/on-call refs+clamps, 11 runbooks and escalation steps, healthy evaluation (11 SLOs, 0 alerts), min-sample suppression + warning/critical thresholds for match/accept/cancel/stale/payment/assignment, webhook lag/backlog/DLQ + settlement variance + ledger drift + audit chain invalid/unavailable.
- New `rides-observability.service.spec.ts` (**5 tests**): metrics counters/gauges/timings/Prometheus label sanitization; mocked collection aggregation for funnel/rates/stale GPS/payment/webhook lag/settlement/ledger/audit with min-sample behavior; cache/invalidate/refresh; injected reconciliation/audit services driving critical alerts; missing DB and failing settlement degradation.
- `npx jest --runInBand "src/rides"` -> **113 suites / 651 tests passed**; `npx tsc --noEmit` clean; ESLint changed files **0 errors** (warnings only); `node --check scripts/rides-observability-report.js` exit 0; `npm run build` green.
- Report CLI smoke: exit 0, two tenants, healthy/no alerts, 11 runbooks, audit chain 35,039 entries valid; evidence `backups/rides-observability-2026-12-21T13-04-24-870Z.json`.
- Contract/manifest unchanged: **84 routes / 73 paths / 104 schemas / 33 global error codes**; **24 collections / 98 indexes / 122 migration ops**.

## OPEN / not claimed

- Actual paging-provider integration/rota subscriptions (`RIDES_ONCALL_*` refs, provider credentials) and humanly staffed on-call coverage are external ops configuration; alerts are local/report-only until configured and deployed.
- Deployed Prometheus/Grafana/APM dashboards, scraping/rules and paging routes are not provisioned in this repository; provisioning snippets/queries and the CLI/service are ready for the deployment platform.
- No live 24h metrics capture/traffic SLO evidence in production; local smoke had no events in window; synthetic rule/service tests cover alert behavior.
- Real provider/Redis/Mongo/worker fault drills and production restore remain external gates from P8.5, and finance/legal/DPDP/security sign-offs remain OPEN.
- No new rides admin HTTP route or frontend dashboard was added to avoid changing the locked rides API contract/manifest; tenant dashboards run via the service/CLI and platform Prometheus scrapes.

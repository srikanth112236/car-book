# Delivery Observability, Tracing & SLO Alerts (Chunk 7.5)

Date: 20 Dec 2026
Status: **Track 7 / Chunk 7.5 complete — delivery metrics + Prometheus export, correlation-linked sanitized traces, SLO/alert rule engine, tenant-scoped admin observability dashboard + UI, and incident runbooks**

Sources of truth:
- Metrics registry: `car-rental-backend/src/delivery/observability/delivery-metrics.service.ts`
- Trace store: `car-rental-backend/src/delivery/observability/delivery-tracing.service.ts`
- Global telemetry providers: `delivery-telemetry.module.ts`
- Pure SLO/alert rules + runbooks: `delivery-observability.rules.ts`
- Dashboard service/controller: `delivery-observability.service.ts`, `delivery-observability.controller.ts`, `delivery-observability.module.ts`
- HTTP interceptor: `delivery-observability.interceptor.ts` (registered globally after `CorrelationInterceptor`)
- Frontend: `src/features/delivery-admin/api/delivery-observability.api.ts`, `pages/DeliveryObservabilityPage.tsx`, route `/admin/delivery/observability`
- Tests: `delivery-observability.rules.spec.ts`, `delivery-observability.spec.ts`, `delivery-observability.api.test.ts`, `e2e/ui-delivery-admin-observability.spec.ts`

---

## 1. Metrics (low-cardinality, PII-free)

`DeliveryMetricsService` keeps in-process counters, gauges and bounded-sample timing summaries (default 2,000 samples per series; `DELIVERY_OBS_TIMING_SAMPLES`, clamp 50-10,000). Labels are sorted/truncated; no phone/email/address/token/body values are recorded.

### Delivery-domain series (Prometheus text appended to `GET /health/metrics`)
| Series | Type | Labels / meaning |
|---|---|---|
| `delivery_http_requests_total` | counter | `scope` (`public|rider|admin|seller|webhook`), `method`, `status`, `status_class` |
| `delivery_http_request_duration_ms` | summary | `scope`, `method`; p50/p95/p99 + sum/count |
| `delivery_api_errors_total` | counter | `scope`, `status_class`, `error_kind` (`server|client`) |
| `delivery_jobs_created_total` | counter | Jobs created (booking/state machine) |
| `delivery_jobs_transitions_total` | counter | `to` (status); `no_rider_found` drives no-rider rate |
| `delivery_dispatch_offers_total` | counter | `event` (`sent|accepted|declined|expired|cancelled`) |
| `delivery_dispatch_conflicts_total` | counter | `code` (prevented conflicts, e.g. `OFFER_ALREADY_TAKEN`) |
| `delivery_invariants_total` | counter | `invariant` (`double_assignment|invalid_transition|lease_conflict`) |
| `delivery_dispatch_time_to_first_offer_ms` | summary | Job createdAt -> first offer sent |
| `delivery_dispatch_time_to_assign_ms` | summary | Job createdAt -> accepted assignment |
| `delivery_location_pings_total` | counter | `result` (`accepted|rejected`), `reason` (location reason codes / `none`) |
| `delivery_notifications_total` | counter | `channel` (`push|in_app|sms|whatsapp`), `status` (`sent|failed|skipped`) |
| `delivery_notifications_deduped_total` | counter | Duplicate notification IDs suppressed |
| `delivery_notifications_retries_total` | counter | Retry actions scheduled |
| `delivery_notifications_dead_lettered_total` | counter | Actions moved to notification DLQ |
| `delivery_ws_connections_total` | counter | `event` (`connected|disconnected|timeout|auth_failed`) |
| `delivery_ws_fallbacks_total` | counter | `transport` (`sse|poll`) tracking fallbacks |
| `delivery_outbox_events_total` | counter | `event` (`enqueued|published|failed|dead|replayed`) |
| `delivery_ledger_entries_total` | counter | `result` (`created|duplicate`) |
| `delivery_payout_reconciliations_total` | counter | `result` (`matched|mismatch`) |
| `delivery_ledger_reconciliation_mismatches_total` | counter | Total mismatched payout items observed |

`GET /health/slo` now also includes `delivery` (the structured metrics snapshot) alongside existing global HTTP + realtime metrics.

### Instrumentation points
- `DeliveryObservabilityInterceptor` (global): delivery HTTP counters, duration histogram, API error counter, `delivery.http` trace span.
- `DeliveryJobStateMachineService`: job-created counter, transition counters, invalid-transition invariant counter.
- `WaveDispatchService`: offer sent/declined/expired/cancelled counters + first-offer latency.
- `DispatchAcceptService`: offer accepted counter, assignment latency, prevented conflict counters.
- `RiderLocationService`: accepted/rejected location ping counters (reason-coded).
- `DeliveryNotificationService`: channel outcomes, dedupe, retry, dead-letter counters + tenant-scoped `stats()`.
- `DeliveryRealtimeGateway`: connect/disconnect/timeout/auth-failure counters.
- `DeliveryTrackingController`: SSE/poll fallback counters.
- `OutboxService`: enqueued/published/failed/dead/replayed counters.
- `RiderLedgerService`: created/duplicate entry counters.
- `RiderPayoutService`: reconciliation matched/mismatch counters.

## 2. Traces + correlation IDs

- Every delivery HTTP route (public delivery, rider, admin delivery/riders, seller delivery, delivery webhooks) is wrapped by `DeliveryObservabilityInterceptor`.
- `X-Correlation-Id` (1-64 chars `[A-Za-z0-9-]`) is reused as the trace id; if missing/invalid a UUID is generated, set on the request and returned in the response header.
- One `delivery.http` span per request records: `traceId`, `spanId`, `name`, `operation` (`METHOD route`), `correlationId`, tenant `companyId` (from staff/rider token, query or response companyId), `startedAt`, `endedAt`, `durationMs`, `status` (`ok|error` for 5xx) and sanitized attributes (`method`, `route`, `scope`, `status`, `status_class`).
- **Sanitization**: attribute keys are allow-listed and deny `phone|email|token|secret|password|otp|address|name|lat|lng|geo|body|payload`; only string/number/boolean primitives are kept; strings truncated to 200 chars. Query strings/bodies/headers are never captured.
- **Route normalization**: uses Express route templates when available; otherwise normalizes `/track/<token>` to `/track/:token` and long/numeric segments to `:id`, so tracking tokens/job ids never land in trace labels or metrics.
- Spans are stored in a bounded ring (`DELIVERY_TRACE_MAX_SPANS`, default 500, clamp 50-5,000); drops are counted in `stats()`.
- Admin dashboard trace reads are strict tenant-filtered (`span.companyId === user.companyId`); other-tenant spans are never returned.

## 3. Admin API + dashboard

`GET /api/v1/admin/delivery/observability` — staff bearer, `settings.manage`, contract headers, tenant-scoped, read-only, no Idempotency-Key. Response `DeliveryObservabilityDto`.

| Field | Contents |
|---|---|
| `generatedAt`, `instance`, `overallStatus` | `healthy|warning|critical` from SLOs + alerts |
| `slos[]` | key, title, description, target/current + units, `ok`, `status` (`healthy|warning|breached`) |
| `alerts[]` | code, severity, title, message, metric, value, threshold, runbookId/runbookTitle, detectedAt |
| `runbooks[]` | id, title, summary, ordered steps |
| `telemetry` | dispatch / location / notifications / realtimeGateway / ledger summaries |
| `http`, `realtime` | global API + realtime ack telemetry (`MetricsService`, `RealtimeMetricsService`) |
| `outbox` | tenant outbox stats: pending/failed/dead/published/oldestDeadAt/available |
| `notifications` | tenant notification queue retry/DLQ stats + channel totals + ledger batches checked |
| `traces[]` | recent sanitized spans for this tenant only |
| `thresholds` | effective observability policy values |

Tenant reconciliation is read-only: payout batches are reconciled through `RiderPayoutService.reconcileAll(user, { page:1, limit:100 })`, cached per tenant for `DELIVERY_OBS_RECONCILE_CACHE_MS` (default 30,000 ms, clamp 0-600,000; `0` disables caching). Stats failures degrade to zero/unavailable flags; the dashboard never throws for one failing subsystem and never reads cross-tenant rows.

### Frontend
- Route `/admin/delivery/observability`, permission `ROUTE_PERMISSIONS.deliveryObservability = 'settings.manage'`; admin nav entry **Delivery observability** under Bookings.
- Page shows overall status, alert/SLO counts, active alert cards with metric/value/threshold/runbook details, SLO cards, dispatch/realtime/notification/outbox/ledger telemetry cards, tenant recent traces table list, runbooks with steps, manual Refresh and 20s auto-refresh, loading skeletons and error/alert retry state. No native `<select>` / date input controls.

## 4. SLOs

| SLO key | Target / env | Clamp | Breach rule |
|---|---|---|---|
| `api_availability` | `DELIVERY_SLO_API_AVAILABILITY_PCT=99.9` | 90-100 | warning below target; breached when error rate > `DELIVERY_OBS_ERROR_RATE_CRITICAL` (default 0.01, 0.0001-1) |
| `api_latency_p95` | `DELIVERY_SLO_API_P95_MS=1500` | 50-30,000 | breached when p95 > `DELIVERY_OBS_API_P95_CRITICAL_MS` (default 3000, 100-120,000) |
| `assignment_latency_p95` | `DELIVERY_SLO_ASSIGN_P95_MS=90000` | 5,000-600,000 | breached with min samples and p95 > `DELIVERY_OBS_DISPATCH_P95_CRITICAL_MS` (default 180000, 10,000-1,200,000); 0 samples healthy |
| `realtime_latency_p95` | `DELIVERY_SLO_REALTIME_P95_MS=2000` | 100-30,000 | breached when sample size >= minSamples and p95 > 2× target |
| `realtime_ack_rate` | `DELIVERY_OBS_REALTIME_ACK_RATE_MIN=0.9` (90%) | 0.5-1 | breached when sample size >= minSamples and ackRate < `DELIVERY_OBS_REALTIME_ACK_RATE_CRITICAL` (default 0.75, 0.4-1) |
| `double_assignment_zero` | 0 | — | breached on any count > 0 |
| `invalid_transition_zero` | 0 | — | breached on any count > 0 |
| `outbox_dead_zero` | `DELIVERY_SLO_OUTBOX_DEAD_MAX=0` | 0-1000 | breached when dead > target |
| `notification_dlq_zero` | `DELIVERY_SLO_NOTIFICATION_DLQ_MAX=0` | 0-1000 | breached when deadLetters > target |
| `ledger_reconciliation_zero` | 0 | — | breached on any payout reconciliation mismatch |

Rate-based rules use `DELIVERY_OBS_MIN_SAMPLES=5` (clamp 1-1000) before firing to avoid tiny-sample false alerts.

## 5. Alerts + runbook mapping

| Alert code | Default trigger | Severity | Runbook |
|---|---|---|---|
| `api_error_budget` | requests >= minSamples and availability < 99.9% | warning / critical if > 1% errors | `api-errors` |
| `api_latency_high` | p95 > 1500ms | warning / critical if > 3000ms | `api-errors` |
| `assignment_latency_high` | time-to-assign count >= minSamples and p95 > 90s | warning / critical if > 180s | `dispatch-delay` |
| `no_rider_rate_high` | jobsCreated >= minSamples and noRiderFound/jobsCreated >= `DELIVERY_OBS_NO_RIDER_RATE_WARN` (0.2) | warning / critical if >= `DELIVERY_OBS_NO_RIDER_RATE_CRITICAL` (0.4) | `no-riders-online` |
| `stale_gps_rate_high` | location total >= minSamples and stale rejects/total >= `DELIVERY_OBS_STALE_GPS_RATE_WARN` (0.25) | warning / critical at >= 2× threshold | `stale-gps` |
| `double_assignment_detected` | invariant count > 0 | critical | `double-assignment` |
| `invalid_state_transition_detected` | invariant count > 0 | critical | `stuck-job` |
| `realtime_ack_rate_low` | emitted/sample >= minSamples and ackRate < 90% | warning / critical if < 75% | `realtime-outage` |
| `realtime_latency_high` | realtime p95 > 2000ms | warning / critical if > 4000ms | `realtime-outage` |
| `push_failure_rate_high` | sent+failed >= minSamples and failed/attempted >= `DELIVERY_OBS_PUSH_FAILURE_RATE_WARN` (0.1) | warning / critical if >= 0.5 (`DELIVERY_OBS_PUSH_FAILURE_RATE_CRITICAL`) | `push-failures` |
| `outbox_dlq_nonzero` | dead > `DELIVERY_SLO_OUTBOX_DEAD_MAX` (0) | critical (includes oldest dead age vs `DELIVERY_OBS_OUTBOX_DEAD_AGE_MINUTES=15`) | `outbox-dlq` |
| `outbox_backlog_high` | pending >= `DELIVERY_OBS_OUTBOX_PENDING_WARN` (100) | warning / critical at 5× threshold | `outbox-dlq` |
| `notification_dlq_nonzero` | deadLetters > `DELIVERY_SLO_NOTIFICATION_DLQ_MAX` (0) | critical | `notification-dlq` |
| `notification_retry_backlog` | pendingRetries >= `DELIVERY_OBS_NOTIFICATION_RETRY_WARN` (50) | warning / critical at 5× threshold | `notification-dlq` |
| `ledger_reconciliation_mismatch` | payout reconciliation mismatchCount > 0 | critical | `ledger-mismatch` |

Runbooks published in the dashboard (`runbooks[]`) and documented in the rules module cover: `api-errors`, `dispatch-delay`, `no-riders-online`, `stale-gps`, `double-assignment`, `stuck-job`, `realtime-outage`, `push-failures`, `outbox-dlq`, `notification-dlq`, `ledger-mismatch`, `provider-outage`. Providers continue to fail closed (routing 40 km road rule `ROUTING_UNAVAILABLE`, no approximate dispatch).

## 6. Contracts / schema / env

- New route: `GET /api/v1/admin/delivery/observability` (`adminDeliveryObservability`, response `DeliveryObservabilityDto`). OpenAPI **123 routes / 107 paths / 149 schemas** (was 122/106/144: +1 route, +1 path, +5 schemas: observability DTO + runbook/SLO/alert/trace DTOs), lint 84 required routes OK, frontend `delivery-api-types.ts` regenerated.
- Manifest unchanged: **39 collections / 114 indexes / 153 ops** (rollback OK) — observability is in-process metrics/traces plus existing outbox/notification/payout reads; no new collection/index.
- Env additions (all optional): `DELIVERY_TRACE_MAX_SPANS=500`, `DELIVERY_OBS_TIMING_SAMPLES=2000`, `DELIVERY_OBS_MIN_SAMPLES=5`, SLO/alert thresholds listed above, `DELIVERY_OBS_RECONCILE_CACHE_MS=30000`. See `docs/delivery/ENV-CHECKLIST.md` and `.env.example`.

## 7. Verification

| Check | Result |
|---|---|
| `delivery-observability.rules.spec.ts` + `delivery-observability.spec.ts` | **2 suites / 17 tests passed** (rules + metrics/tracing/interceptor/service) |
| Integration instrumentation tests added to dispatch accept, wave dispatch, rider location specs | **3 added tests passed** (plus existing hook tests) |
| Full `npx jest --runInBand delivery` | **51 suites / 520 tests passed** |
| `npm run build` / `npx tsc --noEmit` | exit 0 |
| `npx eslint --quiet` on new/changed backend files | exit 0 (no errors) |
| `npm run openapi:delivery:check` | exit 0 — **123 routes / 107 paths / 149 schemas**, lint 84 required routes OK, frontend types regenerated |
| `node scripts/delivery-migrations.js plan` / `rollback-check` | **39 collections / 114 indexes / 153 ops**, rollback OK |
| Frontend `npx vitest run` | **49 files / 226 tests passed** |
| Frontend `npx tsc --noEmit` | exit 0 |
| Playwright `e2e/ui-delivery-admin-observability.spec.ts` | **4 passed** (2 tests × desktop/mobile projects) |
| `quality-gate.mjs static --no-report` | **3/3 gates green** |

## 8. Notes / follow-ups

- Chunk 7.6 covers load/soak/chaos + reconciliation jobs; Chunk 7.7 wires full multi-context Playwright/quality gate. External provider live keys, legal/insurance and COD remittance owner items remain Track 8 / open decisions.
- Metrics/traces are in-process ring buffers for pilot scale; forward Prometheus `/health/metrics` to the platform scraper and ship logs with correlation IDs. Multi-pod trace aggregation would require a shared store in a later scaling pass.

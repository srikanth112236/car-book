# S11 — Distributed Cache and Metrics Closure

Date: 20 Nov 2026

Status: **code-side complete.** P2 still remains open for M9 release evidence only.

## Implemented

### Tenant cache invalidation

- Tenant status cache changes publish on the Redis channel `tenant-cache-invalidate`.
- Every API instance subscribes and clears the changed tenant locally.
- Whole-cache invalidation uses `*`.
- Local invalidation still works when Redis is unavailable.

### Role cache invalidation

- Centralised `roleCache` in `src/common/security/role-cache.ts`.
- `JwtAuthGuard` reads role permissions from the shared cache rather than an instance-local cache.
- `RolesService` invalidates the cache after:
  - role creation
  - role update
  - role deletion
  - system-role permission repair
- Invalidation publishes on `role-cache-invalidate`; every API instance clears its local role cache.
- Added a unit test for cache clearing and publisher notification.

### Per-instance health and SLOs

- `GET /superadmin/system-health` now returns:
  - instance hostname and PID
  - real Mongo and Redis state
  - local SLO snapshot: request count, errors, error rate, p95, thresholds and active alerts
- SuperAdmin System Health page now uses the real status instead of hard-coded “Operational / CONNECTED” cards.
- Added cards for:
  - overall health
  - uptime
  - Mongo state
  - Redis/queue state
  - heap usage
  - p95
  - 5xx error rate
  - active SLO alerts

### Existing Phase 18 pieces retained

- Prometheus `/health/metrics`
- `/health/slo`
- `/health/release`
- Redis-backed request counters with local fallback
- Correlation-ID request logging
- k6 10× / 24-hour soak / 100-same-slot scripts

## Verification

- Backend build: green.
- Backend tests: **23 suites / 96 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI: **518 paths**, **17 critical routes verified**.
- New role-cache unit test passes.

## Not claimed

- Actual multi-instance Redis deployment.
- Alert routing to PagerDuty/Slack/email.
- Clean tree, commit, tag, protected-main deploy and rollback drill.
- 10× load, 24-hour soak, 100-same-slot, DR failover, pen test, DPDP/legal and human UAT.

These remain in `FUTURE-PENDING-FIXES-2026-11-20.md`.

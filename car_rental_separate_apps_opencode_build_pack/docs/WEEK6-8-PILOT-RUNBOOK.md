# Week 6–8 — Pilot Runbook

Pilot shape: **1 tenant, 10–20 vehicles, 5–10 drivers, 20–50 customers**, two-week burn-in.

## 1. Provision the pilot tenant

Create the tenant through the normal platform flow first (or reuse an existing
pilot tenant), then top it up idempotently:

```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend

PILOT_COMPANY_ID=comp_pilot \
PILOT_VEHICLES=15 \
PILOT_DRIVERS=8 \
PILOT_CUSTOMERS=30 \
npm run pilot:provision
```

Optional:

```bash
PILOT_BRANCH_ID=<branchId>
PILOT_DRIVER_PASSWORD='PilotDriver@123'
PILOT_CUSTOMER_PASSWORD='PilotCustomer@123'
PILOT_DRY_RUN=true
```

The script:

- never overwrites existing rows
- clamps counts to 10–20 vehicles, 5–10 drivers, 20–50 customers
- creates the Driver/Customer roles if missing
- creates linked `users` + `drivers` / `users` + `customers`
- creates a pilot package when none exists
- prints branch id, package id, counts and credential patterns

## 2. Daily reconciliation

The scheduler registry includes `pilot-reconcile` (24h). It runs
`PilotReconciliationService.reconcile()` for every active tenant, which:

1. snapshots bookings, allocations, vehicles, drivers and availability slots
2. heals known drift with `BookingStateService.reconcileCompany()`
3. snapshots again
4. records realtime p95 and the latest cross-tenant evidence
5. stores a daily report in `pilot_reconciliation_reports`

Manual run / external cron:

```bash
PILOT_BASE_URL=https://api.example.com/api/v1 \
PILOT_EMAIL=admin@pilot.example.com \
PILOT_PASSWORD='...' \
npm run pilot:reconcile
```

Exits non-zero when the gate fails and writes
`backups/pilot-reconciliation-YYYY-MM-DD.json`.

API:

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/pilot/status` | live snapshot (no writes) |
| `POST` | `/pilot/reconcile` | heal + produce the daily report |
| `GET` | `/pilot/reconciliation/latest` | latest report |
| `GET` | `/pilot/reconciliation/history?limit=30` | history |

All routes require `reports.view` and are tenant-scoped.

## 3. What the report checks

| Metric | Definition | Pilot pass |
|---|---|---|
| `doubleBookings` | overlapping active bookings for the same vehicle | `0` |
| `doubleSlots` | duplicate booked availability rows for the same asset/start | `0` |
| `allocationMismatches` | active booking without allocation, orphan allocation, wrong vehicle | `0` |
| `vehicleStatusMismatches` | stored vehicle status vs derived booking/allocation status | `0` |
| `driverStatusMismatches` | stored driver status vs active trip/assignment | `0` |
| `slotMismatches` | active booking missing its slot, terminal booking holding a slot | `0` |
| `stuckVehicles` | Assigned/On Trip/Reserved with no booking and no allocation | `0` |
| `stuckDrivers` | Assigned/On Duty/On Trip with no active booking | `0` |
| `stuckTerminalBookings` | terminal booking not released after 5 minutes | `0` |
| `stuckAssets` | sum of the three stuck counters | `0` |
| `eventDelivery.p95Ms` | client ack age for realtime events | `< 2000` |
| `eventDelivery.samples` | ack samples in the window | at least 20 before sign-off |
| `crossTenant.leaks` | latest `pen-cross-tenant` evidence | `0` |

`passed` is true only when all four headline gates pass.

## 4. Realtime p95 measurement

- Every domain event carries `id` and `at` (server publish time).
- The shared frontend socket acks each event (`realtime:ack`).
- The gateway records the age in `RealtimeMetricsService`.
- Read it at `GET /health/realtime` (with `METRICS_TOKEN`) or in `/health/slo`.
- Threshold: `REALTIME_P95_MS` default `2000`.
- Sample minimum: `REALTIME_MIN_SAMPLES` default `20`.

Run the 1,000-socket harness during the pilot to populate samples:

```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-frontend
SOCKET_URL=https://api.example.com ACCESS_TOKEN=... SOCKET_COUNT=1000 npm run load:sockets
```

## 5. Cross-tenant leak evidence

Run the penetration test daily and before sign-off:

```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend
PEN_BASE_URL=... \
PEN_A_EMAIL=... PEN_A_PASSWORD=... \
PEN_B_EMAIL=... PEN_B_PASSWORD=... \
npm run pen:cross-tenant
```

The pilot report reads the newest `backups/pen-cross-tenant-*.json`. Evidence
older than `PILOT_PEN_MAX_AGE_HOURS` (default 24) fails the daily gate. Set
`PILOT_EVIDENCE_DIR` if evidence lives outside `backups/`.

## 6. Daily pilot cadence

| Time | Action |
|---|---|
| 07:00 | Run `pilot:reconcile`; inspect `passed`, `doubleBookings`, `stuckAssets` |
| 07:15 | Run `pen:cross-tenant`; confirm `leaks: 0` |
| 07:30 | Check `/health/queue` parity and `/health/realtime` p95 |
| 12:00 | Spot-check dispatch board and handover queue |
| 18:00 | Confirm no stuck assets from the day's trips |
| Weekly | 100-booking k6 gate + 1,000-socket gate |

Escalate immediately on:

- any double booking
- any stuck vehicle/driver older than 5 minutes
- p95 event delivery above 2s for two consecutive checks
- any cross-tenant 200
- scheduler parity mismatch

## 7. Pilot UAT script

Run the existing focused UAT plus the new gates:

```bash
npm run pilot:uat            # branch config, quote, work order, reports, cleanup
npm run pilot:reconcile      # consistency gate
npm run pen:cross-tenant     # isolation gate
npm run load:k6:bookings     # 100 concurrent bookings
npm run chaos:drill          # duplicate retries + queue degradation
```

## 8. Sign-off checklist

- [ ] Tenant has 10–20 vehicles, 5–10 drivers, 20–50 customers
- [ ] 14 consecutive daily reports with `passed: true`
- [ ] `doubleBookings: 0` every day
- [ ] `stuckAssets: 0` every day
- [ ] `eventDelivery.p95Ms < 2000` with >= 20 samples
- [ ] `crossTenant.leaks: 0` with evidence < 24h old
- [ ] `/health/queue` parity complete
- [ ] 100-booking k6 gate passed
- [ ] 1,000-socket gate passed
- [ ] Rollback and break-glass steps reviewed

## 9. Rollback

- Pause pilot writes by setting the tenant lifecycle to frozen if needed.
- Do not delete pilot data during an incident; preserve evidence.
- If a daily report fails only on `crossTenant` because evidence is missing,
  rerun the pen test before treating it as a leak.
- If `eventDelivery` has too few samples, run the socket harness rather than
  lowering the threshold.

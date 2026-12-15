# Remaining non-critical caveats

Last updated: 15 December 2026

These items are not P0 blockers. The code-side paths are implemented and verified; the remaining work is provider integration, real-device validation, UX polish, or release operations.

## SOS and notifications

- External SOS SMS/push delivery depends on the configured providers; tenant
  messaging credentials, DLT/sender verification, delivery receipts and VAPID
  keys are now managed in-product, but live provider accounts remain owner-supplied.
- In-app operations fan-out and Socket.IO alerts are wired and verified.

## Driver payroll

- Payroll payout provider / bank-transfer execution is not integrated.
- The server-side payroll ledger and the `paid` reference/status are implemented.

## Weak-network mobile validation

- A real weak-network device test for driver offline accept/decline and SOS is still recommended.
- Automated queue/conflict behavior is implemented and covered by build/runtime checks.

## Offline action recovery

- Failed offline actions now stop retrying and display a warning.
- The handover offline queue provides manual **Retry** and **Discard** actions
  (discard removes only the local copy).

## Release state

- Translation/FX is committed through `v2.1.0-rc.1`, owner-approved privacy
  retention through `v2.2.0-rc.1`, live messaging through `v2.3.0-rc.1`, Meta
  lead OAuth/retrieval through `v2.4.0-rc.1` and telematics OEM/TLS/MQTT plus
  live immobilizer controls through `v2.5.0-rc.1` (15 Dec 2026).
  Release promotion, protected-main/CI deploy evidence and the rollback drill
  remain release-ops work (see `docs/PENDING-INTERNAL-BACKLOG-2026-12-14.md`,
  I6/M9).
- The `SEC-01` / `SEC-02` review branch remains local only and has not been pushed.
- The local app is running at `http://localhost:5173`; the API is running at `http://localhost:4100` (`/api/v1`).

## Related status documents

- `docs/P0-PORTAL-TRUTH-CLOSURE.md`
- `docs/P1-PORTAL-UPGRADES.md`
- `docs/P2-PORTAL-DIFFERENTIATION.md`
- `P0-CLOSURE-STATUS-2026-11-20.md`
- `P2-CLOSURE-STATUS-2026-11-20.md`

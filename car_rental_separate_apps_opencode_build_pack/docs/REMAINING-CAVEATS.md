# Remaining non-critical caveats

Last updated: 22 November 2026

These items are not P0 blockers. The code-side paths are implemented and verified; the remaining work is provider integration, real-device validation, UX polish, or release operations.

## SOS and notifications

- External SOS SMS/push delivery depends on the configured providers.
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

- The tree is clean and the current work is committed through `dbddf79`
  (14 Dec 2026). A pilot tag/rollback record is still pending (see
  `docs/PENDING-INTERNAL-BACKLOG-2026-12-14.md`, I6).
- The `SEC-01` / `SEC-02` review branch remains local only and has not been pushed.
- The local app is running at `http://localhost:5173`; the API is running at `http://localhost:4100` (`/api/v1`).

## Related status documents

- `docs/P0-PORTAL-TRUTH-CLOSURE.md`
- `docs/P1-PORTAL-UPGRADES.md`
- `docs/P2-PORTAL-DIFFERENTIATION.md`
- `P0-CLOSURE-STATUS-2026-11-20.md`
- `P2-CLOSURE-STATUS-2026-11-20.md`

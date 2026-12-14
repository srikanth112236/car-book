# Phase 11E — Fleet and finance operations

Date: 14 Dec 2026

Closes the fleet/finance items from `docs/PENDING-INTERNAL-BACKLOG-2026-12-14.md`:
preventive maintenance, insurance settlement, review moderation and API-key
rotation.

## Preventive maintenance

- New daily `maintenance-preventive` scheduler job calls
  `FleetOpsService.generateDueWorkOrdersForCompany` for every company.
- Existing generation already dedupes by plan + open/in-progress work order and
  skips retired/inactive vehicles; each auto-created order writes an audit row
  and a maintenance block.
- A re-run on the same day creates nothing new for the same plan.

## Insurance settlement ledger

- `InsuranceClaim` adds `settlementId` and `settledAmount`.
- New `insurancesettlements` ledger (`companyId`, unique `claimId`, claim
  number, vehicle, amount, receivedAt, reference).
- Settling a claim (`status=settled`, `approvedAmount>0`) upserts **one**
  recovery row per claim; re-settling updates the amount instead of duplicating.
- `GET /insurance-settlements?claimId=` exposes the ledger.
- Compliance Center claim rows show the settled amount and a **Settle claim**
  action.

## Review moderation

- `GET /reviews` (status/rating/driver filters) joins booking number and customer
  name.
- `PATCH /reviews/:id` allows publish/reject, a staff response and driver-dispute
  resolution.
- Admin page `/admin/reviews` with queue, filters, publish/reject, respond and
  resolve-dispute actions.
- Driver feedback continues to read only `status: 'published'` reviews.

## API-key rotation with grace

- `TenantApiKey` adds `expiresAt`, `rotatedFromId`, `replacementId`.
- `POST /api-keys/:id/rotate` creates a replacement with the same scopes/name,
  returns the secret once and keeps the old key valid for 1–168 hours.
- `authenticate` rejects expired keys; revoking either key kills it immediately.
- Integrations UI adds **Rotate with grace period**, shows the old key expiry and
  warns when the key is temporary.

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green |
| Backend unit | **71 suites / 304 tests** |
| Frontend typecheck / build / lint | green |
| Frontend unit | **13 files / 45 tests** |
| `api-api-key-rotation` | **1/1** |
| `api-insurance-settlement` | **1/1** |
| `ui-review-moderation` | **1/1** |
| Full desktop Playwright | **149/149** |
| OpenAPI | regenerated, **623 paths** |

New tests:
- `fleet-ops-settlement.spec.ts` — one settlement row on settle, none before.
- `integrations-rotation.spec.ts` — replacement scopes/name and old-key expiry.
- `review-moderation.spec.ts` — publish/respond/resolve and invalid status.
- `api-api-key-rotation.spec.ts` — old+new work during grace, both 401 after
  revoke.
- `api-insurance-settlement.spec.ts` — settle twice → one ledger row.
- `ui-review-moderation.spec.ts` — queue/filter page renders.

## Remaining

Phase F (P2 hardening: cost governance, accounting export, payroll seam,
translation/FX decision, mobile parity, final release) is next; see
`docs/PHASE-11-INTERNAL-CLOSURE-PLAN.md`.

# Phase 11D — DPDP and compliance operations (M8, C4, B12/C6)

Date: 14 Dec 2026

Closes M8, C4 and B12/C6 in `docs/PENDING-INTERNAL-BACKLOG-2026-12-14.md`.

## M8 — DPDP / privacy operations

### Data model

- `PrivacyRequest` adds `ownerEmail`, `legalHold`, `resolutionNote`, `executedAt`,
  `dueAt` (30-day default) and an append-only `audit[]`.
- New `privacyretentionruns` collection stores daily dry-run reports.

### Admin API (`/api/v1/privacy`, `settings.manage`)

- `GET /privacy/requests` — queue with customer, overdue flag, owner and type.
- `GET /privacy/requests/summary` — open/overdue/legal-hold/retention-due counts.
- `POST /privacy/requests` — record an offline DSAR against a customer.
- `PATCH /privacy/requests/:id` — status, owner/DPO, legal hold, resolution note.
- `POST /privacy/requests/:id/execute` — refuses legal hold/completed; erasure
  anonymises the customer (name, phone, email, address, KYC, addresses, GST,
  emergency contact, preferences) and keeps statutory financial records.
- `GET /privacy/retention/preview` - uploads past `retentionUntil`, grouped by
  purpose, legal-hold items excluded.
- `GET /privacy/retention/policy` - owner sign-off state, approver, expiry,
  last executed run and delete limits.
- `POST /privacy/retention/approve` - tenant administrator signs off destructive
  deletion (`confirmation: "DELETE"`), audited with a 90-day default expiry.
- `POST /privacy/retention/revoke` - immediate revocation, audited.
- `POST /privacy/retention/run` - dry run by default; `dryRun: false` performs
  owner-approved deletion of expired, non-legal-hold media and records
  deleted/remaining counts. Without active sign-off it returns `400`.
- `GET /privacy/retention/runs` - recent sweep reports.

A daily `privacy-retention` scheduler job records dry runs for tenants without a
sign-off and executes the destructive sweep automatically for tenants with an
active, unexpired owner sign-off. Legal holds are always excluded
(`docs/PRIVACY-RETENTION-DELETION-2026-12-15.md`).

### UI

- `/admin/privacy` — summary cards, DSAR queue (assign owner, legal hold, start,
  execute, reject), record-request form, retention preview and recent runs.
- Nav: Settings → Privacy & data requests.

## C4 — renewal task ownership

- Compliance Center renewal table adds Owner and an **Assign owner** action using
  the existing `PATCH /compliance/renewal-tasks/:id` (owner/status/due/notes).
- Scheduled generation and escalation were already present.

## B12/C6 — inspection template editor

- `POST /inspections/templates/:id/publish` clones the current items into the next
  version (`vN+1`), deactivates previous active versions with the same name and
  makes the new version active.
- Compliance Center adds **Edit** (loads items into the JSON editor, PATCH) and
  **Publish new version**; cards show version and historical state.
- Required-item enforcement and class defaults remain from the earlier phase.

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green |
| Backend unit | **68 suites / 299 tests** |
| Frontend typecheck / build / lint | green |
| Frontend unit | **13 files / 45 tests** |
| `api-privacy` | **1/1** |
| `ui-privacy` | **1/1** |
| `api-inspection-template` | **1/1** |
| Full desktop Playwright | **146/146** |
| OpenAPI | regenerated, **619 paths** |

New tests:
- `privacy.service.spec.ts` — summary, erasure anonymisation/audit, legal-hold
  refusal, retention grouping/exclusion, dry-run no-delete.
- `inspections-template.spec.ts` — publish version and deactivate previous.
- `api-privacy.spec.ts` — customer → DSAR → legal hold block → execute →
  retention dry-run/runs.
- `ui-privacy.spec.ts` — queue and retention page render.
- `api-inspection-template.spec.ts` — publish v2 and retain v1 as historical.

## Remaining

Phase E (fleet/finance ops: preventive maintenance, insurance settlement, review
moderation, API-key rotation) is next; see
`docs/PHASE-11-INTERNAL-CLOSURE-PLAN.md`.

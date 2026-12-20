# Disputes, Penalties & Appeals (Chunk 6.7)

Date: 19 Dec 2026
Status: **Track 6 / Chunk 6.7 complete - dispute evidence upload, SLA timer/escalation, resolution/refund/reserve quote, rider penalty link + appeal workflow, notifications**

Sources of truth:
- Pure rules: `car-rental-backend/src/delivery/disputes/dispute.rules.ts`
- Dispute service: `car-rental-backend/src/delivery/disputes/delivery-dispute.service.ts`
- Controllers: `car-rental-backend/src/delivery/disputes/delivery-dispute.controller.ts`
- Module: `car-rental-backend/src/delivery/disputes/delivery-disputes.module.ts`
- Schema: `car-rental-backend/src/delivery/disputes/schemas/delivery-dispute.schema.ts` (`deliverydisputes`)
- Rider penalty/appeal workflow (Chunk 5.9 + notifications): `car-rental-backend/src/delivery/finance/rider-penalty.service.ts`
- Notification matrix: `car-rental-backend/src/delivery/notifications/delivery-notification-matrix.ts`
- Maintenance job: `delivery-dispute-sla` in `src/common/scheduler/maintenance-jobs.ts` + `scheduler.service.ts` / `queue.service.ts`
- Tests: `car-rental-backend/src/delivery/disputes/delivery-disputes.spec.ts` (+ notification/finance coverage updates)

All refund/reserve outputs are **provisional D8 defaults pending Legal/Finance sign-off** and carry `provisional: true` plus a disclosure note. No live payment refund or ledger reserve transfer is executed here.

---

## 1. Routes

### Public / customer (public, contract headers, required `Idempotency-Key`, throttle 30/min, `?token=<trackingToken>`)

| Method + path | Request | Response | Notes |
|---|---|---|---|
| `POST /api/v1/public/marketplace/delivery/bookings/{id}/dispute` | `DeliveryDisputeDto { reason, description, evidenceIds?[<=10] }` | `DeliveryActionAckDto` (201) `{ ok, id: disputeId, status: 'open', message }` | Tracking token must match booking; duplicate active dispute rejected; job transitions to `disputed` |
| `POST /api/v1/public/marketplace/delivery/disputes/{id}/evidence` | `DisputeEvidenceUploadDto { fileName, mimeType: image/jpeg\|png\|webp, dataBase64, capturedAt?, note? }` | `DisputeEvidenceDto` (201) | Token job must own the dispute; private storage + hash + signed URL |

Tracking token validation reuses `verifyDeliveryTrackingToken` + stored job `tracking.tokenHash`/expiry/revocation (`TRACKING_TOKEN_REQUIRED`, `TRACKING_TOKEN_INVALID`, `TRACKING_TOKEN_REVOKED`); token plaintext is never stored/audited.

### Rider (riderBearer, contract headers, required `Idempotency-Key`, throttle 30/min)

| Method + path | Request | Response | Notes |
|---|---|---|---|
| `POST /api/v1/rider/jobs/{id}/dispute/evidence` | `DisputeEvidenceUploadDto` | `DisputeEvidenceDto` (201) | Only assigned rider (`403 DISPUTE_ACCESS_DENIED`); attaches to latest job dispute |

### Admin / support (`bearerAuth`, `settings.manage`, tenant-scoped)

| Method + path | Request | Response | Notes |
|---|---|---|---|
| `GET /api/v1/admin/delivery/disputes` | `AdminListQueryDto` (`status`, `q` on disputeId/jobId/reason, `from`, `to`, `page`, `limit`) | `DeliveryDisputeViewDto[]` | Newest first; includes computed SLA fields + resolution quote |
| `GET /api/v1/admin/delivery/disputes/{id}` | - | `DeliveryDisputeViewDto` | Cross-tenant returns `404 DISPUTE_NOT_FOUND` |
| `PATCH /api/v1/admin/delivery/disputes/{id}` | `ResolveDisputeDto` (required Idempotency-Key) | `DeliveryDisputeViewDto` | `under_review` or final resolution (`resolved_refund\|resolved_rejected`) |
| `POST /api/v1/admin/delivery/disputes/{id}/evidence` | `DisputeEvidenceUploadDto` (required Idempotency-Key) | `DisputeEvidenceDto` (201) | Admin/support evidence upload |

`ResolveDisputeDto` fields: `status`, `resolution` (5-2000), `refundAmount?`, `reserveAmount?`, `penalizeRider?`, `penaltyType?` (`post_accept_cancel|no_show|policy_violation|cod_variance|other`, default `policy_violation`), `penaltyAmount?` (0-100000), `penaltyCooldownMinutes?` (0-10080).

---

## 2. Dispute state machine / SLA / evidence

- Reasons: `damaged | missing_item | late_delivery | wrong_delivery | rider_behaviour | fare_issue | other`.
- Statuses: `open -> under_review -> resolved_refund | resolved_rejected` (direct `open -> resolved_*` allowed; `under_review -> under_review` updates review note); terminal resolved states reject further transitions/evidence (`409 DISPUTE_ALREADY_RESOLVED`), invalid transitions reject `409 DISPUTE_INVALID_TRANSITION`.
- Open preconditions: job status must be `picked_up|in_transit|arrived_drop|delivered|rto_in_progress|rto_completed|disputed` (`409 DISPUTE_NOT_ALLOWED_FOR_STATUS`); only one open/under-review dispute per job (`409 DISPUTE_ALREADY_OPEN` with `existingDisputeId`).
- Opening creates the `deliverydisputes` row (`slaDeadline = now + DELIVERY_DISPUTE_SLA_HOURS`, timeline `opened`, masked evidence refs) and transitions the job to `disputed` (`DISPUTE_OPENED`) with `edgeCase.dispute { latestDisputeId, activeDisputeId, status, ... }` (skipped if already `disputed`).
- Evidence refs from `DeliveryDisputeDto.evidenceIds` are trimmed, deduped, max 10, stored as `kind: 'reference'` entries. Photo evidence upload:
  - JPEG/PNG/WebP only, magic-byte + extension + base64 + `DELIVERY_DISPUTE_EVIDENCE_MAX_BYTES` validation (reuses Chunk 6.2 proof media rules);
  - SHA-256 `imageHash` duplicate guard within the dispute -> `409 DISPUTE_EVIDENCE_DUPLICATE`;
  - max 20 evidence items per dispute -> `409 DISPUTE_EVIDENCE_LIMIT`;
  - stored privately via `StorageProvider.savePrivate(..., 'dispute', 7d, companyId)`; returned with short-lived signed URL; raw bytes never stored in Mongo/audit/responses; DB failure after storage write deletes the stored file; storage outage -> `503 DISPUTE_EVIDENCE_STORAGE_UNAVAILABLE`;
  - `capturedAt` cannot be in the future (`400 DISPUTE_EVIDENCE_CAPTURED_AT_INVALID`); only open/under_review disputes accept evidence.
- Role-scoped access: customer via matching tracking token + dispute job; rider only assigned rider; admin only own company; cross-tenant returns 404.
- SLA:
  - `slaDeadline` stored at open; DTO exposes `slaDeadline`, `slaHours`, `slaBreached` (true if stored flag or unresolved past deadline), `slaBreachedAt?`, `slaRemainingMs?` (0 when resolved/breached).
  - Maintenance job `delivery-dispute-sla` runs every 15 minutes via scheduler/BullMQ, calls `sweepBreachedSla()`: finds open/under_review rows with `slaDeadline <= now` and `slaBreached != true`, marks `slaBreached=true`, `slaBreachedAt`, `slaEscalatedAt`, appends timeline `sla_breached`, audits `delivery.dispute.sla_breached`, and dispatches admin notification `delivery.dispute.sla_breached` (second sweep is idempotent/no-op).

---

## 3. Resolution / refund / reserve

- Under review (`status: 'under_review'`): requires no refund/reserve (`400 DISPUTE_REFUND_NOT_ALLOWED`); stores `reviewNote`, timeline `under_review`, audit `delivery.dispute.updated`, customer + assigned-rider notifications `delivery.dispute.updated`; job stays `disputed`.
- Final resolution:
  - `resolved_refund`: `refundAmount` must be `> 0` (`DISPUTE_REFUND_REQUIRED`) and `<=` paid amount from job snapshot total / payment amount (`DISPUTE_REFUND_EXCEEDS_PAID`); provisional `reserveAmount = refundAmount * DELIVERY_DISPUTE_RESERVE_PCT / 100` (default 100%) unless explicit `reserveAmount` supplied (0-1,000,000, else `DISPUTE_RESERVE_INVALID`); `resolutionQuote { status, paidAmount, refundAmount, reserveAmount, reservePct, provisional: true, note }`.
  - `resolved_rejected`: refund/reserve must be 0 (`DISPUTE_REFUND_NOT_ALLOWED`); quote zeros.
  - Job transition: `disputed -> refunded` (`DISPUTE_REFUND_APPROVED`) for refund approval, `disputed -> closed` (`DISPUTE_REJECTED`) for rejection; `edgeCase.dispute` records latest status/refund/reserve/penaltyId/resolvedAt; `jobStatusBefore/After` stored on dispute. If job is no longer `disputed`, dispute still resolves without an invalid transition.
  - Audit `delivery.dispute.resolved` carries status, resolution note, refund/reserve quote, penaltyId, SLA state. Notifications: customer `delivery.dispute.resolved` (push/ws/in_app) and assigned rider `delivery.dispute.resolved` (ws/in_app).
- Provisional only: refund execution and reserve ledger movement remain with payment/finance/legal owner items (D8); quote is disclosed as provisional.

---

## 4. Penalty link + appeal workflow + notifications

- `penalizeRider: true` on final resolution requires an assigned rider (`400 DISPUTE_NO_RIDER_ASSIGNED`) and calls `RiderPenaltyService.createPenalty` (Chunk 5.9):
  - type from `penaltyType` (default `policy_violation`), amount from `penaltyAmount` (0-100000), cooldown from `penaltyCooldownMinutes` (0-10080), reason `Dispute <disputeId>: <resolution>` (capped 500), evidence refs = dispute refs + uploaded evidence ids (deduped, max 10);
  - creates rider penalty `applied` + append-only ledger debit + cooldown/penalty hold + `riders.activeWarnings` increment (existing behavior);
  - sets dispute `penaltyId`, timeline/audit `penaltyId`; penalty service failure aborts resolution before dispute/job mutation;
  - rider can then use the existing `POST /rider/penalties/{id}/appeal` and admin `POST /admin/riders/{id}/penalties/{penaltyId}/resolve` flow (`applied -> appealed -> upheld|waived`, reversal credit on waive; never edits/deletes ledger rows).
- Notifications added for penalty lifecycle: `delivery.rider.penalty_created` (rider push/ws/in_app), `delivery.rider.penalty_appealed` (admin ws/in_app), `delivery.rider.penalty_resolved` (rider push/ws/in_app); `DeliveryNotificationsModule` is `@Global()` so `RiderPenaltyService` can dispatch best-effort notifications without a module cycle. Dispute events: `delivery.dispute.opened|updated|resolved|sla_breached` with customer/admin/rider routes in the matrix.

---

## 5. Schema / manifest / env / audit

- `deliverydisputes` (existing manifest collection) implemented with schema fields: `disputeId`, `companyId`, `jobId`, `jobNumber?`, `reason`, `description`, `status` (`open|under_review|resolved_refund|resolved_rejected`), `openedByRole`, `openedByActorId?`, `riderId?`, `customerId?`, `evidence[]` (reference/photo entries with `evidenceId`, `sourceRole`, `ref?`/`fileRef`, `mimeType`, `sizeBytes`, `imageHash`, `note?`, timestamps), `evidenceRefs[]`, `slaDeadline`, `slaHours`, `slaBreached`, `slaBreachedAt?`, `slaEscalatedAt?`, `resolution?`, `reviewNote?`, `resolvedBy?`, `resolvedAt?`, `refundAmount`, `reserveAmount`, `resolutionQuote`, `penaltyId?`, `jobStatusBefore?`, `jobStatusAfter?`, `timeline[]`, `version`, `createdBy?`, `updatedBy?`.
- Index added: `ix_deliverydisputes_company_job_created` `{ companyId: 1, jobId: 1, createdAt: -1 }`; existing `ux_deliverydisputes_dispute_id` and `ix_deliverydisputes_company_status_sla` retained -> manifest **37 collections / 106 indexes / 143 ops** (was 37/105/142); rollback check OK.
- OpenAPI delivery contract: **118 routes / 103 paths / 138 schemas** (was 114/100/136; +4 routes, +3 paths, +2 schemas: `DisputeEvidenceUploadDto`, `DisputeEvidenceDto`; `DeliveryDisputeViewDto` expanded; `ResolveDisputeDto` expanded with optional reserve/penalty fields); lint 84 required routes OK; frontend `delivery-api-types.ts` regenerated.
- Env adds (`.env.example` + `ENV-CHECKLIST.md`): `DELIVERY_DISPUTE_SLA_HOURS=48` (clamp 1-168), `DELIVERY_DISPUTE_RESERVE_PCT=100` (clamp 0-100), `DELIVERY_DISPUTE_EVIDENCE_MAX_BYTES=5242880` (clamp 1024-7340032).
- Audit actions: `delivery.dispute.opened`, `delivery.dispute.updated`, `delivery.dispute.resolved`, `delivery.dispute.evidence_uploaded`, `delivery.dispute.sla_breached`, plus existing penalty ledger/audit actions. Audit entries contain IDs/hashes/counts/decision values only (no base64/file bytes/token plaintext). Evidence files live under private `dispute` storage category and are returned only via signed expiring URLs.
- Maintenance job `delivery-dispute-sla` registered in `MAINTENANCE_JOBS` and delegated by scheduler + queue worker.

---

## 6. Verification

| Check | Result |
|---|---|
| `npx jest --runInBand src/delivery/disputes/delivery-disputes.spec.ts` | **1 suite / 10 tests passed** |
| Targeted regressions (`delivery-disputes`, `rider-finance`, `delivery-notifications`, `delivery-contracts`, `delivery-index-manifest`) | **5 suites / 53 tests passed** |
| `npx jest --runInBand delivery` | **44 suites / 457 tests passed** |
| `npm run build` / `npx tsc --noEmit -p tsconfig.json` | exit 0 |
| `npx eslint --quiet` on new/modified files | clean |
| `node scripts/delivery-migrations.js plan` / `rollback-check` | **37 collections / 106 indexes / 143 ops**; rollback OK |
| `npm run openapi:delivery:check` | exit 0 - **118 routes / 103 paths / 138 schemas**, lint 84 required routes OK, frontend types regenerated |
| Frontend `npx tsc --noEmit` | exit 0 |
| Frontend `npx vitest run` | **46 files / 212 tests passed** |
| `node scripts/quality-gate.mjs static --no-report` | **3/3 gates green** |

Coverage highlights:
- pure rules: SLA/reserve/evidence env clamps, reason/description/note/refs validation, transition matrix, SLA deadline/remaining/breach, refund/reserve quote bounds and all error codes;
- public open: token required/invalid/mismatched/revoked, reason validation, duplicate active dispute, job status guard, job transition `delivered -> disputed`, masked refs dedupe, SLA deadline/hours, audit + customer/admin notifications, token never in audit/payload;
- evidence: customer (public token) / assigned rider / admin uploads, format/size/name/magic validation, SHA-256 hash + signed URL, per-dispute duplicate guard, storage failure 503, DB-failure file cleanup, wrong-rider 403, cross-tenant 404, token/dispute mismatch, resolved-dispute rejection, raw bytes never in storage Mongo/audit/response;
- admin list/detail filters, tenant isolation, pagination, SLA breach sweep (only overdue unresolved rows escalate once), timeline/audit/admin notification idempotency;
- resolution: under_review updates + notifications, refund quote/validation errors, explicit reserve, job `disputed -> refunded`, rejected `disputed -> closed`, replay/evidence-after-resolution blocked, cross-tenant denial; penalize rider calls ledger penalty service with mapped fields/evidence/cooldown, links `penaltyId`, aborts cleanly on no rider or penalty failure; penalty service notifications created/appealed/resolved asserted in finance spec;
- contract: manifest routes/auth/idempotency/status/DTOs, `deliverydisputes` schema/index parity, maintenance job presence, notification matrix events/routes, controller metadata + guards/permissions/idempotency enforcement/delegation.

## 7. Follow-ups / open items
- D8 refund/reserve/liability policy remains open (provisional reserve percentage + quote only; no live refunds or reserve ledger transfer). D7 COD remittance owner, D9 final fee numbers remains open as before.
- Penalty escalation defaults (flat penalty amount/cooldown escalation windows) remain configurable provisional D9 values; dispute resolution accepts explicit penalty amount/cooldown.
- Existing customer evidence download/deletion and appeal SLA escalation can reuse the signed private media + notification/audit patterns in later tracks if required.

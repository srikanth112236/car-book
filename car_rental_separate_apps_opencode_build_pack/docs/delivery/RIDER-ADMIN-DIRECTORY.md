# Admin Rider Directory, Plans & Payout Management (Chunk 7.2)

Date: 20 Dec 2026
Status: **Track 7 / Chunk 7.2 complete - tenant-scoped rider directory with masked PII, KYC review/suspension controls with audit, rider plan management UI and payout batch/reconciliation/CSV UI**

Sources of truth:
- Backend rules projections: `car-rental-backend/src/delivery/riders/rider-admin.rules.ts`
- Backend service: `car-rental-backend/src/delivery/riders/rider-admin.service.ts`
- Backend controller: `car-rental-backend/src/delivery/riders/rider-admin.controller.ts`
- Module wiring: `car-rental-backend/src/delivery/riders/delivery-riders.module.ts` (adds `RiderDevice` + `RiderPenalty` models)
- Schema additive fields: `src/delivery/riders/schemas/rider.schema.ts` (`kycReviewNote`, `kycReviewedAt`, `kycReviewedBy`; no index changes)
- Contracts: `src/delivery/contracts/response.dto.ts` (`AdminRiderSummaryDto`, `AdminRiderDetailDto` expanded), `dto-registry.ts` array overrides
- Existing reused APIs: `RiderPlanAdminController`/`RiderPlanAdminService` (Chunk 5.5), `RiderPayoutAdminController`/`RiderPayoutService` (Chunk 5.9), `RiderPenaltyAdminController`, `RiderSubscriptionAdminController`
- Frontend API + helpers: `car-rental-frontend/src/features/delivery-admin/api/delivery-riders-admin.api.ts`
- Frontend pages: `RiderDirectoryPage.tsx`, `RiderPlansAdminPage.tsx`, `RiderPayoutsAdminPage.tsx` under `src/features/delivery-admin/pages/`
- Frontend wiring: `src/app/router.tsx` (`/admin/riders`, `/admin/rider-plans`, `/admin/rider-payouts`), `src/app/nav.ts` (Bookings children), `src/app/route-permissions.ts` (`riderDirectory`, `riderPlans`, `riderPayouts` = `settings.manage`)
- Tests: `car-rental-backend/src/delivery/riders/rider-admin.spec.ts`, `car-rental-frontend/src/features/delivery-admin/api/delivery-riders-admin.api.test.ts`, `car-rental-frontend/e2e/ui-delivery-admin-riders-plans-payouts.spec.ts`

---

## 1. New backend admin rider routes (manifest implemented)

All under `/api/v1/admin/riders`, staff bearer JWT, `@RequirePermissions('settings.manage')`, contract headers interceptor, tenant-scoped by `companyId`.

| Route | Idempotency | Behavior |
|---|---|---|
| `GET /admin/riders` | none | Tenant-scoped rider directory. Filters: `status` (rider status), `zoneId` (rider zone membership), `q` (riderId/fullName/phone/email regex), `from`/`to` createdAt, `page`/`limit` (max 100). Returns `AdminRiderSummaryDto[]` with masked phone, onboarding/KYC/subscription status, availability status (joined from tenant `rideravailability`), suspended flag, rating, completed jobs, zones, createdAt. Sorted newest first. |
| `GET /admin/riders/:id` | none | Tenant-scoped `AdminRiderDetailDto`: profile/status/KYC review fields/suspension fields, performance snapshot (`rating`, `ratingCount`, acceptance/completion %, completed/cancelled jobs, recent cancellations, active warnings, priority weight, zone job counts), finance snapshot (ledger balance, lifetime earnings/penalties, total paid out, last payout, masked payout destination), availability snapshot, documents (with computed expiry state/days), vehicles, subscription history, devices, penalties. Cross-tenant/missing -> 404 `RIDER_NOT_FOUND`. |
| `POST /admin/riders/:id/verify` | **required** (`Idempotency-Key`, `DeliveryIdempotencyInterceptor`) | `VerifyRiderDto { decision: approve|reject|request_more_info, note 3-1000 }`. HTTP 200 updated `AdminRiderDetailDto`. See KYC review flow below. |
| `POST /admin/riders/:id/suspend` | **required** (`Idempotency-Key`, `DeliveryIdempotencyInterceptor`) | `SuspendRiderDto { suspended: boolean, reason 3-500, until? ISO future }`. HTTP 200 updated `AdminRiderDetailDto`. See suspension flow below. |

Existing manifest routes remain owned by their existing controllers: `GET /admin/riders/{id}/subscriptions` (`RiderSubscriptionAdminController`), `GET/POST /admin/riders/{id}/penalties`, `POST /admin/riders/{id}/penalties/{penaltyId}/resolve`, `POST /admin/riders/{id}/incentives` (`RiderPenaltyAdminController`), `GET/POST/PATCH /admin/rider-plans` (`RiderPlanAdminController`), `GET/POST /admin/rider-payouts`, `GET /admin/rider-payouts/reconciliation`, `GET /admin/rider-payouts/{id}/csv` (`RiderPayoutAdminController`).

## 2. KYC review flow

- Validation errors -> 400 `RIDER_KYC_REVIEW_INVALID` with `errors[]`.
- Missing/cross-tenant rider -> 404 `RIDER_NOT_FOUND`.
- State transition (`buildKycReviewUpdate`):
  - `approve`: `kycStatus='approved'`, `kycVerifiedAt=now`, `kycReviewNote=note`, `kycReviewedAt=now`, `kycReviewedBy=actorId`, clear `kycRejectionReason`; if rider status was `pending_kyc`, set `status='active'`; onboarding becomes `active` unless rider is `suspended`/`blocked` (locked statuses are preserved). Pending rider documents (`status:'pending'`) are marked `approved`, `verifiedAt=now`, `manualReview=false`, rejection cleared.
  - `reject`: `kycStatus='rejected'`, `kycRejectionReason=note`, clear `kycVerifiedAt`; active rider -> `pending_kyc`; onboarding `pending_kyc` unless suspended/blocked/inactive. Pending documents marked `rejected` with `rejectionReason=note`.
  - `request_more_info`: `kycStatus='pending'`, clear `kycRejectionReason`/`kycVerifiedAt`; active rider -> `pending_kyc`; onboarding `pending_kyc` unless suspended/blocked/inactive; documents untouched.
- Audit: `delivery.rider.kyc_reviewed`, entity `rider`, entityId riderId, before `{status, onboardingStatus, kycStatus}`, after `{decision, note, status, onboardingStatus, kycStatus, documentsUpdated}`. No raw phone/document numbers in audit.
- Returns refreshed detail after updates.

## 3. Suspension / reinstatement flow

- Validation errors -> 400 `RIDER_SUSPEND_INVALID`; `until` must be valid ISO and strictly future when `suspended=true`.
- Suspend: `suspended=true`, `status='suspended'`, `onboardingStatus='suspended'`, `suspendedAt` (existing or now), `suspensionReason=reason`, optional `suspendedUntil=until` (unset when omitted).
- Reinstate: `suspended=false`; status becomes `blocked` if previously blocked, else `active` when `kycStatus='approved'`, else `pending_kyc`; onboarding `active` only when status active, else `pending_kyc`; clears `suspendedAt`, `suspendedUntil`, `suspensionReason`.
- Audit: `delivery.rider.suspended` or `delivery.rider.reinstated`, entity `rider`, before/after status/suspension fields with ISO timestamps and reason (no raw PII).
- Existing dispatch eligibility gate (`RIDER_SUSPENDED`) continues to block offers; suspension does not mutate active assignments/documents.

## 4. Masked PII & secret allow-listing

`AdminRiderSummaryDto`/`AdminRiderDetailDto` are explicit allow-list projections:
- Rider phone is emitted only as `phoneMasked` (`maskRiderPhone`); raw `phone` and emergency contact (name/phone) are never emitted.
- Document numbers are emitted only as stored `numberMasked`; raw document numbers never stored/returned. Computed `expiryState`/`daysUntilExpiry`/effective status use existing profile rules.
- Device rows omit `refreshTokenHash` and `pushSubscription`; only device metadata, platform/status, push status/version and timestamps are returned.
- Payout destination is only the stored `payoutDestinationMasked`; subscription rows contain plan/period/payment-status metadata only.
- No lease tokens or auth OTP hashes are included. Backend tests assert serialized detail/list/audit output excludes raw phone, emergency contact, refresh token hash, push subscription endpoint.

## 5. Frontend admin screens

- **`/admin/riders` — Rider directory (`RiderDirectoryPage`)**
  - Filters: status (custom `Select`, no native select), zone ID, search; apply/reset; refresh.
  - Masked rider cards with status/KYC/availability/suspended badges, masked phone, rating/jobs/plan summary.
  - Detail drawer loads `GET /admin/riders/:id` and displays performance, finance, availability, documents (expiry badges), vehicles, subscription history, penalties, devices.
  - KYC review form: decision group (`Approve KYC` / `Reject KYC` / `Request more info`), note validation, `Idempotency-Key`, success/error states, refreshed detail and list.
  - Suspension form: `Suspend rider` / `Reinstate rider` action group, reason, optional ISO `until` when suspending, `Idempotency-Key`, success/error states, refreshed detail/list.
- **`/admin/rider-plans` — Rider plan management (`RiderPlansAdminPage`)**
  - Plan cards with code/name/duration/price+GST total/quota/commission/priority/vehicle classes/zones/grace/active window.
  - Create/edit drawer forms with validation, vehicle-class toggle buttons, zone IDs, quota/commission/priority, active window, refund policy, auto-renew/active checkboxes; POST requires `Idempotency-Key`, PATCH updates existing plan.
- **`/admin/rider-payouts` — Payout batches & reconciliation (`RiderPayoutsAdminPage`)**
  - Batch list with amounts/rider counts/method/provider reference/dev-mode disclosure/items; CSV export button downloads returned CSV and triggers `GET /admin/rider-payouts/:id/csv`.
  - Ledger reconciliation cards from `GET /admin/rider-payouts/reconciliation` showing balanced/mismatch counts and mismatch details.
  - Create batch drawer: rider ID list parsing (dedupe), ISO period validation (`from < to`), method bank/UPI custom select, notes, `Idempotency-Key`, success reloads batches + reconciliation.
- Nav entries under **Bookings** for Rider directory / Rider plans / Rider payouts; all routes guarded by `settings.manage` (`ROUTE_PERMISSIONS.riderDirectory|riderPlans|riderPayouts`). Avoids native `<select>`/date inputs.

## 6. Schema / contract / env changes

- Additive fields on `riders`: `kycReviewNote`, `kycReviewedAt`, `kycReviewedBy` (no index/collection changes).
- Manifest unchanged **37 collections / 106 indexes / 143 ops**; migration plan/rollback OK.
- `AdminRiderSummaryDto` expanded with `onboardingStatus`, `availabilityStatus`, `suspended`, `completedJobs`, `zoneIds`, `createdAt`; `AdminRiderDetailDto` expanded with KYC review/suspension fields, docs/vehicles/subscriptions/devices/penalties arrays plus `performance`, `finance`, `availability` objects.
- OpenAPI unchanged route/schema count **118 routes / 103 paths / 138 schemas** (lint 84 required routes OK); frontend `delivery-api-types.ts` regenerated.
- No new env vars.

## 7. Verification

| Check | Result |
|---|---|
| `npx jest --runInBand src/delivery/riders/rider-admin.spec.ts src/delivery/riders/rider-profile.spec.ts src/delivery/contracts/delivery-contracts.spec.ts src/delivery/schemas/delivery-index-manifest.spec.ts` | **4 suites / 36 tests passed** (`rider-admin.spec.ts`: 8 tests) |
| Full `npx jest --runInBand delivery` | **46 suites / 471 tests passed** |
| `npm run build` / `npx tsc --noEmit` (backend, frontend) | exit 0 |
| `npm run openapi:delivery:check` | exit 0 — 118 routes / 103 paths / 138 schemas, lint 84 required routes OK, frontend types regenerated |
| `node scripts/delivery-migrations.js plan` / `rollback-check` | 37 collections / 106 indexes / 143 ops, rollback OK |
| Frontend `npx vitest run` | **48 files / 223 tests passed** |
| Playwright `e2e/ui-delivery-admin-riders-plans-payouts.spec.ts` | **2 passed** (desktop + mobile mocked admin flow) |
| `quality-gate.mjs static` | **3/3 gates green** |

Coverage highlights:
- Backend rules tests validate KYC/suspend parsers, transition builders, and PII/secret exclusion in detail projection.
- Backend service tests cover list filtering/pagination/tenant isolation/masked phone, rich detail (docs/vehicles/subscriptions/devices/penalties/performance/finance/availability), cross-tenant 404, approve/reject/request-more-info KYC decisions with pending-document updates + audit, suspend/reinstate with until/future validation + audit, and no raw PII/secrets in responses/audits.
- Backend controller contract test asserts `settings.manage` permission metadata, Idempotency-Key enforcement on verify/suspend, delegation, HTTP 200, route metadata and manifest route coverage for the four new routes.
- Frontend unit tests cover admin API paths/query strings, Idempotency-Key headers on mutations, KYC/suspend/plan/payout validation, plan code normalization, rider-id parsing and route permission/nav wiring.
- Playwright admin E2E covers masked directory/detail, KYC validation + approve, suspend + reinstate with distinct idempotency keys, plan edit + create, payout list/reconciliation/CSV export/create on desktop and mobile.

## 8. Follow-ups

- Chunk 7.3 adds the cross-endpoint RBAC/tenant-isolation/IDOR suite over public/rider/admin/seller APIs (this chunk already enforces tenant scoping, 404 cross-tenant behavior and `settings.manage` metadata tests on rider admin routes).
- Penalty create/resolve/incentive actions and rider subscription history are visible/available via existing APIs but not all wired as buttons in the 7.2 rider drawer; add interactions if support workflows require them beyond viewing.
- Production payout defaults/invalid config remain fail-closed (`PAYOUT_PROVIDER_UNAVAILABLE`, dev no-op references only outside production); Chunk 8.1 adds explicit `DELIVERY_PAYOUT_PROVIDER=http` live HTTP adapter + encrypted rider destination onboarding, while live provider account/keys and payout evidence remain external Track 8.1 blockers; rider plans/payout admin UI surfaces the dev/live disclosure returned by the API.
- Chunk 8.2 extends admin rider detail document entries with `manualReviewDueAt`, `manualReviewSlaBreached`, `recheckAt`, `lastRecheckAt`, `lastRecheckError`, and admin KYC approval/rejection clears SLA metadata + sets `recheckAt` on approval. Live KYC provider verification + manual fallback SLA sign-off remain external Track 8.2 blockers (`docs/delivery/KYC-KYB-PROVIDER.md`).

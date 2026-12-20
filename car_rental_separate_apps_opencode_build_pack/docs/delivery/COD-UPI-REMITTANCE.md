# COD + UPI QR Fallback + Remittance Reconciliation (Chunk 6.5)

Status: Chunk 6.5 implemented and verified (19 Dec 2026).

Scope: flag-gated Cash on Delivery (`DELIVERY_COD_ENABLED`, default false per D7), COD collection ledger with drop-OTP confirmation and duplicate blocking, UPI QR fallback adapter (dev deterministic outside production only; optional live HTTP adapter in production via explicit `http` provider config, otherwise fail-closed), public tracked-UPI confirmation, admin remittance batches with ledger reconciliation, and variance report. Remittance owner sign-off remains an open external item before enabling in production.

## 1. Components

- `src/delivery/cod/cod.rules.ts`: COD flag resolution, QR TTL clamp, money/amount normalization, collection variance computation, remittance period validation, pure reconciliation/variance report builder (`buildCodVarianceReport`), COD disclosure constant.
- `src/delivery/cod/upi-qr.adapter.ts`: `UpiQrAdapter` interface, `DevUpiQrAdapter` (deterministic `devqr_<hash>` + `upi://pay?...`, local verify, explicit no-real-payment disclosure), `UnavailableUpiQrAdapter` (production/unsupported fails closed with 503 `UPI_QR_UNAVAILABLE`), `resolveUpiQrAdapter`.
- `src/delivery/cod/schemas/cod-collection.schema.ts`: `CodCollection` mapped to existing manifest collection `codcollections` (pending -> collected -> remitted; amountDue/amountCollected/variance/mismatch, method cash|upi_qr, upiRef/qr fields, OTP confirmation, remittance link, risk flags).
- `src/delivery/cod/schemas/cod-remittance.schema.ts`: `CodRemittance` mapped to new manifest collection `codremittances` (remittance batch with expectedAmount/variance/status, period, collectionIds/jobIds, method, remittanceRef, recordedBy/source).
- `src/delivery/cod/delivery-cod.service.ts`: `DeliveryCodService` (`createPendingCollection`, `confirmCollection`, `createUpiQr`, `confirmPublicUpi`, `assertCollectedForDelivery`, `listCollections`, `listRemittances`, `createRemittance`, `getVarianceReport`).
- `src/delivery/cod/delivery-cod.controller.ts`: `RiderCodController`, `DeliveryCodPublicController`, `DeliveryCodAdminController`.
- `src/delivery/cod/delivery-cod.module.ts`: models `CodCollection`, `CodRemittance`, `DeliveryJob`; controllers; exported `DeliveryCodService`. Imported by `AppModule`, `DeliveryBookingModule`, `DeliveryRiderFlowModule`.
- Booking integration (`delivery-booking.service.ts`): `paymentMode: 'cod'` accepted only when flag enabled and COD service present; COD booking skips prepaid payment intent/ledger and creates a pending COD collection via `createPendingCollection` in the booking transaction; `payment` snapshot `{ mode:'cod', status:'cod_pending', provider:'cod', amount, amountPaise, currency:'INR', disclosure: DELIVERY_COD_DISCLOSURE }`; prepaid path unchanged.
- Rider flow integration (`rider-job-flow.service.ts`): `deliverVerify` for COD jobs requires `assertCollectedForDelivery` before drop OTP verification/completion (`409 COD_COLLECTION_REQUIRED` while pending/missing); job detail exposes `codCollectionStatus`; offers/detail surface `paymentMode: 'cod'` when job payment mode is COD.
- Job schema additive fields: `codOtpConfirmedAt`, `codCollectionStatus`, `codCollectionId`.

## 2. Routes

All routes are gated by `DELIVERY_COD_ENABLED=true`; when false every COD/UPI/remittance endpoint returns `403 COD_DISABLED`.

| Method | Path | Auth/Permission | Contract |
|---|---|---|---|
| POST | `/api/v1/rider/jobs/{id}/cod/confirm` | riderBearer (assigned rider), `Idempotency-Key` required | Request `CodCollectDto { method: 'cash'\|'upi_qr', amount, otp, upiRef?, qrId? }` -> 200 `CodCollectionDto` |
| POST | `/api/v1/rider/jobs/{id}/cod/upi-qr` | riderBearer (assigned rider), `Idempotency-Key` required | 200 `CodUpiQrDto` (`qrId`, `upiUri`, `qrPayload`, `amountDue`, `amountPaise`, `expiresAt`, `provider`, `devMode`, `live`, `disclosure`) |
| POST | `/api/v1/public/marketplace/delivery/bookings/{id}/cod/upi-confirm?token=<trackingToken>` | public, `Idempotency-Key` required | Request `CodUpiConfirmDto { upiRef, amount, collectedAt? }` -> 200 `DeliveryActionAckDto` |
| GET | `/api/v1/admin/delivery/cod/collections` | staff bearer, `settings.manage` | query `AdminListQueryDto` (status/q/branch/page/limit) -> 200 `CodCollectionDto[]` |
| GET | `/api/v1/admin/delivery/cod/variance` | staff bearer, `settings.manage` | 200 `CodVarianceReportDto` (totals/riders/collections/remittances) |
| GET | `/api/v1/admin/delivery/cod/remittance` | staff bearer, `settings.manage` | query `AdminListQueryDto` (status/q/from/to/page/limit) -> 200 `CodRemittanceDto[]` |
| POST | `/api/v1/admin/delivery/cod/remittance` | staff bearer, `settings.manage`, `Idempotency-Key` required | Request `CodRemittanceCreateDto { riderId, periodFrom, periodTo, amount, remittanceRef, method? 'cash'\|'upi'\|'bank' }` -> 201 `CodRemittanceDto` |

## 3. Collection + OTP + UPI fallback behavior

- `createPendingCollection`: deterministic `collectionId = codcol_<sha256(companyId:jobId)[0:24]>`, `amountDue` = quote total, `status='pending'`, idempotent per job (unique `jobId`); created atomically inside booking transaction for COD.
- Rider `confirmCollection`:
  - Feature flag check (`COD_DISABLED`), job exists in rider company (`JOB_NOT_FOUND`), `payment.mode='cod'` (`NOT_COD_JOB`), assigned rider (`COD_ACCESS_DENIED`), job status `picked_up|in_transit|arrived_drop` (`409 INVALID_JOB_STATUS`), pending collection (`404 COD_COLLECTION_NOT_FOUND` / `409 COD_ALREADY_COLLECTED`).
  - Validation: `method` must be `cash|upi_qr` (`COD_METHOD_INVALID`), `amount` 1..1,000,000 (`COD_AMOUNT_INVALID`).
  - OTP confirmation uses the job's drop handover OTP hash/expiry/attempt counter **without consuming it** (deliver-verify still consumes it at completion):
    - consumed -> `409 COD_OTP_ALREADY_USED`; no hash -> `409 COD_OTP_NOT_ISSUED`; expired -> `400 COD_OTP_EXPIRED`; attempts >= max (`DELIVERY_JOB_OTP_MAX_ATTEMPTS`) -> `429 COD_OTP_ATTEMPTS_EXCEEDED`; wrong OTP increments `dropOtpAttempts`, audits `delivery.cod.otp_failed` (no OTP), returns `401 COD_OTP_INVALID` with `remainingAttempts` or `429` on final attempt; raw OTP never stored/audited/returned.
  - `method=upi_qr`: requires valid `upiRef` (`COD_UPI_REF_INVALID`), verifies through `UpiQrAdapter.verifyPayment` (`503 UPI_QR_UNAVAILABLE` production / `400 COD_UPI_UNVERIFIED` / `COD_UPI_AMOUNT_MISMATCH`), stores provider/devMode/live/disclosure/upiRef/qrId.
  - Atomic `findOneAndUpdate({companyId, jobId, status:'pending'})` -> `collected`; duplicate/concurrent collection returns `409 COD_ALREADY_COLLECTED`.
  - Variance: `variance = amountCollected - amountDue`; `mismatch = |variance| >= 0.005`; mismatches are recorded (never silently accepted) with `riskFlags: ['cod_mismatch']` and `$addToSet` on job; audit `delivery.cod.collected` includes method/amounts/variance/mismatch/OTP verified but no raw OTP.
  - Job payment snapshot updates `payment.status='cod_collected'`, `payment.collectedAt/collectedMethod/amountCollected/collectionId/variance/mismatch`, `codCollectionStatus='collected'`, `codCollectionId`, `codOtpConfirmedAt`.
- Rider `createUpiQr`: requires COD job/assigned rider/pending collection; calls adapter `createQr` with amount due, `COD-<jobNumber>` reference, deterministic idempotency key, TTL `DELIVERY_COD_QR_TTL_SEC`; stores `qrId`, `upiUri`, `qrProvider`, `qrCreatedAt`, `qrExpiresAt`, `devMode`, `live`, `disclosure` on collection; audit `delivery.cod.upi_qr_created`. Production/unsupported adapter fails closed `503 UPI_QR_UNAVAILABLE` with no mutation.
- Public `confirmPublicUpi`:
  - Requires tracking token query (`400 TRACKING_TOKEN_REQUIRED`), verifies HMAC/expiry (`TRACKING_TOKEN_INVALID`), requires payload `jobId` matches path booking id, checks stored job tracking token hash/revocation/expiry (`TRACKING_TOKEN_REVOKED`), COD job (`NOT_COD_JOB`), pending collection.
  - Requires valid `upiRef` (`COD_UPI_REF_INVALID`) and `amount` equal to `amountDue` (`400 COD_AMOUNT_MISMATCH`); verifies via adapter (`COD_UPI_UNVERIFIED` / `503 UPI_QR_UNAVAILABLE`); atomically updates collection `status='collected'`, `method='upi_qr'`, `amountCollected=amountDue`, `variance=0`, `mismatch=false`, verified provider metadata, `collectedBy='public_upi'`, `otpVerified=false` (delivery handover OTP still enforced at deliver-verify); updates job payment snapshot/`codCollectionStatus='collected'`; audit `delivery.cod.upi_confirmed`; returns `{ ok:true, id:collectionId, status:'collected', message }`.
- `assertCollectedForDelivery`: used by `RiderJobFlowService.deliverVerify` for COD jobs; missing or `pending` collection -> `409 COD_COLLECTION_REQUIRED` before drop OTP consumption/completion.
- UPI QR adapter: dev deterministic `devqr_<sha256(idempotencyKey)[0:16]>`, `upi://pay?pa=wheelhouse.dev@upi&pn=WheelHouse&am=<amount>&cu=INR&tr=<reference|qrId>`, verify accepts valid upiRef; production always `UnavailableUpiQrAdapter` (`503 UPI_QR_UNAVAILABLE`, reason `DEV_ADAPTER_DISABLED_IN_PRODUCTION`/`LIVE_ADAPTER_NOT_IMPLEMENTED`) until Track 8.1.
- **Chunk 8.1 update:** `DELIVERY_UPI_QR_PROVIDER=http` (alias `provider`) now wires `HttpUpiQrAdapter` (`POST /upi/qr` + `/upi/verify`, Bearer auth + `x-idempotency-key`, strict QR/amount/currency/ref validation, per-call timeout; production requires HTTPS base URL + non-placeholder API key via `DELIVERY_UPI_QR_BASE_URL`/`DELIVERY_UPI_QR_API_KEY`/`DELIVERY_UPI_QR_TIMEOUT_MS`). Invalid/missing config, `dev` in production or provider errors/timeouts fail closed with 503 `UPI_QR_UNAVAILABLE` and no COD mutation. Dev fixture remains non-production only; production default still fails closed. Live provider account + remittance owner/evidence remain external blockers (see `PAYMENTS-ESCROW-PAYOUTS-COD.md`).

## 4. Remittance reconciliation + variance report

- `createRemittance` (admin, tenant-scoped by `user.companyId`):
  - Validates riderId 2-80, period `periodFrom <= periodTo` (`COD_REMITTANCE_PERIOD_INVALID`), amount 1..1,000,000 (`COD_AMOUNT_INVALID`), `remittanceRef` 3-120 (`COD_REMITTANCE_REF_INVALID`), method `cash|upi|bank` default `bank` (`COD_REMITTANCE_METHOD_INVALID`).
  - Duplicate `(companyId, remittanceRef)` -> `409 COD_REMITTANCE_DUPLICATE`; unique index `ux_codremittances_company_ref` also enforces race safety.
  - Selects collected ledger rows for `(companyId, riderId, status='collected', collectedAt in [periodFrom, periodTo])`; none -> `400 COD_NO_COLLECTIONS`.
  - `expectedAmount = sum(amountCollected)` (rounded 2), `variance = amount - expectedAmount`, `status = |variance| < 0.005 ? 'matched' : 'variance'`, `collectionCount`, `collectionIds`, `jobIds`, `remittanceId = codrem_<base36time>_<rand>`.
  - Creates remittance row, atomically marks those collections `status='remitted'`, `remittedAt`, `remittanceId`, `remittanceRef`; if concurrent change leaves modified count short, deletes the remittance row and returns `409 COD_REMITTANCE_CONFLICT`. Audit `delivery.cod.remittance.recorded`.
  - Response `CodRemittanceDto`: `remittanceId`, `riderId`, `amount`, `remittanceRef`, `remittedAt`, `recordedAt`, `expectedAmount`, `variance`, `collectionCount`, `status`, `method`, `periodFrom`, `periodTo`, `currency`, `collectionIds`.
- `getVarianceReport`: loads tenant collection ledger and remittance batches; builds pure `buildCodVarianceReport`:
  - `totals`: `collectionsCount`, `pendingCount`, `collectedCount`, `remittedCount`, `mismatchCount`, `amountDue`, `amountCollected`, `collectionVariance`, `remittancesCount`, `remittedAmount`, `remittanceExpectedAmount`, `remittanceVariance`, `unremittedAmount`.
  - `riders[]`: per-rider collection/remittance totals; `collections` ledger DTOs; `remittances` DTOs; `generatedAt`, `companyId`, `currency`.
  - Reconciliation identity: sum of report collections' `amountCollected` = `totals.amountCollected`; sum of remittances' `amount` = `totals.remittedAmount`; `sum(amount) - sum(expectedAmount) = totals.remittanceVariance`; unremitted collected sum = `totals.unremittedAmount`.

## 5. Env

Added to `.env.example` / `ENV-CHECKLIST.md`:
- `DELIVERY_UPI_QR_PROVIDER` (default `dev`; dev fixture outside production only; `http`/`provider` + `DELIVERY_UPI_QR_BASE_URL`/`DELIVERY_UPI_QR_API_KEY`/`DELIVERY_UPI_QR_TIMEOUT_MS` wires live HTTP adapter as of Chunk 8.1; production defaults/invalid config still fail closed `UPI_QR_UNAVAILABLE`)
- `DELIVERY_COD_QR_TTL_SEC` (default `900`, clamp 60-3600)
- Existing `DELIVERY_COD_ENABLED` remains default `false` (D7). COD routes/booking mode stay disabled unless explicitly `true`; remittance/reconciliation owner sign-off remains open for production enablement.

## 6. Contracts / schema

- Manifest: new collection `codremittances` (4 indexes: `ux_codremittances_remittance_id`, `ux_codremittances_company_ref`, `ix_codremittances_company_rider_recorded`, `ix_codremittances_company_status_recorded`) + new index `ix_codcollections_company_rider_status` -> **37 collections / 104 indexes / 141 ops**; rollback OK.
- OpenAPI: **107 routes / 94 paths / 129 schemas** (was 103/90/125; +4 routes, +4 paths, +4 schemas: `CodCollectDto`, `CodCollectionDto`, `CodUpiQrDto`, `CodVarianceReportDto`); existing `CodUpiConfirmDto`, `CodRemittanceCreateDto`, `CodRemittanceDto` now implemented/extended; lint 84 required routes OK; frontend `delivery-api-types.ts` regenerated.

## 7. Verification (Chunk 6.5)

- `npx jest --runInBand src/delivery/cod/delivery-cod.spec.ts`: **1 suite / 7 tests passed**:
  - rules: COD flag/QR TTL/amount/variance/period/pure report + dev/prod UPI adapter fail-closed; schema/index alignment + controller route/permission/idempotency metadata + manifest route assertions;
  - COD collection flow: pending collection idempotent create; cash confirm with drop OTP (not consumed, hash preserved), duplicate blocked, mismatch variance/risk flag/audit, wrong OTP attempts/429 lockout/no raw OTP leaks, expired/consumed/disabled/non-COD/wrong rider/status guards; UPI QR generation + UPI confirm, unavailable adapter fails closed with no mutation; public tracking-token UPI confirm/amount mismatch/token errors/revocation/duplicate block; delivery completion blocked while COD pending;
  - remittance flow: matched batch marks exactly collected rows remitted, duplicate ref blocked, variance batch status, list filters, variance report totals/riders equal ledger sums and remittance sums, no-collections/invalid period/method/disabled guards, concurrent update conflict rollback;
  - COD booking flag: enabled accepts COD, skips prepaid intent/ledger, creates pending collection and returns cod_pending payment snapshot; disabled rejects with prepaid guidance; enabled without service fails closed 503.
- Regression `npx jest --runInBand src/delivery/booking/delivery-booking.spec.ts src/delivery/rider-flow/rider-job-flow.spec.ts src/delivery/contracts/delivery-contracts.spec.ts src/delivery/schemas/delivery-index-manifest.spec.ts`: **4 suites / 44 tests passed**.
- Full delivery platform regression `npx jest --runInBand delivery`: **42 suites / 435 tests passed**.
- `npm run build`: exit 0; ESLint clean on new/modified files.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **37 collections / 104 indexes / 141 ops**, rollback OK.
- `npm run openapi:delivery:check`: exit 0 — 107 routes / 94 paths / 129 schemas.
- Frontend `npx tsc --noEmit`: exit 0; static quality gate: **3/3 green** (no frontend edits in this chunk).

## 8. Deferred / open items

- Remittance/reconciliation owner assignment (D7 open item) and finance/GST sign-off remain required before turning `DELIVERY_COD_ENABLED=true` in production; Chunk 8.1 adds `DELIVERY_COD_REMITTANCE_OWNER` and `verify:delivery-payments` blocker checks but does not supply an owner or approval.
- Live UPI QR provider / payment gateway webhook integration remains externally blocked on live provider account/keys/evidence and remittance owner sign-off; `HttpUpiQrAdapter` code is landed and production defaults/invalid config fail closed `UPI_QR_UNAVAILABLE` (no fake live COD/UPI claim).
- Rider/customer COD UI controls and admin remittance console screens are not added in this backend-focused chunk; APIs/DTOs are ready.
- Partial/multi-stop COD allocation stays out of Phase 1 single-drop scope; collection variance captures amount mismatch.

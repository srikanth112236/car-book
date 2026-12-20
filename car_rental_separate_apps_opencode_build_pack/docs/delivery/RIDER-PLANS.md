# Rider Plan Catalog + Invoices Schema (Chunk 5.5)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 10.3 / 11.2 / 11.3 + Track 5 Chunk 5.5
Status: **DONE**

## Delivered

- New `DeliverySubscriptionsModule` (`src/delivery/subscriptions/`) registered in `AppModule`.
- Models:
  - `RiderPlan` (`riderplans`, collection + indexes in manifest).
  - `RiderInvoice` (`riderinvoices`, collection + indexes in manifest; schema only — purchase/payment/invoice creation lifecycle lands in Chunk 5.6).
- Routes implemented from the existing manifest:
  - `GET /api/v1/admin/rider-plans` (staff bearer auth, `settings.manage`) -> `RiderPlanDto[]`; tenant-scoped.
  - `POST /api/v1/admin/rider-plans` (staff bearer auth, `settings.manage`, required `Idempotency-Key`, 201) -> `RiderPlanDto`.
  - `PATCH /api/v1/admin/rider-plans/:id` (staff bearer auth, `settings.manage`) -> `RiderPlanDto`.
  - `GET /api/v1/rider/subscription/plans` (riderBearer only, 120/min) -> `RiderPlanDto[]`; active tenant plans within their active window, sorted daily -> weekly -> monthly, then price, then code.
- Additive response fields on `RiderPlanDto`: `planId`, `companyId`, `taxAmount`, `totalPrice`, `active`, `createdAt`, `updatedAt` (existing schema, no new OpenAPI schema count).

## Plan model (`riderplans`)

- Identity: `planId` (`plan_<time>_<random>`), `companyId`, `code` (trimmed, uppercase, 2-40 chars `[A-Z0-9][A-Z0-9_-]*`), unique per company (`ux_riderplans_company_code`); duplicate create/rename -> `409 RIDER_PLAN_CODE_EXISTS`.
- Duration validation (D5 rolling windows): `durationType` must be `daily|weekly|monthly`; `durationHours` is always derived from `RIDER_PLAN_HOURS` (daily=24, weekly=168, monthly=720) — client cannot set an inconsistent duration. Invalid duration -> `400`.
- Pricing/GST: `price` finite INR rupees `0..1,000,000`; `gstPct` `0..100`; stored rounded to 2 decimals. `taxAmount = round2(price * gstPct / 100)`, `totalPrice = round2(price + taxAmount)` (`computeRiderPlanTotals`); invalid/negative/NaN price or GST -> `400`.
- Coverage: `vehicleClasses` normalized uppercase/deduped against `DELIVERY_VEHICLE_CLASSES`; omitted on create defaults to launch classes `['2W','3W']`; explicit empty/invalid -> `400`. `zoneIds` trimmed/deduped max 50 and each must exist in the same tenant's `servicezones` (`400 Unknown zoneId`); empty array means all zones.
- Fair-use/config: `jobQuotaFairUse` integer `0..1000` default `50` (0 means no jobs allowed and is allowed as an explicit config); `commissionRate` optional `0..100`; `priorityDispatchWeight` `0..10` default `5`; `autoRenewAllowed` default `false`; `gracePeriodHours` integer `0..720` default `0`; `refundPolicy` <=500 chars.
- Active window: optional `activeFrom`/`activeTo` ISO dates; invalid date or `activeFrom >= activeTo` -> `400`; `active` default `true` on create and preserved/updated on PATCH.
- PATCH merges omitted optional fields from the existing plan; explicit empty `refundPolicy` clears it. Tenant isolation: another company's plan id -> `404`; same code in another company allowed.

## Audit

- `delivery.riderPlan.create` and `delivery.riderPlan.update` (entity `delivery.riderPlan`, entityId `planId`), `before`/`after` summary with `{planId, code, name, durationType, durationHours, price, gstPct, taxAmount, totalPrice, vehicleClasses, zoneIds, jobQuotaFairUse, commissionRate, priorityDispatchWeight, autoRenewAllowed, gracePeriodHours, refundPolicy?, activeFrom?, activeTo?, active}`; actor = staff user; no PII.
- Admin controller enforces `settings.manage` permission, `Idempotency-Key` format on POST, and `DeliveryIdempotencyInterceptor` replay/caching.

## Invoice schema (`riderinvoices`)

- Fields: `invoiceId`, `companyId`, `riderId`, `invoiceNumber` (unique per company), optional `subscriptionId`, `planCode`, `planName?`, `durationType`, `durationHours?`, `currency` default `INR`, `baseAmount`, `gstPct`, `taxAmount`, `totalAmount` (all INR rupees rounded to paise), `status` (`issued|paid|failed|void|refunded`, default `issued`), `gateway?`, `paymentReference?`, `issuedAt` (default now), `paidAt?`, `periodStart?`, `periodEnd?`, `notes?`, `createdBy?`.
- Indexes: `ux_riderinvoices_invoice_id` (unique), `ux_riderinvoices_company_number` (unique tenant invoice number), `ix_riderinvoices_company_rider_issued` (`{companyId, riderId, issuedAt:-1}`).
- Retention: 7 years (finance/tax); no card data stored. Invoice numbering/generation is created with the purchase/webhook flow in Chunk 5.6.

## Manifest / contract / env

- Manifest extension: **33 collections / 87 indexes / 120 ops** (was 31/82/113 after Chunk 5.3); `delivery-migrations.js plan` -> 33 collections / 87 indexes / 120 ops; `rollback-check` OK for all 120 ops.
- New manifest entries:
  - `riderplans`: `ux_riderplans_company_code` (unique), `ix_riderplans_company_active`.
  - `riderinvoices`: `ux_riderinvoices_invoice_id` (unique), `ux_riderinvoices_company_number` (unique), `ix_riderinvoices_company_rider_issued`.
- OpenAPI route/schema counts unchanged: **88 routes / 76 paths / 115 schemas**; frontend delivery types regenerated; frontend `tsc --noEmit` exit 0.
- No new env vars.

## Verification

- New `npx jest --runInBand rider-plans`: **1 suite / 7 tests passed** (rules/GST/duration validation; manifest index parity + schema defaults/enum validation; create normalization/defaults/audit; invalid duration/price/GST/quota/code/zones/window/duplicates rejected; update re-derivation/audit/tenant isolation/duplicate guard; rider catalog active-window filtering + deterministic ordering; controller permissions/guards/idempotency metadata + required key).
- Full `npx jest --runInBand delivery`: **34 suites / 361 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 — **88 routes / 76 paths / 115 schemas**, lint 84 required routes OK.
- `delivery-migrations.js plan` / `rollback-check`: 33 collections / 87 indexes / 120 ops, rollback OK.
- Static quality gate: **3/3 green**.

## Honest limits / next chunks

- Purchase, payment adapter capture/webhook, invoice creation/numbering, rolling-window activation/renewal, grace/past_due/expired transitions, cancel-at-period-end and rider current-subscription/invoice list APIs are **Chunk 5.6**.
- Dispatch/subscription gate + fair-use usage counters remain **Chunk 5.7**.
- No admin UI screen for plan CRUD in this backend chunk; APIs/validation/audit are ready for the admin/rider screens.

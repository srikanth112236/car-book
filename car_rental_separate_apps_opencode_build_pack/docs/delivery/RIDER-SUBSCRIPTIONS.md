# Rider Subscription Purchase / Renewal / Grace / Expiry (Chunk 5.6)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 10.3 / 11.2 / 11.3, D4/D5 + Track 5 Chunk 5.6
Status: **DONE**

## Delivered

- `RiderSubscriptionService` + controllers in `DeliverySubscriptionsModule`:
  - `POST /api/v1/rider/subscription/plans/:code/purchase` (201, riderBearer, Idempotency-Key required) -> `RiderSubscriptionDto`.
  - `GET /api/v1/rider/subscription/current` (riderBearer) -> current subscription after lifecycle refresh (or `404 SUBSCRIPTION_NOT_FOUND`).
  - `POST /api/v1/rider/subscription/cancel` (200, riderBearer, Idempotency-Key required) -> `RiderSubscriptionDto`.
  - `GET /api/v1/rider/subscription/invoices` (riderBearer, `PageQueryDto`) -> `RiderInvoiceDto[]` newest-first, rider/tenant scoped.
  - `GET /api/v1/admin/riders/:id/subscriptions` (staff bearer, `settings.manage`) -> tenant-scoped subscription history.
  - `POST /webhook/delivery/payment` (signed, version-neutral, outside `/api/v1`) -> `WebhookAckDto`; implemented by `DeliveryPaymentWebhookController` with exact raw body (`req.rawBody`) and headers `X-Delivery-Signature` / `X-Delivery-Timestamp`. `main.ts` excludes `webhook/delivery/payment` from the global `api` prefix.
- `rider-subscription.rules.ts`: pure UTC rolling-hour lifecycle evaluator and helpers.
- `ridersubscriptions` additive fields: plan snapshot (`planId`, `planName`, `taxAmount`, `totalAmount`, `gracePeriodHours`, `autoRenewAllowed`, `refundPolicy`), payment (`invoiceId`, `paymentOrderId`, `provider`, `gateway`, `paymentReference`, `paymentStatus`, `disclosure`, `devMode`, `live`, `paymentPendingExpiresAt`), activation/renewal (`activatedAt`, `renewalCount`, `lastPaymentAt`, `lastPaymentEventId`, `processedWebhookEvents`), cancellation/failure (`cancelAtPeriodEnd`, `cancelledAt`, `cancelReason`, `failureReason`). New index `ix_ridersubscriptions_company_payment_order`.
- `riderinvoices` additive fields: `providerOrderId`, `kind` (`purchase|renewal`), `failureReason`, `paymentEventId`, `disclosure`, `devMode`, `live`.
- `RiderSubscriptionDto` additive response fields: plan snapshot, payment/order/disclosure, activation/renewal/cancel/failure fields, coverage/commission/priority/grace/refund snapshots.
- `RiderInvoiceDto` additive response fields: `subscriptionId`, `planCode`, `planName`, `currency`, `baseAmount`, `totalAmount`, `gateway`, `providerOrderId`, `paymentReference`, `periodStart`, `periodEnd`, `paidAt`, `failureReason`, `kind`, `devMode`, `live`, `disclosure`. Existing `amount` = grand total (`totalAmount`), `tax` = `taxAmount`.
- `WebhookAckDto` additive optional `duplicate`, `handled`, `subscriptionStatus`, `reason`.

## Purchase flow

1. Authenticate rider bearer; load rider/company (404 missing; 403 blocked/suspended).
2. Resolve plan by normalized code in tenant: 400 invalid code; 404 `RIDER_PLAN_NOT_FOUND`; 409 `RIDER_PLAN_UNAVAILABLE` if inactive/outside active window.
3. Coverage: if both plan and rider have zones/classes, require intersection (`400 PLAN_ZONE_NOT_COVERED` / `PLAN_CLASS_NOT_COVERED`).
4. `autoRenew: true` requires `plan.autoRenewAllowed` (`400 AUTO_RENEW_NOT_ALLOWED`).
5. Existing subscription guard: pending `scheduled` -> `409 SUBSCRIPTION_PAYMENT_PENDING`; life-evaluated active-like (`active|renewal_due|grace|cancelled_at_period_end`) -> `409 SUBSCRIPTION_ALREADY_ACTIVE`.
6. Amount = `price + GST` from plan snapshot (INR rupees, paise integer passed to adapter). Calls `providers.payment.createOrder({ amountPaise, currency:'INR', receipt, notes:{companyId,riderId,subscriptionId,planCode,kind}, idempotencyKey: `${companyId}:rider-plan:${Idempotency-Key}` })`. Provider outage fails closed (503) before persistence.
7. Persists `RiderSubscription` status `scheduled`, `paymentStatus:'pending'`, `startsAt=now` (provisional), `endsAt=now+durationHours`, `paymentPendingExpiresAt=now+TTL`, plan snapshot, `devMode/live/disclosure`, provider order id; creates invoice status `issued` (`kind:'purchase'`); syncs rider snapshot (`subscriptionStatus:'scheduled'`, plan/quota/priority/expiry); audits `delivery.riderSubscription.purchase`.
8. Activation happens **only** via a verified payment webhook; dev adapter carries explicit no-charge disclosure (never silent fake payment).

## Signed payment webhook (`POST /webhook/delivery/payment`)

- Verification: `providers.payment.verifyWebhook({ rawBody, signature, timestamp })` using HMAC `X-Delivery-Signature` + `X-Delivery-Timestamp` (provider implementation). Invalid signature -> `401 WEBHOOK_SIGNATURE_INVALID`; unconfigured provider -> `503 PROVIDER_NOT_CONFIGURED`; invalid/missing JSON or identifiers -> `400`; no state changes on rejection.
- Payload contract (JSON): `{ id|eventId, type, subscriptionId?, providerOrderId?, companyId?, paymentReference?, reason? }` (also accepts `notes.companyId`, `notes.subscriptionId`, `notes.providerOrderId`). Tenant scoping uses `companyId` when present; lookup by `subscriptionId` then `providerOrderId`. Unknown subscription -> `{received:true, handled:false, reason:'SUBSCRIPTION_NOT_FOUND'}`; unhandled event type -> `{received:true, handled:false, reason:'UNHANDLED_EVENT_TYPE'}`.
- Event types: success = `payment.captured`, `payment.paid`, `payment.success`, `subscription.paid`, `subscription.activated`, `subscription.renewed`, `renewal.paid` (or type containing `captured`); failure = `payment.failed`, `payment.failure`, `subscription.payment_failed`, `subscription.failed`, `renewal.failed`, `renewal.payment_failed` (or containing `fail`).
- **Idempotency**: processed event ids stored in `RiderSubscription.processedWebhookEvents`; conditional atomic update filter `{ companyId, subscriptionId, processedWebhookEvents: { $ne: eventId } }` + `$addToSet`. Duplicate event -> `{received:true, duplicate:true, handled:true, subscriptionStatus}` with no mutation/audit/invoice. A different event for an already-paid `paymentOrderId` also returns duplicate (no double activation/extension).
- **Activation** (`scheduled` + success): ensures no other active subscription, sets `status:'active'`, `startsAt=now` (activation instant), `endsAt=now+durationHours`, `graceEndsAt=endsAt+graceHours`, `activatedAt`, `paymentStatus:'paid'`, `lastPaymentAt`, `renewalCount` unchanged, `jobsUsed=0`, marks invoice `paid` with `paidAt/periodStart/periodEnd/paymentReference/paymentEventId`, syncs rider snapshot, audits `delivery.riderSubscription.activated`.
- **Renewal** (non-scheduled + success): if active/renewal_due/cancelled_at_period_end and current `endsAt > now`, extends from current `endsAt` (early renewal); otherwise starts at payment time `now` (late/reactivation). Sets new `startsAt/endsAt/graceEndsAt`, `status:'active'`, increments `renewalCount`, resets `jobsUsed=0`, clears failure/cancel fields, updates `invoiceId`; creates a new paid invoice `kind:'renewal'` with new period; syncs snapshot; audits `delivery.riderSubscription.renewed`. Guard: an expired/past_due renewal will not activate if another active subscription exists (`handled:false, reason:'ACTIVE_SUBSCRIPTION_EXISTS'`).
- **Initial failure** (`scheduled`): sets `status:'expired'`, `paymentStatus:'failed'`, `failureReason`, marks purchase invoice `failed`; syncs snapshot; audits `delivery.riderSubscription.payment_failed`. Rider may purchase again.
- **Renewal failure**:
  - during active/renewal_due: keeps current status, records `paymentStatus:'failed'`/`failureReason`, creates failed renewal invoice; current paid period remains until `endsAt`.
  - during grace (after `endsAt`): moves to `past_due` (ineligible; graceEndsAt preserved), records failure and creates failed renewal invoice.
  - duplicate failure event is a no-op (single failed invoice/audit).

## Lifecycle / time travel (D5 rolling UTC hours; IST display only)

- `durationHours` from plan snapshot: daily=24, weekly=168, monthly=720 (exact UTC hours; no DST/calendar ambiguity). IST is used only for invoice number date stamp (`RPI-YYYYMMDD-...` based on IST date).
- `evaluateSubscriptionLifecycle(sub, now, env)`:
  - `scheduled`: expires at `paymentPendingExpiresAt` (`PAYMENT_PENDING_EXPIRED`); unpaid `issued` invoice -> `void` on refresh.
  - `active`/`renewal_due`: before `endsAt`, autoRenew plans enter `renewal_due` within `DELIVERY_SUBSCRIPTION_RENEWAL_LEAD_HOURS` (default 1, clamp 1-24); autoRenew false remains `active`. At `endsAt`: `cancelled_at_period_end` -> `expired`; autoRenew with `gracePeriodHours > 0` -> `grace` until `graceEndsAt`; autoRenew with no grace or non-auto-renew -> `expired` (`PERIOD_ENDED`).
  - `grace`/`past_due`: remain until `graceEndsAt`, then -> `expired` (`GRACE_ENDED`).
  - `expired`/`admin_suspended`: unchanged.
- `GET /current`, cancel, purchase checks, admin history and webhook evaluation persist time-based transitions (`delivery.riderSubscription.status_changed` audit) and sync rider snapshot so the dispatch eligibility gate (Chunk 3.2) sees `active|renewal_due|grace|cancelled_at_period_end` as active-like and `past_due|expired` as blocked. Grace uses `graceEndsAt` as effective end via existing eligibility evaluator.

## Cancellation

- `POST /rider/subscription/cancel` body `{ reason?, atPeriodEnd?: boolean }` (default `atPeriodEnd: true`).
- Only cancellable statuses: `active`, `renewal_due`, `cancelled_at_period_end`; others -> `409 SUBSCRIPTION_NOT_CANCELLABLE`.
- Default `atPeriodEnd: true`: sets `status:'cancelled_at_period_end'`, `autoRenew:false`, `cancelAtPeriodEnd:true`, `cancelledAt`, `cancelReason`; period ends at existing `endsAt` with no renewal; repeated cancel is idempotent. Audit `delivery.riderSubscription.cancel_at_period_end`.
- `atPeriodEnd:false`: immediate `status:'expired'`, `endsAt=now`, `autoRenew:false`, `cancelAtPeriodEnd:false`, `cancelledAt`, `cancelReason`; clears `graceEndsAt`; audit `delivery.riderSubscription.cancelled_immediately`. No automated refund is issued in this chunk; refund policy text is snapshotted on the subscription and finance adjustments remain a later ledger/refund task.

## Invoices & admin

- Purchase creates `riderinvoices` row (`kind:'purchase'`, status `issued` -> `paid`/`failed` via webhook; `void` if pending expires); each renewal attempt creates a `kind:'renewal'` invoice (`paid` or `failed`). Tenant + rider list is paginated newest-first by `issuedAt`.
- Admin history (`GET /admin/riders/:id/subscriptions`) refreshes lifecycle for up to 100 tenant-scoped rows; missing rider -> 404; no company -> 403.

## Schema / manifest / contract / env

- Manifest index addition on `ridersubscriptions`: `ix_ridersubscriptions_company_payment_order` (`{companyId:1,paymentOrderId:1}`) -> **33 collections / 88 indexes / 121 ops** (was 33/87/120); `rollback-check` OK for all 121 ops.
- OpenAPI unchanged: **88 routes / 76 paths / 115 schemas** (existing routes implemented + additive DTO fields); frontend delivery types regenerated; frontend `tsc --noEmit` exit 0.
- Env added: `DELIVERY_SUBSCRIPTION_RENEWAL_LEAD_HOURS=1` (clamp 1-24), `DELIVERY_SUBSCRIPTION_PENDING_PAYMENT_TTL_MINUTES=30` (clamp 5-1440) in `.env.example` + `ENV-CHECKLIST.md`.

## Verification

- New `npx jest --runInBand rider-subscriptions`: **1 suite / 12 tests passed**: pure lifecycle rolling-hour/IST-invoice-number/grace/past_due/expiry/env clamp boundaries; schema/manifest index parity; purchase via payment adapter (order args, pending subscription + issued invoice + snapshot + audit; pending duplicate guard; validation/coverage/auto-renew/blocked/missing/outage fail-closed); signed webhook activation + invalid signature + unknown subscription + duplicate event + duplicate paid order; idempotent early renewal from current `endsAt` + paid renewal invoice; failed renewal grace -> past_due -> expired + failed invoice once + duplicate failure no-op + failed initial payment; cancel at period end / immediate / time-travel expiry / repurchase after expiry; active -> renewal_due -> grace -> expired via `getCurrent`; invoices pagination + tenant/rider isolation + admin history scoping; pending TTL expiry + repurchase; controller route/guard/permission/idempotency metadata.
- Full `npx jest --runInBand delivery`: **35 suites / 373 tests passed**; `npm run build` exit 0.
- `npm run openapi:delivery:check`: exit 0 — **88 routes / 76 paths / 115 schemas**, lint 84 required routes OK.
- `delivery-migrations.js plan` / `rollback-check`: 33 collections / 88 indexes / 121 ops, rollback OK.
- Frontend `tsc --noEmit`: exit 0; static quality gate: **3/3 green**.

## Honest limits / next chunks

- Chunk 8.1 wired the live Razorpay delivery adapter (`DELIVERY_PAYMENT_PROVIDER=razorpay`) and nested Razorpay-shaped webhook normalization/amount+currency guards; production still requires real live keys, registered webhook secret, sandbox/production evidence and Finance/GST sign-off (see `docs/delivery/PAYMENTS-ESCROW-PAYOUTS-COD.md`). Live external sign-off is not claimed.
- No automatic gateway-initiated recurring charge call is made by the app; renewal payments are confirmed by verified provider webhook events. Refund adapter contract exists (Chunk 8.1) but no admin/auto-refund route is wired yet; dispute refunds remain provisional quotes.
- Dispatch/subscription gate fair-use consumption and admin plan/rider UI screens were completed in Chunk 5.7 (usage + in-flight rule; see `docs/delivery/SUBSCRIPTION-DISPATCH-GATE.md`) / remain for Chunks 5.9/5.10.
- Fair-use usage (Chunk 5.7): `ridersubscriptions` adds `countedJobIds[]` + `lastJobCompletedAt`; `riders` adds `usageCountedJobIds[]` + `lastJobCompletedAt`; `GET /rider/subscription/current` adds optional `fairUseRemaining`/`fairUseExhausted`/`fairUseOverLimit`. Usage increments once per `delivered` job via the job state machine hook; activation/renewal reset `jobsUsed` to 0. Details in `docs/delivery/SUBSCRIPTION-DISPATCH-GATE.md`.
- `/webhook/delivery/kyc` remains an unimplemented manifest route (KYC webhook wiring arrives with live KYC flow later).

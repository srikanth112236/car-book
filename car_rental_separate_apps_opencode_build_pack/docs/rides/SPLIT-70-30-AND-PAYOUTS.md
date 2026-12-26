# Kwiqdo 70/30 Booking Split + Payout Speed Slabs

Status: implemented (uncommitted working tree)
Scope: `car-rental-backend`, `car-rental-captain`, `car-rental-mobile`

## 1. Booking payment modes

| Field | Values | Default |
| --- | --- | --- |
| `bookingPaymentMode` | `split_70_30`, `online_100` | `split_70_30` for new quotes/bookings; absent on legacy rides |

- Added to the quote request/response, ride create request, ride document (`bookingPaymentMode`, `splitSnapshot`), ride view (`bookingPaymentMode`, `split`), payment status DTO (`bookingPaymentMode`, `split`, flat split fields) and receipt (`bookingPaymentMode`, `split`).
- The quote service sets `split_70_30` when the request omits `bookingPaymentMode`; `online_100` is opt-in.
- Rides without `bookingPaymentMode` keep the original legacy behavior end to end (payment order amount = full charge, legacy ledger postings, no split DTO/UI).

### 1.1 Split math (pure rules: `src/rides/finance/ride-booking-split.rules.ts`)

All money is non-negative integer paise. `totalFarePaise` is the locked customer total charge (`totalChargePaise` = fare subtotal + platform fee + tax/pass-through).

```
companyShareTargetPaise = round(totalFarePaise * 3000 / 10000)
companyShareMinPaise    = commissionPaise + platformFeePaise   // platform fee is Rs 3 or 0 (active Pass)

split_70_30:
  companyCollectPaise   = clamp(max(companyShareTargetPaise, companyShareMinPaise), 0, totalFarePaise)
  pilotDirectPaise      = totalFarePaise - companyCollectPaise
  pilotWalletCreditPaise = max(0, companyCollectPaise - commissionPaise - platformFeePaise - taxPaise)
  companyRetainedPaise  = companyCollectPaise - pilotWalletCreditPaise  // commission + fee + tax (capped)

online_100:
  companyCollectPaise   = totalFarePaise
  pilotDirectPaise      = 0
  pilotWalletCreditPaise = max(0, totalFarePaise - commissionPaise - platformFeePaise - taxPaise)
  companyRetainedPaise  = totalFarePaise - pilotWalletCreditPaise      // commission + fee + tax (capped)
```

`taxPaise` is a company liability (never pilot earnings); pass-through (tolls) remains pilot earnings. Platform fee is ₹3 or ₹0 (active Pass).

Invariants:
- `companyCollectPaise + pilotDirectPaise = totalFarePaise`
- `pilotWalletCreditPaise + companyRetainedPaise = companyCollectPaise`
- `split_70_30`: `pilotDirectPaise + pilotWalletCreditPaise = commissionBasePaise - commissionPaise` (pilot net earnings); the company retains `commission + platform fee + tax`.
- `online_100`: `pilotWalletCreditPaise = commissionBasePaise - commissionPaise` (net earnings); the company retains `commission + platform fee + tax`.

Worked example (No Pass, 15% commission, zero tax): fare subtotal ₹100 + ₹3 platform fee = ₹103; commission ₹15; 30% target ₹30.90; company share ₹30.90; direct to pilot ₹72.10; wallet credit `30.90 - 15 - 3 - 0 = ₹12.90`; company retained `₹18`; pilot net = ₹85 (₹100 − ₹15). With GST ₹5 (total ₹108): company share ₹32.40, direct ₹75.60, commission ₹15, fee ₹3, tax ₹5 → wallet credit ₹9.40, company retained ₹23 (remits ₹5 tax); pilot net = ₹85.

Quote-time split is an estimate using the first daily commission slab of the vehicle category; the exact commission/split is locked in the immutable `ride_financials` row at completion.

### 1.2 Payment collection and ledger

- `RidePaymentService` online order/QR and `confirmOnlinePayment` validation use the online-collected amount:
  - `split_70_30`: `companyCollectPaise - appliedDiscountPaise`
  - `online_100` / legacy: `totalChargePaise - appliedDiscountPaise`
- **Prepaid orders** created before a pilot is assigned (`phase=prepaid`, no rider yet) are also split-aware: `split_70_30` computes the company share from the locked fare snapshot with the first daily commission slab estimate (verified in `ride-payment.service.spec.ts`).
- Completion ledger postings (`buildRideCompletionLedgerPostings`) for online rails:
  - `split_70_30`: `ride_fare +companyCollect`, debits `commission`, `platform_fee`, and `tax` (capped by the credited amount) → net = `pilotWalletCreditPaise`
  - `online_100`: `ride_fare +totalCharge`, debits `commission`, `platform_fee`, and `tax` (capped) → net = `pilotWalletCreditPaise`
  - `cash` rail on a split ride keeps the legacy cash postings (`ride_fare`, `commission`, `cash_collected`) so cash dues remain commission + fee + tax.
- Idempotent wallet credit: postings use the standard `ride` reference type with deterministic entry ids (`companyId|riderId|referenceType|referenceId|type`), so webhook replays, release responses, and concurrent confirmations never double-credit the pilot wallet.
- Persisted on `ride_financials`: `bookingPaymentMode`, `companyCollectPaise`, `pilotDirectPaise`, `pilotWalletCreditPaise`, `companyRetainedPaise`, `companyShareStatus` (`pending` until payment is `paid`, then `confirmed`).

### 1.3 Explicit company revenue ledger (`ride_company_revenue_entries`)

The company's share is now an explicit, separate ledger (`RideCompanyRevenueService`, collection `ride_company_revenue_entries`), written idempotently alongside the pilot wallet credit:

- One immutable row per completed split/online ride (deterministic `revenueId` `crev_…`, unique `rideId`); replays/webhook retries return the original row.
- Fields: `bookingPaymentMode`, `paymentMode`, `paymentStatus`, `collectionStatus` (`collected_online` for online/company_qr, `dues_accrued` for cash rails), `companyShareStatus`, `totalChargePaise`, `commissionBasePaise`, `commissionPaise`, `platformFeePaise`, `taxPaise`, `companyCollectPaise`, `companyRetainedPaise` (commission + fee + tax), `pilotDirectPaise`, `pilotWalletCreditPaise`, `recordedAt`.
- Legacy rides without `bookingPaymentMode` are skipped (no row).
- Admin read API (tenant-scoped, `rides.settlements.manage` + `RIDES_ENABLED` + `RidesFeatureGuard` + throttle):
  - `GET /api/v1/admin/rides/company-revenue?from=&to=&riderId=&page=&limit=` → `{ companyId, items[], summary: { entryCount, totals: { totalChargePaise, commissionPaise, platformFeePaise, taxPaise, companyCollectPaise, companyRetainedPaise, pilotDirectPaise, pilotWalletCreditPaise, collectedOnlinePaise, duesAccruedPaise, splitCount, online100Count } } }`
  - `GET /api/v1/admin/rides/company-revenue/:rideId` → single ride revenue row.
- Module wiring: schema registered in `RideFinanceModule`; index manifest + schema index sync spec updated (`ride_company_revenue_entries`).

## 2. Payout speed slabs and 1 request per IST day

Pure rules: `src/rides/finance/ride-payout-speed-slabs.rules.ts`
Service: `src/rides/finance/ride-payout-request.service.ts`

| `speedSlab` | Label | Arrival | Fee | Provider speed | Release |
| --- | --- | --- | --- | --- | --- |
| `instant_15m` | 15-Minute Priority | Within ~15 minutes | `INSTANT_PAYOUT_FEE_PAISE` (default 500 = ₹5; 0 allowed) | `instant` | held then released immediately |
| `t_plus_1` | Next-Day (T+1) | Next business day | ₹0 | `standard` | held; released by reconciler at `eligibleAt` = next IST 00:00 |
| `t_plus_2` | Standard (T+2) | Up to 2 business days | ₹0 | `standard` | held; released by reconciler at `eligibleAt` = IST 00:00 two days out |

- Legacy `payoutSpeed` accepted: `standard` → `t_plus_1`, `instant`/`same_day` → `instant_15m`; omitted slab defaults to `instant_15m`.
- **Daily quota:** at most `RIDE_PAYOUT_MAX_PER_DAY` (default 1) request per pilot per IST calendar day (Asia/Kolkata 00:00:00.000–23:59:59.999). Consumed statuses: `requested`, `processing`, `paid`. A second request on the same IST day is rejected with HTTP **429**:
  ```json
  {
    "code": "PAYOUT_DAILY_LIMIT_REACHED",
    "reasonCode": "DAILY_REQUEST_LIMIT",
    "message": "Only 1 payout request allowed per IST day",
    "nextAllowedAt": "2026-12-24T00:00:00.000+05:30",
    "payoutsToday": 1,
    "maxPerDay": 1,
    "quotaResetsAtLabel": "12:00 AM IST"
  }
  ```
  The quota check runs after the Idempotency-Key replay check and before any row is created (so rejected requests do not burn the key).
- **Failed payouts free the daily slot:** blocked attempts (422 `RIDE_PAYOUT_BLOCKED`) and provider failures persist `failed` rows, which do not count toward the quota.
- **Stage 2 KYC gate preserved:** `ensureBankVerifiedForPayout` still runs before provider/ledger movement.
- **Reservation:** `requested`/`processing` rows reserve `amountPaise` from `availablePaise` (settled ledger payable minus pending reservations).
- **Ledger debits:** `payout` (net) and `payout_fee` (fee) post exactly once on `paid` (release response, verified webhook, or reconciler).
- `GET /rider/rides/finance/payouts` adds: `defaultSlab`, `speedSlabs[]` (`speedSlab`, `label`, `arrivalLabel`, `feePaise`, `available`, `providerSpeed`), `instantPayoutFeePaise`, `dailyQuota` (`used`, `max`, `remaining`, `label` `0/1`|`1/1`, `resetsAt`, `resetsAtLabel`, `limitReached`), `remainingToday`, `nextAllowedAt`, `disclosure`. Existing fields remain (`maxPerDay`, `payoutsToday`, `estimatedFeePaise`, `estNetPayoutPaise`, `blockers` now include `PAYOUT_DAILY_LIMIT_REACHED` when exhausted).
- Payout rows add `speedSlab` and `eligibleAt`; `payoutSpeed` stays `'instant' | 'standard'` for provider compatibility.
- `runScheduledAndReconcile` returns `released` and releases due `t_plus_1`/`t_plus_2` rows held in `requested` at `eligibleAt` through `releaseTransfer` (`payoutSpeed: 'standard'`).

### 2.1 Environment knobs (`.env.example`)

```
RIDE_PAYOUT_MIN_AMOUNT_PAISE=10000
RIDE_PAYOUT_MAX_AMOUNT_PAISE=10000000
RIDE_PAYOUT_MAX_PER_DAY=1
INSTANT_PAYOUT_FEE_PAISE=500
RIDE_PAYOUT_STALE_MINUTES=30
RIDE_PAYOUT_RECONCILER_INTERVAL_MS=300000
```

## 3. Captain app (`car-rental-captain`)

- **Drop-off payment banners** (`src/lib/dropoff-banner-view.ts`, `src/components/DropOffPaymentBanner.tsx`, mounted in `CaptainPaymentPanel`):
  - **Green** (`split_70_30`): highlights `pilotDirectPaise` ("Collect ₹X directly"), notes the online company share secured/pending and `pilotWalletCreditPaise` credited/will be credited to the Kwiqdo Wallet; 3-cell strip: Collect Direct / Online Secured / To Wallet.
  - **Blue** (`online_100`): `₹0 CASH TO COLLECT` + net earnings to Kwiqdo Wallet.
  - **Amber** (`nsf_pending`: failed/NSF online payment or logged carry-over): pending online amount + three actions:
    - `Confirm Cash/UPI Paid` → existing `cash-collected` flow
    - `Retry Link` → existing payment-mode / QR retry
    - `Log NSF Carry-Over` → `POST /rider/rides/:id/nsf-carry-over` (records `payment.nsfCarryOver` + audit; does not capture money or complete the ride)
- **Payout hub** (`src/lib/payout-view.ts`, `src/components/earnings/PayoutHubCard.tsx`, `src/app/(tabs)/earnings.tsx`):
  - Withdrawable Balance, Pending / Clearing, Today's Request Quota (`0/1` or `1/1`) with `12:00 AM IST` reset copy.
  - Three selectable slab cards: `15-Minute Priority · ₹5 fee`, `Next-Day (T+1 — ₹0 Fee)`, `Standard (T+2 — ₹0 Fee)` with arrival expectations.
  - 429 `PAYOUT_DAILY_LIMIT_REACHED` mapped to a friendly message using `nextAllowedAt`.
  - Recent payout rows show slab + eligibility (`Next-Day (T+1) · eligible 12:00 AM IST`).
  - Link to the In-App Pilot Payments Guide.
- **Pilot Payments Guide** (`src/app/payments-guide.tsx`, `src/lib/payments-guide-content.ts`): 5 topics — 70% direct collection, 30% covers commission + ₹3 fee with excess to wallet, 100% online ₹0 cash, 1/day IST + slabs, NSF handling at drop-off — plus a worked ₹100 fare example.

## 4. Customer app (`car-rental-mobile`)

- Pure view rules: `src/lib/payment-split-view.ts` (`resolveCustomerPaymentSplit` returns `null` for legacy rides).
- Compact card: `src/components/fare/RidePaymentSplitSummary.tsx` wired into:
  - booking confirm (`src/app/ride/confirm.tsx`) — below `FareSummaryCard`
  - active ride (`src/app/ride/active.tsx` + `src/components/active-ride/ActiveRideParts.tsx`) — below the route/fare trigger and in Trip Details
  - payment (`src/app/ride/payment/[rideId].tsx`) — inside the fare hero before the breakdown link
  - receipt (`src/app/ride/receipt/[rideId].tsx`) — above the breakdown link
- Copy: `split_70_30` shows "Online to Kwiqdo" vs "Cash / UPI to pilot"; `online_100` shows "Paid online" / "₹0" to pilot. Existing `fareBreakdown`, distance/commission slabs, discount caps (₹149 No-Pass / ₹349 Pass) and the ₹3 platform fee display remain intact; the split card is additive and hidden on legacy rides.

## 5. Verification

- Backend: `npx tsc --noEmit`; Jest suites:
  - `src/rides/finance/ride-booking-split.rules.spec.ts` (split math incl. tax retention + pass-through, floor/clamp, Pass waiver, online_100, snapshot persistence, receipt split fields)
  - `src/rides/finance/ride-booking-split.ledger.spec.ts` (split ledger postings incl. `tax`, idempotent wallet credit under concurrent/retry calls)
  - `src/rides/finance/ride-company-revenue.service.spec.ts` (company revenue row idempotency, cash dues accrual, tenant-scoped admin listing/summary)
  - `src/rides/finance/ride-payout-speed-slabs.rules.spec.ts` (fees, labels, IST boundaries, eligibleAt, 429 builder)
  - `src/rides/finance/ride-payout-request.service.spec.ts` (T+1/T+2 scheduled release, daily limit 429, failed slot release, fee override, legacy alias)
  - `src/rides/finance/ride-payment.service.spec.ts` (split/online_100 collection + wallet credit idempotency, prepaid-before-assignment split share, cash-rail company revenue accrual, NSF carry-over, split fields on payment status DTO)
  - manifest/schema sync (`rides-index-manifest.spec.ts`, `rides-schema-index-sync.spec.ts`), security pentest, permissions, controllers wiring, contracts and payment/financial/NSF/settlement/rewards/quote/pricing suites.
  - Known pre-existing unrelated failures: `ride-quotes.service.spec.ts` + `ride-create.service.spec.ts` (vehicleClass arg in discount preview mocks), `ride-financial.service.spec.ts` and old Phase 5.2 `ride-split.rules.spec.ts` (tuned 15/12/10% commission slabs).
- Captain: `npx tsc --noEmit`; `node --test src/lib/*.test.mjs` (adds `payout-view`, `dropoff-banner-view`, `payments-guide-content` tests; the pre-existing `kyc-view.test.mjs` copy-mismatch failure remains).
- Customer: `npx tsc --noEmit`; `node --test src/lib/*.test.mjs` (adds `payment-split-view.test.mjs`).

# Captain Earnings-Linked Advances (P2.3)

Date: 23 Dec 2026
Status: **IMPLEMENTED + VERIFIED (partner/lender dev adapter; live lender staging E2E remains open).**

## Model

Captains can accept an earnings-linked advance offered by WheelHouse through a
partner/lender boundary and repay it from future settled ride earnings or a UPI
mandate. Everything in the flow is server-authoritative: eligibility, fee,
installment schedule, consent snapshot, disbursement, repayment postings and
ledger reconciliation.

Lifecycle (collection `rider_advances`):

1. `offered` - a locked-terms offer with fee/schedule preview, disclosures and
   an expiry (`RIDE_ADVANCE_OFFER_TTL_SECONDS`, default 10 minutes). Only one
   open (`offered | active | overdue`) advance per captain is allowed via a
   unique partial index `(companyId, riderId, open=true)`.
2. `active` - explicit consent captured, lender disbursement confirmed,
   repayment schedule built from the accepted timestamp.
3. `overdue` - an installment is past due or a collection attempt failed.
4. `repaid` - all installments paid; `outstandingPaise = 0` and `open = false`.
5. `expired` - stale offers are expired lazily on overview/accept and by the
   background collection ticker.

Terminal history retains fee, schedule, repayments, consent and ledger entry
ids for audit.

## Eligibility

`evaluateRideAdvanceEligibility` is pure and deterministic:

- Lookback settled earnings = positive ledger credits of type `ride_fare` and
  `incentive` in the last `RIDE_ADVANCE_LOOKBACK_DAYS` (default 30).
- Maximum eligible principal = `min(RIDE_ADVANCE_MAX_PAISE, floor(earnings *
  RIDE_ADVANCE_EARNINGS_BPS / 10000))` (defaults: 50% capped at Rs 5,000).
- Minimum offer = `RIDE_ADVANCE_MIN_PAISE` (default Rs 500).
- Blockers: `RIDER_NOT_FOUND`, `RIDER_NOT_ACTIVE`, `KYC_NOT_APPROVED`,
  `COMPLIANCE_BLOCKED`, `ADVANCE_ALREADY_OPEN`, `BELOW_MIN_ELIGIBILITY`.
- Eligibility is re-checked at acceptance after claiming the offer lock; KYC or
  compliance changes between offer and accept fail closed with no provider or
  ledger side effect.

## Offer, disclosures and explicit consent

- `POST /rider/rides/advances/offer` computes a flat-fee quote (`feeBps`, default
  500 = 5.00%) and splits `principal + fee` across the configured number of
  equal installments (largest-remainder paise allocation). Terms are locked on
  the offer row. Repeating with an existing live offer returns that offer
  (`replayed: true`) so repeated taps never create duplicate offers.
- `GET /rider/rides/advances` returns eligibility, blockers, a server-computed
  preview quote for the max eligible amount, disclosures, active advance and
  history. Every advance DTO includes the server-computed `quote` used by the
  captain app pre-acceptance.
- Disclosures (version `2026-12-v1`) cover: fee and repayment schedule, repayment
  authorization, lending partner/KYC/bureau sharing, and consent/grievance
  redressal.
- Acceptance requires literal boolean `consentGranted === true` and the current
  `disclosureVersion`; missing/false/string values return `400
  RIDE_ADVANCE_CONSENT_REQUIRED` (`CONSENT_NOT_GRANTED`) and an outdated version
  returns `409 RIDE_ADVANCE_DISCLOSURE_VERSION_MISMATCH`. Consent is stored as a
  durable snapshot (`granted`, `disclosureVersion`, `acceptedAt`).

## Disbursement and provider boundary

Provider selection (`RIDES_ADVANCE_PROVIDER`):

- `dev` (non-production only, default outside production): deterministic sandbox
  disbursement, mandate setup and repayment collection. Results are explicitly
  marked `live=false`, `devMode=true` with a sandbox disclosure.
- `http`: live lender partner REST calls to `RIDE_ADVANCE_BASE_URL`
  (`POST /advances/disburse`, `POST /mandates`, `POST /repayments/collect`) with
  `RIDE_ADVANCE_API_KEY` bearer auth, `Idempotency-Key`, and timeout
  `RIDE_ADVANCE_TIMEOUT_MS` (HTTPS required except non-prod localhost).
- Production with missing config, `dev`, invalid URL or missing key fails closed
  with `503 RIDE_ADVANCE_PROVIDER_UNAVAILABLE` and zero state change.

Acceptance uses a short-lived atomic claim lock (`acceptLockToken` /
`acceptLockExpiresAt`) so concurrent accepts cannot double-disburse. If the
provider rejects, the lock is released and the offer remains `offered`. On
success the lender confirms disbursement, the repayment method is stored
(`payout_deduction` default or `upi_mandate`) and a UPI mandate reference is
stored when selected.

## Repayment rails and schedule

- `payout_deduction`: an installment can be collected only when the rider's
  settled ledger payable balance covers it. Manual attempts with insufficient
  balance return `422 RIDE_ADVANCE_INSUFFICIENT_BALANCE`
  (`INSUFFICIENT_PAYABLE_BALANCE`) with no state change; the background ticker
  keeps retrying due installments as future earnings settle.
- `upi_mandate`: sets up a mandate lazily if missing, calls partner
  `collectRepayment`; a failed collection records an attempt/failure reason and
  marks the installment `failed` after `RIDE_ADVANCE_COLLECTION_MAX_ATTEMPTS`
  (default 3), after which manual repayment remains available.
- `POST /rider/rides/advances/:advanceId/repay` repays the next unpaid
  installment or a specific `installmentId`; `rail` may override the stored
  method for that payment.
- The background ticker (`RIDE_ADVANCE_TICK_INTERVAL_MS`, default 15 min) runs
  only while `RIDES_RIDER_ADVANCES_ENABLED=true`, expires stale offers and
  attempts due installments for `active | overdue` advances.
- Schedule due dates are `acceptedAt + intervalDays * sequence` (default 7 days,
  4 installments); early/manual repayment is allowed with no penalty.

## Ledger contract and reconciliation

The append-only mobility ledger (`mobility_ledger_entries`) gained entry types
`advance_disbursement` and `advance_repayment` plus reference type `advance`:

- Disbursement posts a net-zero pair keyed to the advance id:
  `advance_disbursement` `+principal` and `payout` `-principal`
  (`metadata.purpose = advance_disbursement`). It never inflates withdrawable
  earnings.
- Payout-deduction repayment posts `advance_repayment` `-amount` keyed to
  `${advanceId}:${installmentId}`, reducing settled payable (or creating dues
  only if a balance changed concurrently; insufficient balance is blocked).
- UPI mandate repayment posts `advance_repayment` `-amount` plus an equal
  `adjustment` `+amount` for the same reference, so external money collection is
  neutral to the rider's earnings payable balance.
- Every posting is idempotent by `(rider, referenceType, referenceId, type)` and
  every paid installment stores its ledger entry id.
- `reconcileAdvanceWithLedger` verifies disbursement/payout principal, ledger
  repayment sum vs `repaidPaise`, paid installments vs `repaidPaise`, outstanding
  arithmetic, per-installment repayment entries, UPI offset entries and repaid
  status. `ledgerReconciled` is exposed on every advance DTO; drift is surfaced
  as `false` rather than hidden.
- Correctness is append-only: no ledger updates/deletes; corrections use
  reversals in the existing ledger service.

## Config / flag

Flag `RIDES_RIDER_ADVANCES_ENABLED` (default `false` in `.env.example`; enabled
in local dev `.env`). All advance routes are rider-bearer scoped and fail closed
`503 RIDES_DISABLED` when off; `RIDES_ENABLED` also applies.

| Env | Default | Clamp |
| --- | --- | --- |
| `RIDE_ADVANCE_PROVIDER` | `dev` outside prod / required in prod | `dev \| http` |
| `RIDE_ADVANCE_MIN_PAISE` | 50000 | 1000..10000000 |
| `RIDE_ADVANCE_MAX_PAISE` | 500000 | 1000..50000000 |
| `RIDE_ADVANCE_EARNINGS_BPS` | 5000 | 100..10000 |
| `RIDE_ADVANCE_LOOKBACK_DAYS` | 30 | 1..365 |
| `RIDE_ADVANCE_FEE_BPS` | 500 | 0..5000 |
| `RIDE_ADVANCE_INSTALLMENTS` | 4 | 1..24 |
| `RIDE_ADVANCE_INTERVAL_DAYS` | 7 | 1..30 |
| `RIDE_ADVANCE_OFFER_TTL_SECONDS` | 600 | 60..3600 |
| `RIDE_ADVANCE_COLLECTION_MAX_ATTEMPTS` | 3 | 1..10 |
| `RIDE_ADVANCE_TICK_INTERVAL_MS` | 900000 | 60000..3600000 |

## API surface (5 routes)

- `GET /api/v1/rider/rides/advances` (`RideAdvanceOverviewDto`)
- `POST /api/v1/rider/rides/advances/offer` (`RideAdvanceCreateOfferRequestDto` -> `RideAdvanceDto`, 201, Idempotency-Key)
- `GET /api/v1/rider/rides/advances/:advanceId` (`RideAdvanceDto`)
- `POST /api/v1/rider/rides/advances/:advanceId/accept` (`RideAdvanceAcceptRequestDto` -> `RideAdvanceDto`, 200, Idempotency-Key)
- `POST /api/v1/rider/rides/advances/:advanceId/repay` (`RideAdvanceRepayRequestDto` -> `RideAdvanceDto`, 200, Idempotency-Key)

Rides contract: **121 routes / 108 paths / 166 schemas**; main OpenAPI **1,104
paths**. Persistence: new collection `rider_advances` (4 indexes in
`rides-index-manifest.ts` + schema sync spec).

## Captain app

- New `/advances` screen (`car-rental-captain/src/app/advances.tsx`, linked from
  Profile -> Operations & Growth -> Earnings Advance).
- Shows eligible amount and the server preview quote (principal, flat fee % +
  paise, total repayable), blockers when ineligible, and a sandbox notice when
  the dev lender adapter is active.
- Offer review card: exact terms, installment schedule preview, expiry, repayment
  rail choice (payout deduction / UPI mandate), all disclosures, an explicit
  consent checkbox (accept button disabled until checked) and explicit consent
  POST body (`consentGranted: true`, disclosure version, rail).
- Active advance card: outstanding/repaid/total, ledger reconciliation pill,
  installment rows with status/due date/attempts/failure reason, rail choice,
  "Repay now" per unpaid installment, and repayment history with rail + ledger
  posted indicator.
- History cards for accepted/repaid advances with fee, rail, outstanding and
  ledger reconciliation status.
- Pure helpers in `src/lib/advances-view.ts` with `advances-view.test.mjs`.

## Tests and verification (23 Dec 2026)

- Backend `ride-advance.rules.spec.ts` (rules: config clamps, flat fee +
  largest-remainder schedule, eligibility gates, literal consent, deterministic
  ids, ledger reconciliation drift).
- Backend `ride-advance-provider.spec.ts` (dev sandbox determinism, production
  fail-closed, HTTP request signing/response parsing/timeouts/invalid payload
  mapping).
- Backend `ride-advance.service.spec.ts` (eligibility + offer replay/expiry,
  explicit consent gate with zero side effect, acceptance re-check and provider
  fail-closed lock release, net-zero disbursement ledger pair, payout-deduction
  full repayment + reconciliation, insufficient balance, UPI mandate collection
  and neutral offset, mandate-first acceptance, ticker collection, bounded UPI
  retries, feature-flag off).
- Backend full targeted suites (`src/rides`, `src/delivery/rewards`, `src/push`,
  `src/portal`): **182 suites / 999 tests passed**; tsc/build/lint 0 errors;
  OpenAPI rides **121 routes / 108 paths / 166 schemas**, main contract **1,104
  paths**, delivery contract lint OK (93/134/202); load smoke clean (734
  requests, 100% 200s, p95 220.43 ms, 0 errors).
- Captain app: tsc/lint clean, **29 tests**, expo-doctor 20/20, Android export
  contains `/rider/rides/advances`, `Earnings advance`, `Prepare advance offer`,
  `Payout deduction`, `UPI mandate`, `Explicit consent`, `What is needed`,
  `Repayment history`.
- Customer app and frontend/PWA unchanged for P2.3 (frontend tsc, 69 files / 339
  tests, lint 0 errors, production build OK; all four dev servers returning
  HTTP 200/401 as expected; `/api/v1/rider/rides/advances` route live returning
  401 unauthenticated).

## Manual E2E checklist

- Ineligible (low earnings / KYC pending): overview shows blockers, offer
  creation returns 422 `RIDE_ADVANCE_NOT_ELIGIBLE`, no row/ledger entry.
- Eligible: prepare offer -> shows principal/fee/total/installments/disclosures
  -> Accept disabled until consent checkbox; missing consent returns 400
  `RIDE_ADVANCE_CONSENT_REQUIRED`.
- Accept (dev): active advance with installments every 7 days; ledger has
  `advance_disbursement +principal` and `payout -principal`; payable unchanged.
- Offer expiry: stale offer becomes `expired`; accept returns 410
  `RIDE_ADVANCE_OFFER_EXPIRED`; new offer can be prepared.
- Repay via payout deduction with sufficient settled earnings: installment paid,
  ledger `advance_repayment -amount`, outstanding decreases, reconciliation
  true; full repayment sets `repaid` and open false.
- Repay with insufficient payable: 422 `RIDE_ADVANCE_INSUFFICIENT_BALANCE`,
  nothing changed; switch rail to UPI mandate and repay: `advance_repayment` +
  equal `adjustment`, earnings balance neutral, reconciliation true.
- Provider outage/production dev config: 503 `RIDE_ADVANCE_PROVIDER_UNAVAILABLE`,
  offer remains offered and retryable.
- Ticker: due installment collected automatically when flag enabled; UPI
  failures stop after max attempts (`failed`), manual repay still available.

## Remaining open items

- Live lender partner staging E2E (real KYC scoring, disbursement, mandate and
  collection webhooks/callbacks). Current provider boundary uses synchronous
  responses + sandbox; a production loan-state webhook can be added behind the
  same adapter without changing the captain contract.
- Billing/APR disclosure sign-off for live geography-specific terms beyond the
  flat-fee v1 disclosure version.

# Local Rides - Phase 0 Decision Record (Paise, Commission Base, Contracts, Route/Finance Path)

Date: 20 Dec 2026
Scope: Local on-demand Ola / Rapido / Uber style passenger rides only (bike, auto, hatchback, sedan, SUV).
Status: **Phase 0 code + contract lock landed in the repository. External finance/CA/legal/Razorpay Route items remain OPEN with named owners below. No live payment or settlement is enabled.**

Source of truth in code:

- Money rules: `car-rental-backend/src/rides/contracts/ride-money.rules.ts` (+ `ride-money.rules.spec.ts`)
- Domain enums / state machine / error codes / flags: `car-rental-backend/src/rides/contracts/ride-domain.ts`
- Headers / auth namespaces: `car-rental-backend/src/rides/contracts/ride-contract-headers.ts`
- Route manifest (83 operations after Phase 6.5): `car-rental-backend/src/rides/contracts/ride-route-manifest.ts`
- OpenAPI builder + schemas: `car-rental-backend/src/rides/contracts/ride-openapi.ts`
- Generated OpenAPI: `docs/rides/openapi-rides.json` (`npm run openapi:rides`)
- RBAC matrix: `car-rental-backend/src/rides/security/ride-rbac.matrix.ts`
- API contract doc: `docs/rides/API-CONTRACTS.md`
- Shared DTO classes / registry: `docs/rides/API-CONTRACTS.md` section 4 + `src/rides/contracts/*.dto.ts`
- Error code catalogue: `docs/rides/ERROR-CATALOGUE.md`
- RBAC / auth reuse / feature flags (Phase 0.5): `docs/rides/RBAC-AND-FLAGS.md`, `src/rides/security/rides-feature-flags.ts`, `src/rides/security/ride-rider-auth.ts`
- Zones + pincode serviceability (Phase 1.1): `src/rides/zones/**`, `src/rides/idempotency/**`, `docs/rides/ZONES-AND-SERVICEABILITY.md`
- Versioned rate cards + Tier 1/2/3 presets (Phase 1.2): `src/rides/ratecards/**`, `scripts/seed-ride-ratecards.js`, `docs/rides/RATE-CARDS.md`
- Pure fare engine (Phase 1.3): `src/rides/pricing/ride-fare.rules.ts` (+ spec), `docs/rides/FARE-ENGINE.md`
- Quote service + signed single-use tokens (Phase 1.4): `src/rides/quotes/**`, `docs/rides/QUOTES.md`
- Route/zone resolver + routing-backed serviceability (Phase 1.5, Phase 1 complete): `src/rides/zones/ride-serviceability.service.ts`, `ride-zone.rules.ts` (`resolveRideZoneForLocations`), `docs/rides/ROUTING-AND-SERVICEABILITY.md`
- Shared dispatch primitives + ride eligibility (Phase 2.1): `src/mobility/dispatch/**`, `src/rides/dispatch/ride-eligibility.ts`, `docs/rides/DISPATCH-PRIMITIVES.md`
- Ride domain schema + state machine (Phase 2.2): `src/rides/rides/ride-state.ts`, `src/rides/rides/schemas/ride.schema.ts`, `src/rides/dispatch/ride-offer-state.ts`, `src/rides/dispatch/ride-assignment-state.ts`, `src/rides/dispatch/schemas/ride-offer.schema.ts`, `ride-assignment.schema.ts`, `docs/rides/RIDE-DOMAIN.md`
- Create ride, cancel v1, wave dispatch + atomic accept (Phase 2.3): `src/rides/rides/ride-create.rules.ts`, `ride-create.service.ts`, `ride-cancel.rules.ts`, `ride-cancel.service.ts`, `ride-customer.controller.ts`, `ride-rider.controller.ts`, `ride-lifecycle.module.ts`, `src/rides/dispatch/ride-dispatch.rules.ts`, `ride-dispatch.service.ts`, `ride-accept.service.ts`, `ride-lock.service.ts`, `ride-rider.service.ts`, `src/rides/security/ride-customer-auth.ts`, `src/rides/compliance/schemas/rider-compliance-state.schema.ts`, `docs/rides/CREATE-DISPATCH-ACCEPT.md`
- Offer lifecycle, re-wave, silent re-match + ops reassign (Phase 2.4): `src/rides/dispatch/ride-lifecycle.rules.ts`, `ride-lifecycle.ticker.ts`, `src/rides/dispatch/ride-dispatch.service.ts` (`expireDueOffers`/`tick`/`silentRematch`/`reopenForRematch`), `src/rides/rides/ride-cancel.service.ts`/`ride-rider.service.ts` re-wave hooks, `src/rides/rides/ride-ops.service.ts`, `ride-admin-ops.controller.ts`, `docs/rides/OFFER-LIFECYCLE.md`
- Trip flow / OTP / waiting / tracking (Phase 2.5): `src/rides/trip/ride-otp.rules.ts`, `ride-trip.rules.ts`, `ride-trip.service.ts`, `ride-tracking.rules.ts`, `ride-tracking.service.ts`, `ride-tracking.controller.ts`, updated `ride-create.service.ts` / `ride-rider.controller.ts` / `ride-customer.controller.ts` / `ride-lifecycle.module.ts`, `docs/rides/TRIP-FLOW.md`
- App skeletons + admin live rides read model (Phase 2.6): `src/rides/rides/ride-ops.service.ts` (`liveOps`/`getRideDetail`), `ride-admin-ops.controller.ts`, `car-rental-frontend/src/features/rider/api/rider-rides.api.ts`, `features/rider/lib/rider-rides-view.ts`, `features/rider/pages/RiderRideModePage.tsx`, `features/rides-admin/api/rides-ops.api.ts`, `features/rides-admin/pages/RidesLiveOpsPage.tsx`, `app/router.tsx`/`app/route-permissions.ts`/`app/nav.ts` routes, `docs/rides/APP-SKELETON-AND-ADMIN-OPS.md`
- Financial core - immutable ride financial + slab counter (Phase 3.1): `src/rides/finance/schemas/ride-financial.schema.ts`, `ride-daily-counter.schema.ts`, `ride-financial.rules.ts`, `ride-financial.service.ts`, `ride-finance.module.ts`, `docs/rides/FINANCIAL-CORE.md`
- Append-only mobility ledger + materialized balances (Phase 3.2): `src/rides/finance/schemas/mobility-ledger-entry.schema.ts`, `mobility-ledger.rules.ts`, `mobility-ledger.service.ts`, `src/rides/compliance/schemas/rider-compliance-state.schema.ts` (`signedBalancePaise`), `ride-finance.module.ts`, `docs/rides/MOBILITY-LEDGER.md`
- End-ride payment mode selection + completion wiring (Phase 3.3): `src/rides/finance/ride-payment.rules.ts`, `ride-payment.service.ts`, `ride-financial.service.ts` (`previewFinancialForRide`, `findFinancialByRideId`, completion `patch`), `src/rides/rides/ride-state.ts` (payment fields in transition set), controllers/module wiring, `docs/rides/PAYMENT-MODE-SELECTION.md`
- Rider compliance state + 40% rule + overrides + cooldown (Phase 3.4): `src/rides/compliance/rider-compliance.rules.ts`, `ride-compliance.service.ts`, `ride-compliance.admin.controller.ts`, `ride-compliance.module.ts`, `schemas/rider-compliance-state.schema.ts`, `src/rides/dispatch/ride-eligibility.ts`, `ride-dispatch.rules.ts`, `ride-dispatch.service.ts`, `ride-accept.service.ts`, `src/rides/finance/ride-financial.rules.ts`, `ride-financial.service.ts`, `ride-financial.schema.ts`, `ride-payment.rules.ts`, `ride-payment.service.ts`, `rider-ride.dto.ts`, `app.module.ts`, `docs/rides/RIDER-COMPLIANCE.md`
- Cancellation/pickup/waiting charges + evidence + refunds/reversals + disputes (Phase 3.5): `src/rides/rides/ride-cancel.rules.ts`, `ride-charge-evidence.rules.ts`, `ride-cancel.service.ts`, `ride-admin-ops.controller.ts`, `ride-customer.controller.ts`, `ride-view.ts`, `ride-state.ts`, `src/rides/dispatch/ride-accept.service.ts` + `schemas/ride-assignment.schema.ts`, `src/rides/finance/ride-refund.rules.ts`, `ride-refund.service.ts`, `ride-finance.module.ts`, `src/rides/disputes/**`, `src/rides/rides/schemas/ride.schema.ts`, `ride-ops.service.ts`, `app.module.ts`, `docs/rides/CHARGES-AND-REFUNDS.md`
- Cancellation policy v2 + wrong-way GPS evidence + customer fee matrix + driver penalties/appeals (Phase 6.3): `src/rides/zones/ride-zone.rules.ts`, `src/rides/rides/ride-cancel.rules.ts`, `ride-charge-evidence.rules.ts`, `ride-cancel.service.ts`, `ride-view.ts`, `src/rides/penalties/**` (`ride-penalty.rules.ts`, `ride-penalty.service.ts`, `schemas/ride-penalty.schema.ts`, rider/admin controllers, module), `src/rides/contracts/rider-ride.dto.ts`, `src/rides/contracts/ride.dto.ts`, `src/rides/contracts/ride-route-manifest.ts`, `src/rides/schemas/rides-index-manifest.ts`, `src/rides/security/ride-rbac.matrix.ts`, `src/app.module.ts`, `docs/rides/CANCELLATION-POLICY-AND-PENALTIES.md`
- Rider finance summary + ledger feed + admin adjustment + reconciliation job (Phase 3.6): `src/rides/finance/ride-finance-summary.service.ts`, `ride-ledger-reconciliation.service.ts`, `ride-ledger-admin.controller.ts`, `mobility-ledger.service.ts` (`listEntriesWithRunningBalance`), `ride-finance.module.ts`, `ride-rider.controller.ts`, `rider-ride.dto.ts`, `scripts/rides-reconcile-ledger.js`, `docs/rides/FINANCE-SUMMARY-AND-RECONCILIATION.md`
- Payment provider + per-ride payment intent + prepaid mode (Phase 4.1): `src/rides/finance/ride-payment-provider.rules.ts`, `ride-payment-provider.service.ts`, `ride-payment-intent.service.ts`, `schemas/ride-payment-intent.schema.ts`, `ride-payment.service.ts`, `ride-payment.rules.ts`, `ride-finance.module.ts`, `ride-route-manifest.ts`, `ride.dto.ts`, `rides-index-manifest.ts`, `ride-dto-validation.spec.ts`, `ride-payment-intent.service.spec.ts`, `ride-payment.service.spec.ts`, `scripts/rides-migrations.js` manifest output, `docs/rides/PAYMENT-INTENT-AND-PROVIDER.md`
- Company dynamic QR + regenerate/expire + polling fallback + paid voice chime (Phase 4.2): `src/rides/finance/ride-upi-qr.rules.ts`, `ride-upi-qr.provider.ts`, `ride-payment.service.ts`, `ride-payment.rules.ts`, `ride-finance.module.ts`, `ride-payment-qr.service.spec.ts`, `contracts/common.dto.ts`, `contracts/rider-ride.dto.ts`, `contracts/ride.dto.ts`, `rides/ride-view.ts`, `ride-route-manifest.ts`, `ride-dto-validation.spec.ts`, `docs/rides/DYNAMIC-QR-AND-PAYMENT-CHIME.md`
- Payment webhook pipeline - raw-body HMAC + dedupe store + fast 202 queue + idempotent processor + DLQ/replay (Phase 4.3): `src/rides/webhooks/ride-webhook.rules.ts`, `ride-payment-webhook.service.ts`, `ride-webhook.controller.ts`, `ride-webhooks.module.ts`, `schemas/ride-webhook-event.schema.ts`, `src/rides/finance/ride-payment.service.ts` (`recordPaymentFailure`/`recordPaymentRefund`), `ride-payment-intent.service.ts` (`markIntentFailed`/`markIntentRefunded`), `schemas/ride-payment-intent.schema.ts`, `rides-index-manifest.ts`, `ride-route-manifest.ts`, `ride-domain.ts`, `ride-controllers.wiring.spec.ts`, `scripts/rides-replay-webhooks.js`, `docs/rides/PAYMENT-WEBHOOKS.md`, `docs/rides/ERROR-CATALOGUE.md`
- Collection/index manifest + runner (Phase 0.4): `src/rides/schemas/rides-index-manifest.ts`, `scripts/rides-migrations.js`, `docs/rides/DATA-MIGRATION-PLAN.md`
- Payments / Route / compliance doc: `docs/rides/PAYMENTS-AND-ROUTE-COMPLIANCE.md`
- ADR set (Phase 0.2): `docs/rides/adr/README.md` (ADR-0001 .. ADR-0007)

---

## 1. Decision summary

| # | Decision | Locked answer | Status | Owner |
|---|---|---|---|---|
| D1 | Money unit | Integer paise everywhere in rides domain (`...Paise` fields); no float/rupee decimals stored; convert at API/UI boundary only | LOCKED | Eng |
| D2 | Rounding | Commission = half-up integer rounding `floor((basePaise * rateBps + 5000) / 10000)`; line items sum from integer paise | LOCKED | Eng / Finance note |
| D3 | Commission base | Driver fare subtotal: base + distance + time + night + waiting + pickup compensation + extra-stop. Excludes platform fee, GST/taxes, tolls/parking pass-through, pass discounts | LOCKED (needs CA ack) | Finance |
| D4 | Commission slabs | Marginal per completed ride per driver per IST calendar day: 1-10 = 15% (1500 bps), 11-20 = 12% (1200 bps), 21+ = 10% (1000 bps); locked at completion, never retroactive | LOCKED | Product / Finance |
| D5 | Platform fee | Rs 3 (300 paise) additive customer charge; never deducted from driver fare. Pass waives up to 40 rides/IST month (server-enforced at quote/create in Phase 6.2; 40th waived, 41st charged) | LOCKED | Product / Finance |
| D6 | IST day boundary | Slab counter key is `(riderId, istDayKey YYYY-MM-DD)` using fixed UTC+05:30 | LOCKED | Eng |
| D7 | Ride state machine | 16 statuses / locked transition table; `closed` is the only terminal; active statuses occupy driver + vehicle | LOCKED | Product / Eng |
| D8 | Payment modes | `online`, `company_qr`, `cash` (cash includes driver personal QR) | LOCKED | Product |
| D9 | Ledger sign convention | Positive balance = platform owes rider; negative = rider dues. Append-only; corrections via `reversal` | LOCKED | Eng / Finance |
| D10 | Cash dues | Cash ride debits `cash_collected` = full cash customer charge; dues = commission + fee + tax + pass-through (zero-tax/toll case = commission + fee) | LOCKED | Finance |
| D11 | Online rule | Rolling 10 completed rides, min sample 10; below 40% -> `online_only`; recovery at >= 45% (hysteresis) | LOCKED (config da) | Product / Ops |
| D12 | Negative caps | Bike/Auto: soft 10000 / hard 15000 paise. Cabs: soft 25000 / hard 35000 paise. Cash blocked if projected dues > hard cap | LOCKED (config by zone later) | Finance / Ops |
| D13 | Pass defaults | 9900 paise/month; 40 fee-waived rides; 2 free cancellations; 10000 paise rental coupon over 150000 paise; 200000 paise delivery insurance; surge cap 12000 bps. Phase 6.2 enforces fee waiver, free cancellations, rental coupon (`WHEELHOUSE_PASS_RENTAL`), delivery-insurance cover hook (`insuranceActive:false` until D8) and surge-cap hook (inactive until surge exists) per IST calendar month. Phase 6.3 finalizes per-zone cancellation fee matrix + driver penalty policy (post-accept cancel/no-show, default 0 disabled) with appeal; penalty docs `CANCELLATION-POLICY-AND-PENALTIES.md`. Phase 6.4 finalizes geofence/GPS-verified waiting + dead-mile pickup compensation into transparent fare line items and immutable dispute evidence/resolution snapshots; docs `WAITING-METER-AND-PICKUP-COMPENSATION.md`. Phase 6.5 adds no-app share-link tracking revalidation, masked chat/call sessions, SOS alerts with honest location snapshots to ops, ratings/reviews, minimal stored-only preferences and inert smooth-driver signal ingestion; docs `SAFETY-COMMUNICATION-AND-FEEDBACK.md` | LOCKED | Product / Finance |
| D14 | Instant payout | 1 free instant/day above 30000 paise net, clean dues + >=40% online; extra instant fee 500 paise (configurable) | LOCKED default | Finance |
| D15 | API contract | 83 operations / 72 paths / 103 schemas in manifest + generated OpenAPI (Phase 6.5); idempotency required on all money/state mutations | LOCKED | Eng |
| D16 | Auth namespaces | public `/api/v1/public/rides/*`; customer `/api/v1/portal/rides/*` + `/portal/pass*`; rider `/api/v1/rider/rides/*`; admin `/api/v1/admin/rides/*`; webhooks `/webhook/rides/*` | LOCKED | Eng / Security |
| D17 | Feature flags | `RIDES_ENABLED`, `RIDES_CASH_MODE_ENABLED`, `RIDES_SPLIT_SETTLEMENT_ENABLED`, `RIDES_PASS_ENABLED`, `RIDES_INSTANT_PAYOUT_ENABLED` (all default off) | LOCKED | Eng / Ops |
| D18 | Settlement modes | `disabled` (default), `prepaid_direct` (online-only pilot), `route_split`, `route_split_instant`; production refuses Route modes without eligibility + finance + GST refs | LOCKED gate rules | Eng / Finance |
| D19 | Razorpay Route / RBI PA eligibility | Route activation is an external gate (turnover threshold + use-case approval); until live, no cash/personal QR and no pooling strategy without finance/legal sign-off | OPEN external | Finance / Legal |
| D20 | GST / TDS / aggregator rules / permits | CA + legal sign-off required before Phase 4/5 live money and before enabling cash | OPEN external | CA / Legal |

---

## 2. Paise convention (D1 / D2 / D6)

- **All** new rides money fields end with `Paise` and are JSON integers (`type: integer, minimum: 0` for charges/amounts; signed integer where credits/debits are mixed).
- Internally: no rupee decimals, no floating point math in money paths. Convert only at the boundary with `toPaise(rupees)` / `toRupees(paise)`.
- Existing delivery code stays in rupee `round2`; do not mix units inside one calculation. Map at integration boundaries only.
- Commission uses basis points (`rateBps`: 1500 / 1200 / 1000) and integer half-up rounding: `floor((basePaise * rateBps + 5000) / 10000)`.
- Day key for slab counters: `istDayKey(date)` = IST calendar date `YYYY-MM-DD` at UTC+05:30 (tests cover 18:29:59Z vs 18:30:00Z boundary).
- Slab position (`rideNumberToday`) is assigned once from an atomic per-driver/per-IST-day counter at completion. Exactly one position per completed ride; concurrent completion must produce unique positions.

---

## 3. Commission base + fee + worked reconciliation (D3 / D4 / D5)

### Locked formulas (paise)

```
commissionBasePaise = baseFarePaise + distanceFarePaise + timeFarePaise
                    + nightFarePaise + waitingFarePaise
                    + pickupCompensationPaise + extraStopFarePaise

commissionPaise     = floor((commissionBasePaise * rateBps + 5000) / 10000)
riderFareNetPaise   = commissionBasePaise - commissionPaise

platformFeePaise    = 300 (0 charged when active Pass waives the ride)
customerChargePaise = commissionBasePaise + platformFeeChargePaise + taxPaise + passThroughPaise
```

Explicitly **excluded** from commission base: customer platform fee, GST/taxes, tolls/parking pass-through, pass discounts/coupons.

### Resolution of the inconsistent 21-ride narrative in the strategy draft

The strategy draft's 21-ride paragraph said platform earns Rs 343 across Rs 2,100 fares and the rider nets Rs 1,757 (`2,100 - 343`), which implicitly deducted the Rs 63 platform fees from the rider. The same document's 30-ride example treats the fee as additive: customers pay fare + Rs 3 (12 online x Rs 78 = Rs 936) and rider net is `fares - commission` (30 x Rs 75 = Rs 2,250 fares; minus Rs 277.50 commission = Rs 1,972.50).

**Locked resolution (matches the 30-ride example and the "customer platform fee" label):**

- Customer pays `fare + Rs 3` (Rs 103 per Rs 100 ride, unless Pass waives the fee).
- Rider earns `fare - commission` = Rs 100 - commission.
- Platform revenue = commission + platform fee (Rs 343 on the 21-ride day).
- Rider net on 21 x Rs 100 = Rs 1,820 (not Rs 1,757). Total customer outflow = Rs 2,163 = Rs 1,820 + Rs 343.

Verified in `ride-money.rules.spec.ts`:

| Example | Commission | Platform fees | Platform revenue | Rider net | Customer outflow |
|---|---:|---:|---:|---:|---:|
| 21 rides @ Rs 100 (10@15%, 10@12%, 1@10%) | Rs 280.00 | Rs 63.00 | **Rs 343.00** | **Rs 1,820.00** | Rs 2,163.00 |
| 30 rides @ Rs 75 (10@15%, 10@12%, 10@10%) | Rs 277.50 | Rs 90.00 | **Rs 367.50** | **Rs 1,972.50** | Rs 2,340.00 |

Mixed 15 online / 6 cash on the 21-ride day (zero tax/tolls):

- Online customer payments: `15 x Rs 103 = Rs 1,545`
- Cash collected by rider: `6 x Rs 103 = Rs 618`
- Platform retains full revenue incl. cash-ride dues: `Rs 343` (Rs 280 commission + Rs 63 fees; of which cash-ride commission+fees = Rs 70 + Rs 18 = Rs 88 offset from online settlement)
- Rider gateway transfer = `1545 - 343 = Rs 1,202`; rider keeps cash `Rs 618`; total = **Rs 1,820**; platform = **Rs 343**; dues = **Rs 0**.

If Finance instead wants the fee deducted from rider fare (old narrative), that is a product change requiring a new decision; it is not what is locked here.

---

## 4. Ride state machine (D7)

Locked in `ride-domain.ts`; 16 statuses; `closed` is the only terminal.

```
searching_driver -> driver_assigned | no_driver_found | cancelled_by_customer | expired
driver_assigned  -> en_route_pickup | cancelled_by_customer | cancelled_by_driver
en_route_pickup  -> arrived_pickup | cancelled_by_customer | cancelled_by_driver
arrived_pickup   -> in_progress | no_show_customer | cancelled_by_customer | cancelled_by_driver
in_progress      -> arrived_drop
arrived_drop     -> payment_pending
payment_pending  -> completed | disputed | closed
completed        -> closed | disputed
disputed         -> completed | refunded | closed
refunded         -> closed
cancelled_by_customer -> refunded | closed
cancelled_by_driver   -> searching_driver | cancelled_by_customer | closed
no_driver_found       -> searching_driver | cancelled_by_customer | expired | closed
no_show_customer      -> disputed | closed
expired               -> closed
closed                -> (terminal)
```

- Active assignment statuses (hold driver + vehicle; one active ride per driver and vehicle): `driver_assigned`, `en_route_pickup`, `arrived_pickup`, `in_progress`, `arrived_drop`, `payment_pending`.
- Driver/vehicle released on: `completed`, `cancelled_by_customer`, `cancelled_by_driver`, `no_driver_found`, `no_show_customer`, `expired`, `closed`.
- Cancellation/refund/dispute never moves a completed ride backward; money corrections use reversing ledger entries (`reversal`).

---

## 5. Payment, ledger and online-rule lock (D8 - D14)

Full detail, postings and compliance path: `docs/rides/PAYMENTS-AND-ROUTE-COMPLIANCE.md`.

- Modes: `online`, `company_qr`, `cash` (cash includes personal QR). `online` + `company_qr` count toward the 40% online share. Phase 4.5 surfaces availability per mode from the persisted zone/ride snapshot + real provider/flag state only (`RidePaymentStatusDto.paymentModeAvailability`); unavailable modes carry a reason and are never default-enabled.
- Ledger entry types: `ride_fare`, `commission`, `cash_collected`, `settlement_payout`, `payout`, `payout_fee`, `incentive`, `penalty`, `reversal`, `adjustment`.
- Online completion: credit `ride_fare` (F), debit `commission` (C) -> balance += (F - C). Settlement transfer debits actual bank/UPI transfer net of dues.
- Cash completion: credit `ride_fare` (F), debit `commission` (C), debit `cash_collected` (full cash customer charge T) -> dues = C + platform fee + tax + pass-through (zero tax/toll = C + fee).
- 40% rule: window 10, min sample 10, entry below 40%, recovery at 45%.
- Caps: Bike/Auto soft 10000 / hard 15000 paise; Cabs soft 25000 / hard 35000 paise. Cash blocked when projected dues > hard cap.
- Slab/abuse override: audited admin override can lock 15% + `online_only`; clears on admin action.

---

## 6. Razorpay Route / finance compliance path (D18 / D19 / D20)

Detailed gates, fee tables, env refs and checklist: `docs/rides/PAYMENTS-AND-ROUTE-COMPLIANCE.md`.

Locked gate rules for implementation:

| Mode | Live money? | Enabled features | Hard prerequisites |
|---|---|---|---|
| `disabled` (default) | No | dev adapters/test keys outside production only; never marks paid | none (safe default) |
| `prepaid_direct` | Online prepaid only, no cash | `online` only; manual/approved payout path only with signed finance/legal exception | `RIDES_FINANCE_SIGNOFF_REF`, `RIDES_ESCROW_POLICY_REF`, `RIDES_RECON_REF`, `RIDES_GST_APPROVAL_REF` |
| `route_split` | Split-settlement via gateway nodal account | `online`, `company_qr`, then `cash` with dues offset | Route live + `RIDES_ROUTE_ELIGIBILITY_REF` + linked accounts + webhook verification + settlement recon + finance/GST refs |
| `route_split_instant` | Above + instant payout | Optional instant payout with fee/default free tier | Provider instant enabled + finance sign-off on fee/free-tier |

Production must fail closed (refuse to start/enable money features) if a selected mode lacks its required refs. Cash/personal QR must never be enabled in production unless mode is `route_split*` (or an explicit signed `RIDES_CASH_PILOT_APPROVAL_REF` exception is recorded).

External sign-off table:

| Item | Owner | Status | Blocks |
|---|---|---|---|
| Razorpay account + Route eligibility/activation | Finance | OPEN | Phase 5 live split, cash mode |
| Commission base / fee / GST treatment CA note | CA | OPEN | Phase 4 live money, invoices |
| Rider commission GST invoicing/credit notes, TDS/TCS | CA / Finance | OPEN | Phase 5 payouts |
| State aggregator guidelines (base fares, 80% payout, insurance), bike-taxi/auto permit rules | Legal | OPEN | Zone activation per state |
| Escrow/nodal policy + refund policy | Legal / Finance | OPEN | Phase 4/5 |
| Insurance / liability / contractor terms | Legal / Founder | OPEN | Launch |
| DPDP / location retention & consent | Legal / Security | OPEN | Launch |

---

## 7. API + RBAC + flags lock (D15 - D17)

- 83 operations / 72 paths / 103 schemas in `docs/rides/openapi-rides.json`, generated from the route manifest (`npm run openapi:rides`).
- Every money/state mutation requires `Idempotency-Key` (24h TTL, `^[A-Za-z0-9._:-]{8,128}$`).
- Public tracking uses ride-scoped expiring signed token; tracking endpoints are public only by token.
- Proposed admin permissions (`rides.zones.manage`, `rides.ratecards.manage`, `rides.ops.manage`, `rides.compliance.manage`, `rides.settlements.manage`, `rides.disputes.manage`) are in the RBAC matrix; they are **not yet registered** in the global permission catalogue. Phase 1 (first rides admin controller) must register them together with role seeds and the route-permission test.
- Feature flags default off; zone capability config is the second gate.

---

## 8. Phase 0 verification evidence

- `npm run openapi:rides` -> `Wrote 53 rides contract routes (47 paths, 58 schemas)`.
- `npx jest --runInBand "src/rides"` -> 2 suites / 33 tests passed (money rules + contract/state/RBAC/OpenAPI locks).
- `npx tsc --noEmit` -> exit 0.
- `npx eslint "src/rides/**/*.ts" --quiet` -> exit 0 (0 errors).
- Existing tree had uncommitted changes before Phase 0; Phase 0 added only `src/rides/**`, `scripts/generate-rides-openapi.js`, `docs/rides/**`, one `openapi:rides` npm script and the roadmap status note.

## 9. Residual Phase 0 / next-phase items

- Register `RIDES_*` env vars in `.env.example` / deployment secret checklist when Phase 4-5 wiring lands (documented in the compliance doc).
- Add Mongoose schemas in Phase 1 that conform to the Phase 0.4 manifest (`rides-index-manifest.ts`: 14 collections / 59 indexes; every schema passes `{ collection: name }` and keeps index names/keys in sync).
- Wire the proposed admin permissions into the canonical permission catalogue with the first admin controllers (Phase 1).
- Obtain external sign-offs in the table above before enabling live money.

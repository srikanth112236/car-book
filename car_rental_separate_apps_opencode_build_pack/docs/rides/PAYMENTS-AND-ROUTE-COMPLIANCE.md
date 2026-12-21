# Local Rides - Payments, Razorpay Route & Finance Compliance Path (Phase 0 lock)

Date: 20 Dec 2026
Status: **Policy + gate rules locked in code/docs; all external financial, legal and provider approvals are OPEN. No live payment, route split, cash mode or payout is enabled.**

Related:

- Decision record: `docs/rides/PHASE0-DECISIONS.md`
- API contract: `docs/rides/API-CONTRACTS.md`
- Split instruction builder (Phase 5.2, pure + tested): `docs/rides/SPLIT-INSTRUCTIONS.md`
- Settlement transfers + hold/release + transfer webhooks + reversals (Phase 5.3): `docs/rides/SETTLEMENT-TRANSFERS.md`
- Settlement modes/payout speeds, instant fee/free-instant policy + rider payout UX (Phase 5.4): `docs/rides/PAYOUT-MODES-AND-FEES.md`
- Money rules in code: `car-rental-backend/src/rides/contracts/ride-money.rules.ts`
- Existing delivery payment provider pattern to reuse: `car-rental-backend/src/delivery/providers/razorpay-payment.provider.ts`, `docs/delivery/PAYMENTS-ESCROW-PAYOUTS-COD.md`

---

## 1. Locked money model

For a completed ride:

```
F = fare subtotal (commission base, paise) = base + distance + time + night + waiting + pickupComp + extraStop
C = commission = round_half_up(F * rateBps / 10_000)      // 15% / 12% / 10% marginal slab
E = rider entitlement from fare = F - C
P = platform fee charged to customer = 300 paise (0 if active Pass waives this ride)
X = tax/GST (per CA-approved rule; excluded from commission base)
R = tolls/parking pass-through (excluded from commission base)
T = customer total charge = F + P_charge + X + R
G = platform revenue for the ride = C + P_charge (+ tax on platform services per CA rule)
```

- Rider net economics across rides = `sum(F) - sum(C)`; the customer platform fee never reduces rider fare earnings.
- Platform fee is always additive to the customer, never taken out of rider fare.
- For cash rides the rider collects `T`; rider owes `T - E = C + P_charge + X + R` (zero tax/toll case: `C + P`).

### Resolved inconsistency in the strategy draft

- Old 21-ride narrative deducted the Rs 63 fees from rider: `2100 - 343 = 1757`.
- 30-ride example treated fees as additive: customers paid `12 x (75+3) = 936` online; rider net = `fares - commission = 2250 - 277.50 = 1972.50`.
- **Locked:** additive fee model (matches 30-ride example and "customer platform fee"). 21 x Rs 100 gives rider net **Rs 1,820** and platform revenue **Rs 343** (customer outflow Rs 2,163). See `PHASE0-DECISIONS.md` section 3.

---

## 2. Ledger posting model (paise, append-only)

Sign convention: **positive balance = platform owes rider; negative balance = rider dues.** Unique idempotency key = `(riderId, referenceType, referenceId, type)`.

Entry types: `ride_fare`, `commission`, `cash_collected`, `settlement_payout`, `payout`, `payout_fee`, `incentive`, `penalty`, `reversal`, `adjustment`.

### Completion (one immutable `ride_financial` record created in the same transaction)

| Mode | Entries at completion | Balance after completion |
|---|---|---|
| `online` / `company_qr` | credit `ride_fare` F; debit `commission` C | `+ (F - C)` payable (unsettled) |
| `cash` | credit `ride_fare` F; debit `commission` C; debit `cash_collected` T | `- (C + P_charge + X + R)` dues |

### Settlement / offset

Phase 5.2 implements these formulas as a pure tested split instruction builder (`src/rides/finance/ride-split.rules.ts`; see `SPLIT-INSTRUCTIONS.md`). Phase 5.3 executes those instructions behind the settlement/payout gates (`src/rides/finance/ride-settlement-transfer.*`; see `SETTLEMENT-TRANSFERS.md`): online/QR capture creates a provider transfer `on_hold`, verified drop OTP/completion releases it (immediate where completion is already verified), verified transfer webhooks advance state idempotently, `paid` posts the `settlement_payout` debit once, and full refunds reverse the transfer + ledger; failures require a provider status query before any retry. Dev adapters stay non-live and never report `paid`; production without route_split + split flag + Route eligibility ref fails closed.

| Event | Entries | Balance after |
|---|---|---|
| Online charge captured and gateway split released to rider (no prior dues) | debit `settlement_payout` E (actual bank/UPI transfer) | `0` |
| Rider had prior dues D, online payment captured | platform share from gateway = `C + P_charge + min(D, E)`; rider transfer = `E - min(D, E)`; debit `settlement_payout` actual transfer | `min(0, E - D)` (remaining dues if `D > E`) |
| Cash ride | no transfer; dues sit on balance | negative balance = dues |
| Rider repays dues / future online payout offsets | `settlement`/`adjustment`/`payout` per phase 5 design; dues debit reduces toward 0 | tracks remaining dues |
| Optional instant/same-day payout chosen | Transfer pays rider net `E - offset - fee`; ledger debits `settlement_payout` net payout + separate `payout_fee` fee (e.g. 500 paise on extra instant withdrawals; first eligible instant/day free under configurable Rs 300/clean-dues/40%-online policy) | payable reduced to `0` by net payout + fee (fee never enters dues offset/platform share) |
| Manual batch payout (only with approved exception) | `payout` debit amount sent | reduces payable |
| Refund/cancellation/dispute after completion | new `reversal` entries mirroring original entries (never edits); provider transfer reversal where already settled | reverses net effect |
| Incentive / penalty / admin adjustment | `incentive` credit / `penalty` debit / `adjustment` signed | per amount |

### Invariants (tested from Phase 3)

1. Sum of ledger entries for a rider = materialized `payablePaise - duesPaise`. Reconciliation job asserts zero drift.
2. Replaying completion/webhook/settlement events never creates duplicate entries.
3. Online transfer + cash in hand + platform retained = total customer charges for any mix (auto-offset works for any online %).
4. Rider net = gross fares - commission regardless of payment mix.

### Worked mixed check (21 rides @ Rs 100, 15 online / 6 cash)

- Commission total 28000 paise (Rs 280); fees 6300 paise (Rs 63); platform revenue 34300 paise (Rs 343).
- Online customer payments: 15 x 10300 = 154500 paise (Rs 1,545). Cash collected by rider: 6 x 10300 = 61800 paise (Rs 618).
- Online split: platform keeps 34300 (includes offsetting cash-ride dues 8800 = Rs 88: cash rides 16-21 commission Rs 70 + fees Rs 18); rider transfer 120200 paise (Rs 1,202).
- Rider total = 120200 + 61800 = 182000 paise (Rs 1,820). Platform = 34300 (Rs 343). Zero dues left.

### Worked mixed check (30 rides @ Rs 75, 12 online = 40% / 18 cash)

- Commission 27750 paise (Rs 277.50) + fees 9000 (Rs 90) = 36750 (Rs 367.50).
- Online pool: 12 x 7800 = 93600 paise (Rs 936); transfer = 93600 - 36750 = 56850 (Rs 568.50).
- Cash in pocket: 18 x 7800 = 140400 (Rs 1,404).
- Rider total = 140400 + 56850 = 197250 (Rs 1,972.50) = 225000 fares - 27750 commission.

---

## 3. Razorpay Route mechanics and published cost picture

Razorpay Route (or equivalent split-settlement provider) keeps customer money in the gateway nodal/escrow account and splits at capture:

- Rider linked account created during onboarding (bank account/UPI + KYC status via provider).
- On capture: platform share = `C + P_charge + duesOffset`; rider share = `E - duesOffset`; transfer to rider linked account can be `on_hold` until drop OTP/completion is verified, then released.
- Settlement timing: gateway default cycle (typically T+1/T+2 working days per account terms, no extra fee) or optional same-day / instant add-ons.
- Webhooks: payment captured/failed/refunded, transfer created/processed/failed/reversed, settlement processed. Raw body signature verification, dedupe by event id, fast ack + queued idempotent processing, daily reconciliation.
- **Never** route fares through the company current account and manually pay riders as the steady-state design (tax distortion + RBI PA/escrow concern + payout friction). The existing delivery manual payout adapter is not the rides default.

### Published fee reference (provider-published, confirm current contract before activation)

Fees are on the gateway side (not deducted from rider ledger unless finance chooses to pass the optional instant fee):

| Component | Rate (+18% GST) |
|---|---|
| Standard PG fee (in-app UPI/card/netbanking) | 2.00% + GST = 2.36% |
| Standalone UPI QR pricing (when applicable) | 0.99% + GST |
| Route split-transfer add-on | 0.25% + GST = 0.295% |
| Standard settlement (gateway cycle) | Rs 0 extra |
| Same-day (T+0 / batch window) add-on | 0.15-0.20% + GST (0.177-0.236%) |
| Instant (~10 sec, 24x7) add-on | 0.20-0.30% + GST (0.236-0.354%) |

Upper-bound all-in examples (standard 2% + 0.25% + GST = 2.655%):

| Settlement speed | All-in rate | On Rs 1,000 | On Rs 2,000 | On Rs 3,000 |
|---|---:|---:|---:|---:|
| Standard (T+1/T+2 cycle) | 2.655% | Rs 26.55 | Rs 53.10 | Rs 79.65 |
| Same-day (upper bound) | 2.891% | Rs 28.91 | Rs 57.82 | Rs 86.73 |
| Instant (upper bound) | 3.009% | Rs 30.09 | Rs 60.18 | Rs 90.27 |

On a Rs 100 ride with Rs 15 commission + Rs 3 fee (Rs 18 platform revenue), standard gateway cost ~Rs 2.66 (2.655% of Rs 103) leaves positive contribution before infra; rates/take must be re-checked against actual provider pricing before launch. Instant payout fee policy: 1 free instant/day above Rs 300 net (clean dues, >=40% online), extra instant flat Rs 5 (500 paise, configurable) or pass-through provider fee.

### Route eligibility constraint (external gate)

Per the strategy brief and Razorpay/RBI Payment Aggregator requirements, Route activation requires PA eligibility such as domestic turnover above Rs 40 lakh in the current or previous FY (verified via GSTR-3B) or export turnover above Rs 5 lakh, plus a written use-case description and provider approval. **Verify current requirements with Razorpay before activation; this is not legal advice.** Until approved, Route modes stay off.

---

## 4. Settlement launch modes + hard gate rules

`RIDES_SETTLEMENT_MODE` is locked to: `disabled | prepaid_direct | route_split | route_split_instant`.

| Mode | What is allowed | What is blocked | Required refs (production) |
|---|---|---|---|
| `disabled` (default) | Dev adapters outside production or test-mode keys in non-prod only; explicit dev disclosure; never marks money paid in prod | All live money | none (safe default) |
| `prepaid_direct` | Online prepaid customer payments only, no cash/personal QR; rider payout only via approved manual path; ledger still records payable/dues; pilot only | Cash mode, company QR if not prepaid, instant payout | `RIDES_FINANCE_SIGNOFF_REF`, `RIDES_GST_APPROVAL_REF`, `RIDES_RECON_REF`, `RIDES_ESCROW_POLICY_REF`, `RIDES_REFUND_POLICY_REF`, live gateway keys + webhook secret, `RIDES_LEGAL_AGGREGATOR_APPROVAL_REF` |
| `route_split` | `online`, `company_qr`, then `cash` with dues offset; linked accounts; transfer on_hold until drop OTP; default settlement cycle | Instant payout unless enabled separately | Above + `RIDES_ROUTE_ELIGIBILITY_REF`, `RIDES_SPLIT_SETTLEMENT_ENABLED=true`, linked-account onboarding live, settlement webhook verified, provider live keys |
| `route_split_instant` | Above + optional instant/same-day payout | Anything without fee policy approval | Above + `RIDES_INSTANT_PAYOUT_ENABLED=true` + provider instant enabled + finance approval of fee/free-tier policy |

Phase 5.6 implementation: per-zone `launchConfig` on `ridezones` (snapshotted onto rides) gates `online`/`company_qr`/`cash` (cash/personal QR) and the `splitSettlement`/`instantPayout`/`manualBatchPayout` features behind `approvals` refs (`routePaApprovalRef`, `financeSignoffRef`, `legalApprovalRef`, etc.). Production with no stored config fails closed (`ZONE_LAUNCH_CONFIG_MISSING`); explicit config is enforced in every env. Manual batch payouts always require zone `manualBatchPayout=true` + zone legal/finance refs + global `RIDES_MANUAL_PAYOUT_LEGAL_APPROVAL_REF` + `RIDES_MANUAL_PAYOUT_FINANCE_APPROVAL_REF` and reuse the existing payout adapter. See `COMPLIANCE-GATED-LAUNCH-MODE.md`.

Locked production refusal rules (to implement in Phase 4/5 readiness checks and startup/feature guard):

1. `RIDES_ENABLED=true` in production with `RIDES_SETTLEMENT_MODE=disabled` -> payment routes fail closed with `RIDE_SETTLEMENT_NOT_CONFIGURED`.
2. `RIDES_CASH_MODE_ENABLED=true` -> refused unless `RIDES_SETTLEMENT_MODE` is `route_split` or `route_split_instant`, `RIDES_SPLIT_SETTLEMENT_ENABLED=true` and `RIDES_ROUTE_ELIGIBILITY_REF` present; OR explicit signed `RIDES_CASH_PILOT_APPROVAL_REF` is present (exception recorded in audit/report). Default: refuse.
3. `RIDES_ROUTE_ELIGIBILITY_REF` missing in `route_split*` -> refuse.
4. `RIDES_INSTANT_PAYOUT_ENABLED=true` without `RIDES_SPLIT_SETTLEMENT_ENABLED=true` and finance sign-off -> refuse.
5. Test keys (`rzp_test_*`) accepted only outside production; dev/no-op provider never marks payment paid (reuse existing delivery validation behavior).
6. Presence of a ref is evidence of owner sign-off, never fabricated; no ref -> gate stays closed and readiness report lists blockers.
7. Only a verified webhook (or explicit cash collection action by the rider with drop OTP verified) may change payment state; client callbacks are never trusted.

---

## 5. End-ride payment flow and webhook lifecycle

1. Drop OTP verified -> ride `payment_pending`.
2. Rider selects mode via `POST /rider/rides/{id}/payment-mode`:
   - `cash`: server evaluates `evaluateCashEligibility` (online-only policy + projected dues vs hard cap). If blocked -> `RIDE_ONLINE_ONLY_POLICY` / `RIDE_CASH_DUES_CAP_EXCEEDED`; rider must choose online/QR. If allowed -> `cash_collected` ledger debit + ride completed (or stays pending until confirmation per Phase 4 design; contract response returns payment status).
   - `online`: create payment order for locked charge T (server-side amount only); customer pays via in-app UPI/card; verified webhook -> payment paid -> driver transfer released/held per settlement mode -> ride completed.
   - `company_qr`: rider app requests `POST /rider/rides/{id}/payment-qr` -> provider dynamic QR bound to rideId + amount + TTL; customer pays; payment webhook -> paid state + rider paid chime event -> split transfer.
3. Online share bookkeeping: after completion, recompute rolling online ratio (30-record/10-window per spec defaults) and update `rider_compliance_state` (online_only with 45% recovery hysteresis).
4. Customer app at drop shows exact locked fare (`lockedFarePaise` / `fare.totalChargePaise`), warns against scanning personal QR stickers (`personalQrWarning`) and against paying any driver personal QR; pay only the exact locked amount shown in the app; pass/dispute perks tie to online/company QR payments.
5. Cash flow (Phase 4.4): after drop OTP verification (`payment_pending`), driver confirms cash received via `POST /rider/rides/{id}/cash-collected` (or `POST /rider/rides/{id}/payment-mode` with `mode: 'cash'` + confirmed receipt). The endpoint enforces drop OTP evidence, cash flag, production settlement gate, zone mode allow-list, ONLINE_ONLY policy and projected dues hard cap; rejects client amounts; records immediate immutable financial + ledger postings (`ride_fare`, `commission`, `cash_collected`, dues = commission + fee + tax + pass-through); idempotent replay of completed cash rides; conflicting paid mode -> 409 `RIDE_PAYMENT_ALREADY_PAID`. See `docs/rides/CASH-COLLECTION.md`.
5. Duplicate/out-of-order/failed webhooks:
   - invalid signature -> 400, no state change;
   - duplicate event id -> 200 duplicate:true, no mutation;
   - amount/order/currency mismatch -> exception flagged, status remains pending/failed, no paid state;
   - refund -> reversal entries + provider refund call (policy gated).
6. Phase 4.5 payment UX guardrails: no advance tip prompts, no post-booking fee prompts and no mid-checkout price changes; the exact locked fare is shown at start and drop (`guardrails`, `lockedFarePaise`). Client tip/fee fields are rejected like client amounts. Mode availability comes only from the persisted zone/ride snapshot + real provider/flag state (`paymentModeAvailability`, unavailable modes carry a reason; no fallback/default-enable; production settlement/provider failures fail closed). A verified failure snapshot yields retry/change-mode guidance without repricing. Paid online/QR cancellations execute the provider refund after the cancellation is recorded (processed or retryable failed snapshot; provider failure never blocks cancellation or double-reverses the ledger; cash stays manual). Customer receipt: `GET /portal/rides/{id}/receipt`. See `docs/rides/PAYMENT-UX-GUARDRAILS.md`.

---

## 6. Finance / CA / legal sign-off checklist (OPEN)

These cannot be closed by code; record evidence refs in env before live money. Controlled collection/validation/export of real finance refs (finance/CA/GST/TDS/Route/escrow/refund/recon + optional manual payout/cash/aggregator approvals) is available via `scripts/rides-production-finance-refs.js`; see `PRODUCTION-FINANCE-REFS-WORKFLOW.md`. The workflow never invents approvals or enables live money:

| # | Item | Why / locked dependency | Owner | Evidence ref | Status |
|---|---|---|---|---|---|
| 1 | Commission base definition sign-off | D3 excludes fee/GST/tolls/pass discounts; additive fee resolution | CA / Finance | `RIDES_FINANCE_SIGNOFF_REF` | OPEN |
| 2 | GST treatment of commission, platform fee, pass, payout fee, rider invoices/credit notes, e-invoice threshold | Platform revenue vs pass-through; invoice templates; tax on fare by state/aggregator model | CA | `RIDES_GST_APPROVAL_REF` | OPEN |
| 3 | TDS/TCS applicability on rider payouts, PAN collection, reporting | Payout compliance | CA / Finance | (in finance signoff pack) | OPEN |
| 4 | Razorpay Route eligibility + use-case approval + live keys + webhook secret | Split settlement / nodal account required for cash & auto-offset | Finance | `RIDES_ROUTE_ELIGIBILITY_REF` | OPEN |
| 5 | Escrow/nodal fund-flow policy and refund/dispute reserve | No pooling in current account; refund handling | Legal / Finance | `RIDES_ESCROW_POLICY_REF`, `RIDES_REFUND_POLICY_REF` | OPEN |
| 6 | Daily settlement reconciliation process owner & evidence | Zero unexplained variance before scale | Finance / Ops | `RIDES_RECON_REF` | OPEN |
| 7 | Motor Vehicle Aggregator Guidelines (state base fares, 80% driver payout, surge, insurance, grievance officer) | Rate cards/config per state/zone; commission max 15% <= 20% cap | Legal | `RIDES_LEGAL_AGGREGATOR_APPROVAL_REF` | OPEN |
| 8 | Bike-taxi/auto permit & state legality flags | Zone `permitFlags`; fail closed where not permitted | Legal / Ops | per-zone approval record | OPEN |
| 9 | Rider contractor terms, payout tax reporting, classification | Rider engagement model | Legal / Founder | contract pack | OPEN |
| 10 | Passenger/driver/vehicle insurance and liability | Claims/disputes | Legal / Finance | policy pack | OPEN |
| 11 | DPDP consent, location retention, PII masking, breach process | Location trails, KYC/payout data | Legal / Security | DPIA + retention config | OPEN |
| 12 | Support coverage & grievance SLA per active zone | `supportCoverageWindow` | Ops | runbook | OPEN |

---

## 7. Env contract (to add to `.env.example` when Phase 4/5 wires providers)

Mirrors delivery provider style: refs are presence-checked evidence references; test keys only non-production; invalid/missing fails closed.

| Env var | Purpose |
|---|---|
| `RIDES_ENABLED` | Master rides feature flag (default false) |
| `RIDES_CASH_MODE_ENABLED` | Enables cash/personal-QR mode (requires gate rules above; default false) |
| `RIDES_SPLIT_SETTLEMENT_ENABLED` | Enables Route split transfer release (default false) |
| `RIDES_PASS_ENABLED` | Enables Rs 99 customer pass purchase (default false) |
| `RIDES_INSTANT_PAYOUT_ENABLED` | Enables instant/same-day payout options (default false) |
| `RIDE_PAYOUT_SAME_DAY_FEE_PAISE`, `RIDE_PAYOUT_INSTANT_FEE_PAISE` | Flat accelerated payout fees (default 500 paise each, clamp 0..10000; passed only to riders choosing the speed) |
| `RIDE_PAYOUT_FREE_INSTANT_PER_DAY`, `RIDE_PAYOUT_FREE_INSTANT_MIN_AMOUNT_PAISE`, `RIDE_PAYOUT_FREE_INSTANT_MIN_ONLINE_SHARE_PCT`, `RIDE_PAYOUT_FREE_INSTANT_REQUIRE_CLEAN_DUES` | Free instant/day policy config (defaults 1/day, Rs 300 = 30000 paise, >=40% online, clean dues required) |
| `RIDES_SETTLEMENT_MODE` | `disabled` (default) / `prepaid_direct` / `route_split` / `route_split_instant` |
| `RIDES_GATEWAY_PROVIDER` | `dev` (non-prod only) / `razorpay` |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Shared Razorpay credentials (production requires `rzp_live_*`, non-placeholder) |
| `RAZORPAY_API_BASE`, `RAZORPAY_TIMEOUT_MS` | Shared REST base/timeout |
| `RIDES_UPI_QR_PROVIDER`, `RIDES_UPI_QR_BASE_URL`, `RIDES_UPI_QR_API_KEY`, `RIDES_UPI_QR_TIMEOUT_MS` | Company dynamic QR provider (HTTPS + non-placeholder in prod) |
| `RIDES_PAYOUT_PROVIDER`, `RIDES_PAYOUT_BASE_URL`, `RIDES_PAYOUT_API_KEY`, `RIDES_PAYOUT_TIMEOUT_MS` | Payout/Route linked-account operations provider (`dev` non-prod no-op never live/payout-ready; `http` HTTPS live with fail-closed prod config/timeouts; Phase 5.1) |
| `RIDES_FINANCE_SIGNOFF_REF` | Finance sign-off ref (commission base, fee, payout policy) |
| `RIDES_GST_APPROVAL_REF` | CA/GST approval ref |
| `RIDES_ROUTE_ELIGIBILITY_REF` | Razorpay Route eligibility/activation evidence ref |
| `RIDES_RECON_REF` | Settlement reconciliation process/evidence ref |
| `RIDES_ESCROW_POLICY_REF` | Nodal/escrow fund-flow policy approval ref |
| `RIDES_REFUND_POLICY_REF` | Refund/dispute policy approval ref |
| `RIDES_CASH_PILOT_APPROVAL_REF` | Optional signed exception for cash pilot outside route_split |
| `RIDES_LEGAL_AGGREGATOR_APPROVAL_REF` | Legal approval for state aggregator/permit compliance |
| `RIDES_MANUAL_PAYOUT_LEGAL_APPROVAL_REF`, `RIDES_MANUAL_PAYOUT_FINANCE_APPROVAL_REF` | Explicit legal/finance approval refs required (with per-zone `manualBatchPayout=true` + zone approval refs) before the existing-adapter manual batch payout path can create a batch (Phase 5.6; default absent = blocked) |

---

## 8. Go / no-go checklist before live money (all must be checked)

- [ ] Finance/CA signed commission base + additive fee model + GST/TDS notes (`RIDES_FINANCE_SIGNOFF_REF`, `RIDES_GST_APPROVAL_REF`).
- [ ] Razorpay Route activated and eligibility evidence recorded (`RIDES_ROUTE_ELIGIBILITY_REF`).
- [ ] Rider linked-account onboarding tested end-to-end with sandbox/live test rider; sensitive data encrypted/masked.
- [ ] Payment + QR + settlement webhooks verified against real provider deliveries in staging; duplicate/out-of-order/invalid signature tests pass.
- [ ] Split builder + dues offset property tests and 21-ride/30-ride golden tests pass. (P5.2 pure builder, property tests and both golden checks landed in `ride-split.rules.spec.ts`; checklist remains open until the full Phase 5 gate and external evidence refs are recorded.)
- [ ] Reconciliation run shows zero unexplained variance; exception queue and owner assigned.
- [ ] Refund/reversal flow tested including post-settlement reversal.
- [ ] Legal: aggregator guidelines, state permits (`permitFlags` fail closed), insurance, contractor terms, DPDP (`RIDES_LEGAL_AGGREGATOR_APPROVAL_REF`).
- [ ] Feature flags default off; mode gates refuse misconfiguration in production (readiness report verified).
- [ ] Rollback: flipping `RIDES_ENABLED=false` / `RIDES_SETTLEMENT_MODE=disabled` hides live money paths without breaking existing delivery/marketplace flows.

No item may be marked done based on code alone; external evidence references are required.

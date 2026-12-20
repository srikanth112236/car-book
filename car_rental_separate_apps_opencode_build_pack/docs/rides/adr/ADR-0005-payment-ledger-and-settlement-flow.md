# ADR-0005: Payment modes, rider ledger and settlement flow

- Status: Accepted (locked 20 Dec 2026); execution wiring lands in Phases 3-5 behind compliance gates
- Phase: 0.2
- Related: `docs/rides/PHASE0-DECISIONS.md` (D8-D14), `docs/rides/PAYMENTS-AND-ROUTE-COMPLIANCE.md`, `src/rides/contracts/ride-domain.ts`, `src/rides/contracts/ride-money.rules.ts`

## Context

Riders can be paid by the customer in three ways: in-app online, the company dynamic QR shown in the rider app, or cash / the rider's personal QR. The platform must collect commission + platform fee even when the rider receives money directly, without pooling all fares in the company current account or relying on chasing riders for dues.

The delivery vertical's prepaid/COD batch payout model does not cover per-ride marginal commission, driver dues, 40% online rule, auto-offset or split settlement.

## Decision

### Payment modes

`online` (in-app UPI/card/netbanking), `company_qr` (dynamic WheelHouse UPI QR bound to rideId + amount + TTL), `cash` (cash or rider personal QR; explicitly off-platform and creates dues). Online share counts only `online` + `company_qr`.

### Rider ledger (append-only, integer paise)

Sign convention: **positive balance = platform owes rider; negative = rider dues.** Entry types: `ride_fare`, `commission`, `cash_collected`, `settlement_payout`, `payout`, `payout_fee`, `incentive`, `penalty`, `reversal`, `adjustment`. Idempotency unique key per `(riderId, referenceType, referenceId, type)`; corrections only via `reversal`.

| Mode | Completion postings | Balance effect |
|---|---|---|
| `online` / `company_qr` | credit `ride_fare` F; debit `commission` C | `+(F - C)` payable |
| `cash` | credit `ride_fare` F; debit `commission` C; debit `cash_collected` T (full customer charge collected in cash) | `-(C + P + X + R)` dues (zero tax/toll = `-(C+P)`) |

- Settlement transfer debits actual bank/UPI transfer; prior dues are offset first (platform share = `C + P + duesOffset`; rider transfer = `E - duesOffset`).
- If `E < dues`, rider transfer is `0` and remaining dues carry forward (negative balance).
- Refunds/cancellations/disputes create reversing entries; provider transfer reversal follows if already settled.
- Optional instant payout fee posts `payout_fee`; manual batch payouts only with approved exception, posting `payout`.

### Enforcement rules

- **40% online rule:** rolling 10 completed rides, minimum sample 10; below 40% -> `online_only` dispatch (cash blocked); recover at >= 45% (hysteresis).
- **Negative dues caps:** Bike/Auto soft 10,000 / hard 15,000 paise; Cabs soft 25,000 / hard 35,000 paise. Cash selection blocked if projected dues exceed hard cap; soft warning at cap.
- **Slab/abuse guardrail:** outstanding dues or personal-QR-demand flags -> 15% slab locked + `online_only` until cleared/audited override.
- **Pass:** 9,900 paise/month waives platform fee up to 40 rides, 2 free cancellations, plus other entitlements per spec; pass payment via gateway.
- **Webhook trust:** only verified, deduplicated, amount/order/currency-matched gateway webhooks (or explicit cash collection action after drop OTP) change payment state; client callbacks never mark paid.
- **Quote/amount:** all charges come from the immutable ride fare snapshot; client-sent amounts are rejected.

### Invariants

1. Sum of ledger entries = `payable - dues` for each rider (reconciliation job asserts zero drift).
2. Completion/webhook/settlement replay never duplicates entries.
3. `rider net = sum(fares) - sum(commission)` for any payment mix; `platform = commission + fees`.
4. Cash + online split reconciles to total customer charges with zero uncollected dues when online volume covers dues.

## Consequences

- Phase 3 implements ledger, slabs, dues, caps, online policy and reconciliation; Phase 4 payment modes/QR/webhooks; Phase 5 split transfer, auto-offset and payouts.
- Rider UI must show exact net preview, slab progress, online ratio, dues and caps from server summaries.
- Finance gets auditable line items; GST/tax fields stay separate from commission base.
- No steady-state fare pooling in company current account (see ADR-0006).

## Alternatives considered

- **Mutable wallet balance only**: rejected; no audit trail or reversal safety.
- **Pre-deduct commission only like delivery payout preview**: rejected; cannot represent dues/offset/cash correctly.
- **Collect all fares in company account then manual payouts**: rejected; tax distortion, PA/escrow risk, payout friction.

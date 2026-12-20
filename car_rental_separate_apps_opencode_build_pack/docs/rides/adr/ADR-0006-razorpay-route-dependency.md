# ADR-0006: Razorpay Route dependency and finance compliance gates

- Status: Accepted gate policy (locked 20 Dec 2026); external Razorpay Route activation, CA, legal and finance sign-offs remain OPEN
- Phase: 0.2
- Related: `docs/rides/PAYMENTS-AND-ROUTE-COMPLIANCE.md`, `docs/rides/PHASE0-DECISIONS.md` (D18-D20), `src/rides/contracts/ride-domain.ts` (`RIDE_SETTLEMENT_MODES`)

## Context

Split settlement keeps customer fares in the gateway's regulated nodal/escrow flow and splits platform commission/fee + rider share at capture, avoiding pooling third-party money in the company current account. Razorpay Route is the planned provider, but Route activation requires RBI Payment Aggregator eligibility (per provider policy: e.g. domestic turnover threshold such as Rs 40 lakh in current/previous FY verified via GSTR-3B or export turnover threshold, written use-case approval). Payment gateway + Route fees apply (published reference: ~2% PG + 0.25% Route + 18% GST, optional same-day/instant add-ons).

Live keys, compliance approvals and Route eligibility are external to code and must never be fabricated or assumed from test keys.

## Decision

Settlement modes are locked to `disabled | prepaid_direct | route_split | route_split_instant`, default **`disabled`**.

| Mode | Live money allowed | Required production refs / evidence |
|---|---|---|
| `disabled` (default) | None; dev adapter outside prod or test keys outside prod only; never marks paid in prod | none |
| `prepaid_direct` | Online prepaid customer payments only; no cash/personal QR; payout only via approved manual path exception; pilot only | `RIDES_FINANCE_SIGNOFF_REF`, `RIDES_GST_APPROVAL_REF`, `RIDES_RECON_REF`, `RIDES_ESCROW_POLICY_REF`, `RIDES_REFUND_POLICY_REF`, `RIDES_LEGAL_AGGREGATOR_APPROVAL_REF`, live gateway keys + webhook secret |
| `route_split` | `online`, `company_qr`, then `cash` with dues offset; linked accounts; transfer `on_hold` until drop OTP/completion verified then release | Above + `RIDES_ROUTE_ELIGIBILITY_REF`, `RIDES_SPLIT_SETTLEMENT_ENABLED=true`, live linked-account onboarding, verified settlement webhook |
| `route_split_instant` | Above + optional same-day/instant payout | Above + `RIDES_INSTANT_PAYOUT_ENABLED=true`, provider instant enabled, finance approval of fee/free tier (1 free instant/day above 30,000 paise net, clean dues, >=40% online; extra fee default 500 paise) |

Hard production rules (to implement in Phase 4/5 readiness + guards):

1. `RIDES_ENABLED=true` with `RIDES_SETTLEMENT_MODE=disabled` -> payment routes fail closed (`RIDE_SETTLEMENT_NOT_CONFIGURED`).
2. `RIDES_CASH_MODE_ENABLED=true` is refused unless mode is `route_split*` with `RIDES_SPLIT_SETTLEMENT_ENABLED=true` and `RIDES_ROUTE_ELIGIBILITY_REF`, or a signed `RIDES_CASH_PILOT_APPROVAL_REF` exception exists.
3. Test keys (`rzp_test_*`) accepted only outside production; dev/no-op adapters never mark payment paid; invalid/missing credentials fail closed (reuse delivery provider validation).
4. Ref presence is evidence of owner sign-off, never fabricated; readiness reports list blockers.
5. Gateway webhooks are verified over raw body, deduped by event id, queued idempotently, and reconciled daily against ride financials/ledger.
6. No steady-state fare pooling in the company current account then manual rider transfer.

## Consequences

- Phase 4 can ship online payments behind `prepaid_direct` after finance/legal refs; company QR and cash stay blocked until `route_split` is approved and live.
- Phase 5 split builder, on-hold/release, offsets, refunds/reversals and settlement recon are gated on Route eligibility and finance sign-off.
- Provider cost/revenue checks (gateway fees vs Rs 3 fee + commission) and GST invoicing need CA/Finance confirmation before launch.
- If Route is not approved in time, launch is either delayed or limited to the prepaid pilot with explicit written approval; cash-only launch is not permitted.

## Alternatives considered

- **Collect all payments in company account and pay riders manually**: rejected; tax/reconciliation distortion and RBI PA/escrow exposure.
- **Cash-first launch with weekly dues collection**: rejected; leakage risk, 40% online liquidity rule cannot work without gateway volume.
- **Use existing delivery payout adapter as default for rides**: rejected; it is a batch/manual rail, not split settlement at capture; allowed only as approved exception for `prepaid_direct`.

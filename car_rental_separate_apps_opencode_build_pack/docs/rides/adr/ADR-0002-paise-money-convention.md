# ADR-0002: Paise money convention

- Status: Accepted (locked 20 Dec 2026)
- Phase: 0.2
- Related: `docs/rides/PHASE0-DECISIONS.md` (D1, D2), `src/rides/contracts/ride-money.rules.ts`

## Context

Existing delivery money uses rupee numbers rounded with `round2`. Local rides introduce per-ride commission, platform fee, dues offsets, split settlements, payout fees and ledger reconciliation where one paise of drift compounds across thousands of rides per driver. Floating-point rupee arithmetic and mixed units are a correctness and reconciliation risk.

The platform has no multi-currency money movement; display FX elsewhere is indicative only.

## Decision

1. **All money in the rides domain is stored, transported and computed as integer paise** (`...Paise` field suffix), currency fixed to `INR`.
2. API JSON money fields are integers (`type: integer`, non-negative for charges, signed integers where credits/debits mix). No decimal rupee floats in requests or responses.
3. Rupee conversion happens only at the API/UI boundary using `toPaise(rupees)` and `toRupees(paise)` from `ride-money.rules.ts`; conversion rejects non-finite values.
4. Commission uses basis points (`rateBps`) and integer half-up rounding: `floor((basePaise * rateBps + 5000) / 10000)`.
5. Sums are accumulated from integer components; validate non-negative safe integers via `assertPaise`.
6. Existing delivery code stays in rupees; map only at explicit integration boundaries and never mix units inside a single calculation.
7. Ledger balances are signed integer paise; positive = platform owes rider, negative = rider dues.

## Consequences

- All rides DTO schemas expose paise integers and contract tests assert every `...Paise` property in the fare breakdown is integer.
- Ride/ledger/settlement collections store integer paise fields; Mongo number storage is safe for expected ranges.
- Frontend must format paise at display edges only.
- Multi-currency or fractional unit changes require a new ADR and migration.

## Alternatives considered

- **Continue rupee floats/round2 in rides**: rejected; rounding drift and mixed-unit bugs across commission/split/dues.
- **Refactor delivery and all platform money to paise immediately**: rejected for Phase 0; too broad and risky. Can be revisited separately with migration.
- **Use decimal strings**: rejected; heavier arithmetic and validation for an INR-only system; integers are simpler and fast.

# ADR-0003: Commission base, slabs and platform fee

- Status: Accepted by engineering (locked 20 Dec 2026); finance/CA sign-off on commission base and tax treatment remains OPEN
- Phase: 0.2
- Related: `docs/rides/PHASE0-DECISIONS.md` (D3-D6, D11-D14), `src/rides/contracts/ride-money.rules.ts`, `docs/rides/PAYMENTS-AND-ROUTE-COMPLIANCE.md`

## Context

The payments/commission spec defines marginal daily commission slabs (`15% / 12% / 10%`), a Rs 3 customer platform fee, a Rs 99/month customer pass, negative dues caps and a 40% online rule. It must also respect India aggregator payout expectations (driver keeps the large majority of fare) and remain explainable on rider statements.

The draft's 21-ride narrative computed rider net as `2,100 - 343 = 1,757` (deducting the Rs 63 fees from rider), while its 30-ride example added the Rs 3 fee on top of the Rs 75 fare (`12 x 78 = 936`) and gave rider net `fares - commission = 1,972.50`. These cannot both be true and needed one locked model.

## Decision

### Commission base

```
commissionBasePaise = baseFarePaise + distanceFarePaise + timeFarePaise
                    + nightFarePaise + waitingFarePaise
                    + pickupCompensationPaise + extraStopFarePaise
```

Excluded from the base: customer platform fee, GST/taxes, tolls/parking pass-through, pass discounts/coupons.

### Slabs (marginal, per completed ride, per driver, per IST calendar day)

| Slab | Rides in IST day | Rate |
|---|---|---|
| 1 | 1-10 | 15% (1500 bps) |
| 2 | 11-15 | 12% (1200 bps) |
| 3 | 16+ | 10% (1000 bps) |

- Position for each completed ride is assigned atomically once per `(riderId, istDayKey)` where `istDayKey` uses fixed UTC+05:30.
- Rate is locked at completion and never retroactively recalculated.
- `commissionPaise = floor((commissionBasePaise * rateBps + 5000) / 10000)` (half-up integer paise).
- Rider fare entitlement `E = commissionBasePaise - commissionPaise`.

### Platform fee and pass

- Customer platform fee is **additive**: `300` paise per ride, charged to the customer on top of fare, never deducted from rider fare.
- Active WheelHouse Pass waives the fee for up to 40 completed rides per IST calendar month; fee is `0` for those rides.
- `customerChargePaise = commissionBasePaise + platformFeeChargePaise + taxPaise + passThroughPaise`.
- Dividend/abuse guardrail: unpaid dues or personal-QR-demand flags keep the rider on the 15% slab + ONLINE_ONLY until cleared (audited admin override).

### Resolved draft inconsistency (locked numeric checks)

- 21 rides @ Rs 100: commission Rs 280 + fees Rs 63 = **platform revenue Rs 343**; rider net **Rs 1,820**; customer outflow **Rs 2,163** (Rs 103/ride).
- 30 rides @ Rs 75: commission Rs 277.50 + fees Rs 90 = **Rs 367.50**; rider net **Rs 1,972.50**; customer outflow Rs 2,340.
- Mixed 15 online / 6 cash on the 21-ride day: online customer payments Rs 1,545; platform retains Rs 343 (incl. Rs 88 cash-ride dues offset); rider transfer Rs 1,202 + cash kept Rs 618 = Rs 1,820; zero dues.

## Consequences

- Golden tests in `ride-money.rules.spec.ts` assert slabs, rounding, commission base, additive fee and both worked examples.
- `ride_financial` records snapshot commission base, slab number, rate bps, commission, fee, tax, total, payment mode and rider net.
- Corrections use `reversal` entries; never rewrite completed ride financials.
- Finance/CA must confirm commission base, GST/TDS treatment and invoicing before live money; state aggregator rules (including 80% payout ceilings) are checked per zone before activation.
- If Finance wants the fee deducted from rider fare instead, that needs a new ADR and golden-test update.

## Alternatives considered

- **Deduct Rs 3 fee from rider fare**: rejected; contradicts additive customer-fee wording and the 30-ride example; reduces rider net below stated fare-minus-commission.
- **Flat commission rate**: rejected; spec explicitly requires marginal step-down slabs.
- **Retroactive slab recalculation**: rejected; unpredictable payouts and disputes; lock-at-completion chosen.

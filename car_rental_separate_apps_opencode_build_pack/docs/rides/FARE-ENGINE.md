# Local Rides Pure Fare Engine (Phase 1.3)

Date: 20 Dec 2026
Status: **Phase 1.3 complete** - pure paise fare engine (`calculateRideFare`) with deterministic + 500-scenario invariant tests. No DB/network; consumed by Phase 1.4 quote token service and Phase 3 financial snapshot.

Source of truth: `car-rental-backend/src/rides/pricing/ride-fare.rules.ts` (+ `ride-fare.rules.spec.ts`).
Related: `contracts/ride-money.rules.ts` (commission/customer-charge/paise locks), `docs/rides/RATE-CARDS.md` (rate card inputs), `docs/rides/PHASE0-DECISIONS.md` (ADR-0003).

---

## 1. Formula (all integer paise)

```
chargeableKm        = max(0, roadKm - includedKm)
rawDistanceFare     = round_half_up(chargeableKm * perKmPaise)
timeFare            = round_half_up(durationMin * perMinPaise)
minFareTopUp        = max(0, minFarePaise - (baseFarePaise + rawDistanceFare + timeFare))
baseFareLine        = baseFarePaise + minFareTopUp
preNightFare        = baseFareLine + distanceFare + timeFare        // >= minFarePaise
nightFare           = inNightWindow ? round_half_up_bps(preNightFare * (nightMultiplierBps - 10000) / 10000) : 0
waitingBillableMin  = max(0, waitingMinutes - waitingFreeMinutes)
waitingFare         = round_half_up(waitingBillableMin * waitingPerMinPaise)
pickupChargeableKm  = max(0, pickupRoadKm - freePickupKm)
pickupCompensation  = round_half_up(pickupChargeableKm * pickupPerKmPaise)
extraStopFare       = input.extraStopFarePaise (reserved multi-stop; default 0)

fareSubtotal        = baseFareLine + distanceFare + timeFare + nightFare
                    + waitingFare + pickupCompensation + extraStopFare      // = commissionBasePaise
platformFeeCharge   = platformFeeWaived ? 0 : platformFeePaise
tax                 = round_half_up(fareSubtotal * taxPct / 100)
totalCharge         = fareSubtotal + platformFeeCharge + tax + tollsPassThroughPaise
```

- Reuses locked helpers from `contracts/ride-money.rules.ts`: `computeCommissionBasePaise` for the subtotal sum, `computeCustomerChargePaise` for customer total, half-up integer BPS rounding (`floor((amount * bps + 5000) / 10000)`).
- Rate card field `includedKm` (from Phase 1.2) is the base fare's included distance; `chargeableKm` is `max(0, roadKm - includedKm)`. There is no separate `minKm`/`minDurationMin` field on rate cards.
- `baseFarePaise` in the breakdown is the **effective base line including minimum-fare top-up** so the seven breakdown components always sum exactly to `fareSubtotalPaise` (the DTO schema has no separate top-up line; documented explicitly here).
- `taxPct` is applied to `fareSubtotalPaise` only - platform fee and tolls/parking pass-through are excluded. CA/GST sign-off still pending; seeded presets use `taxPct: 0`.
- `platformFeePaise` still reports the configured fee (e.g. 300) while `platformFeeChargePaise` is 0 when the pass waives it; pass currently waives fee only (no fare discount unless finance configures one later).
- `tollsPassThroughPaise` affects only `totalChargePaise`; excluded from commission base and tax base.

## 2. Night window

- Evaluated in IST (fixed UTC+05:30) as minute-of-day; window from rate card `nightWindow { start, end }` (`HH:mm`).
- Half-open: start inclusive, end exclusive; overnight windows (start > end, default 22:00-05:00) wrap midnight.
- Night premium is applied to `preNightFare` (base line after minimum-fare floor + distance + time); `nightFarePaise` is the premium line amount (round half-up BPS). `nightMultiplierBps` must be 10000-50000; 10000 means no night premium.
- `applied.inNightWindow` vs `applied.nightApplied` distinguishes window membership from actual premium (>10000 bps).

## 3. Waiting, dead-mile pickup and guards

- Waiting requires `waitingArrivalVerified === true` whenever `waitingMinutes > 0`; otherwise throws `BadRequestException` with response `{ code: 'RIDE_WAITING_NOT_VERIFIED', message }` (maps to error catalogue). Waiting within the free grace bills 0.
- Pickup compensation = km beyond `freePickupKm` * `pickupPerKmPaise` (seeded presets Rs 3-5/km beyond 2 km).
- Input validation rejects negative/NaN/non-finite roadKm/duration/pickupRoadKm/waiting/tolls, float or negative paise fields, invalid dates, invalid night window, out-of-range taxPct/nightMultiplierBps, and non-safe-integer results. All outputs are non-negative safe integers.

### Phase 6.4 trip charge finalization

- Upfront quotes pass no pickup distance and zero waiting, so conditional charges start at 0 in the locked quote snapshot.
- At accept, `ride-pickup-compensation.rules.ts` evaluates server-verified baseline + routed pickup road km (`allowApproximate` only when the ride zone snapshot allows fallback) and persists sanitized evidence (`ride.pickupCompensation` / assignment). Stored values are re-derived at finalization; unverified/stale/spoofed/approximate-disallowed/excessive evidence always contributes 0.
- At pickup OTP, `ride-trip-charges.rules.ts` stops the geofence-verified waiting meter and folds verified waiting + verified pickup compensation into the fare snapshot (`waitingFarePaise`, `pickupCompensationPaise`, `fareSubtotalPaise`, `taxPaise`, `totalChargePaise`, `lineItems`) without changing `calculateRideFare`'s public contract. Prepaid-locked fares remain unchanged. Full details: `docs/rides/WAITING-METER-AND-PICKUP-COMPENSATION.md`.

## 4. Worked example (Tier-1 BIKE preset, night)

Preset: base 2000, includedKm 2, perKm 900, perMin 100, minFare 2500, night 22:00-05:00 @ 1.25x, waiting free 5 @ 100/min, free pickup 2 km @ 300/km, platform fee 300, tax 0.

Input: roadKm 5, durationMin 12, pickupRoadKm 3.5, waitingMinutes 7 (verified), at 23:00 IST:

| Line | Paise |
|---|---:|
| baseFarePaise | 2000 |
| distanceFarePaise (3 x 900) | 2700 |
| timeFarePaise (12 x 100) | 1200 |
| nightFarePaise (25% of 5900) | 1475 |
| waitingFarePaise (2 x 100) | 200 |
| pickupCompensationPaise (1.5 x 300) | 450 |
| **fareSubtotalPaise (commission base)** | **8025** |
| platformFeeChargePaise | 300 |
| **totalChargePaise** | **8325** |

With ride #1 of the IST day: commission = `floor((8025*1500+5000)/10000)` = 1204 paise; rider fare net = 6821 paise.

## 5. Verification (Phase 1.3)

`npx jest --runInBand "src/rides/pricing"` -> **1 suite / 8 tests passed**:
- daytime full breakdown + defaults + integer non-negative fields
- minimum-fare top-up and exact line-item sum invariant
- night window IST boundary tests (22:00 inclusive, 05:00 exclusive, 21:59:59, 04:59:59, daytime window)
- waiting after grace, verified-arrival requirement (`RIDE_WAITING_NOT_VERIFIED`), pickup compensation, extra stop
- pass fee waiver, 5% tax on fare subtotal only, tolls pass-through outside tax/commission base
- Tier-1 BIKE preset integration + commission (1204 / 6821)
- rounding half-up tests + exhaustive invalid rate card/input rejections
- 500 seeded randomized scenarios asserting all fields safe non-negative integers, subtotal equals sum of components, subtotal >= minFare, customer total equals subtotal + fee + tax + pass-through, pass waiver/commission/helper consistency, and no night premium outside window/at 1.0x

Also: `npx tsc --noEmit` exit 0; `npx eslint "src/rides/**/*.ts" --quiet` exit 0; full rides suite remains green (`src/rides` 17 suites / 107 tests).

## 6. Next (Phase 1.4)

Quote token service: pricing provider (routing road km/ETA in P1.5), zone + `pickActiveRateCard` resolution, `calculateRideFare`, pass entitlement lookup, HMAC-signed single-use quote token with 300s TTL (max 600s), persisted immutable fare snapshot, quote GET/cancel schedule.

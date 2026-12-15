# Fleet profile — Phase 3 (deep per-class operations)

Date: 15 Dec 2026

Builds on Phase 1 (per-business class profile) and Phase 2 (class readiness and
one-click seeding). Phase 3 makes dispatch, handover and reporting follow the
operational rules of each asset class instead of treating every asset like a
car.

## What changed

### Class operational profiles and vehicle fit
- New pure rules module `src/fleet/asset-class-operations.ts` defines each
  class's meter mode (odometer km vs engine hours), capacity mode (seats, load,
  none), site requirement and manifest requirement.
- `evaluateVehicleFit(booking, vehicle)` is now enforced:
  - **Job create** — when a vehicle is chosen up front.
  - **Dispatch / assignment** (`PATCH /bookings/:id/assign`) — wrong-class
    vehicles are rejected; bus/tempo/three-wheeler/car manifests and declared
    passengers must fit the vehicle seats; truck loads must fit tonnage and
    payload (the smaller binding limit); trailer capacity and crane lifting
    capacity are enforced; jcb/crane/equipment bookings require a project site.
  - **Manifest update** — a new passenger manifest cannot exceed the assigned
    vehicle seats.
  - **Assignment options** — only same-class, capacity-compatible available
    vehicles are returned.
- Vehicle creation/update now defaults `meterType` from the asset class
  registry, so new JCB, crane and equipment records are hour-metered by
  default instead of inheriting `km`.

### Meter-aware handover and usage settlement
- Inspections now store `meterType` and `meterReading` (with `odometer` kept
  for km-metered compatibility).
- Handover validation (`resolveHandoverMeter`) enforces:
  - engine-hour classes (`jcb`, `crane`, `equipment`) accept hour readings and
    reject a `km` meter unit;
  - km classes keep odometer behaviour;
  - pickup reading cannot be lower than the vehicle's recorded meter;
  - return reading cannot be lower than the approved pickup reading;
  - pickup and return must use the same meter type.
- Approving a pickup or return advances the vehicle's `currentKm` or
  `engineHours` meter (never backwards).
- Approving a return computes `booking.usageSettlement` from the approved
  readings and the booking's explicit usage terms:
  - package days/plans store `includedKm`, `includedHours`, `extraKmRate`,
    `extraHourRate`;
  - rate-card quotes store `unit`, `includedUnits`, `extraKmRate`,
    `extraHourRate`, `overtimeRate` on the quote and booking snapshot;
  - excess units and amount are recorded as `pending_review`; usage without
    explicit terms is recorded with no invented charge.
- Inspection templates now resolve the exact asset-class checklist first, then
  a generic fallback.

### Handover UI
- Equipment checklists auto-fill the `meterReading` item (previously only
  `odometerKm` was filled), matching the backend hour-meter handling.
- The return form now blocks a lower ending reading for both km and engine-hour
  assets.
- Approved returns show the usage settlement card (used units, included
  allowance, excess units/amount and review status).

### Class operations report
- `GET /reports/asset-class-utilization` (and the UK-spelling alias) now returns
  per-class operational rows:
  - vehicle states and utilisation (existing);
  - `meterType` / `meterLabel`;
  - `activeBookings`;
  - `completedTrips`, `revenue` for the last `days` window (default 30, capped
    at 365);
  - `usedUnits`, `extraUnits`, `extraAmount` from usage settlements.
- `summary` adds active bookings, completed trips, revenue and usage totals.
- The Reports hub entry is now **Asset class operations** with the new columns.

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green |
| Backend unit | **76 suites / 327 tests** |
| Frontend typecheck / build / lint | green |
| Frontend unit | **13 files / 45 tests** |
| `api-class-operations` | **1/1** |
| `ui-class-operations` | **1/1** |
| Targeted regression (`api-fleet-booking-phase3`, `api-reports-phase5`, `api-branch-config-phase1`, `api-fleet-classes`, `api-asset-readiness`, `ui-fleet-phase11`) | **8 passed** in the combined targeted run; `ui-class-operations` re-run **1/1** after the preview server was rebuilt; `api-class-operations` re-run **1/1** after the final backend rebuild |
| Full desktop Playwright | **158 executed — 157 passed, 1 known API-key rotation flake (passed on retry)** |
| OpenAPI | unchanged paths (**632**); schema fields added to inspection/booking/quote models |

New tests:
- `asset-class-operations.spec.ts` (12 tests) — meter profiles, class fit
  (class, seats/manifest, truck tonnage/payload, crane lift + site), handover
  meter unit/rollback validation and usage settlement math.
- `api-class-operations.spec.ts` — bus capacity block + compatible assignment
  options, truck overload block + light-load pass, JCB hour-meter pickup
  validation/approval updating `engineHours`, and class operations report
  rows.
- `ui-class-operations.spec.ts` — asset class operations report renders the
  new meter/operations columns.

## Result

- Dispatching the wrong class, overloading a truck or putting too many
  passengers on a bus is blocked before availability or allocation is touched.
- Site equipment is metered in engine hours end-to-end (vehicle, handover,
  approval and report), and return usage produces a reviewable excess record
  without fabricating charges.
- Managers get one class-level report covering availability, live bookings,
  completed trips, revenue, meter usage and excess recovery.

## Not in this phase

- Auto-invoicing usage excess into finance invoices (currently recorded as
  `pending_review` on the booking).
- Custom asset classes beyond the 10.
- KYC / DL / RC verification and live provider integrations (later track).

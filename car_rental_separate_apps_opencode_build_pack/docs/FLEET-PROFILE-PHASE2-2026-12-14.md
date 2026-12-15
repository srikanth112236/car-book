# Fleet profile — Phase 2 (class readiness)

Date: 14 Dec 2026

Builds on Phase 1 (`FLEET-PROFILE-PHASE1-2026-12-14.md`): every enabled asset
class now reports whether it is ready to operate, and can seed its starter
rules in one click.

## What changed

### Readiness API
- `GET /asset-classes/readiness?branchId=` returns a summary for every enabled
  class plus `ready` / `configured` / `total` counts.
- `GET /asset-classes/:code/readiness?branchId=` returns the same row for one
  class.
- `AssetClassReadinessService` evaluates five checks per class:
  - a compliance document template,
  - an inspection checklist template,
  - an active rate card,
  - a driver qualification rule (auto-pass when the class needs no operator
    qualification),
  - verified, unexpired vehicle documents for every required document type.
- Score = 6 equally weighted signals (the five checks + having at least one
  active vehicle). `configured` = all rule/checklist/rate-card/driver-rule
  checks; `ready` = configured + at least one active vehicle + full document
  coverage.
- Retired vehicles are ignored. Supplying `branchId` narrows vehicle counts
  and accepts branch-level rules/templates/rate cards plus tenant-wide ones.

### One-click seeding
- `POST /asset-classes/:code/seed` (permission `vehicles.manage`):
  - seeds the compliance template from the asset-class registry,
  - seeds the inspection checklist template,
  - creates a driver qualification rule from `operatorQualification`
    (`LMV` / `HMV` / `MCWG` / `MCWOG` licence patterns, badge requirement and
    any certification requirements),
  - refreshes the compliance service rule cache through
    `upsertQualificationRule`,
  - returns `seeded[]`, `requiresRateCard` and the refreshed readiness row.
- Rate cards are deliberately **not** fabricated — pricing is a business
  decision, so the response tells the UI that a rate card is the next step.
- Disabled asset classes are rejected with `400`.

### Driver licence matching
- Seeded rules introduced real licence-pattern checks for cars. Existing
  drivers store descriptive Indian licence text (for example
  `Commercial Light & Heavy Vehicle`), which did not literally contain
  `LMV`/`HMV`. `evaluateDriver` now normalises common descriptions before
  pattern matching (`Light Motor Vehicle` → `LMV`, `Heavy`/`Transport` →
  `HMV`, `Motor Cycle` → `MCWG`) so seeded rules behave as intended. The
  fallback bike check uses the same normalised text.

### Screens
- **Asset Classes**: setup-readiness summary (ready / configured / total) and
  a Ready or `% set up` badge on each class card.
- **Asset class detail**: 5-check readiness checklist, missing-action list and
  a **Seed compliance, checklist & driver rule** button that reports what was
  added and points to the rate card when it is still missing.
- **Dashboard**: new **Asset class readiness** widget with per-class score,
  active vehicle count, document coverage and a Ready / Needs vehicles-docs /
  Setup-needed badge, linking to each class.
- The existing `/reports/asset-class-utilization` endpoint remains the
  class-level utilization report.

### Compliance performance fix
- `compliance/summary`, `compliance/expiring` and `compliance/audit-pack`
  evaluated every vehicle without a shared lookup cache and had grown to
  12–22 s on the demo dataset (causing the OpenAPI GET smoke test to time
  out at 20 s). They now pass one per-request cache to `evaluateVehicle`:
  summary 0.98 s, expiring 1.37 s, audit-pack 3.43 s on the same data.

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green |
| Backend unit | **75 suites / 315 tests** |
| Frontend typecheck / build / lint | green |
| Frontend unit | **13 files / 45 tests** |
| `api-asset-readiness` | **1/1** |
| `ui-asset-readiness` | **1/1** |
| `driver-offline-merge` (now self-provisions its car) | **1/1** |
| `api-branch-config-phase1` | **1/1** |
| `api-smoke` (all documented GET routes) | **1/1** |
| Full desktop Playwright | **156 executed — 155 passed, 1 known API-key rotation flake (passed on retry)** |
| OpenAPI | regenerated, **632 paths** |

New tests:
- `asset-class-readiness.spec.ts` — scoring with a missing rate card (83%,
  `configured=false`) and a fully ready class (100%).
- `fleet-compliance.spec.ts` — descriptive licence text matches seeded
  `LMV`/`HMV` patterns.
- `api-asset-readiness.spec.ts` — profile filter → readiness list → seed car →
  disabled class rejected → per-class readiness.
- `ui-asset-readiness.spec.ts` — readiness summary on Asset Classes and the
  dashboard widget.

Test hardening:
- `driver-offline-merge.spec.ts` now creates its own car, compliance docs and
  booking instead of depending on leftover seed availability (the demo branch
  had been drained by earlier runs).
- `fleet-compliance.service.ts` branch enforcement no longer skips the branch
  policy when a template exists (`branchEnforced && template.blockDispatch
  !== false`), so branch-level compliance overrides are honoured.
- `e2e/helpers.ts` API requests now carry a 60 s timeout so a stalled server
  call fails the test instead of hanging the suite indefinitely.

## Result

- A tenant sees at a glance which of its asset classes are configured and
  which are genuinely ready to take a booking, with document coverage per
  class.
- One click creates the compliance template, inspection checklist and driver
  rule from the class definition; the only remaining manual step is the rate
  card (plus uploading/verifying vehicle documents).
- The dashboard surfaces the same per-class readiness without opening Fleet.

## Not in this phase

- Custom asset classes beyond the 10 (future phase).
- KYC / DL / RC verification and live provider integrations (later track).

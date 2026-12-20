# Local Rides - Phase 0.1 Working Tree + Baseline Test Record

Date: 20 Dec 2026
Status: **P0.1 complete** - pre-existing uncommitted work committed on branch, Phase 0 rides lock committed separately, baseline tests captured, working tree clean.

## 1. Git state

| Item | Value |
|---|---|
| Branch | `feat/local-rides` |
| Base commit (before P0.1) | `a38ca2c` on `main` (`docs(e2e): record the sealed full-suite run`) |
| Baseline snapshot commit | `4315b64` `chore(baseline): snapshot marketplace and delivery platform work` |
| Phase 0 lock commit | `d1e48e9` `docs(rides): lock phase 0 paise, commission, API contract and Route compliance gates` |
| Working tree before P0.1 | 66 modified + 130 untracked entries (780 files after expanding untracked dirs) |
| Working tree after P0.1 | Clean (`git status --short` empty) |

### What was in the pre-existing snapshot (`4315b64`)

Pre-existing uncommitted marketplace + delivery platform work, not authored in Phase 0.1 and left functionally unchanged:

- Backend: `src/delivery/**` (~304 files incl. 58 specs), `src/marketplace/**` (~91 files), common access/guards, role/access updates, inspections/portal/superadmin/settings/fleet changes, `h3-js` dependency, scripts (delivery migrations, readiness checks, seeds, pincode/geo builders, quality gate hooks), generated marketplace geo data (`pincodes.json` ~6.3MB, `pincode-centroids.json` ~3.6MB).
- Frontend: public/features pages/components/hooks (~148 files), marketplace + delivery admin + rider PWA workspaces, customer portal AI/chat pages, route-permission/nav/router updates, regenerated `api-types.ts` (~9k line diff) and `delivery-api-types.ts`.
- Docs/config: `docs/delivery/**` (60+ docs + generated OpenAPI), `docs/MARKETPLACE-*`, quality-gate config/script/workflow, `DESIGN.md`, `PRODUCT.md`.

Hygiene done during P0.1:

- Added `.impeccable/` to `.gitignore` (55 local review PNGs, ~18.6MB) - kept locally, not committed.
- Removed a stray duplicate directory `car-rental_separate_apps_opencode_build_pack/` left by a path typo; it contained exactly one file identical (same SHA-256) to `car_rental_separate_apps_opencode_build_pack/car-rental-backend/src/delivery/compliance/delivery-compliance-readiness.spec.ts`.
- No secrets/env/zip/credential files found in untracked files.

## 2. Baseline test results (on `feat/local-rides` after both commits)

| Check | Command | Result |
|---|---|---|
| Backend unit/integration Jest | `npx jest --runInBand` (cwd `car-rental-backend`) | **211 / 211 suites, 1,490 / 1,490 tests passed** (348.34s) |
| Backend build | `npm run build` (`nest build`) | exit 0 |
| Backend typecheck | `npx tsc --noEmit` | exit 0 |
| Backend rides Phase 0 targeted | `npx jest --runInBand "src/rides"` | **2 suites / 33 tests passed** |
| Backend rides ESLint | `npx eslint "src/rides/**/*.ts" --quiet` | exit 0 (0 errors) |
| Frontend unit tests | `npx vitest run` (cwd `car-rental-frontend`) | **50 / 50 files, 237 / 237 tests passed** (8.11s) |
| Frontend typecheck | `npx tsc --noEmit` | exit 0 |
| Rides OpenAPI generation | `node scripts/generate-rides-openapi.js` | 52 routes / 46 paths / 57 schemas |

### Not run in this P0.1 pass (honest scope)

- Full Playwright E2E suite / quality gate (needs seeded Mongo, running backend/frontend, browser install). Prior recorded evidence remains in `docs/MARKETPLACE-PENDING-ITEMS.md` / `docs/quality-gate-latest.json`; it was not re-executed here.
- Delivery load/soak/chaos scripts and Mongo/Redis integration drills.
- No production provider/live-money checks (Phase 4/5 gates remain closed).

## 3. Phase 0.1 exit checklist

- [x] Branch `feat/local-rides` created from `main`.
- [x] Pre-existing uncommitted work reviewed (file groups, sizes, secrets scan), snapshot-committed separately (`4315b64`).
- [x] Phase 0 rides lock committed separately (`d1e48e9`).
- [x] Stray duplicate removed; `.impeccable/` local review artifacts ignored.
- [x] Working tree clean after P0.1 commits.

> Note: while the baseline Jest run was executing (~11:03-11:08 IST), a separate concurrent workstream modified delivery launch-gate/compliance files (`.env.example`, backend `package.json`, `src/delivery/launch/*`, `scripts/check-delivery-launch-gates-readiness.js`, `docs/QUALITY-GATE.md`, and delivery docs). Those changes appeared after the baseline snapshot commit `4315b64` and are intentionally left uncommitted/untouched on this branch because they belong to that other workstream, not local rides Phase 0.1.
- [x] Baseline test evidence captured above (backend 211/1490, frontend 50/237, build/typecheck/lint green).

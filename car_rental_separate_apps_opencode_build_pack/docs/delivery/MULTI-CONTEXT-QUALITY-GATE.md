# Delivery Multi-Context E2E + Quality Gate Wiring (Chunk 7.7)

Date: 20 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Track 7.7
Exit checks:
- Customer + rider + admin multi-context E2E
- Mobile/PWA/accessibility + skeleton/overlay/errors coverage
- Delivery specs included in the quality gate + bundle budget verified
- Headed slow tour screenshots for delivery surfaces
- No regression of the existing quality gate (gates remain green)

---

## 1. Multi-context delivery E2E

Spec: `car-rental-frontend/e2e/ui-delivery-multi-context.spec.ts`
Shared backend helper: `car-rental-frontend/e2e/helpers/delivery-multi-context.ts`

The helper installs one shared in-memory delivery backend (`installDeliveryMultiContextBackend`) on each isolated browser context, so customer, rider and admin sessions mutate and observe the same job/offer/tracking state. Sockets are blocked and tracking exercises the verified polling fallback.

Test 1 — **customer books, rider accepts/completes, customer tracking updates live and admin inspects/refreshes**:
1. Customer context (`1280×900`) fills the parcel/contact form on `/delivery`, checks serviceability/quote, books, and gets the booking card + tracking link with an Idempotency-Key recorded.
2. Rider context (`390×844` mobile, geolocation granted) opens `/rider`, verifies the rider PWA manifest link, sees the live offer, accepts it -> active job `en_route_pickup`.
3. Customer opens `/delivery/track/<token>`; verified tracking shows `en_route_pickup`, rider name/location, masked phone `98******10`, and never exposes the raw phone.
4. Rider marks arrived pickup and verifies pickup OTP `123456` with photo proof -> `in_transit`; the open customer tracking page updates through polling fallback to `in_transit` (seq 2/3).
5. Admin context (`1280×900`) opens `/admin/delivery/ops`: live board shows the in-transit job (`DEL-20261220-MC001`), rider `Asha Rider`, active job link and SLA/offer state. Opening the job drawer shows the assignment/offer/timeline; `Escape` closes the `aria-modal` dialog and restores focus to the job row.
6. Rider marks arrived drop, verifies drop OTP + photo + signature + receiver -> `delivered`; customer tracking updates to `delivered` with verified drop proof and receipt (`₹139.24`, paid).
7. Admin refreshes live ops; the completed job leaves the pending board (`No pending delivery jobs.`).

Test 2 — **mobile rider PWA/a11y + error recovery and admin skeleton/error/retry/drawer overlay**:
- Rider mobile context: verifies `/manifest-rider.webmanifest` (name/start_url/scope/display), rider app shell + manifest link, honest offers error state (`Offers temporarily unavailable`) with working Refresh recovery, skip link, named controls/nav/landmarks, no horizontal overflow, and offline/online banner transitions on `window` events.
- Admin context: first live-ops call is delayed then returns 503 -> loading skeleton (`aria-label="Loading live ops"`), alert/error state, Retry loads the board; opening job detail is delayed then returns 503 -> detail skeleton, error state with Retry, successful detail; modal drawer has named close button, `Escape` closes and restores focus to the job row.

Run: `npm run test:e2e:delivery` (from `car-rental-frontend`) or `npx playwright test e2e/ui-delivery-multi-context.spec.ts --project=desktop-chrome`.

---

## 2. Quality gate wiring

- `quality-gate.config.json`:
  - `e2e.globs` now includes `ui-delivery*.spec.ts` -> all 11 delivery spec files (24 tests: existing 10 specs + new multi-context spec) run inside the `e2e/marketplace-e2e` quality gate on `desktop-chrome`.
  - New `deliveryQuality` block names the delivery spec glob, multi-context spec, manual tour spec, bundle budget script and tour screenshot directory (`test-results/delivery-tour`).
- `scripts/quality-gate.mjs` static gate adds `delivery-e2e-quality-wiring` (12th static check):
  - every delivery spec discovered by `ui-delivery*.spec.ts` is included in the quality gate e2e globs;
  - `ui-delivery-multi-context.spec.ts` exists and contains multi-context/PWA/skeleton markers (`newContext`, tracking status, loading live ops, rider manifest, offline banner);
  - `manual-delivery-multi-context-tour.spec.ts` exists, takes `page.screenshot` into `test-results/delivery-tour`, and stays excluded from automated globs;
  - `car-rental-frontend/scripts/check-bundle-budget.mjs` with `totalJsBudget` still exists.
- `package.json` (frontend) adds `test:e2e:delivery` and `test:e2e:delivery-tour`.
- `.github/workflows/ci.yml` adds a dedicated `Run delivery multi-context quality gate smoke` step (`npx playwright test e2e/ui-delivery --project=desktop-chrome`); the nightly `.github/workflows/quality-gate.yml` runs `quality-gate.mjs all`, so it picks up the delivery specs through the shared config.
- Bundle budget (verified after build): entry `523/550 kB`, pdf `960/1000 kB`, charts `375/400 kB`, markdown `163/180 kB`, react `139/160 kB`, motion `125/140 kB`, query `92/110 kB`, total JS `6761/6800 kB` — **all within budget** (no frontend source changes in this chunk; the gate continues to enforce the frozen budgets).
- No backend/API/schema/UI production code changes: OpenAPI stays **123 routes / 107 paths / 149 schemas**; manifest stays **39 collections / 114 indexes / 153 ops**.

---

## 3. Headed slow visual tour

Spec: `car-rental-frontend/e2e/manual-delivery-multi-context-tour.spec.ts` (excluded from automated globs; single serial test, timeout 900s).

Run command:
```powershell
cd car-rental-frontend
$env:E2E_SLOWMO='900'
npx playwright test e2e/manual-delivery-multi-context-tour.spec.ts --project=desktop-chrome --headed --reporter=line --retries=0
```
Each surface stays `DELIVERY_TOUR_MIN_MS` (default **30000ms**, overridable for smoke runs), performs a gentle slow scroll, and writes a screenshot to `car-rental-frontend/test-results/delivery-tour/`:
1. `01-customer-delivery-desk.png` — public customer delivery booking desk
2. `02-customer-delivery-tracking.png` — public tracking page (in-transit rider/location/proof)
3. `03-rider-mobile-offer-flow.png` — rider PWA shell + live offer/active job flow (mobile 390×844)
4. `04-admin-delivery-live-ops.png` — admin live ops board with job detail drawer overlay
5. `05-admin-delivery-observability.png` — SLOs, alerts, telemetry, traces and runbooks
6. `06-admin-rider-directory.png` — rider directory with KYC detail drawer
7. `07-admin-rider-plans.png` — rider subscription plans
8. `08-admin-rider-payouts.png` — payout batches + ledger reconciliation

Evidence: local headed run captured all 8 screenshots under `car-rental-frontend/test-results/delivery-tour/` (generated artifacts; not required for CI; the source spec is wired/validated by the static quality gate and excluded from the automated e2e globs).

---

## 4. Verification

- New multi-context spec: **2 tests passed** (`ui-delivery-multi-context.spec.ts`, desktop-chrome).
- Delivery suite `npm run test:e2e:delivery`: **11 spec files / 24 tests passed** (existing 10 specs / 22 tests + new 2).
- Static quality gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates green**, static contracts **12/12 checks** (including `delivery-e2e-quality-wiring`).
- Build quality gate `node scripts/quality-gate.mjs build --no-report`: **4/4 gates green** (Nest build, frontend tsc, Vite production build, bundle budget) in 193s.
- Frontend `npx vitest run`: **49 files / 226 tests passed**; `npx tsc --noEmit` exit 0; budget within limits (`entry 523/550 kB`, `total 6761/6800 kB`).
- Full e2e quality gate `node scripts/quality-gate.mjs e2e --no-report` (all 45 configured spec files: marketplace quality suite + all 11 `ui-delivery*.spec.ts` / 24 delivery tests): **1/1 gate passed in 738s — GREEN** (existing marketplace quality suite + new delivery specs no regression).
- Frontend `npx vitest run`: **49 files / 226 tests passed**; `npx tsc --noEmit` exit 0; budget within limits (`entry 523/550 kB`, `total 6761/6800 kB`).
- Backend/API/schema unchanged (Chunk 7.6 full delivery Jest baseline: 53 suites / 534 tests, OpenAPI 123/107/149, manifest 39/114/153).
- Headed slow tour: **8/8 surfaces captured with default 30s per surface** in 4.3m (`01`–`08` PNGs, desktop 1280×900 / rider mobile 390×844) under `car-rental-frontend/test-results/delivery-tour/`.

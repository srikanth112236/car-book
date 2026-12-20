# Continuous quality gate

Date: 18 Dec 2026
Phase: 10 — Quality gate (continuous)

## Purpose

The quality gate turns the per-phase checklist from `23-OPENCODE-MASTER-INSTRUCTIONS.md` into a repeatable, fail-closed command that runs locally and in CI. It protects the marketplace work from phases 0–9, the public accessibility/UI contracts and the role/capability guards, without hiding known exceptions.

## One command

Run from `car_rental_separate_apps_opencode_build_pack`:

```bash
node scripts/quality-gate.mjs static     # contracts + ESLint (~20s)
node scripts/quality-gate.mjs unit       # backend Jest + frontend Vitest (~4 min)
node scripts/quality-gate.mjs build      # Nest build, tsc, Vite build, bundle budget (~1 min)
node scripts/quality-gate.mjs e2e        # marketplace + FX + API readiness Playwright suite (~6 min)
node scripts/quality-gate.mjs runtime    # health, readiness, metrics, storefront, sitemap, enterprise export
node scripts/quality-gate.mjs all        # every gate in order, writes docs/quality-gate-latest.json
```

Flags: `--verbose` streams full child output; `--no-report` skips writing `docs/quality-gate-latest.json`.

Requirements: Node 24, backend dependencies + built `dist`, frontend dependencies + built preview for e2e; runtime mode expects the seeded demo backend on `QUALITY_API_URL` (default `http://localhost:4100/api/v1`). CI seeds Mongo, the demo tenant and marketplace demo data before starting the backend.

## Gates

| Gate | What it enforces | Evidence / command |
|---|---|---|
| `static/static-contracts` | Config schema; marketplace file-size budget; no native `<select>`/`input[type=date]` in public marketplace kit surfaces; preserved accessible name strings; key public/portal/console routes; guarded marketplace controllers + 12 canonical roles + 12 system roles; fresh demo-seed role parity; E2E matrix up to date; workflow wiring; quality docs; E2E spec inventory | `scripts/quality-gate.mjs static` → `staticChecks[]` in report |
| `static/backend-lint`, `static/frontend-lint` | ESLint errors fail (legacy style warnings are visible but non-blocking) | `npm run lint` in each app |
| `unit/backend-jest` | Backend unit/guard/contract specs including marketplace lifecycle, pricing, messaging, saved searches, storefront, enterprise reporting, role sync and guard coverage | `npx jest --runInBand` |
| `unit/frontend-vitest` | Frontend logic specs including search state, rental pricing, marketplace money/FX helpers and i18n | `npm test -- --run` |
| `build/*` | Nest build; frontend TypeScript check; Vite production build; bundle budget (`entry ≤ 550 kB`, `total JS ≤ 6800 kB`, per-chunk budgets) | `npm run build` + `npm run check:bundle` |
| `e2e/marketplace-e2e` | All `ui-marketplace*.spec.ts` (search, compare, a11y, booking lifecycle, messaging, rides, saved-search alerts, roles, access sync, FX/storefront/enterprise global readiness, quality contracts), `ui-fx-i18n.spec.ts`, `api-marketplace.spec.ts`, `api-production-readiness.spec.ts` **and all `ui-delivery*.spec.ts` delivery specs** (customer booking/tracking fallback/stepper/notifications/reconnect, rider PWA/job flow, admin live ops/observability/riders/plans/payouts and multi-context customer+rider+admin E2E) | Playwright desktop-chrome, retries 0 |
| `runtime/runtime-probes` | Live `/health`, `/health/ready` (mongo ok), `/health/metrics` (request/duration metrics), storefront projection without settings leaks, sitemap XML with storefront/ride URLs, tenant enterprise overview + settlement-currency CSV | `node scripts/quality-gate.mjs runtime` |

The latest machine-readable run is written to `docs/quality-gate-latest.json` (uploaded as a CI artifact).

For the candid limits of "100% enterprise/global" claims (payments/FX, i18n, SSO/compliance, white-label domains, HA/DR, quality-gate scope and manual launch gates), see `docs/ENTERPRISE-GLOBAL-BOUNDARIES.md`. The tracked open/pending checklist with owners and closure evidence is in `docs/MARKETPLACE-PENDING-ITEMS.md`.

## Continuous wiring

- `.github/workflows/ci.yml` runs on pushes/PRs to `main`: backend build/lint/unit, frontend typecheck/lint/unit/build/bundle budget, static quality contracts, existing critical smoke suites, the marketplace quality smoke (quality contracts, global FX/storefront/enterprise, API marketplace, production readiness, FX/i18n) and PWA/mobile hardening. The marketplace demo data is seeded before the backend starts.
- `.github/workflows/quality-gate.yml` runs nightly at 02:15 UTC and on `workflow_dispatch` with a fresh Mongo service; it runs `node scripts/quality-gate.mjs all --verbose` and uploads the quality report, Playwright report and backend log on failure.
- Any red gate blocks merging/deploying; a red nightly gate is triaged before the next feature phase.

## Known exceptions (explicit, not hidden)

- **File size**: `car-rental-frontend/src/features/public/pages/MarketplacePage.tsx` (2357 lines) and `MarketplaceListingPage.tsx` (1298 lines after extracting `AvailabilityHeatmap` and `TripDetailsFields`) exceed the 800-line frontend guideline. They are grandfathered at their Phase 10 line count and may only shrink; split them before adding lines. Any new marketplace file over 800 lines fails the static gate.
- **Lint warnings**: the frontend ESLint baseline contains legacy `no-explicit-any` and hook warnings (0 errors). Errors fail the gate; the warning count is tracked but not cleaned in this phase.
- **Bundle budget**: recalibrated once in Phase 10 to the measured post-marketplace baseline (`entry 515 kB`, `total 6351 kB`) with a small margin; budgets are frozen and must only tighten going forward.
- **Scope of automation**: browser E2E runs on desktop Chrome plus the existing mobile PWA specs; full mobile Chrome marketplace sweep, manual UAT, legal review, pen test and live payment/FX provider verification remain separate launch gates (`docs/MARKETPLACE-LAUNCH-GATES.md`). The slow headed visual tours (`e2e/manual-marketplace-full-tour.spec.ts`, 15-22s per page, 32 pages, and delivery `e2e/manual-delivery-multi-context-tour.spec.ts`, 30s per surface, 8 delivery surfaces with screenshots under `test-results/delivery-tour/`) are intentionally manual and excluded from the automated globs; run with `E2E_SLOWMO=900 npx playwright test <spec> --project=desktop-chrome --headed`. The automated e2e gate now also runs all 11 `ui-delivery*.spec.ts` specs, including customer+rider+admin multi-context E2E and mobile/PWA/a11y/skeleton/error recovery checks.
- **Demo data**: E2E and runtime probes use the seeded demo tenant/storefront (`comp_demo_seed01`, slug `demo-city-rentals`). Tests avoid fixed dates where accumulated demo bookings could saturate them.

## Latest verified run

`node scripts/quality-gate.mjs all` run on 18 Dec 2026 (after Phase 11 portal checkout, class-specific checkout fields + tenant admin booking upgrades) — **GREEN, 11/11 gates passed in ~713s** (report in `docs/quality-gate-latest.json`):

- Static contracts: 11/11 checks passed; backend + frontend ESLint 0 errors (4814 and 2297 legacy warnings respectively).
- Backend Jest: **139 suites / 768 tests passed**.
- Frontend Vitest: **29 files / 133 tests passed**.
- Build: Nest build passed; frontend `tsc --noEmit` passed; Vite build passed; bundle budget passed (`entry 516/550 kB`, `total 6359/6800 kB`).
- Playwright quality suite: **75/75 tests passed** across 25 specs (~5.6 min), including signed-in customer listing/ride checkout, class-specific truck trip fields and tenant-admin booking lookup/detail.
- Runtime probes: health live, ready (mongo ok), Prometheus metrics, storefront projection, sitemap XML and tenant enterprise report + CSV header all passed.

Static gate found and fixed real Phase 10 issues before going green: the public review and dispute pages used native `<select>` controls (replaced with the marketplace `SegmentedControl` ui-kit widget, now protected by an E2E test and the static scanner); the showcase quote E2E had an unverified far-future fallback date (now probes availability and fails loudly if no window exists); and the fresh demo seed only created 6 roles, which would have left a clean CI database out of sync with the 12-role sync contract (seed now mirrors all 12 canonical system role definitions and parity is checked statically).

Phase 11 additionally fixed the marketplace class-booking gap discovered by the new portal checkout test: truck, bus and JCB/crane/equipment bookings were rejected by underlying booking-template validation because marketplace checkout does not collect consignor/consignee/load type, passenger manifest or project site. Marketplace bookings now fill safe seller-confirmable class defaults, so all 10 asset classes complete checkout; dedicated customer inputs for those fields remain a UX upgrade. `MarketplaceListingPage.tsx` was reduced from 1300 to 1266 lines by extracting `AvailabilityHeatmap`.

## Chunk 7.7 — delivery multi-context quality-gate run (20 Dec 2026)

- Static gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates GREEN**, static contracts **12/12 checks** (new `delivery-e2e-quality-wiring` verifies 11 delivery specs in the quality gate, multi-context markers, manual tour exclusion + screenshot dir, bundle budget script); backend/frontend ESLint 0 errors.
- New `ui-delivery-multi-context.spec.ts`: **2/2 passed** (customer+rider+admin 3-context flow; mobile/PWA/a11y + skeleton/error/retry/drawer overlay).
- Delivery suite `npm run test:e2e:delivery`: **11 files / 24 tests passed** (existing 10 delivery specs / 22 tests + new 2).
- Frontend `npx tsc --noEmit` exit 0; `npm run check:bundle` pass: entry **523/550 kB**, pdf 960/1000 kB, charts 375/400 kB, markdown 163/180 kB, react 139/160 kB, motion 125/140 kB, query 92/110 kB, total JS **6761/6800 kB**.
- `node scripts/quality-gate.mjs build --no-report`: **4/4 gates passed** (Nest build, frontend typecheck, Vite build, bundle budget) in 193s; `node scripts/quality-gate.mjs e2e --no-report`: **1/1 gate passed** in 738s (45 configured e2e specs, including all 11 delivery specs / 24 tests; existing marketplace suite no regression); frontend Vitest **49 files / 226 tests passed**.
- Backend/API/schema baseline unchanged from Chunk 7.6: delivery Jest 53 suites / 534 tests; OpenAPI 123 routes / 107 paths / 149 schemas; manifest 39 collections / 114 indexes / 153 ops.
- Headed slow tour `manual-delivery-multi-context-tour.spec.ts` (`E2E_SLOWMO=900`, `--headed`, 30s/surface): **8/8 delivery surfaces captured** in 4.3m in `car-rental-frontend/test-results/delivery-tour/` (`01-customer-delivery-desk` 1280×900 through `08-admin-rider-payouts` 1280×900; rider mobile 390×844).
- Full `node scripts/quality-gate.mjs e2e --no-report`: **1/1 gate passed in 738s** (all 45 configured specs including 11 delivery specs / 24 tests; existing marketplace quality suite still green; no regression).

## Chunk 8.1 — delivery payments live adapter + readiness (20 Dec 2026)

- Backend-only payment integration: `RazorpayPaymentProvider` live delivery adapter, refund contract, nested webhook normalization + verified booking payment settlement, finance readiness/GST reconciliation rules/script. No frontend runtime/UI or E2E spec changes (frontend `delivery-api-types.ts` regenerated only).
- Static gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates green**, static contracts **12/12 checks**; backend ESLint 0 errors / 9472 warnings, frontend ESLint 0 errors / 2482 warnings.
- Backend `npm run build` / `npx tsc --noEmit` exit 0; delivery Jest **54 suites / 551 tests passed**; OpenAPI **123 routes / 107 paths / 149 schemas** (lint 84 required routes OK); manifest **39 collections / 114 indexes / 153 ops** (rollback OK).
- Frontend `npx tsc --noEmit` exit 0; Vitest **49 files / 226 tests passed**; delivery Playwright `npm run test:e2e:delivery` **24/24 passed across 11 specs** in 3.8m.
- `verify:delivery-payments` non-production exits 0 with `ok:true, liveReady:false` warnings (payout provider dev, missing external finance/GST refs); production mode exits 1 with blockers. Live keys/sandbox evidence/finance+GST sign-off remain external blockers (Track 8.1 not DONE). Details in `docs/delivery/PAYMENTS-ESCROW-PAYOUTS-COD.md` and `docs/delivery/TRACK-8-STATUS.md`.

## Chunk 8.2 - delivery KYC/KYB provider, webhook, recheck + manual SLA (20 Dec 2026)

- Backend KYC integration: `HttpKycProvider` live HTTP adapter, `POST /webhook/delivery/kyc` signed result processing, manual-review SLA + scheduled `delivery-kyc-maintenance` recheck job, `verify:delivery-kyc` readiness script; additive `riderdocuments` fields only, no new routes/collections/indexes.
- Static gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates green**, static contracts **12/12 checks**; backend ESLint 0 errors / 9549 warnings, frontend ESLint 0 errors / 2482 warnings.
- Backend `npm run build` / `npx tsc --noEmit` exit 0; targeted KYC/providers/security **3 suites / 33 tests passed** (with related rider/contracts suites **6 suites / 59 tests**); full delivery Jest **55 suites / 562 tests passed**; OpenAPI **123 routes / 107 paths / 149 schemas** (lint 84 required routes OK); manifest **39 collections / 114 indexes / 153 ops** (rollback OK).
- Frontend `npx tsc --noEmit` exit 0; Vitest **49 files / 226 tests passed**; delivery Playwright **24/24 tests across 11 specs** passed in 3.6m.
- `verify:delivery-kyc` non-production exits 0 with `ok:true, liveVerificationReady:false` warnings (dev provider, missing provider account/manual fallback SLA refs); production exits 1 with blockers. Real provider account/DPA + verification/webhook/recheck evidence + Ops manual-fallback SLA sign-off remain external blockers (Track 8.2 not DONE). Details in `docs/delivery/KYC-KYB-PROVIDER.md` and `docs/delivery/TRACK-8-STATUS.md`.

## Chunk 8.1 remaining platform pieces - live HTTP UPI QR/payout adapters + rider payout destination onboarding + Razorpay test/demo (20 Dec 2026)

- Backend-only code additions + generated frontend types: `HttpUpiQrAdapter` and `HttpRiderPayoutAdapter` (explicit `http`/`provider` env selection with production HTTPS + non-placeholder key validation; defaults still fail closed), rider encrypted payout destination onboarding on `PATCH /rider/me` (`payoutDetails` AES-256-GCM at rest, masked in `GET /rider/me`/admin detail/audit), Razorpay `rzp_test_*` non-production test/demo mode documented/tested, and readiness/GST/escrow/refund policy checks (`DELIVERY_ESCROW_POLICY_REF`, `DELIVERY_REFUND_POLICY_REF`, `--gst-invoices=<file>`, `--out=<file>`).
- Static gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates green**, static contracts **12/12 checks**; backend ESLint 0 errors / 9588 warnings, frontend ESLint 0 errors / 2482 warnings.
- Backend `npm run build` / `npx tsc --noEmit` exit 0; targeted delivery payments/finance/rider/providers/cod specs **7 suites / 73 tests passed**; full delivery Jest **56 suites / 569 tests passed**; OpenAPI **123 routes / 107 paths / 150 schemas** (lint 84 required routes OK; frontend delivery types regenerated); manifest **39 collections / 114 indexes / 153 ops** (rollback OK).
- Frontend `npx tsc --noEmit` exit 0; Vitest **49 files / 226 tests passed**. No frontend runtime/UI code changed (generated types only).
- `verify:delivery-payments` non-production exits 0 with `ok:true, liveReady:false` + warnings (dev payment/payout, missing finance/GST/escrow/refund refs); production mode exits 1 with blockers. `--gst-invoices`/`--out` verified locally; no live Razorpay/UPI/payout network call or real credential evidence exists. Details in `docs/delivery/PAYMENTS-ESCROW-PAYOUTS-COD.md` and `docs/delivery/TRACK-8-STATUS.md`.
- Delivery Playwright regression re-run: `npm run test:e2e:delivery` **24/24 tests across 11 specs passed** (3.8m, desktop-chrome; no frontend runtime changes).

## Chunk 8.3 - routing/map/geocoding live adapters + budget caps/readiness (20 Dec 2026)

- Backend provider/budget/readiness additions: `live-routing.providers.ts` (OSRM/Google Routes v2/Mapbox Directions), `live-map.providers.ts` (OSM/Mapbox tile configs), `live-geocoding.providers.ts` + `dev-geocoding.provider.ts` (Nominatim/Google/Mapbox geocoding), `provider-budget.rules.ts` (daily call caps + advisory alert helper), `maps-readiness.rules.ts` + `verify:delivery-maps` script; provider bundle now 7 entries (`geocoding` token/service getter); production dev/missing/insecure/placeholder config fails closed and exceeds caps fail closed 503 `PROVIDER_QUOTA_EXCEEDED`. No API/DTO/schema changes.
- Static gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates green**, static contracts **12/12 checks**; backend ESLint 0 errors / 9614 warnings, frontend ESLint 0 errors / 2482 warnings.
- New `delivery-live-geo.spec.ts`: **1 suite / 11 tests passed**; targeted geo providers/address/map **4 suites / 49 tests**; full delivery Jest **57 suites / 580 tests passed**; backend `npm run build` / `npx tsc --noEmit` exit 0; changed TS ESLint `--quiet` 0 errors; OpenAPI **123 routes / 107 paths / 150 schemas** (lint 84 required routes OK; frontend types regenerated); manifest **39 collections / 114 indexes / 153 ops** (rollback OK).
- `verify:delivery-maps` non-production: exit 0 with `ok:true, liveReady:false` warnings (dev providers, missing `DELIVERY_MAPS_BUDGET_APPROVAL_REF` + daily caps); `NODE_ENV=production`: exit 1 with honest blockers. No real provider network calls; budget/quota approval, real route matrix/ETA/geocoding evidence and cost-alert monitoring sign-off remain external blockers (Track 8.3 not DONE). Details in `docs/delivery/MAPS-ROUTING-GEOCODING-PROVIDERS.md` and `docs/delivery/TRACK-8-STATUS.md`.

## Chunk 8.4 - push/OTP/SMS-WhatsApp DLT live adapters + readiness (20 Dec 2026)

- Backend provider/transport/readiness additions: `live-push.providers.ts` (Web Push VAPID, FCM legacy HTTP, APNs ES256 JWT + HTTP/2, `multi` platform routing), `live-otp.providers.ts` (MSG91 flow API, Twilio Messages API with DLT/WhatsApp templates and Twilio ContentSid/Messaging Service SID), `http-delivery-messaging.transport.ts` (generic HTTP SMS/WhatsApp DLT fallback), `messaging-readiness.rules.ts` + `verify:delivery-messaging` script. Production dev/missing/placeholder config fails closed; error/timeout/invalid responses fail closed; invalid-token/recipient responses map to token/recipient pruning. No API/DTO/schema changes.
- Static gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates green**, static contracts **12/12 checks**; backend ESLint 0 errors / 9670 warnings, frontend ESLint 0 errors / 2482 warnings.
- New `delivery-live-messaging.spec.ts`: **1 suite / 12 tests passed**; targeted messaging/providers/notifications **3 suites / 41 tests**; full delivery Jest **58 suites / 592 tests passed**; backend `npm run build` / `npx tsc --noEmit` exit 0; changed TS ESLint `--quiet` 0 errors; OpenAPI **123 routes / 107 paths / 150 schemas** (lint 84 required routes OK; frontend types regenerated); manifest **39 collections / 114 indexes / 153 ops** (rollback OK).
- `verify:delivery-messaging` non-production: exit 0 with `ok:true, liveReady:false` warnings (dev providers/transport, missing DLT/WhatsApp templates + approval refs); `NODE_ENV=production`: exit 1 with honest blockers. No real provider network calls; provider keys/accounts, DLT/WhatsApp template approval, real-device push/OTP/fallback receipts and legal/DPDP approval remain external blockers (Track 8.4 not DONE). Details in `docs/delivery/PUSH-MESSAGING-DLT.md` and `docs/delivery/TRACK-8-STATUS.md`.

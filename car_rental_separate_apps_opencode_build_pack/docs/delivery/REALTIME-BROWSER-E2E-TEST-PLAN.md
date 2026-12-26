# Realtime Browser E2E Test Plan (Multi-City Local Delivery & Rider Platform)

Status: **APPROVED — executed in Mode A (local full-stack real backend + isolated scratch MongoDB; dev provider fixtures only).**
Execution: **16/16 headless + 16/16 visible headed Chrome passed**; see `docs/delivery/REALTIME-BROWSER-E2E-REPORT.md` for exact commands/evidence, defects found/fixed and blocked/unimplemented items (no live provider evidence claimed).
Date: 20 Dec 2026

## 1. Goal

Create and run a realtime browser E2E suite that drives the app like a real user in a visible browser (headed Chrome) and in headless built-in browser/CI, exercising the full local-delivery/rider platform across multiple cities and locations: search listings, serviceability/route checks, quotes, booking, live tracking, rider PWA workflows, admin/ops actions, and failure/negative flows.

The suite will report honestly what is truly exercised against a real backend, what uses deterministic dev fixtures because external credentials are blocked (Track 8.1–8.7), and which UI hooks/features are still placeholders/unimplemented.

## 2. What already exists (basis for this plan)

- Playwright config: `car-rental-frontend/playwright.config.ts` launches `npm run build && npm run preview -- --port 5174`; projects `desktop-chrome` and `mobile-chrome`; default headless; `E2E_SLOWMO` makes runs watchable; `--headed` opens a visible browser; HTML/JSON reports, failure traces/screenshots/videos.
- Existing delivery E2E: 11 specs (`test:e2e:delivery`, 24 tests) including customer booking, tracking fallback, rider app/flow, admin live ops/riders/payouts/observability, multi-context customer+rider+admin, notifications, reconnect banner.
- Existing APIs/mocks: `e2e/helpers/delivery-multi-context.ts` mocks backend routes in browser (deterministic, no network/DB).
- Backend has delivery modules/seed scripts (`seed-delivery-pilot.js`, `seed-marketplace.js`, `seed-pincode-centroids.js`, etc.) and full Jest suite (61 suites / 613 tests).
- Known bounded scope gaps found in code/docs:
  - Rider masked chat GET/POST and call-session routes were originally unimplemented (3 manifest gaps); **implemented 20 Dec 2026** with rider UI + tests (`docs/delivery/RIDER-MASKED-CHAT-CALL.md`); **Phase 4 (21 Dec 2026)** routes call-session creation through the `MaskedCallProvider` port with explicit `DELIVERY_MASKED_CALL_PROVIDER` (`none` default fail-closed, `stub` non-production-only, `carrier` future/fail-closed; local E2E backend uses `stub`). Public tracking-link masked call/chat buttons stay disabled with an honest note (no customer-side contact route in manifest).
  - Phase 5 closeout (21 Dec 2026) added isolated `npm run test:e2e:four-gaps` (`e2e/four-gaps-integration.spec.ts`) and strengthened duo lifecycle assertions; final evidence/residual baseline reds in `docs/delivery/FOUR-GAPS-CLOSEOUT.md`.
  - Customer tracking page cancel/dispute/rate buttons are currently non-mutating placeholders; backend cancel/proof-verify/rate routes (Chunk 6.8) exist but UI is not wired.
  - Live provider integrations (payments Razorpay live, UPI QR, payouts, KYC, maps/routing/geocoding, push/OTP/SMS/WhatsApp DLT, COD, masked-call live carrier, native store) are externally blocked; dev/fail-closed fixtures only.
  - Rider PWA background GPS is foreground-only; native background tracking is externally blocked.

## 3. Proposed test modes

### Mode A — Full-stack local backend (preferred / primary)
- Start backend locally on an **isolated scratch Mongo database** (unique DB name per run; never touch existing dev DB), Redis if available (otherwise in-process fallback behavior explicitly labelled).
- Run idempotent test seed: one test tenant/company, admin staff user, customer, rider (approved KYC/docs/vehicle/plan/online), service zones + pricing rules + pincode data for multiple cities, marketplace listings across cities, and dev provider configuration (`DELIVERY_ENABLED=true`, dev payment/routing/maps/KYC etc. with explicit dev disclosures; no production claims).
- Run frontend preview built with `VITE_API_URL`/`VITE_PROXY_TARGET` pointing at the local backend, or Vite dev server with proxy.
- Playwright uses real browser requests against the real backend + scratch DB, plus realtime Socket.IO/SSE/polling.
- Preflight check: verify Mongo reachable, backend starts, seed succeeds, `/health/ready`, dev serviceability/quote works for seeded city pairs. If Mongo/backend cannot start locally: stop and report, do not silently pretend live stack.

### Mode B — Deterministic browser-mocked fallback (CI-safe)
- If local Mongo/backend unavailable, extend existing Playwright route-mock helper to cover multi-city fixtures and run the same UI scenarios against intercepted API routes.
- Clearly labelled in report as **UI + mock contract mode**, not real backend integration.

Recommended: build the suite once with a small adapter (`E2E_STACK=live|mock`), run Mode A for the visible browser walkthrough if Mongo is available, and keep Mode B for fast deterministic headless regression.

## 4. Multi-city test data design

- Cities/zones (configurable via seed; subject to approval):
  - Bengaluru: 560001 (MG Road) ↔ 560034 (Koramangala) — valid ≤ 40 km; 560001 ↔ 562110 (Devanahalli/outside) or > 40 km pair — refusal.
  - Mumbai: 400001 (Fort) ↔ 400051 (Bandra) — valid; out-of-zone pair.
  - Delhi NCR: 110001 (Connaught Place) ↔ 110017 (Saket) — valid; Noida/Gurugram boundary pair.
  - Hyderabad: 500001 ↔ 500081 (Gachibowli) — valid.
  - Pune: 411001 ↔ 411045 (Baner) — valid.
  - Chennai: 600001 ↔ 600040 (Anna Nagar) — valid.
- Seed listings in each city (car/bike/truck classes, price bands, trust flags) so marketplace search returns city-specific results and cross-city/radius filters are verifiable.
- Seed delivery zones/pincodes/pricing rules per city; seed one dev rider and dev customer/admin per test run.
- Dev route distances are labelled approximate/dev unless live routing credentials exist; assertions check deterministic fixture behaviour and explicit source/approximate labels, not real-world road ETA.

## 5. Feature test matrix (one-by-one walkthrough)

### A. Public marketplace & multi-city discovery
1. Home → Marketplace search page loads; city/PIN/locality searches in each seeded city return only relevant listings.
2. Filters: category/vehicle type, price range, seats, transmission/fuel, trust readiness chips, instant book, seller type; facets/counts update; active chips removable; URL state persists on reload/back.
3. Sort/ranking controls, pagination/load more, radius/PIN suggestions, empty result state, invalid input validation, API error/retry state.
4. Listing detail/open/booking entry points and cross-city empty/unsupported states.
5. Responsive/mobile viewport: no horizontal overflow, no native `<select>`/date inputs on marketplace surfaces, accessible labels/keyboard.

### B. Delivery desk: serviceability → quote → booking
1. For each city pair: fill pickup/drop PINs/localities, parcel type/weight/dimensions/declared value/prohibited attestation; serviceability success shows road distance/ETA/eligible classes.
2. Refusal cases: outside service radius (>40 km), unsupported PIN, prohibited/attestation missing, invalid parcel dimensions/weight; no quote/payment started.
3. Quote: itemized breakdown, GST, cancellation schedule, insurance disclosure (inactive D8), approximate/source label, quote lock expiry; refresh/re-quote.
4. Booking: contact/terms validation; prepaid-only/COD-off D7; double-submit blocked; confirmation job reference + tracking link; guest lookup success and wrong phone/reference 404.
5. Payment/dev states: pending dev payment disclosure (no fake paid), booking idempotency replay on retry.

### C. Customer tracking & realtime updates
1. Tracking link loads status/timeline/stepper/ETA/receipt/insurance/payment/proof cards.
2. Live updates via WS, SSE and polling fallback (simulate socket/stream failure/disconnect/reconnect; offline banner; stale GPS labels).
3. Tampered/expired/revoked/unknown tracking token and wrong lookup show honest errors (no data leak).
4. Action hooks: verify current UI behaviour for cancel/dispute/rate (presently non-mutating placeholders) and record as known gap; API-level tests separately cover new Chunk 6.8 cancel/proof-verify/rate routes. Ask approval whether UI wiring is in scope.
5. Masked contact: verify no raw rider/customer phone/address leak; public tracking-link call/chat buttons stay disabled with honest note, while the rider active-job masked chat/call panel is exercised against the real backend.

### D. Rider PWA (mobile context)
1. Auth: phone OTP request/verify (dev fixture), session persistence, logout.
2. Manifest/install metadata, offline shell/cached dashboard snapshot, tabs navigation, no overflow on 390×844.
3. Dashboard/earnings/ledger/payouts/penalties/appeal; plans store/purchase/cancel/invoices (dev payment states clearly labelled).
4. Onboarding: profile, docs upload/status, vehicle register; checklist blockers.
5. Shift: go online (checklist + geolocation), selfie challenge, SOS, device registration, GPS panel capability/disclosure/permission check/start-stop foreground GPS.
6. Jobs: offers list/accept/decline; active job flow arrived pickup → pickup OTP + photo → arrived drop → drop OTP + photo/signature → delivered; fail/RTO flows; idempotent retries.
7. Notifications inbox/read state; support page.

### E. Admin / Ops (desktop + mobile)
1. Live ops board: job/rider state, SLA timers, stale alerts, refresh.
2. Job detail/timeline; reassign/redispatch; offer cancellation evidence.
3. Rider directory/detail, KYC/doc review, suspend/verify; plans CRUD; payout batches; penalties/appeal.
4. Disputes list/detail/resolve/evidence; RTO/waiting timer/override; COD/UPI confirm/remittance flag-off vs enabled dev fixture.
5. Observability dashboard: SLOs/alerts/runbooks/telemetry/traces, auto/manual refresh, error retry.
6. Fraud blacklist/events; privacy retention page basic smoke where in scope.

### F. Realtime multi-context end-to-end flow
1. Customer books in desktop context.
2. Rider in separate mobile context receives offer live, accepts, progresses statuses with OTP/photo proof.
3. Customer tracking updates live (WS → SSE → polling fallback verified), proof/receipt appears on delivery.
4. Admin context sees job/rider changes live and can inspect/audit.
5. Repeat on a second city/pair to prove multi-city path; negative branch: cancel via API/new route or admin reassign/redispatch and verify state/timeline.

### G. Negative, security, resilience & accessibility
1. Form/validation errors, 400/401/403/404/409/429/503 responses, provider timeout/fail-closed, empty/loading/skeleton/error/retry states.
2. Offline/online transitions, reconnect banner, duplicate click/idempotency, expired token, cross-tenant/IDOR attempt via browser/API.
3. No console errors/unhandled rejections; critical images alt; buttons accessible; heading hierarchy; mobile no overflow.
4. Negative checks for externally blocked features: dev adapters labelled; production-like fail-closed responses; auth-scoped masked chat/call refusals (401 no bearer, 404 unassigned rider); native background GPS labelled honestly (not reported as passing features).

## 6. Test code structure (to be created after approval)

- `car-rental-frontend/e2e/delivery-realtime-full-flow.spec.ts` — main multi-context/multi-city scenario spec (serial, generous timeout, screenshots at key checkpoints).
- `car-rental-frontend/e2e/helpers/realtime-e2e.ts` — API setup/seed adapter, city matrix, live/mock stack switch, console error collector, a11y/overflow checks, screenshot helper.
- Optional smaller focused specs if main file grows too large:
  - `e2e/ui-delivery-realtime-multicity.spec.ts` (marketplace + serviceability/quote/book across cities)
  - `e2e/ui-delivery-realtime-rider-admin.spec.ts` (rider PWA + admin/ops matrix)
  - `e2e/ui-delivery-realtime-negative.spec.ts` (negative/offline/resilience/security/a11y)
- Helper backend seed script (test-only, idempotent, scratch DB env): `car-rental-backend/scripts/seed-delivery-realtime-e2e.js` (or Playwright request-based setup if faster), guarded so it refuses to run on production/non-test DB names.
- npm scripts in `car-rental-frontend/package.json`:
  - `test:e2e:realtime` (headless)
  - `test:e2e:realtime:headed` (visible Chrome, `--headed`, optional `E2E_SLOWMO=400`)
  - `test:e2e:realtime:multicity` (focused subset if split)
- Add stable headless spec to quality gate/CI wiring only after approval + green runs; manual visible run separate from CI.

## 7. Execution steps

1. **Preflight (no code changes first):** inspect local backend/Mongo/Redis availability and current `.env` setup without printing secrets; confirm Playwright/Chrome works (`--headed` test); run existing delivery baseline.
2. **Build seed + harness:** isolated scratch Mongo DB, multi-city seed, live-stack adapter; verify `/health/ready`, serviceability/quote/book with API smoke.
3. **Implement specs feature-by-feature** in the order A → G above, running each spec headed during development and headless after fixing.
4. **Visible walkthrough run:** `E2E_SLOWMO=400 npx playwright test e2e/delivery-realtime-full-flow.spec.ts --project=desktop-chrome --headed --retries=0` with screenshots at key steps; use a single browser window/contexts visibly switching customer/rider/admin views.
5. **Headless repeat run:** desktop + mobile projects; capture JSON/HTML reports, traces/videos on failures.
6. **Triage:** distinguish test/environment failures from product defects; fix test flakiness/selectors only, report real product defects with evidence; do not weaken assertions to hide bugs.
7. **Report:** `docs/delivery/REALTIME-BROWSER-E2E-REPORT.md` with mode/environment label, per-feature pass/fail, screenshots/video paths, defects found, blocked/unimplemented features, and commands for user to rerun visibly or headless.

## 8. Exit criteria

- Visible headed run and headless run both pass for all in-scope implemented features (or documented skips/known gaps with explicit reasons).
- Multi-city cases verified for at least the approved city list; ≤40 km success and >40 km/outside-zone refusal verified with correct labelling.
- Full multi-context flow (customer book → rider accept/proof/complete → customer live tracking → admin visibility) verified in one run.
- Zero unexplained console errors; mobile 390×844 no horizontal overflow; accessibility checks pass.
- Externally blocked live-provider/native/store/legal features and known UI placeholders are clearly reported as not verifiable/blocked, never claimed as passed; rider masked chat/call routes are implemented and covered (public tracking-link buttons remain disabled placeholders).

## 9. Approval questions

1. **Stack mode:** run full-stack local backend + isolated scratch Mongo DB (primary) and keep mock fallback for CI — or mock-only?
2. **City set:** approve Bengaluru, Mumbai, Delhi NCR, Hyderabad, Pune, Chennai test zones/pincodes, or provide a different list?
3. **UI hook wiring:** should cancel/dispute/rate/proof-verify UI buttons be wired to the new backend routes as part of this work, or test current placeholders + API-level routes separately?
4. **Scope:** local-delivery/rider platform + marketplace discovery/booking surfaces only (recommended), or also unrelated app modules (SaaS, fleet, finance, superadmin, etc.)?
5. **Browser:** Playwright installed Chrome visible (`--headed` + slowMo) for the live walkthrough and headless for CI — acceptable, or do you want the built-in browser tool session instead/as well?
6. **Provider assumptions:** use deterministic dev fixtures for payments/maps/routing/OTP/push and assert fail-closed/honest labels, with no real provider charges/accounts expected — confirm.

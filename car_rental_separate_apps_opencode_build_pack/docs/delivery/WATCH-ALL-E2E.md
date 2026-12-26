# Watch-All Customer + Rider E2E Harness

Date: 21 Dec 2026

Purpose: run every customer and rider feature/action one by one in **two visible mobile-sized Chrome windows side by side** (Customer 390×760 left, Captain/Rider 390×760 right — tall enough to be mobile and sized so both outer windows fully fit a 1536×864 screen) with a **5-second visible hold per step** and produce a generated, evidence-backed feature-by-feature report.

Status: **IMPLEMENTED + RUN locally (local full-stack dev/stub only; no live providers).** Final run report is generated under `car-rental-frontend/test-results/watch-all-5s/<runId>/` with `report.md`, `report.html`, `report.json`, `results.jsonl`, `timeline.txt` and `screenshots/<featureId>.png`.

## Run

Requirements:
- backend running at `http://localhost:4200` on an isolated `_e2e_` scratch MongoDB DB with `DELIVERY_MASKED_CALL_PROVIDER=stub`
- for the 5-second watch run set `DELIVERY_DISPATCH_OFFER_TTL_SECONDS=180` on the backend so offer cards remain visible during dwell
- the visible 5-second run lasts longer than the default 15-minute access-token TTL, so set `JWT_ACCESS_EXPIRES=60m` and `DELIVERY_RIDER_ACCESS_TTL_SECONDS=3600` (its allowed max) on the dev backend so the fixed API helper tokens do not expire mid-catalogue; production uses normal short-lived tokens and refresh
- frontend dev server at `http://localhost:5185`
- `MONGODB_URI` points at the same scratch DB (global setup clears transient delivery test collections, preserves indexes, then re-runs `scripts/seed-delivery-realtime-e2e.js`)

Commands (from `car-rental-frontend`):

```powershell
# final visible headed side-by-side run (default: headless=false, 5s per step, screenshots on)
$env:E2E_WATCH_SECONDS='5'
npm run test:e2e:watch-all

# fast harness debug dry run (no dwell, headless, no screenshots)
$env:E2E_WATCH_SECONDS='0'
$env:E2E_WATCH_HEADLESS='1'
$env:E2E_WATCH_SCREENSHOTS='0'
npm run test:e2e:watch-all
```

Config: `playwright.watch-all.config.ts` (auto-seeds via `e2e/watch-all-global-setup.ts`). `headless` defaults to `false`; only `E2E_WATCH_HEADLESS=1` forces a headless debug run.

### Stable frontend for a long visible run

A 5-second run lasts ~22 minutes. Vite dev-server HMR does a full page reload when shared source files change, which detaches forms mid-step if the tree is being edited concurrently. For the final visible run, build the frontend once against the scratch backend and serve a frozen copy, then point the harness at it with `E2E_BASE_URL`:

```powershell
# build once into a frozen directory with the local backend URL baked in
# (build directly into dist-watch-all so concurrent dist/ builds cannot overwrite it)
$env:VITE_API_URL='http://localhost:4200/api/v1'
$env:VITE_SOCKET_URL='http://localhost:4200'
npx vite build --outDir dist-watch-all --emptyOutDir

# serve the frozen build (separate terminal)
npx vite preview --outDir dist-watch-all --port 5186 --strictPort --host 127.0.0.1

# run the visible watch-all against it
$env:E2E_BASE_URL='http://localhost:5186'
$env:E2E_WATCH_SECONDS='5'
Remove-Item Env:E2E_WATCH_HEADLESS -ErrorAction SilentlyContinue
npm run test:e2e:watch-all
```

On Windows, launch the preview and the 22-minute test as detached processes (or in their own terminals) rather than through a shell pipeline with a short timeout; a killed preview mid-run makes later steps fail with network errors.

Note: the `2026-12-21` visible run also exercises `/customer/*` portal routes. Direct loads of those routes exposed a `SessionHydrator` ↔ `wh-session-refresh` refresh storm; `src/app/providers.tsx` now ignores the refresh event on `/customer/*` (the customer notifications hook still listens to it), which stopped the repeated `/auth/refresh` + `/auth/me` + Socket.IO bursts.

## What runs

1. `e2e/watch-all.spec.ts`
   - creates two separate browser contexts/windows (isolated customer vs rider auth), both `390×760`
   - positions windows side by side using Chrome DevTools Protocol (`Browser.setWindowBounds`), verifies bounds in report metadata
   - runs the integrated customer-signup → login-to-book → CBM rider onboarding → dispatch/accept → masked chat/call → pickup/drop proof → delivered → ratings/dispute → earnings/milestones/incentive → cancellation lifecycle
   - reuses the signed-in customer window for the second-booking cancellation check instead of opening a third window over the pair
   - then calls `e2e/helpers/watch-all-features.ts` for extended customer/rider feature checks
2. `e2e/helpers/watch-all.ts`
   - paints a visible overlay on **both open windows for every step** with feature ID (`C-###` customer, `R-###` rider), area, title, action/detail, expected/actual, result and countdown
   - holds each step for exactly `E2E_WATCH_SECONDS` (default 5s), captures screenshot, writes JSONL/timeline
   - generates the final pin-to-pin Markdown/HTML/JSON report (viewport metadata derived from the live page viewport) and `test-results/watch-all-5s/latest.json`
3. `e2e/helpers/watch-all-features.ts`
   - genuine real-backend API/UI feature catalogue checks:
     - customer signup/login/verification/duplicate/throttle/negative validation; portal profile/list/detail scoping; serviceability/quote/lookup/tracking/events/rating/proof/cancel validations; customer portal route pages
     - rider profile/docs/vehicles CBM validation/PATCH; availability online/pause/resume/offline; location ping ordering/mock spoof checks; selfie/SOS/device/notifications; cross-rider 404s; chat/call boundary; pickup/drop proof; proof media; fail/RTO/waiting timer; plans/subscription/invoices; earnings/ledger/payouts/penalties/appeal/incentives/milestones; rider PWA pages and manifest/service-worker assets
   - known local fail-closed items are labelled honestly: concurrent rides finance widgets return 503 without rides launch config/provider (expected fail-closed, not counted as delivery pass); COD collection/UPI QR fail closed under local COD-off flag.

## Honest limits

- Local dev/stub only: no live Razorpay/UPI/payout/COD money, live KYC, maps/routing/geocoding, real Web Push/FCM/APNs, real SMS/WhatsApp/email, or live masked-call carrier. Production stays fail-closed.
- `serviceWorkers: 'block'` is used for watch-all stability; offline/PWA service-worker shell is covered by its own tests, not this run.
- External live provider rows are listed in the generated report as not claimed; they are not represented as live verified.
- Concurrent rides work is present in the shared working tree; report metadata records the observed git HEAD and dirty file count at run start.
- Chrome on the Windows test VM has no registered OS handler for external `geo:` navigation links, so it logs one benign browser message (`Failed to launch 'geo:' because the scheme does not have a registered handler.`). The final console check filters only that exact external-protocol (`geo:|tel:|mailto:`) message; every application console error and all 5xx responses remain asserted.

## Final visible run result (21 Dec 2026)

- Run ID: `watch-all-20261221-181112`
- Command: `E2E_BASE_URL=http://localhost:5186`, `E2E_WATCH_SECONDS=5`, headless default (`false`), screenshots on
- Result: **PASS** — 241/241 steps, 0 failed; 87 customer steps + 154 rider steps across 22 feature areas
- Dwell: 5s per step; total visible dwell 1209.0s; step duration sum 1270.5s; Playwright duration 22.5 minutes
- Windows: two headed Chrome mobile windows (`390×760` actual emulated viewport), customer at `left=10`, rider at `left=560`, both `top=5` (`517×852` / `516×852` outer bounds reported by Chrome CDP, fully inside the 1536×864 screen)
- Visible progress: status overlay repainted on **both** windows for every step; no third window pops up during the second-booking cancellation check
- Artifacts: `car-rental-frontend/test-results/watch-all-5s/watch-all-20261221-181112/` containing `report.md`, `report.html`, `report.json`, `results.jsonl`, `timeline.txt` and 241 per-step screenshots (`screenshots/C-###.png` / `R-###.png`, each 390×760)
- Copy of the generated pin-to-pin report: `docs/delivery/WATCH-ALL-E2E-REPORT.md` (generated report appended verbatim, with a metadata note that this run's generated header still carries the recorder's former hardcoded `390x844` label; actual viewport 390×760 is verified by every screenshot and the window bounds; the recorder now derives viewport metadata from the live page)
- Latest-run pointer: `car-rental-frontend/test-results/watch-all-5s/latest.json`

Earlier 5-second attempts are retained only as debug artifacts and are not the reported result: one stopped when the preview server hit a shell timeout; one failed at R-097 when the default 15-minute rider access token expired; one passed all 241 step checks but tripped the final console assertion on the benign Windows `geo:` handler message above. The final run used `JWT_ACCESS_EXPIRES=60m` + `DELIVERY_RIDER_ACCESS_TTL_SECONDS=3600` on the local dev backend and a detached, frozen frontend preview (`dist-watch-all`) built directly into its own directory so concurrent `dist/` rebuilds cannot overwrite it.

# Four delivery gaps — Phase 0: baseline, decisions, safety rails

Date: 21 Dec 2026 (~09:15–09:42 local)
Scope: preparation for the four queued product gaps — (1) customer login-to-book,
(2) rider vehicle volume capacity (`capacityCbm`), (3) rider milestones/incentives UI,
(4) masked-call provider boundary.
Phase 0 made **no feature code changes** and **no commits/pushes**.

## 1. Repo state at baseline

| Item | Value |
|---|---|
| Branch / HEAD | `feat/local-rides` @ `d8498cb` (`feat(rides): P5.2 split instruction builder + dues auto-offset`, 2026-12-21 09:11:42 +0530) |
| Working tree | 145 modified/untracked paths shared with the concurrent rides agent |
| Local servers | backend `:4200` (scratch DB `car_rental_e2e_rt_20261220`, `dist/main.js`), Vite `:5185` |
| Concurrent activity | rides agent advanced HEAD at 09:02 and 09:11; earlier 08:51 E2E logs were stale and were not used for this baseline |

Phase 0 side effect: `npm run openapi:delivery:check` regenerated the stale delivery contract
artifacts to match current DTOs — `docs/delivery/openapi-delivery.json` (+53 lines) and
`car-rental-frontend/src/generated/delivery-api-types.ts` (+20 lines). No runtime code changed.

## 2. Baseline gates (current working tree)

| Gate | Command | Result |
|---|---|---|
| Backend delivery Jest | `npx jest src/delivery --runInBand` (in `car-rental-backend`) | **PASS — 64/64 suites, 633/633 tests** (170.6 s) |
| Frontend Vitest | `npx vitest run` (in `car-rental-frontend`) | **PASS — 56/56 files, 262/262 tests** (14.6 s) |
| Frontend typecheck | `npx tsc --noEmit` | **PASS — exit 0** |
| Static gate | `node scripts/quality-gate.mjs static --no-report` | **PASS — 3/3 gates, 12/12 static checks**; backend ESLint 0 errors / 11,263 warnings; frontend ESLint 0 errors / 2,544 warnings (56 s) |
| Delivery OpenAPI check | `npm run openapi:delivery:check` | **PASS — 123 routes / 107 paths / 150 schemas**, lint 84 required routes OK |
| Build gate | `node scripts/quality-gate.mjs build --no-report` | **FAIL — 3/4 gates** (169 s): backend build PASS, frontend typecheck PASS, Vite build PASS, **bundle budget FAIL** |
| Duo two-browser E2E (fast) | `npx playwright test -c playwright.duo.config.ts --reporter=line` | **PASS — 1 test, 53 steps (30.0 s)**; auto-seeds scratch DB |
| Realtime browser E2E | re-seed then `npx playwright test -c playwright.realtime.config.ts --project=desktop-chrome --reporter=line` | **PASS — 19/19 tests (4.1 m)** on restarted backend/current dist |
| Delivery Playwright | re-seed then `npx playwright test e2e/ui-delivery --project=desktop-chrome --reporter=line` | **FAIL — 21 passed, 3 failed (6.8 m)** |

Evidence logs (temp):
`C:\Users\USER\AppData\Local\Temp\opencode\phase0-backend-jest.log`,
`phase0-frontend-vitest.log`, `phase0-static-gate.log`, `phase0-openapi-check.log`,
`phase0-build-gate.log`, `phase0-duo-fast.log`, `phase0-realtime.log`, `phase0-delivery.log`.

### Baseline red 1 — frontend bundle budget over

- `entry (index)`: 524 kB / 550 kB (ok); individual vendor budgets ok.
- `total js`: **6845 kB / 6800 kB OVER BUDGET** (45 kB over).
- Budgets are frozen and may only tighten; not raised or fixed in Phase 0.
- Cause is the shared working tree (including new code since the last green 6761/6800 kB run);
  any new delivery UI in Phases 1–4 must stay lazy-loaded.

### Baseline red 2 — delivery Playwright 3 failures

1. `e2e/ui-delivery-multi-context.spec.ts:259` — skeleton test:
   `[aria-label="Loading live ops"]` not found while the delayed live-ops request is in flight
   (failed at line 395).
2. `e2e/ui-delivery-rider-app.spec.ts:592` — rider PWA offline shell:
   `navigator.serviceWorker.ready` timed out after 60 s at line 625.
3. `e2e/ui-delivery-tracking-stepper.spec.ts:152` — tracking reconnect fallback:
   expected `data-status="in_transit"` initially, got `"delivered"` (also observed
   `"arrived_drop"`), i.e. mocked polling/snapshot progressed before the initial assertion.

These are pre-existing baseline reds on the shared tree, recorded before Phase 1 work begins.
They must not be reported as green and must be either fixed/triaged before final sign-off or
re-checked if the rides agent's commits resolve them.

Not re-run in Phase 0: headed 10 s visual duo watch (earlier pass predates the rides commits);
it will be re-run after the implementation phases.

## 3. Decision record (proposed defaults — awaiting user confirmation)

| # | Gap | Decision (recommended default) | Status |
|---|---|---|---|
| D1 | Login-to-book | Require a verified **customer portal** session (`CUSTOMER` role) for all new delivery bookings. Keep workspace `/register` unchanged; add self-serve customer signup + email verification. Legacy guest tracking-token links stay usable for already-created bookings. Unauthenticated `POST book` rejected. | Implemented in Phase 2 (21 Dec 2026) |
| D2 | Milestones | v1 = deterministic progress/badges from real `completedJobs`/`rating` (and real ledger counts if weekly milestone included) + real incentives list from `type: 'incentive'` ledger entries. No automatic monetary credits (`DELIVERY_MILESTONE_AUTO_REWARD` off by default). | Implemented in Phase 3 (21 Dec 2026) |
| D3 | Masked call | Add provider port + explicit `DELIVERY_MASKED_CALL_PROVIDER` selection (`none` default, `stub` non-production only, carrier adapter when chosen). Production fails closed 503 without a configured real provider; static relay-number pool no longer claims live bridging in production. Live carrier work blocked on provider/credentials/legal/telecom sign-off. | Implemented in Phase 4 (21 Dec 2026) |
| D4 | Vehicle CBM | Make `capacityCbm` mandatory on new vehicle submissions (>0, ≤100; align lower bound/hints with `DELIVERY_VEHICLE_CAPACITY`); add ownership-checked `PATCH /rider/vehicles/:vehicleId` so existing vehicles can be updated; no guessed backfill. | Implemented in Phase 1 (21 Dec 2026) |

All four decisions D1–D4 were implemented in Phases 1–4; Phase 5 closed integrated E2E, regression and docs. This table remains the historical Phase 0 decision record — final closeout: `docs/delivery/FOUR-GAPS-CLOSEOUT.md`.

## 4. Safety rails for Phases 1–5

1. **No commits or pushes** from us; all work stays uncommitted. Re-check `git status` and HEAD
   before/after every phase because the rides agent advances HEAD (moved twice during Phase 0).
2. **Do not touch rides files** or revert concurrent agent changes; if shared files must change,
   inspect the diff first and keep changes minimal/consistent.
3. **Re-baseline if HEAD moves**: E2E evidence is only valid for the HEAD/working tree recorded
   above; re-run affected gates when the shared tree changes.
4. **Servers**: backend runs `dist/main.js` — rebuild (`npm run build`) and restart before E2E
   against new backend code. Re-seed the scratch DB before realtime/delivery suites; the duo
   config auto-seeds via `e2e/duo-global-setup.ts`. Do not run with `DELIVERY_DISPATCH_OFFER_TTL_SECONDS=180`
   except for headed watch runs (default 15 s must stay for normal regression).
5. **External honesty**: never fabricate live provider/payment/mail/carrier/KYC evidence.
   Dev outbox / stub providers are non-production only and must be labelled; production stays
   fail-closed where configuration is missing.
6. **Contract regeneration**: after DTO/route changes run `npm run openapi:delivery:check`
   (and keep generated `docs/delivery/openapi-delivery.json` + frontend `delivery-api-types.ts`
   in sync); keep route manifest/index manifest/contract tests green.
7. **Gate hygiene**: the two baseline reds above must be tracked explicitly; a phase cannot claim
   green while they remain unaddressed. Do not raise bundle budgets to hide growth.
8. **E2E isolation**: keep `playwright.duo.config.ts` isolated; realtime config stays focused on
   `delivery-realtime*.spec.ts`; update shared E2E helpers when booking auth changes.

## 5. Phase 0 exit status

- Baseline captured, decisions documented, safety rails written.
- Ready for Phase 1 (vehicle volume capacity) once D1–D4 are confirmed and the baseline reds are
  either accepted as pre-existing (with a fix plan) or assigned to be fixed alongside Phase 1.

---

## 6. Phase 5 closeout note (21 Dec 2026)

All four gaps D1–D4 are implemented locally and Phase 5 added an isolated real-backend integrated E2E
(`npm run test:e2e:four-gaps`) plus a strengthened 56-step two-browser lifecycle, final regression and docs
reconciliation. Final evidence and remaining tracked baseline reds (frontend bundle budget 6903/6800 kB and
the full-suite-only offline-shell Playwright timeout that passes 4/4 standalone) are recorded in
`docs/delivery/FOUR-GAPS-CLOSEOUT.md`, `docs/QUALITY-GATE.md` and
`docs/delivery/REALTIME-BROWSER-E2E-REPORT.md`. External provider/legal/launch blockers remain open;
production stays fail-closed and no launch sign-off is claimed.

# Four-Gaps Closeout — Integrated E2E, Regression & Docs (Phase 5)

Date: 21 Dec 2026
Scope: close out the four queued delivery gaps (D1 login-to-book, D2 rider milestones/incentives, D3 masked-call provider boundary, D4 vehicle CBM capacity) with integrated E2E coverage, full regression evidence and documentation reconciliation.

Status: **Local implementation + integrated E2E + regression complete.** Production launch remains **blocked externally** and production providers stay fail-closed. No live provider/payment/maps/KYC/push/OTP/email/telephony evidence or legal/finance/insurance/DPDP/contractor/GST sign-off is claimed. No commits or pushes were made by us.

Final observed shared-tree HEAD: `b01e5d1` (`feat(rides): P6.4 waiting meter, dead-mile pickup compensation and dispute evidence snapshots`, 2026-12-21 13:37:18 +0530) during the final E2E run; the concurrent rides agent advanced HEAD to `306e3bd` (`feat(rides): P6.5 safety, masked communication, SOS, ratings and feedback`, 2026-12-21 14:04:16 +0530) just after, with a large uncommitted shared working tree containing concurrent rides changes. Delivery-specific code was unchanged by those rides commits. Evidence is local-only; if HEAD moves again, re-baseline before release.

## 1. Gap closure summary

| # | Gap | Final local behavior | Detailed docs | Key surfaces |
|---|---|---|---|---|
| D1 | Login-to-book | New bookings require a verified `CUSTOMER` portal session; self-serve customer signup + email verification; guest `POST /public/marketplace/delivery/book` retired (404); legacy tokenized tracking/cancellation/actions remain for existing bookings; production signup mail fails closed without configured provider. | `CUSTOMER-LOGIN-BOOKING.md` | `POST /portal/auth/register`, `/resend-verification`, dev-only `/verification`; `GET /portal/marketplace/delivery/me`; `POST /portal/marketplace/delivery/book`; `GET` own bookings/list/detail; `/customer/register`; `/delivery` auth gate; `/customer/deliveries`. |
| D2 | Rider milestones/incentives | Deterministic progress/badges from real `completedJobs`, current-IST-week `job_earning` ledger entries and real `rating`/`ratingCount`; real admin-credited `type:'incentive'` ledger entries listed separately; no automatic milestone credits/payouts. | `RIDER-MILESTONES.md` | `GET /rider/milestones`; `GET /rider/incentives`; `/rider/milestones` page; `rider-nav-milestones`. |
| D3 | Masked-call provider boundary | Explicit `DELIVERY_MASKED_CALL_PROVIDER`: `none` default fail-closed 503; `stub` non-production only (non-dialable placeholder, `stub-masked-call`, `devMode:true`); `carrier` recognized future selection but live adapter not integrated and fails closed; legacy static relay pool ignored; provider input contains internal IDs/timing only, never raw phones. | `MASKED-CALL-PROVIDER.md`, `RIDER-MASKED-CHAT-CALL.md` | `src/delivery/providers/masked-call.provider.ts`; `masked_call` provider status; `POST /rider/jobs/{id}/call-session`; `RiderCommunicationPanel`; local E2E runs use `DELIVERY_MASKED_CALL_PROVIDER=stub`. |
| D4 | Vehicle CBM | New vehicles require positive `capacityCbm` (<=100); ownership-scoped idempotent `PATCH /rider/vehicles/{vehicleId}` repairs existing vehicles; legacy missing CBM flagged in readiness/dispatch (`VEHICLE_CAPACITY_VOLUME_MISSING`); no guessed backfill. | `FOUR-GAPS-PHASE-0.md` D4, `QUALITY-GATE.md` Phase 1, `RIDER-JOB-FLOW.md` | Rider vehicle create/PATCH, dispatch/readiness rule, rider documents UI (`rider-vehicle-capacity-cbm`), duo onboarding + realtime KYC/manual spec. |

Contracts/security unchanged since Phase 4: OpenAPI **132 routes / 116 paths / 161 schemas** (lint 93 required routes OK); manifest **39 collections / 114 indexes / 153 ops**; delivery security inventory **132/132 manifest routes implemented (0 gaps)**; migration rollback check **153/153 ops OK**.

## 2. Phase 5 integrated E2E added

### 2.1 Dedicated real-backend four-gaps journey

- Spec: `car-rental-frontend/e2e/four-gaps-integration.spec.ts`
- Config: `car-rental-frontend/playwright.four-gaps.config.ts`
- Seed setup: `car-rental-frontend/e2e/four-gaps-global-setup.ts` (requires `_e2e_` scratch Mongo URI, runs `scripts/seed-delivery-realtime-e2e.js`)
- Script: `npm run test:e2e:four-gaps` (isolated from realtime browser suite so its rider OTP does not consume the realtime suite's per-IP OTP throttle window).

One real-backend API journey proves the four gaps together:

1. **Login-to-book:** anonymous `POST /portal/marketplace/delivery/book` => 401; retired guest `POST /public/marketplace/delivery/book` => 404; verified seeded customer books through the authenticated portal helper.
2. **Vehicle CBM:** seeded active vehicle has `capacityCbm > 0`; create vehicle without `capacityCbm` => 400; `PATCH` CBM to 0 => 400.
3. **Masked-call boundary:** rider accepts dispatched job, `POST /rider/jobs/{id}/call-session` => 201 with `provider:'stub-masked-call'`, `devMode:true`, `maskedNumber:'+910000000000'`, valid session/expiry and no raw customer/rider phone in the response.
4. **Milestones/incentives:** before/after delivery, `completedJobs` in `/rider/milestones` and `/rider/earnings/summary` increases by exactly 1; summary total/achieved counts match the milestone list; delivery alone creates **zero** incentive entries (no automatic payout); admin credit then appears in `/rider/incentives` with `type:'incentive'` and amount/reason.

Evidence: **1 passed** (test 2.5 s; 5.1 s including scratch seed) — `phase5-four-gaps-final.log`.

### 2.2 Strengthened two-browser integrated lifecycle (`npm run test:e2e:duo`)

`e2e/duo-lifecycle.spec.ts` remains the single two-browser (desktop customer + mobile captain) integrated UI journey, now with explicit assertions for all four gaps:

- D1: guest desk shows sign-in gate; customer signup validation (empty/invalid/valid), unverified login 401, anonymous book 401, dev-outbox email verification, login redirect to `/delivery`, signed-in booking desk.
- D4: captain onboarding rejects missing `capacityCbm`, registers new `KA08E9118` vehicle with `0.25 CBM`, becomes dispatch-eligible and receives the real dispatched offer.
- D3: masked-call card asserts `data-dev-mode="true"`, `data-provider="stub-masked-call"`, `+910000000000` masked number, non-dialable/live-provider warning text, and no `tel:` dial link.
- D2: Milestones page asserts 21 completed jobs, `First delivery`/`10 deliveries` achieved, `25 deliveries` pending at 84%, next-milestone progress bar `aria-valuenow="84"`, and the real admin-credited streak incentive; copy explicitly notes milestones do not auto-credit money.

Evidence: **1 passed / 56 steps / 31.2 s** — `phase5-duo-final.log`.

## 3. Final regression matrix (21 Dec 2026, shared tree)

| Gate | Command | Final result |
|---|---|---|
| Backend full Jest | `npx jest --runInBand` (in `car-rental-backend`) | **PASS — 319 suites / 2,100 tests passed** (includes delivery/auth/provider/milestone/ledger/security suites) |
| Frontend Vitest | `npx vitest run` (in `car-rental-frontend`) | **PASS — 58 files / 269 tests passed** |
| Frontend typecheck | `npx tsc --noEmit` | exit 0 |
| Backend build | `npm run build` | exit 0 |
| OpenAPI check | `npm run openapi:delivery:check` | **132 routes / 116 paths / 161 schemas**, lint 93 required routes OK |
| Migration rollback check | `node scripts/delivery-migrations.js rollback-check` | **153/153 ops OK** |
| Static quality gate | `node scripts/quality-gate.mjs static --no-report` | **PASS — 3/3 gates, 12/12 checks** (backend ESLint 0 errors / 12,173 warnings; frontend 0 errors / 2,553 warnings) |
| Build quality gate | `node scripts/quality-gate.mjs build --no-report` | **3/4** — backend build, frontend typecheck and Vite build PASS; **bundle budget FAIL** at **6903 kB / 6800 kB** (entry 525/550 kB ok; pre-existing baseline red) |
| Realtime browser E2E | seed scratch DB then `npx playwright test -c playwright.realtime.config.ts --project=desktop-chrome --reporter=line` | **PASS — 19/19 (4.9 m)** (`phase5-realtime-final3.log`) |
| Delivery Playwright | seed scratch DB then `npx playwright test e2e/ui-delivery --project=desktop-chrome --reporter=line` | **25 passed / 1 failed (5.6 m)** (`phase5-delivery-final3.log`) — only remaining full-suite failure is the offline-shell timeout at `ui-delivery-rider-app.spec.ts:687`; the file passes **4/4 standalone (1.6 m)** (`phase5-rider-app-file.log`) |
| Dedicated four-gaps E2E | `npm run test:e2e:four-gaps` | **PASS — 1 passed (2.5 s test / 5.1 s incl. seed)** |
| Duo integrated E2E | `npx playwright test -c playwright.duo.config.ts --reporter=line` | **PASS — 1 passed / 56 steps / 31.2 s** |

Evidence logs (local temp): `phase5-backend-jest-final.log`, `phase5-vitest-final.log`,
`phase5-tsc-final.log`, `phase5-backend-build-current.log`, `phase5-openapi.log`,
`phase5-migrations.log`, `phase5-static-final2.log`, `phase5-build-final.log`,
`phase5-realtime-final3.log`, `phase5-delivery-final3.log`,
`phase5-rider-app-file.log`, `phase5-four-gaps-final.log`, `phase5-duo-final.log`.

## 4. Baseline reds and Phase 5 changes

Phase 0 baseline had 3 delivery Playwright failures plus the frontend bundle budget over.

- **Fixed in Phase 5 (test-harness races):**
  - `ui-delivery-multi-context.spec.ts`: StrictMode mount double-fetch caused the delayed live-ops failure/skeleton scenario to be bypassed; handler now uses explicit `failLive`/`failDetail` flags cleared before the test's Retry clicks. Passes in the full delivery suite.
  - `ui-delivery-tracking-stepper.spec.ts`: initial double `GET /track` could receive the terminal fixture before the polling delivered event; handler now returns the initial state until the delivered poll event is served, then returns the terminal read model. Passes in the full delivery suite.
  - `src/main.tsx`: service-worker registration now runs immediately if `document.readyState === 'complete'` (otherwise on `load`) as a robustness improvement.
- **Still red / tracked, not hidden:**
  1. **Frontend bundle budget**: **6903 kB / 6800 kB** over (entry 525/550 kB ok). Budget was not raised; requires real chunk/feature reduction before final launch sign-off.
  2. **Delivery Playwright offline shell**: `ui-delivery-rider-app.spec.ts:687` times out waiting for `navigator.serviceWorker.ready` only inside the full 26-test suite; the same file passes 4/4 standalone. Needs a dedicated service-worker test-isolation/timing fix before claiming full delivery suite green.
- Delivery Playwright baseline improved from **21 passed / 3 failed** (Phase 0) to **25 passed / 1 failed** (Phase 5).

## 5. External blockers (unchanged, not fabricated)

- Live provider credentials/accounts and sandbox/live evidence: Razorpay payments/Route, UPI QR, payouts/linked accounts, KYC provider, maps/routing/geocoding, push (Web Push/FCM/APNs), SMS/OTP DLT + WhatsApp templates, email delivery, and masked-call live carrier (provider choice, PSTN bridging, virtual numbers, recording/consent, DLT/regulatory, carrier SLA).
- Legal/finance/insurance/DPDP/contractor/GST sign-offs, escrow/refund/fee policy approvals, and final data-retention/retention evidence.
- Native store approval/background GPS permissions (if native wrapper chosen), staging load/soak, pen-test closure, pilot UAT, staffed on-call/DR/backup-restore drills, rollback rehearsal and signed launch checklist.
- Production behavior remains fail-closed wherever config/credentials/sign-off are missing; dev/stub/test outbox paths are strictly non-production and explicitly labelled.

## 6. Docs index

- Phase 0 baseline/decisions: `docs/delivery/FOUR-GAPS-PHASE-0.md`
- Phase 1 (CBM): `docs/QUALITY-GATE.md` Phase 1 section; `docs/delivery/RIDER-JOB-FLOW.md`; `docs/delivery/ELIGIBILITY-GATE.md`
- Phase 2 (login-to-book): `docs/delivery/CUSTOMER-LOGIN-BOOKING.md`
- Phase 3 (milestones/incentives): `docs/delivery/RIDER-MILESTONES.md`
- Phase 4 (masked-call boundary): `docs/delivery/MASKED-CALL-PROVIDER.md`; `docs/delivery/RIDER-MASKED-CHAT-CALL.md`
- Phase 5 (this closeout): `docs/delivery/FOUR-GAPS-CLOSEOUT.md`
- Cross-cutting contracts/env/evidence: `docs/delivery/API-CONTRACTS.md`, `docs/delivery/ENV-CHECKLIST.md`, `docs/QUALITY-GATE.md`, `docs/delivery/REALTIME-BROWSER-E2E-REPORT.md`, `docs/delivery/REALTIME-BROWSER-E2E-TEST-PLAN.md`

## 7. Closeout verdict

All four gaps are implemented locally with unit, API-integrated and browser-integrated coverage; the local regression matrix is green except the two tracked baseline reds above. This is **not** a production launch sign-off: external provider credentials/sandbox evidence, legal/finance/compliance approvals and operational launch gates remain blocked and must not be claimed as complete until independently evidenced.

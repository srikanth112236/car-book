# Masked Call Provider Boundary (Four-gaps Phase 4)

Date: 21 Dec 2026
Status: **IMPLEMENTED locally** (provider port + explicit selection + tests + docs).
Live carrier call bridging remains **externally blocked** on carrier selection, provider account/credentials, DLT/number provisioning,
legal/DPDP/consent/recording terms and telecom sign-off. No live call is claimed or placed locally.

## 1. What changed

### Provider port and selection

- New provider port `car-rental-backend/src/delivery/providers/masked-call.provider.ts`:
  - `MaskedCallProvider` interface: read-only `name`, `selection`, `mode`, `live`, `devMode`, `ready`, `reason?`, `missingEnv`,
    and `createSession(input)` returning `{ maskedNumber, provider, devMode }`.
  - `CreateMaskedCallSessionInput` carries internal IDs/timing only: `companyId`, `jobId`, `riderId`, `purpose`, `ttlSec`, `now`,
    `callSessionId`. It has no customer/rider phone fields and the service never reads or passes raw contact numbers through the port.
  - Implementations:
    - `NoneMaskedCallProvider`: default `none`; `mode:'unavailable'`, `ready:false`, `reason:'MASKED_CALL_PROVIDER_DISABLED'`;
      `createSession` throws `503 MASKED_CALL_PROVIDER_NOT_CONFIGURED` before persistence/audit/realtime.
    - `StubMaskedCallProvider`: non-production `stub` only; returns `{ maskedNumber:'+910000000000', provider:'stub-masked-call',
      devMode:true }`; `mode:'dev'`, `live:false`, `ready:true`.
    - `UnavailableMaskedCallProvider`: fail-closed boundary for production `stub`, future `carrier` selection (`reason:
      'LIVE_ADAPTER_NOT_IMPLEMENTED'`), unsupported values (`UNSUPPORTED_PROVIDER:<value>`) and invalid provider responses.
- `DELIVERY_MASKED_CALL_PROVIDER` explicit selection (default `none`):
  - `none`: default in every environment; fail-closed 503.
  - `stub`: non-production only; clearly labelled non-dialable placeholder; production fails closed 503
    (`DEV_ADAPTER_DISABLED_IN_PRODUCTION`).
  - `carrier`: recognized future live-carrier selection; no live carrier adapter integrated yet, so fails closed 503
    (`LIVE_ADAPTER_NOT_IMPLEMENTED`).
  - Unknown values: fail closed 503 (`UNSUPPORTED_PROVIDER:<value>`).
- Legacy static `DELIVERY_MASKED_CALL_RELAY_NUMBERS` / `DELIVERY_MASKED_CALL_RELAY_NUMBER` pool is **ignored**. Setting relay numbers
  alone no longer makes production report or claim live bridging.
- Central provider integration:
  - `DeliveryProviderKey` / `DeliveryProviderBundle` / `DeliveryProvidersService.maskedCall` and Nest token
    `DELIVERY_MASKED_CALL_PROVIDER` (`src/delivery/providers/provider.tokens.ts`,
    `src/delivery/providers/delivery-providers.module.ts`, `src/delivery/providers/delivery-provider-config.ts`).
  - Provider status key `masked_call` appears in `DeliveryProvidersService.getStatus()`, `scripts/check-delivery-providers.js`
    and production env checklist (unavailable/none is reported; production fails closed).
  - `RiderCommunicationService` injects the token optionally and also resolves the port per request for test/env overrides;
    provider failure happens before `deliveryjobs.callSessions` mutation, audit or realtime publish.
- `RiderCommunicationService.createCallSession` validates provider output (`maskedNumber`/`provider` non-empty) and rejects invalid
  responses with `503 MASKED_CALL_PROVIDER_NOT_CONFIGURED` (`reason:'INVALID_PROVIDER_RESPONSE'`).
- No route/DTO/manifest/OpenAPI shape change: OpenAPI remains **132 routes / 116 paths / 161 schemas** (lint 93 required routes OK);
  manifest remains **39 collections / 114 indexes / 153 ops**; security inventory remains **132/132 implemented**.

### Frontend / E2E

- Rider masked-call panel behavior is unchanged in shape: `devMode:true` renders the non-dialable placeholder warning with no `tel:`
  link; `data-provider` now reflects `stub-masked-call` for the stub provider. Existing UI/E2E test fixtures updated to the new
  provider name; `delivery-realtime-flow.spec.ts` asserts the real backend returns `provider:'stub-masked-call'` with `devMode:true`.
- Local realtime/delivery/duo backend runs must explicitly set `DELIVERY_MASKED_CALL_PROVIDER=stub` (the local restart script / test
  environment does; `.env.example` defaults to `none`). Without stub, call-session correctly returns 503.

### Env / docs

- `car-rental-backend/.env.example`: added `DELIVERY_MASKED_CALL_PROVIDER=none` with comments; removed active relay-pool example
  (legacy var documented as ignored).
- `docs/delivery/ENV-CHECKLIST.md`: added provider selection row and `masked_call` provider table row; updated relay-pool note.
- Updated `docs/delivery/RIDER-MASKED-CHAT-CALL.md`, `docs/delivery/RIDER-JOB-FLOW.md`, `docs/delivery/FOUR-GAPS-PHASE-0.md` (D3
  implemented), `docs/delivery/API-CONTRACTS.md`, `docs/QUALITY-GATE.md`, `docs/delivery/REALTIME-BROWSER-E2E-REPORT.md`.

## 2. Verification (21 Dec 2026)

| Gate | Result |
|---|---|
| Backend delivery + auth Jest (`npx jest src/delivery src/auth --runInBand`) | **PASS - 73 suites / 676 tests** (adds `masked-call.provider.spec.ts` 6 tests + expanded `rider-communication.spec.ts` provider port/fail-closed/raw-phone-boundary tests; `delivery-providers.spec.ts` now expects 8 provider statuses and the masked-call token) |
| Frontend Vitest | **PASS - 58 files / 269 tests** |
| Frontend `npx tsc --noEmit` | exit 0 |
| Backend `npm run build` | exit 0 |
| OpenAPI check (`npm run openapi:delivery:check`) | **PASS - 132 routes / 116 paths / 161 schemas**, lint 93 required routes OK |
| Static gate | **PASS - 3/3 gates, 12/12 checks** (final backend ESLint 0 errors / 11,880 warnings; frontend 0 errors / 2,553 warnings) |
| Provider env CLI (`node scripts/check-delivery-providers.js`) | exit 0 non-production; shows `masked_call DELIVERY_MASKED_CALL_PROVIDER none unavailable false` with warning |
| Targeted real backend flow (`e2e/delivery-realtime-flow.spec.ts`, backend with `DELIVERY_MASKED_CALL_PROVIDER=stub`) | **2 passed (2.8 m)** - real call-session returns 201, `provider:'stub-masked-call'`, `devMode:true`, no raw phones |
| Realtime browser E2E (`playwright.realtime.config.ts`, seeded scratch DB) | **PASS - 19/19 (4.3 m)** (`phase4-realtime.log`) |
| Delivery Playwright (`e2e/ui-delivery`) | **23 passed / 3 failed (7.0 m)** - same 3 pre-existing baseline failures (multi-context skeleton, rider PWA offline shell, tracking stepper initial status), no new failures (`phase4-delivery.log`) |
| Duo two-browser lifecycle (`playwright.duo.config.ts`) | **PASS - 1 test / 56 steps / 32.3 s** (`phase4-duo-fast.log`) including masked call session card |
| Build gate | **3/4 gates passed** - backend build, frontend typecheck, Vite build PASS; pre-existing bundle budget over at **6903 kB / 6800 kB** |

Evidence logs (local temp): `phase4-target1.log`, `phase4-target-final.log`, `phase4-backend-jest.log`, `phase4-vitest.log`,
`phase4-openapi.log`, `phase4-static-final.log`, `phase4-check-providers-final.log`, `phase4-realtime-flow.log`,
`phase4-realtime.log`, `phase4-delivery.log`, `phase4-duo-fast.log`, `phase4-build-gate.log`, `phase4-backend-build-final.log`.

## 3. Honest limits

- No live telephony carrier adapter exists yet: selecting `carrier` fails closed `503` (`LIVE_ADAPTER_NOT_IMPLEMENTED`). Real PSTN
  bridging, virtual-number provisioning, call recording/consent/DPDP terms, DLT/regulatory compliance, provider SLA and live
  credentials/account sign-off remain external and blocked.
- `stub` is non-production only; selecting it in production fails closed. Production without a real configured provider fails closed
  `503 MASKED_CALL_PROVIDER_NOT_CONFIGURED`.
- The provider port intentionally has no raw customer/rider phone input; any future carrier adapter will need a privacy/legal-approved
  contact-reference design and must not weaken the existing "no raw phone in chat/call responses/audit/realtime" invariant.
- Pre-existing baseline reds remain unchanged: frontend bundle budget (6903/6800 kB) and the 3 delivery Playwright failures tracked in
  `FOUR-GAPS-PHASE-0.md`. Headed 10 s duo watch not re-run for Phase 4 (fast 56-step duo verified).
- No commits or pushes were made; work remains uncommitted in the shared tree.
- Phase 5 closeout (21 Dec 2026): integrated four-gaps E2E, final regression and docs closeout completed — see `docs/delivery/FOUR-GAPS-CLOSEOUT.md`.

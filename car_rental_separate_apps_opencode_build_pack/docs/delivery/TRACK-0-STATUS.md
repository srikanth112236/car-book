# Delivery & Rider Platform - Track 0 Status (Chunks 0.1-0.4)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` (Section 16, Track 0)

| Chunk | Deliverable | Status | Evidence |
|---|---|---|---|
| 0.1 | Decision record (12 open decisions) | DONE | `docs/delivery/DECISIONS.md` (sign-off table + open owner items) |
| 0.2 | API contracts (84 routes, shared DTOs) | DONE | `docs/delivery/API-CONTRACTS.md`, `docs/delivery/openapi-delivery.json`, `car-rental-frontend/src/generated/delivery-api-types.ts` |
| 0.3 | Provider abstraction layer + dev adapters + fail-closed config | DONE | `docs/delivery/ENV-CHECKLIST.md`, `car-rental-backend/src/delivery/providers/*`, `DeliveryProvidersModule` in `app.module.ts` |
| 0.4 | Data/index migration manifest + runner + rollback/retention plan | DONE | `docs/delivery/DATA-MIGRATION-PLAN.md`, `car-rental-backend/scripts/delivery-migrations.js`, `src/delivery/schemas/delivery-index-manifest.ts` |

---

## What was added

### Backend (`car-rental-backend`)
- `src/delivery/contracts/`
  - `contract-headers.ts` - version/header/idempotency constants and auth namespace map
  - `common.dto.ts`, `delivery.dto.ts`, `rider.dto.ts`, `admin.dto.ts`, `response.dto.ts` - shared validated DTOs (class-validator + Swagger)
  - `delivery-route-manifest.ts` - canonical 84-route contract (method/path/auth/security/idempotency/feature flag/DTO names)
  - `delivery-openapi.ts` - builds OpenAPI 3.0.3 doc, auto-generating 104 component schemas from DTO validation metadata
  - `dto-registry.ts`, `index.ts`
  - `delivery-contracts.spec.ts` - 11 tests
- `src/delivery/providers/`
  - `provider.interfaces.ts` - `RoutingProvider`, `OtpProvider`, `PushProvider`, `PaymentProvider`, `KycProvider`, `MapTileProvider`
  - `geo.util.ts` - Haversine + coordinate validation
  - dev adapters: `dev-routing`, `dev-otp`, `dev-push`, `dev-payment` (real HMAC webhook verify + replay window), `dev-kyc`, `dev-map`, plus production-safe `manual-kyc`
  - `unavailable.providers.ts` - fail-closed 503 `PROVIDER_NOT_CONFIGURED` adapters
  - `delivery-provider-config.ts` - env resolution, feature flags, status, env checklist
  - `delivery-providers.service.ts`, `delivery-providers.module.ts`, `provider.tokens.ts`
  - `delivery-providers.spec.ts` - 15 tests
- `src/delivery/schemas/`
  - `delivery-index-manifest.ts` - 25 collections, 60 indexes, 85 ops with rollback; active-assignment unique partial indexes; one-active-subscription unique partial; location TTL; retention notes
  - `delivery-index-manifest.spec.ts` - 8 tests
- `src/app.module.ts` - imports `DeliveryProvidersModule` (no controllers/routes added yet)
- `scripts/generate-delivery-openapi.js`, `scripts/delivery-contract-lint.js`, `scripts/check-delivery-providers.js`, `scripts/delivery-migrations.js`
- `package.json` scripts:
  - `openapi:delivery`, `openapi:delivery:lint`, `openapi:delivery:client`, `openapi:delivery:check`
  - `verify:delivery-providers`
  - `delivery:migrate:plan`, `delivery:migrate:rollback-check`, `delivery:migrate:dry-run`, `delivery:migrate:up`, `delivery:migrate:verify`
- `.env.example` - appended delivery env block (flags, provider selection, dev fixtures, live credential names, retention days)

### Frontend (`car-rental-frontend`)
- `src/generated/delivery-api-types.ts` - generated from `docs/delivery/openapi-delivery.json` (excluded from eslint via `src/generated` ignore; compiles with `tsc --noEmit`)

### Docs (`docs/delivery/`)
- `DECISIONS.md` (0.1), `API-CONTRACTS.md` (0.2), `openapi-delivery.json` (0.2), `ENV-CHECKLIST.md` (0.3), `DATA-MIGRATION-PLAN.md` (0.4), this status file

## Verification evidence (run on 19 Dec 2026)

| Check | Result |
|---|---|
| `npx jest --runInBand delivery` | 3 suites passed, 34 tests passed |
| `npm run openapi:delivery:check` | 84 required routes across 72 paths, 104 schemas; contract lint OK; frontend types generated |
| `npm run verify:delivery-providers` (non-prod) | 6 dev adapters ready, flags off, warnings only, exit 0 |
| `npx eslint "src/delivery/**/*.ts"` | 0 errors (9 style warnings: test `any` + one fixed unused import) |
| `npm run build` (nest build) | exit 0 |
| frontend `npx tsc --noEmit` | exit 0 with generated delivery types present |
| `delivery-migrations.js plan` | 25 collections, 60 indexes, 85 ops |
| `delivery-migrations.js rollback-check` | OK for all 85 ops |
| `dry-run` / `up` / `verify` / second `up` / `verify` on local MongoDB 8.3.4 (throwaway DB) | all green; DB-level probe confirmed E11000 for second active assignment (same rider and same job), allowed reassign after `isActive:false`, E11000 for second active subscription, TTL 2592000s |
| `down` without `--confirm` | refused, exit 2 |
| `down --confirm` + `verify` | dropped 60 indexes + 25 migration-created collections, verify failed exit 1 as expected; re-`up` + `verify` green |
| Probe DB cleanup | throwaway DBs dropped after verification |

## Open items carried forward (from 0.1 - do not block Track 1/2)

1. Legal/insurance/liability policy + final prohibited items list (D8) - owner Legal/Founder/Ops; blocks production launch (Track 8.6).
2. Contractor terms/tax reporting (D3) - owner Founder/Legal.
3. COD remittance owner (D7) - owner Finance/Ops; blocks chunk 6.5 only.
4. Final pilot city confirmation + pincode seed list (D10) - owner Ops; provisional Bengaluru Urban.
5. Live provider accounts/keys (routing, DLT SMS, Razorpay live keys/webhook secret, push, KYC/KYB provider, Play/App Store, legal/insurance/GST) - Track 8.1-8.6. Chunk 8.1 wires the Razorpay payment adapter (test/demo `rzp_test_*` outside production only)/refund contract/booking capture, live HTTP UPI QR + payout adapters, encrypted rider payout destination onboarding and readiness/GST/escrow/refund hooks; Chunk 8.2 wires the generic HTTP KYC adapter, signed `/webhook/delivery/kyc`, recheck/SLA maintenance and readiness script; Chunk 8.3 wires OSRM/Google/Mapbox routing, OSM/Mapbox map tiles, OSM/Google/Mapbox geocoding, daily call caps and `verify:delivery-maps`; Chunk 8.4 wires Web Push/FCM/APNs push transports, MSG91/Twilio OTP with DLT/WhatsApp templates, HTTP SMS/WhatsApp fallback and `verify:delivery-messaging`; Chunk 8.5 wires the rider GPS policy/adaptive tracker/native bridge contract and shift GPS panel (PWA foreground-only; explicit Start/Stop live GPS); Chunk 8.6 adds `verify:delivery-compliance` env-reference readiness checks for insurance/prohibited-items/liability/DPDP/contractor/GST/legal sign-off (references only); Chunk 8.7 adds `verify:delivery-launch-gates` aggregating 8.1-8.6 readiness plus HA/DR, backup/restore rehearsal, pen-test closure, UAT sign-off, on-call runbook, rollback rehearsal, staging load/soak and signed launch checklist refs (references only). Live account keys, DLT/template registration + approvals, sandbox/production device push/OTP/receipt evidence, COD/UPI remittance owner, live payout provider/transfer evidence, manual fallback SLA, maps budget approval/quota evidence, Play/App Store accounts + native wrapper/signing/background-location permission review/store approval/real-device background tracking evidence, signed insurer/legal/DPDP/contractor/GST documents/sign-offs, real HA/DR/restore/pen-test/UAT/on-call/rollback/soak evidence and signed launch checklist/Finance/GST/escrow/refund-policy sign-off remain blocked. See `docs/delivery/TRACK-8-STATUS.md`.

## Next

Track 1 / Chunk 1.1 - Geo data foundation:
- add `lat`/`lng`/accuracy/source to pincode centroids for all 19,586 PINs and seed `pincodecentroids` (manifest index already provisioned)
- add `lat`/`lng` + `2dsphere` index support to listing locations / search query
- road-distance provider adapter wiring (dev Haversine from 0.3, production fail-closed per D2)

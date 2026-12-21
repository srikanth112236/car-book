# Local Rides - Rider Linked Accounts, KYC & Payout Readiness (Phase 5.1)

Date: 21 Dec 2026
Status: **COMPLETE (code + tests + docs).** Real payout-provider sandbox/live onboarding + KYC verification E2E and external Razorpay Route/finance/legal sign-offs remain OPEN. No payouts or split settlement are executed in this phase; dev adapters never mark an account live or payout-ready.

## Scope delivered

- Rider onboard/read bank or UPI payout destinations via the configured payout provider, with provider-reported KYC status normalized into the locked lowercase enum.
- Admin masked linked-account/KYC status view.
- Fail-closed behavior when the provider is missing/misconfigured/fails/times out or when readiness is evaluated without a verified live account.
- Sensitive bank/UPI/KYC data encrypted at rest and masked in every API response and audit entry; raw identifiers are never logged or returned.
- No change to existing payment mode gating, cash/split settlement gates, or delivery/marketplace flows.

## Routes (contract 57 operations / 50 paths / 66 schemas; +`RIDE_LINKED_ACCOUNT_INVALID` -> 33 error codes)

| Method | Path | Auth / permission | Idempotency | Response |
|---|---|---|---|---|
| GET | `/api/v1/rider/rides/linked-account` | rider JWT (`riderBearer`) + `RIDES_ENABLED` | none | `RiderLinkedAccountDto` (missing row -> 200 `status:"not_onboarded"`, `kycStatus:"not_submitted"`, `payoutReady:false`, blocker `LINKED_ACCOUNT_MISSING`) |
| POST | `/api/v1/rider/rides/linked-account` | rider JWT (`riderBearer`) + `RIDES_ENABLED` | required | `RiderLinkedAccountDto` (201) |
| GET | `/api/v1/admin/rides/riders/{riderId}/linked-account` | staff JWT + `rides.compliance.manage` + `RIDES_ENABLED` | none | `RiderLinkedAccountDto` (tenant-scoped masked status view) |

## Input contract (`RiderLinkedAccountOnboardDto`)

- `method`: `bank | upi` (required).
- `accountHolderName`: 2-120 chars (required; stored encrypted; returned only masked as `R***r`).
- Bank method: `accountNumber` `^[0-9]{6,18}$` + `ifscCode` `^[A-Za-z]{4}0[A-Za-z0-9]{6}$` (both required for bank; `upiId` rejected).
- UPI method: `upiId` `^[A-Za-z0-9._-]{2,80}@[A-Za-z0-9.-]{2,80}$` (required; `accountNumber`/`ifscCode` rejected).
- Invalid/mixed details -> `400 RIDE_LINKED_ACCOUNT_INVALID` with no provider call and no state change.
- Unknown fields rejected by DTO validation (`whitelist` + `forbidNonWhitelisted`).

## Output contract (`RiderLinkedAccountDto`)

`riderId`, `status` (`not_onboarded | pending_kyc | active | rejected`), `kycStatus` (`not_submitted | pending | submitted | verified | rejected`), `payoutReady`, `blockers[]`, optional `method`, `destinationMasked`, `accountHolderNameMasked`, `provider`, `providerAccountId`, `live`, `devMode`, `disclosure`, `kycVerifiedAt`, `kycRejectionReason`, `createdAt`, `updatedAt`.

- Masking: bank `******<last4>`, UPI `<first2>***@<domain>`, holder `<first>***<last>`.
- No raw account number, IFSC, UPI id or holder name is ever present in a response or audit; audit entity `rides.linked_account` with action `rides.linked_account.onboarded` records masked destination/holder, method, KYC/status, provider and live/dev flags only.

## Provider contract (`RIDES_PAYOUT_PROVIDER` + `RIDES_PAYOUT_*`)

Mirrors the company UPI QR provider pattern (`ride-payout-provider.rules.ts` + `ride-payout-provider.ts`):

| Selection | Behavior |
|---|---|
| `dev` (aliases `noop`; default only outside production) | Deterministic no-op (`rpa_<24hex>` provider account id) with `live:false`, `devMode:true`, non-live disclosure. KYC is always `pending` (never `verified`); provider never receives bank/UPI data; no money moves. Disabled in production (`NODE_ENV=production` -> `503 RIDE_PAYOUT_PROVIDER_UNAVAILABLE`, reason `DEV_ADAPTER_DISABLED_IN_PRODUCTION`). |
| `http` (aliases `provider`, `live`) | Requires `RIDES_PAYOUT_BASE_URL` (HTTPS required; plain `http` allowed only for non-production localhost) + `RIDES_PAYOUT_API_KEY` (non-placeholder) + optional `RIDES_PAYOUT_TIMEOUT_MS` (clamped 1000..60000, default 15000). Calls `POST {baseUrl}/linked-accounts` with bearer auth and idempotency key; sends raw details only to the configured provider. |
| Missing / invalid / production misconfiguration | `503 RIDE_PAYOUT_PROVIDER_UNAVAILABLE` with reason code (`PAYOUT_PROVIDER_NOT_CONFIGURED`, `MISSING_PROVIDER_CREDENTIALS`, `PAYOUT_PLACEHOLDER_CREDENTIALS`, `PAYOUT_INVALID_BASE_URL`, `PAYOUT_INSECURE_BASE_URL`, `UNSUPPORTED_PROVIDER`, `PAYOUT_FETCH_UNAVAILABLE`) and zero linked-account state change. |

HTTP response validation: requires a bounded `providerAccountId` (or `accountId`/`id`), rejects company/rider/method mismatches, maps KYC aliases (`pending/created/initiated/not_started` -> `pending`; `submitted/in_review/under_review/review/processing` -> `submitted`; `verified/approved/active/completed/success/kyc_verified` -> `verified`; `rejected/failed/declined/denied/kyc_rejected` -> `rejected`) and fails closed (`INVALID_PROVIDER_RESPONSE`) on unknown KYC values. Non-2xx status, non-JSON/empty response, `AbortError` timeout and network failures map to `503 RIDE_PAYOUT_PROVIDER_UNAVAILABLE` (`HTTP_<status>:<safe provider code>`, `INVALID_PROVIDER_RESPONSE`, `PAYOUT_TIMEOUT`, `PAYOUT_NETWORK_ERROR`) without leaking raw input in error payloads.

## Storage & encryption

- Collection `rider_linked_accounts` (manifest **17 collections / 74 indexes / 91 ops**) with unique `(companyId, riderId)`, provider account lookup `(provider, providerAccountId)` and tenant KYC listing `(companyId, kycStatus, updatedAt:-1)`.
- `RiderLinkedAccountSchema` uses `fieldEncryptionPlugin` and the service encrypts values explicitly before persistence (`encryptValue`, AES-256-GCM `enc:v1:` format) so test harnesses without Mongoose hooks also store ciphertext: `accountHolderName`, `bankAccountNumber`, `ifscCode`, `upiId`. `upiId` was added to the shared `SENSITIVE_KEYS` list.
- Only masked `destinationMasked` / `accountHolderNameMasked` are stored in clear for display. Switching method clears the previous method's sensitive fields.
- Deterministic SHA-256 destination fingerprint (method + normalized holder + destination) supports replay detection without storing a raw duplicate.

## Service behavior (`RideLinkedAccountService`)

- Tenant scope from rider principal (`RIDE_FORBIDDEN` 403 when company scope missing) or admin user (`RIDE_FORBIDDEN` when company scope missing); optional `Rider` model existence check returns `404 RIDER_NOT_FOUND` with no row change.
- Onboarding order: validate input -> tenant/rider checks -> resolve/assert provider -> same-fingerprint live/provider + `verified` KYC replay returns existing row without a second provider call -> call provider -> encrypted upsert (unique-index retry) -> best-effort audit -> masked DTO. Provider failure leaves any existing row untouched and writes no audit.
- `getMyLinkedAccount`, `getAdminLinkedAccount` return masked status/readiness views; missing row returns fail-closed 200 status view rather than 404.
- `getPayoutReadiness(companyId, riderId)` and `assertPayoutReady(...)` (for Phase 5.2+ split/payout operations): ready only when a row exists, KYC is `verified`, row `live === true` and `devMode !== true`, and the currently selected provider is available and live/non-dev. Blockers: `LINKED_ACCOUNT_MISSING`, `KYC_NOT_VERIFIED`, `KYC_REJECTED`, `PROVIDER_NOT_LIVE`, `PROVIDER_NOT_CONFIGURED` (or specific provider failure reason). Blocked readiness throws `503 RIDE_PAYOUT_PROVIDER_UNAVAILABLE` with `reasonCode` + `blockers`.

## Wiring

- `RideFinanceModule` registers `RiderLinkedAccount` schema, `RidesPayoutProviderService`, `RideLinkedAccountService` (exported) and `RideLinkedAccountAdminController` alongside `RideLedgerAdminController`.
- `RideRiderController` (in `RideLifecycleModule`, which imports `RideFinanceModule`) injects `RideLinkedAccountService` and exposes `GET/POST linked-account` before parameterized `:id/...` routes; POST uses `RideIdempotencyInterceptor` (201).
- Admin route lives in `RideLinkedAccountAdminController` at `admin/rides/riders` with `rides.compliance.manage` + `ridesEnabled` flag + `RidesFeatureGuard` + contract headers interceptor; RBAC maps `/riders/` paths to `rides.compliance.manage`.

## Tests & verification

- `src/rides/finance/ride-linked-account.rules.spec.ts`: masking, parsing/fingerprint, invalid inputs, KYC normalization/aliases, fail-closed readiness cases.
- `src/rides/finance/ride-payout-provider.spec.ts`: selection/aliases/prod fail-closed, HTTP config/URL/timeout validation, dev adapter determinism/non-live, HTTP mock payload/KYC normalization, invalid responses/mismatches/HTTP error/timeout/network/invalid config.
- `src/rides/finance/ride-linked-account.service.spec.ts`: dev + HTTP onboarding, encrypted storage, masked DTO/audit, replay/change-method, tenant/rider scope, invalid/prod/provider failure zero-state-change, payout readiness gate.
- `src/rides/integration/ride-linked-account.spec.ts`: sandbox-style HTTP mock onboarding -> masked admin view -> payout gate ready; production missing provider fail-closed; dev never payout-ready.
- Updated: `ride-linked-account` schema sync specs (`rides-schema-index-sync.spec.ts`, `rides-index-manifest.spec.ts`), `ride-dto-validation.spec.ts`, `ride-contracts.spec.ts`, `ride-controllers.wiring.spec.ts`; `docs/rides/openapi-rides.json` regenerated; `ERROR-CATALOGUE.md`, `API-CONTRACTS.md`, `PHASE0-DECISIONS.md`, `DATA-MIGRATION-PLAN.md`, `PAYMENTS-AND-ROUTE-COMPLIANCE.md` updated.

Commands from `car-rental-backend`: `npm run openapi:rides` -> `Wrote 57 rides contract routes (50 paths, 66 schemas)`; `npx jest --runInBand "src/rides"`, `npx tsc --noEmit`, `npx eslint "src/rides/**/*.ts" --quiet`, `npm run build`.

## Open external / later-phase items

- Real payout-provider sandbox/live linked-account onboarding and KYC verification E2E (requires provider/Route access and credentials): OPEN.
- Razorpay Route eligibility/activation, CA/GST/TDS notes, escrow/refund policy, legal aggregator/permit rules, insurance/liability and DPDP sign-offs: OPEN (see `PAYMENTS-AND-ROUTE-COMPLIANCE.md`).
- Split instruction builder (Phase 5.2) is complete as a pure rule module (`docs/rides/SPLIT-INSTRUCTIONS.md`); provider capture->hold->release transfers, settlement modes and reconciliation remain Phase 5.3+; cash/split settlement flags stay off until Phase 5 gate + finance/legal sign-off.

# Captain KYC, DPDP Privacy & Anti-Fraud — Phase-by-Phase Implementation Plan

**Status:** Planned (no application source modified yet)
**Scope (allowed):** `car-rental-backend`, `car-rental-captain`, `car-rental-mobile`
**Out of scope:** `car-rental-frontend`, `car-rental-mobile-FUTURE`, `wheelhouse-shared` internals, legacy fleet/booking modules
**Source of truth for requirements:** the four workstreams in the product brief (A: staged KYC + bank-at-payout; B: DPDP consent/masking/TTL; C: consent withdrawal + deletion; D: anti-fraud rides/milestones/referrals).

---

## 0. Working rules and non-negotiables

1. Reuse existing services — do not fork or duplicate:
   - Auth: `RiderBearerGuard` + `DeliveryRiderPrincipal` (`src/delivery/riders/rider-bearer.guard.ts`), existing customer/JWT guards for privacy.
   - KYC provider plumbing: `DeliveryKycModule`, `DeliveryProvidersModule`, provider token pattern (`DELIVERY_KYC_PROVIDER`), `KycProvider` interface.
   - Payout/settlement: `RidePayoutRequestService` (`src/rides/finance/ride-payout-request.service.ts`), `RiderPayoutService` (`src/delivery/finance/rider-payout.service.ts`), `RiderProfileService` payout destination handling.
   - Rewards: `MilestoneEngineService` + `FreeDayCreditService` (`src/delivery/rewards/*`) + reward grant/ledger services.
   - Outbox/scheduler: `OutboxService` (`src/common/outbox/outbox.service.ts`), `MAINTENANCE_JOBS` + `SchedulerService` (`src/common/scheduler/*`).
   - Privacy: `PrivacyModule` / `PrivacyService` (`src/privacy/*`), notification preferences (`src/push/notification-preferences.service.ts`), audit log (`src/common/audit/audit-log.service.ts`).
2. Never store or log raw DL, RC, bank account, IFSC, UPI, or ID photos in `captain_kyc_records`, responses, audits, or logs. Raw values are accepted only in request memory.
3. All new external-provider calls must be behind `IVerificationProvider` and must be **zero** on invalid format, duplicate hash, missing/withdrawn consent.
4. All new code is TypeScript-strict; money stays integer paise; dates stored as `Date` and serialized ISO.
5. Only touch the three allowed apps. Plan doc lives in `car_rental_separate_apps_opencode_build_pack/docs/`.
6. Every chunk is independently testable and has explicit acceptance criteria. A phase is done only when its tests and `tsc --noEmit` pass.

---

## 1. Target architecture

### 1.1 New backend modules/files

```
car-rental-backend/src/
  captain-kyc/
    captain-kyc.constants.ts          # env, consent version, purposes, error codes, defaults
    captain-kyc.rules.ts              # pure: format validation, normalize, mask, hash, name match, TTL, eligibility
    captain-kyc.service.ts            # orchestration: Stage 0/1/2, consent, duplicates, cache, ensureBankVerifiedForPayout
    captain-kyc.controller.ts         # /api/v1/captain/kyc/*
    captain-kyc-cleanup.service.ts    # cleanupExpiredUnverifiedKyc (batched)
    captain-kyc.module.ts             # exports CaptainKycService
    dto/captain-kyc.dto.ts
    schemas/captain-kyc-record.schema.ts        # collection: captain_kyc_records
    providers/
      verification-provider.interface.ts        # IVerificationProvider + token CAPTAIN_KYC_VERIFICATION_PROVIDER
      mock-verification.provider.ts             # sandbox adapter (dev/staging)
  privacy/
    privacy-self.controller.ts        # /api/v1/privacy/consent/withdraw, /deletion-request, /deletion-request/status
    privacy-self.service.ts           # withdrawal + retention-aware deletion orchestration
    privacy-self.rules.ts             # pure retention classification + purpose mapping
    dto/privacy-self.dto.ts
    schemas/privacy-deletion-request.schema.ts  # collection: privacy_deletion_requests
```

Modified backend files:
- `src/app.module.ts` — register `CaptainKycModule`; register `captain-kyc-cleanup` job support dependencies.
- `src/common/scheduler/maintenance-jobs.ts` — add `captain-kyc-cleanup` job.
- `src/common/scheduler/scheduler.service.ts` — wire `case 'captain-kyc-cleanup'` + inject `CaptainKycCleanupService` (optional-safe).
- `src/delivery/schemas/delivery-index-manifest.ts` (or new `captain-kyc-index` section) — add `captainkycrecords` and `privacydeletionrequests` specs/indexes; keep manifest specs green.
- `src/delivery/finance/rider-payout.service.ts`, `src/rides/finance/ride-payout-request.service.ts` — call `ensureBankVerifiedForPayout` before money movement.
- `src/delivery/rewards/milestone-engine.service.ts`, `src/delivery/rewards/free-day-credit.service.ts` — payout/bank gate + (`Phase 8`) hold window.
- `src/delivery/riders/rider-profile.service.ts`, `src/delivery/riders/schemas/rider.schema.ts` — sync `identityVerified` boolean / invalidate bank cache on payout destination change.
- `src/push/notification-preferences.service.ts` (+ rules/schema) — purpose-level consent flags/withdrawal.
- `src/rides/referrals/referral.rules.ts`, `referral.service.ts` — 3-ride vehicle-type qualification + graph/budget caps.
- `src/rides/rides/ride-view.ts`, `src/rides/contracts/ride.dto.ts` — `driver.identityVerified` boolean.
- `src/rides/finance/ride-payout-request.service.ts` / payout rules — no raw KYC in responses.
- `src/delivery/finance/rider-payout.service.ts` / payout destination rules — ensure no raw values in responses/audits.
- `src/rides/fraud` or `src/delivery/fraud` — add pure `ride-fraud.rules.ts` (or reuse `fraud.rules.ts` + new reference rules).
- `.env.example` — new env keys.

### 1.2 New Captain app files

```
car-rental-captain/src/
  lib/kyc-api.ts            # typed API calls for /captain/kyc/* and /privacy/*
  lib/kyc-view.ts           # pure labels/masks/error mapping (testable)
  lib/kyc-view.test.mjs
  lib/privacy-view.ts       # pure consent/deletion status labels (testable)
  lib/privacy-view.test.mjs
  app/kyc.tsx               # rebuilt staged KYC screen (Step 1 DL/RC, DigiLocker, Step 2 Bank/UPI)
  app/settings/privacy.tsx  # Privacy & Data Controls + consent notice/grievance
  app/privacy/consent.tsx   # (optional) plain-language consent & grievance detail view
```

Modified Captain app files:
- `src/app/(tabs)/profile.tsx` — identity/bank status badges + privacy settings link.
- `src/app/(tabs)/earnings.tsx` — payout bank-verification badge + new blocker labels/CTA.
- `src/app/milestones.tsx`, `src/app/rewards/free-day.tsx` — payout/reward verification badge + blocked-state copy.
- `src/app/settings/notifications.tsx` (optional link to privacy controls) and `src/app/_layout.tsx` only if route/push mapping needs it.
- `src/lib/payout-view.ts` — labels for `KYC_INCOMPLETE`, `BANK_VERIFICATION_REQUIRED`, `CONSENT_REQUIRED`, `duplicate_identity`.

### 1.3 New/modified Mobile files

- `src/app/ride/active.tsx` — type `driver.identityVerified?: boolean`.
- `src/components/active-ride/ActiveRideParts.tsx` — `CaptainRow` accepts `identityVerified?: boolean`, renders non-intrusive "Verified Captain" pill when `=== true`.
- `src/app/ride/rental-request.tsx` / `src/app/parcel/[id].tsx` — show badge on assigned-captain cards if `identityVerified === true`.

### 1.4 Data model (new collections)

`captain_kyc_records` (one active record per company + captain unless recreated after purge):
- `recordId`, `companyId`, `captainId` (riderId)
- `status`: `'unverified' | 'identity_verified' | 'needs_review' | 'rejected'`
- `identityVerified: boolean`, `identityVerifiedAt?: Date | null`
- `bankVerified: boolean`, `bankVerifiedAt?: Date | null`
- `dlHash?`, `rcHash?`, `bankOrUpiHash?` (peppered SHA-256 hex)
- `dlMasked?`, `rcMasked?`, `bankOrUpiMasked?`
- `nameMatchScore?: number` (0..1 or 0..100 — pick 0..1 documented)
- `provider?`, `providerRefId?` (opaque references only)
- `rejectionReasonCode?`, `reviewReason?`
- `consentGivenAt: Date | null`, `consentVersion: string` (`'kyc-consent-v1'`),
  `consentPurposes: ('identity_vehicle_check' | 'payout_bank_check')[]`,
  `consentWithdrawnAt: Date | null`, `lastVerifiedAt: Date | null`, `expiresAt: Date | null`
- `bankVerifiedForHash?: string` (or compare `bankVerified` + `bankOrUpiHash` on update)
- `version`, `createdAt`, `updatedAt`

Indexes:
- unique `{ companyId, captainId }` (active record)
- duplicate detection: `{ companyId, dlHash, status }`, `{ companyId, rcHash, status }`, `{ companyId, bankOrUpiHash }`
- cleanup scan: `{ status, expiresAt }`

`privacy_deletion_requests`:
- `requestId`, `companyId`, `subjectType` (`captain | customer | user`), `subjectId`
- `status`: `'received' | 'processing' | 'completed' | 'partially_retained'`
- `requestedAt`, `completedAt`, `retainedCategories[]`, `erasedCategories[]`
- `reasonCodes[]` (e.g. `retained_for_legal_or_settlement`, `statutory_financial_retention`, `active_dispute_or_fraud_investigation`, `tax_accounting_retention`)
- `version`, `createdAt`, `updatedAt`

### 1.5 Env/config (backend)

| Key | Default | Meaning |
|---|---|---|
| `KYC_HASH_PEPPER` | required in prod; dev fallback only when `NODE_ENV !== 'production'` | server-side secret for DL/RC/bank/UPI hashes |
| `KYC_UNVERIFIED_TTL_DAYS` | `30` | retention TTL for unverified / needs_review records |
| `KYC_NAME_MATCH_TOLERANCE` | `0.85` | below threshold → `needs_review` |
| `KYC_CONSENT_VERSION` | `kyc-consent-v1` | persisted consent version |
| `CAPTAIN_KYC_PROVIDER` | `mock` in dev/test; fail-closed in prod until configured | selects `IVerificationProvider` |
| `CAPTAIN_KYC_PAYOUT_GATE` | `true` | feature flag for payout/bonus gating (rollout switch) |
| `CAPTAIN_KYC_CLEANUP_BATCH_SIZE` | `500` | batched TTL cleanup size |
| `MILESTONE_MIN_RIDE_FARE_PAISE` | `6000` | anti-fraud qualifying ride fare |
| `MILESTONE_MAX_SAME_PAIR_RIDES_PER_DAY` | `2` | anti-collusion pair cap |
| `MILESTONE_MAX_CANCEL_RATE_BPS` | `1000` (10%) | existing gate kept/configurable |
| `MILESTONE_MIN_ACCEPTANCE_RATE_BPS` | `7000` (70%) | existing gate kept/configurable |
| `REFERRAL_MAX_PAID_PER_MONTH` | `5` | per-referrer IST monthly cap |
| `REFERRAL_MONTHLY_BUDGET_PCT_OF_NET_PROFIT` | `10` | platform referral budget cap |
| `REFERRAL_PROJECTED_MONTHLY_NET_PROFIT_PAISE` | configurable | budget base (or computed from finance config) |
| `REFERRAL_QUALIFY_RIDES` | `3` | qualifying rides to unlock |
| `REFERRAL_QUALIFY_WINDOW_DAYS` | `30` | 30-day window |

### 1.6 Error code catalog

| Code | HTTP | When |
|---|---|---|
| `CONSENT_REQUIRED` | 400 (or 422) | `consentGiven !== true`, missing/withdrawn purpose |
| `VALIDATION_FAILED` / `KYC_FORMAT_INVALID` | 400 | DL/RC/account/IFSC/UPI format invalid |
| `DUPLICATE_IDENTITY` (`duplicate_identity` reasonCode) | 409 | dlHash/rcHash/bankOrUpiHash owned by active verified record on another captain |
| `KYC_INCOMPLETE` | 403/409 | payout/reward claim while `status !== 'identity_verified'` |
| `BANK_VERIFICATION_REQUIRED` | 403/409 | payout/reward claim while `!bankVerified` |
| `KYC_PROVIDER_UNAVAILABLE` | 503 | provider adapter failure (fail-closed, no state corruption) |
| `PRIVACY_PURPOSE_INVALID` | 400 | unknown purpose in withdrawal DTO |
| `PRIVACY_REQUEST_INVALID` | 400 | invalid deletion request |

All response bodies: `{ code, message, ...safeFields }`; no raw identifiers.

---

## 2. Phase / chunk overview

| Phase | Name | Chunks | Depends on |
|---|---|---|---|
| 0 | Foundations & contracts | C0.1–C0.5 | — |
| 1 | Captain KYC model & Stage 0 pure rules | C1.1–C1.7 | 0 |
| 2 | Verification provider & Stage 1 flow | C2.1–C2.8 | 0, 1 |
| 3 | Bank-at-payout (Stage 2) & payout gating | C3.1–C3.7 | 1, 2 |
| 4 | DPDP consent audit, minimization, TTL cleanup | C4.1–C4.6 | 1, 2, 3 |
| 5 | Privacy consent withdrawal & deletion requests | C5.1–C5.7 | 1, 2, 3, 4 |
| 6 | Captain app: staged KYC, masks, badges, privacy UI | C6.1–C6.9 | 2, 3, 4, 5 |
| 7 | Customer mobile: Verified Captain badge | C7.1–C7.4 | 2 |
| 8 | Anti-fraud: rides, milestones, referrals | C8.1–C8.11 | 0, 3, 4 |
| 9 | Integration, compatibility, verification & rollout | C9.1–C9.4 | all |

---

## 3. Detailed chunks

### Phase 0 — Foundations & contracts

#### C0.1 Env/config + consent constants
- Create `src/captain-kyc/captain-kyc.constants.ts`: `KYC_CONSENT_VERSION`, `KYC_STATUSES`, `KYC_CONSENT_PURPOSES`, error codes, defaults, env readers with bounds.
- Update `.env.example` with §1.5 keys. Never commit a real pepper.
- Acceptance: constants exported and covered by `captain-kyc.rules.spec.ts` env parsing tests.

#### C0.2 API/DTO contracts
- Define DTOs for:
  - status response: `{ kycStatus, identityVerified, bankVerified, nameMatchScore, consentGivenAt, canClaimPayouts, dlMasked?, rcMasked?, bankOrUpiMasked?, consentVersion, consentPurposes, consentWithdrawnAt?, lastVerifiedAt?, expiresAt? }`
  - `VerifyVehicleDlDto`: `{ dlNumber, rcNumber, dlHolderName, rcHolderName, consentGiven, consentPurposes? }`
  - `DigiLockerSessionDto`: `{ action: 'start' | 'complete', sessionId?, consentGiven, consentPurposes? }`
  - `VerifyBankDto`: `{ method: 'bank' | 'upi', accountHolderName, accountNumber?, ifscCode?, upiId?, consentGiven, consentPurposes? }`
  - `WithdrawConsentDto`: `{ purposes: PrivacyPurpose[] }`
- Add `src/privacy/dto/privacy-self.dto.ts` for privacy endpoints.
- Acceptance: DTO validation (class-validator) rejects unknown/blank values; unit tests cover required fields.

#### C0.3 Collection/index manifests
- Add `captainkycrecords` + `privacydeletionrequests` to index manifest with indexes from §1.4; align with manifest spec tests (`delivery-index-manifest.spec.ts` / schema-index sync checks).
- Acceptance: manifest/spec tests pass.

#### C0.4 Module skeleton & DI
- `CaptainKycModule` imports Mongoose schema, providers, exports `CaptainKycService` + `CaptainKycCleanupService`.
- Register in `src/app.module.ts`; no circular imports.
- Acceptance: backend compiles; `captain-kyc` test file boots providers with in-memory fakes.

#### C0.5 Audit/no-PII logger utility
- Add safe audit helper usage (existing `AuditLogService`) with allowlisted metadata keys (`captainId`, `status`, `provider`, `providerRefId`, `masked` only). Add redaction helper for error messages.
- Acceptance: unit test asserts raw DL/RC/UPI/bank values never appear in audit payloads or logger strings.

---

### Phase 1 — Captain KYC data model & pure Stage 0 rules

#### C1.1 `captain_kyc_records` Mongoose schema
- File: `src/captain-kyc/schemas/captain-kyc-record.schema.ts` with all §1.4 fields, defaults, enum, indexes. Use `{ collection: 'captain_kyc_records', timestamps: true }`.
- No raw fields exist on schema (`dlNumber`, `rcNumber`, `accountNumber`, `upiId`, `ifscCode`, `rawImages` absent).
- Acceptance: schema build test; JSON serialization never includes forbidden keys.

#### C1.2 Format validators (pure)
- `src/captain-kyc/captain-kyc.rules.ts`:
  - `normalizeDlNumber` → uppercase, strip spaces/hyphens; Indian DL regex (state code + RTO + year + serial; allow common formats 15–16 chars).
  - `normalizeRcNumber` → uppercase, strip spaces/hyphens; Indian RC regex (e.g. `^[A-Z]{2}\d{2}[A-Z]{1,3}\d{4}$` with documented variants).
  - `parseBankOrUpi`: bank requires 6–18 digit account + valid IFSC `^[A-Z]{4}0[A-Z0-9]{6}$`; UPI requires VPA regex `^[A-Za-z0-9._-]{2,80}@[A-Za-z0-9.-]{2,80}$`.
  - `validateConsent(input, purposes)` → requires literal `consentGiven === true` and non-empty valid purposes.
- Acceptance: table-driven tests for valid/invalid samples, including whitespace/case handling.

#### C1.3 Masking + peppered hashing
- `maskDl(dl)`, `maskRc(rc)`, `maskBank(account)`, `maskUpi(upi)`: show only last 4 chars (or existing convention; UPI can show first 2 + `***@domain` only if brief asks "e.g., last 4 characters" — choose consistent last-4 for all; document).
- `hashKycValue(kind, normalized, pepper)` → deterministic SHA-256 with server pepper (e.g., `createHash('sha256').update(\`${kind}:${pepper}:${normalized}\`).digest('hex')`). Reject missing pepper in production.
- Acceptance: same input+pepper → same hash; different pepper → different; raw not returned.

#### C1.4 Name normalization + cross-match score
- `normalizeHolderName` (trim, lowercase, collapse spaces, strip punctuation) + token-based similarity + tolerance (`KYC_NAME_MATCH_TOLERANCE`, default 0.85).
- Return `{ score, matched, decision: 'match' | 'needs_review' }`.
- Acceptance: identical → 1; token reorder → match; different names → below tolerance → `needs_review`.

#### C1.5 TTL helpers
- `resolveUnverifiedTtlDays(env)` (default 30, bounded 1–365), `computeKycExpiresAt(status, now, env)`:
  - unverified / pending / needs_review → `now + ttl days`
  - identity_verified (or bank_verified) → `null` (clear expiresAt).
- Acceptance: unit tests for each status and env override.

#### C1.6 Eligibility & duplicate rules
- `evaluatePayoutEligibility(record, options)` → `{ canClaimPayouts, blockers: string[] }` returning `KYC_INCOMPLETE` if `status !== 'identity_verified'` or consent for identity/payout withdrawn, `BANK_VERIFICATION_REQUIRED` if `!bankVerified`; optional `CONSENT_REQUIRED`.
- `isDuplicateIdentity(ownerCaptainId, existingRecords)` / DB filter helper: active verified record (`status: 'identity_verified'` or `identityVerified: true`) on **another** captain with same `dlHash`/`rcHash`/`bankOrUpiHash`.
- Acceptance: tests for each blocker and for same-captain re-verify not treated as duplicate.

#### C1.7 Phase 1 test suite
- `src/captain-kyc/captain-kyc.rules.spec.ts` covering C1.1–C1.6; run with provider mocks asserting `callCount === 0` for pure paths.

---

### Phase 2 — Verification provider abstraction & Stage 1 (DL/RC/DigiLocker)

#### C2.1 `IVerificationProvider` + sandbox adapter
- File `providers/verification-provider.interface.ts`:
  ```ts
  export interface IVerificationProvider {
    readonly name: string;
    readonly live: boolean;
    verifyDl(input: { dlNumber: string; holderName?: string }): Promise<VerificationResult>;
    verifyRc(input: { rcNumber: string; holderName?: string }): Promise<VerificationResult>;
    startDigiLockerSession(input: { captainId: string; purposes: string[] }): Promise<DigiLockerSessionResult>;
    completeDigiLockerSession(input: { sessionId: string; captainId: string; code?: string }): Promise<VerificationResult>;
    verifyBankOrUpi(input: { method: 'bank' | 'upi'; accountNumber?: string; ifscCode?: string; upiId?: string; accountHolderName: string }): Promise<BankVerificationResult>;
    deleteSubjectData?(input: { captainId: string; providerRefId?: string }): Promise<void>; // processor deletion hook (Phase 5)
  }
  ```
  Export interface returns `{ verified: boolean; providerRefId?: string; holderName?: string; reasonCode?: string; nameMatchScore?: number }` (raw holder name used only in memory for matching; never persisted/logged).
- Token `CAPTAIN_KYC_VERIFICATION_PROVIDER` (pattern from `provider.tokens.ts`).
- `mock-verification.provider.ts`: deterministic sandbox responses keyed by input patterns so tests/dev can produce success/failure/name-mismatch/DigiLocker session; supports deletion hook no-op. Production selection fails closed unless a live provider is configured.

#### C2.2 KYC service core & status endpoint
- `CaptainKycService.loadOrCreateRecord(principal, now)` (always scope by `companyId + captainId` from bearer token; never trust body IDs).
- `getStatus(principal)` returns exact required keys + safe extras in §0.2; computed `canClaimPayouts = evaluatePayoutEligibility(...).canClaimPayouts`.
- `GET /api/v1/captain/kyc/status` in `captain-kyc.controller.ts` with `RiderBearerGuard` + rate limiting (follow existing controller conventions).
- Acceptance: unauthenticated/other-tenant token cannot read another captain; fresh captain returns `unverified`, `identityVerified:false`, `bankVerified:false`, `canClaimPayouts:false`.

#### C2.3 Consent gate + Stage 0 gate orchestration
- Order for every Stage 1/2 mutation:
  1. auth → scope (`companyId`, `riderId`)
  2. consent gate: `consentGiven === true`, `consentPurposes` includes required purpose, and not withdrawn (`consentWithdrawnAt`/purpose removed). Failure → 400 `CONSENT_REQUIRED` with **0 provider calls**, no record mutation beyond safe audit.
  3. format validation (Stage 0) → 400 `KYC_FORMAT_INVALID` with 0 provider calls.
  4. normalize + mask + hash (Stage 0) → duplicate check using `dlHash`/`rcHash` (or `bankOrUpiHash`) against active verified records on other captains → 409 `{ code: 'DUPLICATE_IDENTITY', reasonCode: 'duplicate_identity' }`, 0 provider calls, flag record as rejected/needs_review without raw values.
  5. persist masked/hash draft with `status: 'unverified'`, consent audit fields, `expiresAt = now + TTL`.
  6. only now call `IVerificationProvider`.
- Consent persistence: `consentGivenAt` set only when explicit `true`; `consentVersion = 'kyc-consent-v1'`; `consentPurposes` stored (merge/normalize to allowed literal values); `consentWithdrawnAt` cleared when fresh valid consent is given for a previously withdrawn purpose.
- Acceptance: tests assert provider spy called 0 times for consent/format/duplicate failures and order of checks.

#### C2.4 `POST /captain/kyc/verify-vehicle-dl`
- Body `VerifyVehicleDlDto` (DL, RC, holder names, `consentGiven`, purposes). Requires `identity_vehicle_check` (plus consent true).
- Stage 0 (consent → format → dup) → `verifyDl` + `verifyRc` (parallel/sequential, both may run once each).
- Compute `nameMatchScore` from normalized DL/RC holder names (and provider-returned holder names only if available) → if below tolerance or provider mismatch → `status: 'needs_review'`, `identityVerified: false`, `expiresAt = now + TTL`.
- If both verified and names match → `status: 'identity_verified'`, `identityVerified: true`, `identityVerifiedAt = now`, `lastVerifiedAt = now`, `expiresAt = null`; store hashes/masks/providerRef; **do not** call bank verification.
- Rejection/failure → `status: 'rejected'` or remain `unverified` per reason, `expiresAt` refreshed, no raw stored.
- Response: safe status payload (`kycStatus`, `identityVerified`, `bankVerified`, `nameMatchScore`, masked values, consent fields, `canClaimPayouts`).
- Acceptance: identity verified without bank; duplicate detected before provider; invalid format → 0 calls; response contains masks only.

#### C2.5 `POST /captain/kyc/digilocker/session`
- Supports start (`action: 'start'` or omitted with no `sessionId`) and complete (`action: 'complete'` + `sessionId` + optional `code`).
- Consent gate for `identity_vehicle_check`; provider `startDigiLockerSession` → returns `{ sessionId, redirectUrl, expiresAt, consentGivenAt }`, persists `providerRefId`/session ref on record (no raw docs); `completeDigiLockerSession` → apply same name-match/status rules as C2.4 (consider DL/RC data returned by DigiLocker in memory; store only masked/hash + score).
- Duplicate check before provider call on completion using DigiLocker-derived DL/RC values (in memory → hash → duplicate check).
- Acceptance: start/complete flow works with mock provider; no raw docs persisted; consent required for both start and complete as applicable.

#### C2.6 Provider error/outage handling
- Wrap provider calls; timeouts/errors → 503 `KYC_PROVIDER_UNAVAILABLE` (no false verified, record stays unverified with TTL refreshed only if safe), audit with sanitized reason only. No raw PII in logs.
- Acceptance: provider throws → status unchanged, no raw values in logs/audit.

#### C2.7 Phase 2 tests (`captain-kyc.service.spec.ts`)
1. Invalid DL format → 0 provider calls, `KYC_FORMAT_INVALID`.
2. Invalid RC format → 0 provider calls.
3. Invalid UPI/bank format → 0 provider calls.
4. Duplicate `dlHash` on another verified captain → `duplicate_identity`, 0 provider calls.
5. Duplicate `rcHash` on another verified captain → `duplicate_identity`, 0 provider calls.
6. Missing/false `consentGiven` → `CONSENT_REQUIRED`, 0 provider calls.
7. Stage 1 success → `identity_verified`, `identityVerified:true`, `bankVerified:false`, `expiresAt:null`, provider call counts = 1 DL + 1 RC (no bank method called).
8. Name mismatch → `needs_review`, `nameMatchScore` below tolerance, TTL set.
9. Stored record never contains raw DL/RC/UPI/account/IFSC; masks present.
10. Re-verification by same captain with same hashes is allowed (not duplicate).

---

### Phase 3 — Stage 2 bank/UPI verification gated at payout

#### C3.1 `POST /captain/kyc/verify-bank`
- Consent: `consentGiven === true` and `payout_bank_check` active (not withdrawn) → else `CONSENT_REQUIRED` (0 provider calls).
- Stage 0: validate bank/UPI format → `KYC_FORMAT_INVALID` (0 calls); normalize + mask + hash; duplicate check `bankOrUpiHash` on other verified captains → `DUPLICATE_IDENTITY` (0 calls).
- Cache: if record has `bankVerified === true` and `bankOrUpiHash === newHash` → return cached success with **0 additional provider calls**. If hash changed (new details) → set `bankVerified = false` and call provider.
- Provider `verifyBankOrUpi` once; success → `bankVerified = true`, `bankVerifiedAt = now`, `lastVerifiedAt = now`, store hash/mask/providerRef; failure → `bankVerified = false`, safe error.
- Acceptance: cached repeat doesn't rebill; details change triggers re-verify; consent/format/dup gates block calls.

#### C3.2 `ensureBankVerifiedForPayout(captainId, companyId?)`
- Public method on `CaptainKycService` (signature accepts company-scoped id, e.g. `ensureBankVerifiedForPayout(captainId: string, companyId?: string)`, returns `{ ok: true, cached: boolean, record }` or throws typed error).
- Behavior:
  1. Load record; if missing or `status !== 'identity_verified'` or `!identityVerified` → throw `KYC_INCOMPLETE` (no provider call).
  2. If identity or payout consent withdrawn → throw `CONSENT_REQUIRED` / block payout (no provider call).
  3. Resolve current payout destination from `Rider` (`rider.payoutDetails` / `payoutMethod`, decrypt via existing helpers) → validate + hash.
  4. If invalid/missing → `BANK_VERIFICATION_REQUIRED` (or validation error) — never call provider with invalid data.
  5. If `bankVerified && bankOrUpiHash === currentHash` → return cached (`ok: true, cached: true`, **0 provider calls**).
  6. Else call `verifyBankOrUpi` via C3.1 logic; success caches; failure throws `BANK_VERIFICATION_REQUIRED` (with safe metadata).
- Also expose `assertPayoutEligible(captainId)` alias if cleaner for callers; keep one canonical method named per requirement.
- Acceptance: unit tests for all branches.

#### C3.3 Ride payout integration
- In `RidePayoutRequestService`: before creating/releasing instant payout (`requestInstant`) and before automated scheduled payout release (`runScheduledAndReconcile` or equivalent), call `ensureBankVerifiedForPayout(riderId, companyId)`; on error map to payout blockers/response codes `KYC_INCOMPLETE` / `BANK_VERIFICATION_REQUIRED` / `CONSENT_REQUIRED` (no money moved, no ledger entry, request row marked failed/blocked with safe reason code).
- Ensure payout destination update path (`RideLinkedAccountService` / profile update) invalidates cached hash or is caught by hash comparison on next ensure call.
- Acceptance: first payout triggers verify when identity_verified; second payout reuses cache; incomplete KYC blocked with `KYC_INCOMPLETE`.

#### C3.4 Delivery rider payout integration
- In `RiderPayoutService`: when creating a payout batch item / before provider payout, enforce `ensureBankVerifiedForPayout(riderId, companyId)` per rider; blocked riders stay out of the paid batch with a safe per-item blocked reason (batch still processes eligible riders; no partial raw exposure). Reuse `parseRiderPayoutDestination` + decrypted payout details; do not duplicate encryption logic.
- Acceptance: batch with unverified rider doesn't release funds; verified+bank rider succeeds; tests cover mixed batch.

#### C3.5 Milestone cash bonus & Free-Day gating
- In `MilestoneEngineService.fulfillGrant` (and any admin credit path for milestone cash bonus): before posting ledger incentive (`type: 'incentive'`) call `ensureBankVerifiedForPayout`; on `KYC_INCOMPLETE`/`BANK_VERIFICATION_REQUIRED` do not credit — leave grant in pending/hold status (align with Phase 8 `pending_review`) and record reason code; retry on next event/read/reconciler when gate passes.
- In `FreeDayCreditService`: before issuing/activating a free-day credit (`issueCredit` / `activate`), enforce the same gate so Free-Day release/claim is blocked with `KYC_INCOMPLETE` / `BANK_VERIFICATION_REQUIRED` (activation endpoint returns typed error; UI maps it).
- Acceptance: identity_verified without bank → milestone cash bonus not credited and free-day activation returns `BANK_VERIFICATION_REQUIRED`; after bank verify, retry succeeds and does not double-credit (idempotent grant keys).

#### C3.6 Cache invalidation & hooks
- `RiderProfileService.updateMe` payout destination update: compute hash / lazily invalidate; if changed, clear `bankVerified` (or rely on C3.2 hash compare; explicitly test both). Keep raw encrypted storage untouched.
- `RiderProfileService` / KYC service sync `identityVerified` boolean onto rider for mobile exposure (see Phase 7).

#### C3.7 Phase 3 tests (`captain-kyc.payout-gate.spec.ts` + updated payout/reward specs)
1. Stage 1 `identity_verified` with bank not verified → `GET status` shows `bankVerified:false`, `canClaimPayouts:false`, no bank provider call.
2. Payout/reward claim (`ensureBankVerifiedForPayout`) → provider called once → `BANK_VERIFICATION_REQUIRED` when verification fails, success sets `bankVerified:true`.
3. Subsequent payout claim → provider call count unchanged (cache reused).
4. Bank/UPI details change (new hash) → next claim re-verifies once.
5. `status !== identity_verified` → `KYC_INCOMPLETE`, 0 provider calls.
6. Withdrawn consent → blocked, 0 provider calls until fresh consent + verify.
7. Existing payout/reward unit tests updated with mock gate so unrelated cases stay green.

---

### Phase 4 — DPDP consent audit, data minimization & TTL cleanup

#### C4.1 Consent audit fields enforcement
- Every create/update path sets/keeps: `consentGivenAt`, `consentVersion`, `consentPurposes`, `consentWithdrawnAt`, `lastVerifiedAt`, `expiresAt` per §1.4/C1.5.
- Never default `consentGiven` to true (DTO has no default; explicit literal check).
- Acceptance: tests for all fields after Stage 1, Stage 2, needs_review, withdrawal.

#### C4.2 Data-minimization & response/log safety
- Ensure DTO mapper whitelists fields; no `toJSON` leakage of internal session refs/raw; redact errors. Check existing logger calls in KYC path and any provider adapter.
- Add a spec scanning saved Mongo docs (fake model) and response JSON for forbidden keys: `dlNumber`, `rcNumber`, `accountNumber`, `upiId`, `ifscCode`, `rawBody`, `documentImage`, `photo`, etc.
- Acceptance: data-minimization spec passes; masks + hashes present.

#### C4.3 TTL lifecycle
- Set `expiresAt = now + KYC_UNVERIFIED_TTL_DAYS` whenever status is `unverified`, `pending` (internal), `needs_review`, or rejected/abandoned before verification; refresh on new unverified update.
- Clear `expiresAt = null` once `identity_verified`; keep clearing on verified updates (per brief: clear once identity_verified; verified record retention follows existing policy).
- Acceptance: TTL helper + service update tests.

#### C4.4 `cleanupExpiredUnverifiedKyc`
- `CaptainKycCleanupService.cleanupExpiredUnverifiedKyc({ now?, batchSize?, env? })`:
  - filter: `expiresAt: { $lte: now }`, `status: { $in: ['unverified', 'pending', 'needs_review'] }` (or `$nin` verified + explicit `identityVerified: { $ne: true }, bankVerified: { $ne: true }`).
  - delete in bounded batches (`CAPTAIN_KYC_CLEANUP_BATCH_SIZE`, default 500), loop up to a safe cap or return per-run count; log only `purged N expired unverified captain KYC record(s)` via `Logger` (no IDs or PII).
  - return `{ purged, batches, remaining }`.
- Export for tests and scheduler.
- Acceptance: tests with in-memory model fake: purges expired unverified/needs_review; leaves `identity_verified` (even if `expiresAt` accidentally set), leaves `bank_verified`/future-expiry records; batch limit respected; log contains count only.

#### C4.5 Scheduler integration
- Add `{ name: 'captain-kyc-cleanup', every: 24 * 3600_000, description: 'Purge expired unverified/abandoned captain KYC records' }` to `MAINTENANCE_JOBS`.
- `SchedulerService.runJob`: add case calling `cleanupExpiredUnverifiedKyc()` inside `withNamedLock` (`locked('captain-kyc.cleanup', ...)`) consistent with other jobs; verify BullMQ/queue parity map if required by parity checks (search job registry and add counterpart).
- Acceptance: scheduler unit test invokes cleanup; `MAINTENANCE_JOBS` parity tests pass.

#### C4.6 Phase 4 tests (`captain-kyc-cleanup.spec.ts`, consent tests)
1. Missing or `false` `consentGiven` blocks provider calls with `CONSENT_REQUIRED` for DL/RC, DigiLocker, and bank endpoints.
2. Withdrawn purpose blocks new verification with `CONSENT_REQUIRED`.
3. Stored records contain `dlMasked`/`rcMasked`/`bankOrUpiMasked` + hashes and no raw/unmasked fields.
4. `cleanupExpiredUnverifiedKyc` purges records past `expiresAt` while leaving active `identity_verified` / `bank_verified` records untouched.
5. TTL is set for unverified/needs_review and `null` for identity_verified.

---

### Phase 5 — Privacy: consent withdrawal & deletion requests

#### C5.1 Purpose taxonomy & contracts
- `PrivacyPurpose = 'commute_reminders' | 'offers_and_savings' | 'milestone_alerts' | 'identity_vehicle_check' | 'payout_bank_check'` (shared constant in `src/privacy/privacy-self.rules.ts`).
- DTO validation rejects unknown/empty purposes; de-duplicate.
- Acceptance: unit tests for validation.

#### C5.2 Notification preference purpose flags
- Extend `NotificationPreferences` / schema (`src/push/schemas/notification-preference.schema.ts` + rules) with a minimal purpose state map (e.g., `purposeConsents?: Partial<Record<PrivacyPurpose, { granted: boolean; withdrawnAt?: string }>>`) without breaking existing categories/defaults/client contract.
- `NotificationPreferencesService` add:
  - `withdrawPurposes(companyId, audience, principalId, purposes, options)` → sets purpose granted=false + `withdrawnAt`, maps non-KYC purposes to existing categories (`commute_reminders`→rides, `milestone_alerts`→rewards, `offers_and_savings`→offers/marketing) so delivery stops, persists audit, returns prior/next.
  - `grantPurpose(...)` helper for fresh consent (called when captain re-consents via KYC screen).
- Acceptance: existing notification-preference specs pass; new spec asserts flags/withdrawal timestamps and category effects.

#### C5.3 `POST /api/v1/privacy/consent/withdraw`
- New `PrivacySelfController` (`@Controller('privacy')` under v1 global prefix) with existing auth: supports captain (`RiderBearerGuard`) and authenticated customer/user principal; resolve `subjectType` + `subjectId` + `companyId` from auth only.
- Flow:
  1. validate `purposes`.
  2. `withdrawnAt = now`.
  3. Update notification preference flags via C5.2 (for relevant purposes).
  4. If `identity_vehicle_check` or `payout_bank_check` included: load/create `captain_kyc_records`, remove those purposes from `consentPurposes`, set `consentWithdrawnAt = now` (and per-purpose timestamp if stored), do not delete historical verification fields (forward-looking only; prior processing remains valid); **do not** reset `identityVerified`/`bankVerified` history, but eligibility rules block payouts until fresh consent + verification (re-verify required per brief). Document: fresh consent for withdrawn KYC purpose must re-trigger verification before `canClaimPayouts` becomes true — include `needsReverify` state/flag or clear `expiresAt`? Minimal design: keep `identityVerified` but `evaluatePayoutEligibility` returns blocked while purpose not in `consentPurposes`; new verification requires explicit consent and succeeds.
  5. `OutboxService.enqueue({ id: deterministic, type: 'privacy.consent.withdrawn', companyId, payload: { subjectType, subjectId, purposes, withdrawnAt } })` (no PII).
  6. Return `{ withdrawnPurposes, withdrawnAt, activeRestrictions }` where restrictions include `payout_claims_blocked` / `identity_verification_required` / `payout_verification_required` and notification restriction names.
  7. Audit log write (safe metadata).
- Acceptance: endpoint returns shape; KYC record + notification flags updated immediately; payout claim later fails; outbox event enqueued.

#### C5.4 `privacy_deletion_requests` schema + endpoint contracts
- Schema per §1.4; index manifest entry; DTOs for request/status response.
- `POST /api/v1/privacy/deletion-request`: authenticated captain/customer/user; creates request with `status: 'received'`, `requestedAt: now`, returns safe payload (`requestId, status, requestedAt, erasedCategories, retainedCategories`). Idempotency: if an open request exists for subject, return it (avoid duplicates); optional request reason field ignored/safe.
- `GET /api/v1/privacy/deletion-request/status`: latest request for subject (`status`, timestamps, categories, `reasonCodes`); returns `{ status: 'none' }` shape if never requested.
- Acceptance: both endpoints tested with auth scoping (no cross-subject access).

#### C5.5 Retention-aware erasure execution
- `PrivacySelfService.executeDeletion(requestId)` (called inline after create or via safe async path; keep request status transitions `received → processing → completed | partially_retained`):
  - **Erase/anonymize eligible**:
    - Captain profile non-mandatory fields on `riders` (fullName/email/photo/city etc. — follow schema-required fields: anonymize to safe placeholders where required).
    - Optional engagement preferences / notification purposes.
    - Push tokens/devices for subject via existing `PushDevicesService`/model.
    - Unverified/abandoned KYC records (`captain_kyc_records` where `identityVerified !== true` and `status !== 'identity_verified'`, or expired TTL) — delete.
    - Optional analytics/marketing consent flags.
  - **Retain** (do not wipe) and record reason codes: financial/tax/trip settlement records (`rides`, `ridefinancials`, mobility/rider ledger entries, payouts, invoices), active dispute/fraud audit logs (`rides disputes`, `fraud events/blacklist`, `audit_logs` required for legal claims), verified KYC minimal status/hashes if needed for fraud/payout dispute window (classify explicitly; if kept, reduce to minimum hashes/status and mark `retained_for_legal_or_settlement` with reason `fraud_prevention_and_payout_dispute_window`).
  - **Processor hooks**: call `IVerificationProvider.deleteSubjectData?.(...)` when record has provider data; enqueue outbox event `privacy.deletion.processor_purge` with subject + categories (no PII) so downstream jobs/processors stop processing and purge; cancel/mute push via existing services.
  - Set final status: `completed` if `retainedCategories.length === 0 && reasonCodes.length === 0`, else `partially_retained`; set `completedAt = now`, populate `erasedCategories` and `retainedCategories`; audit log.
- Acceptance: test verifies profile anonymized, push token deleted, unverified KYC deleted, ledger/payout/audit retained, provider hook called, final status `partially_retained` with categories/reasons.

#### C5.6 Phase 5 tests (`privacy-self.service.spec.ts`)
1. `POST /api/v1/privacy/consent/withdraw` updates KYC `consentPurposes`/`consentWithdrawnAt` and notification flags immediately; future payout claim blocked until fresh consent+verification; outbox event emitted; response shape exact.
2. Withdrawing notification-only purposes doesn't block payouts but disables relevant notification categories.
3. `POST /api/v1/privacy/deletion-request` erases/anonymizes eligible data (profile optional fields, push tokens, unverified KYC) while preserving legally/financially required settlement/audit records; final status `partially_retained`; category/reason codes present; no raw PII in response/audit.
4. Idempotent repeat deletion request returns existing active request.
5. Status endpoint returns latest status and is subject-scoped.

---

### Phase 6 — Captain app (staged KYC, consent, masking, badges, privacy controls)

#### C6.1 API layer + pure view helpers
- `src/lib/kyc-api.ts`: typed functions for `getKycStatus`, `verifyVehicleDl`, `startDigiLocker`, `completeDigiLocker`, `verifyBank`, `withdrawConsent`, `requestDeletion`, `getDeletionStatus` using existing `api()` client (`src/api/client.ts`).
- `src/lib/kyc-view.ts`: pure mapping for status labels/tones, mask display fallback (`dlMasked || 'DL not added'`), error code → human message (`CONSENT_REQUIRED`, `KYC_INCOMPLETE`, `BANK_VERIFICATION_REQUIRED`, `DUPLICATE_IDENTITY`, `KYC_FORMAT_INVALID`), badge derivation (`identityBadge`, `bankBadge`, `canClaimPayouts`).
- `src/lib/privacy-view.ts`: purpose labels/descriptions, withdrawal consequence copy, deletion status labels/tones.
- Tests `*.test.mjs` covering mappings/edge cases (never raw values).
- Acceptance: `npm test` passes.

#### C6.2 Rebuilt Step 1 — DL & RC verification (`app/kyc.tsx`)
- Remove camera/selfie requirement from the new staged flow (keep existing documents vault `/documents` untouched for legacy delivery docs; KYC screen is now the staged verification source of truth while retaining onboarding checklist/link if needed).
- Form inputs: DL number, RC number, holder names; client-side format hints; on submit calls `verifyVehicleDl` with `consentGiven` from the checkbox and `consentPurposes: ['identity_vehicle_check']`.
- Explicit plain-language unchecked consent toggle (no pre-checked boxes) itemizing:
  - identity/vehicle check (DL, RC, DigiLocker share) — why (eligibility, safety, fraud/duplicate prevention).
  - separate unchecked `payout_bank_check` consent for bank/UPI (Step 2) — no bundling.
- Consent details link/view (`/settings/privacy` or `/privacy/consent`) before submitting.
- Show validation/provider errors via mapped messages; never log inputs; clear raw values from state after successful submit (keep only masks returned by API).
- Acceptance: no pre-checked consent; submit disabled without consent; masked values shown post-submit.

#### C6.3 DigiLocker consent flow
- Buttons: "Verify with DigiLocker" (requires unchecked consent) → `start` session → open `redirectUrl` via `Linking` (or dev sandbox flow) → on return, `complete` with sessionId; handle pending/cancelled states; show resulting status/name-match review message.
- Acceptance: typed flow works against sandbox; raw DigiLocker data never stored client-side.

#### C6.4 Step 2 — Bank/UPI "verified when setting up payouts / claiming rewards"
- Clearly labelled step: "Bank / UPI account — verified when you set up payouts or claim rewards" with explanatory copy (not required at sign-up for identity verification).
- Inputs: method toggle (Bank / UPI), account holder name, account number + IFSC or UPI ID; explicit unchecked `payout_bank_check` consent, then `verifyBank`.
- Show status: `bankVerified` badge ("Bank verified for payouts" / "Verification happens at payouts & rewards"), masked account/UPI after verification (`bankOrUpiMasked`), cached state message.
- Acceptance: Step 2 can be skipped; identity step can be completed without calling verify-bank.

#### C6.5 Status/consent summary card
- Show `kycStatus`, `identityVerified`, `bankVerified`, `nameMatchScore` (formatted), `consentGivenAt`, `consentVersion`, `consentPurposes`, `consentWithdrawnAt`, `lastVerifiedAt`, `expiresAt` (retention notice for unverified), `canClaimPayouts`.
- Show masked identifiers only (`dlMasked`, `rcMasked`, `bankOrUpiMasked`).
- Keep existing onboarding blocking reasons/stepper route behavior where applicable; map new statuses (`unverified`, `identity_verified`, `needs_review`, `rejected`) cleanly.
- Acceptance: no raw values anywhere in UI state/render; `tsc --noEmit` passes.

#### C6.6 Verification badges & payout/milestone blockers
- `(tabs)/profile.tsx`: replace/extend `KYC: STATUS` pill with identity badge ("Verified Captain" when `identityVerified`) + payout/bank badge ("Bank verified" / "Verify at payout"); update KYC menu sub-text (not "Aadhaar, PAN, selfie" → "DL, RC, DigiLocker & payout account"); add Privacy & Data Controls menu item.
- `(tabs)/earnings.tsx`: bank verification badge in payout header; add labels for `KYC_INCOMPLETE`, `BANK_VERIFICATION_REQUIRED`, `CONSENT_REQUIRED` in `payout-view.ts` + CTA to `/kyc` / `/settings/privacy`.
- `milestones.tsx` and `rewards/free-day.tsx`: show "Payout verification: X" badge and blocked-state explanation/CTA when bonus/free-day claim requires identity/bank verification.
- Acceptance: badges render from `/captain/kyc/status` query; error labels covered by unit tests.

#### C6.7 Privacy & Data Controls (`app/settings/privacy.tsx`)
- Sections:
  1. Plain-language notice: what data is collected (DL, RC, DigiLocker share, bank/UPI payout details), why, processors, grievance contact path, link to consent details.
  2. Consent list with current status (granted/withdrawn timestamp) for all 5 purposes; one-tap withdraw button per purpose; **confirmation modal with consequence warning** before withdrawing `identity_vehicle_check` or `payout_bank_check` ("New bonus/Free-Day payouts will be blocked until you give fresh consent and verify again"). Notification purposes show simpler confirmation.
  3. Request Data Deletion button → confirmation modal → `POST /privacy/deletion-request`; shows current request status card (`received`/`processing`/`completed`/`partially_retained`) + retained categories/reason labels; refresh/status query.
  4. Optional: re-grant consent path (go to `/kyc` to re-verify; `consent/withdraw` does not auto-regrant).
- Acceptance: modal required before destructive/blocking withdrawal; status text matches backend enum; no PII sent in logs.

#### C6.8 Navigation/links & push/deep-link mapping
- Add route links from profile, KYC screen consent link, notification settings (optional); ensure `pushPolicy`/deep-link mapping handles `/kyc`, `/settings/privacy` if referenced by backend notifications. No changes to unrelated screens.

#### C6.9 Phase 6 verification
- `npm run typecheck` (`tsc --noEmit`) in `car-rental-captain`.
- `npm test` (`node --test src/**/*.test.mjs`).
- Acceptance: new helper tests pass; no raw identifier rendering paths.

---

### Phase 7 — Customer mobile: Verified Captain badge

#### C7.1 Backend safe boolean exposure
- Sync `identityVerified` boolean onto `Rider` (e.g., `@Prop({ default: false }) identityVerified: boolean`) updated inside `CaptainKycService` whenever status transitions to/away from `identity_verified`; default false for legacy riders until backfill (C9.1).
- Add `identityVerified?: boolean` to `RideDriverSnapshotDto` (`src/rides/contracts/ride.dto.ts`), and include `identityVerified: rider.identityVerified === true` in `driverFromAssignment` (`src/rides/rides/ride-view.ts`) / live rider hydration so the boolean reflects current KYC status (refresh snapshot or join current rider state at view time; never include hashes, masks, scores, consent, provider refs, bank fields).
- If parcel/rental ride cards also use driver snapshots, add the same boolean there consistently.
- Acceptance: controller/view unit test asserts `driver.identityVerified === true` only for verified KYC captain and response contains no KYC/PII keys.

#### C7.2 Mobile UI
- `src/app/ride/active.tsx`: extend driver type with `identityVerified?: boolean`; pass to `CaptainRow`.
- `src/components/active-ride/ActiveRideParts.tsx`: add optional prop `identityVerified?: boolean`; render a small non-intrusive "Verified Captain" pill (shield/check icon + label) only when `=== true`; accessible label; keep layout clean.
- Apply on assigned-captain card in `ride/rental-request.tsx` and `parcel/[id].tsx` where driver/captain name renders (only when flag true).
- Acceptance: hidden when false/undefined; no layout break; no raw KYC fields referenced.

#### C7.3 Verification
- `npx tsc --noEmit` in `car-rental-mobile`; if mobile has tests, run them; manual payload/allowlist check.

#### C7.4 Tests
- Backend view spec for boolean exposure + no-PII allowlist; mobile typecheck gate.

---

### Phase 8 — Anti-fraud rules for rides, milestones & referrals

#### C8.1 Pure rules module
- Create/extend pure rules (`src/delivery/fraud/ride-milestone-fraud.rules.ts` + `referral-fraud.rules.ts`, or extend `src/delivery/fraud/fraud.rules.ts` / `src/rides/referrals/referral.rules.ts` without breaking existing exports).
- Exports:
  - `isQualifyingCompletedRide(ride, { minFarePaise = 6000 })` → status `'completed'`, fare (resolved from `fareSnapshot.totalChargePaise`/`amountPaidPaise` etc.) `>= 6000`, not test (`isTest !== true`), not reversed/refunded.
  - `evaluateRideIntegrity(ride, config)` → pickup/drop distance >= minimum, trip duration/motion evidence (arrival/pickup/drop timestamp + distance fields present in ride schema), reject instant completion at pickup / GPS spoof patterns; returns `{ ok, violations[] }`.
  - `evaluatePairCap(rides, { maxPerDay = 2 })` / per-week cap → count first N per `(customerId, captainId)` per IST day.
  - `detectCancellationAbuse(signals)` → rapid last-second cancels / repeated phantom unattended pickups threshold flags.
  - `computeReferralBudgetCap({ projectedMonthlyNetProfitPaise, pct = 10 })` + `evaluateReferralBudget(...)`.
  - `evaluateReferralQualification(...)`, `evaluateReferralGraph(...)`, `evaluateDistinctDestinations(...)`.
- Acceptance: pure unit tests for each rule, boundary values.

#### C8.2 Qualifying fare & completion gate
- Update `MilestoneEngineService.computeMetricsForPeriod`: include only completed rides with fare `>= MILESTONE_MIN_RIDE_FARE_PAISE` (default 6000) in `completedRides`, `tripTimestamps` (active/streak days), and volume metrics; keep `valueRides` (`>= 13000`) and parcel threshold (`>= 10000`) intact. Exclude `isTest` rides consistently with cashback rules.
- Update/extend `milestone-engine.rules.spec.ts` and `milestone-engine.service.spec.ts`: sub-₹60 and non-completed rides do not count; exactly ₹60 counts.
- Acceptance: tests pass; existing qualifying tests migrated where fixtures used lower fares.

#### C8.3 GPS & route integrity gate
- Enforce `evaluateRideIntegrity`:
  - In milestone metrics: exclude rides failing integrity (pickup-drop movement/distance below threshold, duration below minimum, pickup=drop coordinates beyond tolerance, missing required arrival/drop evidence).
  - At ride completion / trip service (`src/rides/trip/ride-trip.service.ts` or completion rules): flag suspicious completions as fraud event (`FraudEvent`/existing schema) and disallow immediate settlement/reward qualification; keep normal flow unchanged for valid rides.
- Reuse existing fields: `pickup`, `drop`, `distanceKm`, `trip`/`arrival` evidence, `pickupOtpVerifiedAt`/`dropOtpVerifiedAt`; avoid new PII.
- Acceptance: tests for zero-distance/instant completion excluded + flagged; valid ride counts.

#### C8.4 Anti-collusion pair cap + shared-signal flags
- In `computeMetricsForPeriod`: cap qualifying rides per `(customerId, captainId)` per IST day (default `2`, env-configurable; per week variant configurable) so excess pair rides are excluded from milestone counts/streaks.
- Shared device/IP/payment instrument detection: hash via salted SHA-256 (reuse `hashRideReferralFingerprint`/new helper); if a ride carries device/IP/payment-instrument fingerprints shared across different customer/captain accounts, flag fraud event and exclude from milestone qualification. Only hashes stored; no raw device/IP in logs.
- Acceptance: 3rd same-pair ride same day doesn't count; different customers count; shared fingerprint flags/excludes.

#### C8.5 Acceptance/cancellation gate + cancellation abuse
- Keep/extend existing acceptance ≥ 70% (`7000 bps`), cancel ≤ 10% (`1000 bps`) gates on milestone rules (verify defaults applied to all rules via reward-defaults/config; add env defaults from §1.5).
- Add cancellation-abuse check using ride cancel timestamps/status (`cancelled_by_driver`, cancellation phase/time-to-pickup, repeated phantom/unattended pickup signals) → if flagged, deny milestone qualification/flag `pending_review` and emit fraud event.
- Acceptance: existing 70/10 tests pass; abuse case denied; normal case allowed.

#### C8.6 Payout & Free-Day hold window (`pending_review` / settlement clean)
- Extend grant/credit hold semantics without breaking existing schemas:
  - `REWARD_GRANT_STATUSES` add `'pending_review'` (or use existing `'pending'` plus `holdReason`; prefer explicit `pending_review` per brief) and `FreeDayCredit` status/hold equivalent (`pending_review` or defer issuing until release).
  - In `MilestoneEngineService`: milestone cash grant fulfillment first checks trip settlement cleanly: ride `paymentStatus` paid/settled, no active refund/chargeback/dispute, fraud not flagged; if not clean → keep grant `pending_review` (do not post ledger incentive / issue free-day), with reason code. Release on next reconcile/event when clean and `ensureBankVerifiedForPayout` passes (C3.5).
  - On chargeback/dispute/reversal → revoke/keep held; reuse existing revoke flow.
- Acceptance: dirty settlement → pending_review, no ledger/credit; clean + verified KYC/bank → credited; reversal revokes; no double credit.

#### C8.7 Vehicle-type referral qualification
- Update `rides/referrals/referral.rules.ts` config defaults & rule:
  - `captainQualifyTrips = 3`, `captainQualifyWindowDays = 30`.
  - Qualifying trips: passenger rides `>= 6000 paise` (`>= ₹60`), parcel/delivery jobs `>= 10000 paise` (`>= ₹100`), completed + settled/paid + non-test, within window. Keep customer qualification (first completed paid ride) unless program config says otherwise.
  - Zero upfront payout: reward remains `pending` until all 3 qualifies; no partial credits.
- In `referral.service.ts` evaluation: count qualifying rides from `ridefinancials`/`rides` with fare threshold AND qualifying delivery jobs (`deliveryjobs`/job earnings) when vehicle-type referral covers parcel; enforce distinct trips/destinations rule (C8.8) and graph checks (C8.8) before marking qualified/rewarding.
- Add `qualificationProgress` updating per qualifying trip; expired window → rejected (existing behavior).
- Acceptance: 1–2 trips no payout; 3 distinct qualifying trips unlock once; sub-threshold trips don't count.

#### C8.8 Referral graph + distinct destination rules
- Graph blocks before creating/applying referral (and re-check before reward credit):
  - self-referral (existing).
  - same device fingerprint + same phone hash (existing; add phone/SIM pattern check if payload provides second phone/device signal).
  - same UPI/bank account hash: compare `captain_kyc_records.bankOrUpiHash` between referrer/referee (or linked-account/payout hash) — block with reason `SAME_PAYOUT_ACCOUNT_BLOCKED`.
  - pickup/drop address cluster: if first qualifying rides of referrer and referee share exact pickup/drop hashes or very close geo cluster (distance threshold), block/flag `ADDRESS_CLUSTER_BLOCKED`.
- Distinct drop/route rule: the 3 qualifying trips must have distinct trip/destination fingerprints (normalized drop geo/pincode hash) — repeated back-and-forth same pin doesn't progress qualification; flag if repeated.
- Acceptance: tests for each block reason; distinct destinations required.

#### C8.9 Referral hard caps + platform budget
- Per-referrer IST month cap: change default `REFERRAL_MAX_PER_MONTH` to `5` (bounded; existing tests updated), counting non-rejected referrals in IST month (existing logic).
- Platform monthly referral budget cap: compute `monthlyReferralBudgetCapPaise = round(projectedMonthlyNetProfitPaise * pct/100)` (default `10%`; source from program/finance config/env). Track paid + pending qualified referral reward outflow per company per IST month; when cap reached, stop crediting new referral rewards and mark event/attempt blocked/paused with reason `REFERRAL_BUDGET_CAP_REACHED` until next IST cycle (pending qualified events resume/re-evaluate next cycle; no negative balances).
- Expose config in referral config resolver/env with bounds; existing budget rules (`reward-budget.rules.ts`) can be reference but keep referral cap scoped.
- Acceptance: 6th referral in month blocked; referrer cap independent of platform cap; cap reached pauses payouts, next month resumes.

#### C8.10 Fraud events & audit
- Use existing delivery fraud schema/service (`src/delivery/fraud/fraud-abuse.service.ts`, `fraud-event.schema.ts`) or add `ride_fraud_flags` in existing pattern to record suspicious rides/pairs/referrals with hashed/masked identifiers only; no raw PII.
- Acceptance: unit tests assert fraud events created with reason codes and hashed identifiers.

#### C8.11 Phase 8 tests
- `ride-milestone-fraud.rules.spec.ts`: fare boundary (5999 excluded, 6000 included), non-completed excluded, GPS zero-distance excluded, pair cap 3rd excluded, cancellation abuse flagged, acceptance/cancel thresholds.
- `milestone-engine` integration tests: pending_review hold/release, reversal, bank/KYC gate interaction.
- `referral-fraud.spec.ts` / extend `referral.rules.spec.ts`: 3 qualifying trips thresholds, distinct destination requirement, graph blocks (device/phone/UPI-bank/address cluster), 5/month cap, 10% budget pause/resume.
- Existing referral/milestone specs updated intentionally where defaults changed (documented in C9.1).

---

### Phase 9 — Integration, compatibility, verification & rollout

#### C9.1 Compatibility & migration
- Legacy captains with `Rider.kycStatus === 'approved'`/`documentsVerified` have no `captain_kyc_records`:
  - Decide and implement documented grandfather policy: either backfill `captain_kyc_records` with `status: 'identity_verified'`, `identityVerified: true`, `consentGivenAt` from existing accepted timestamp (if available) — or feature-flag gate (`CAPTAIN_KYC_PAYOUT_GATE`) off until captains re-verify; at minimum `ensureBankVerifiedForPayout` must not lock out existing approved captains unexpectedly in production rollout.
  - Add a small backfill script or lazy compatibility path in `CaptainKycService` (e.g., if no KYC record and legacy `rider.kycStatus==='approved'`, treat identity as verified for gate while still requiring bank verify on first payout; replay-safe, audited).
- `identityVerified` boolean backfill on riders for mobile badge; default false is safe until populated.
- Update existing unit test fixtures whose assumptions change (milestone fare thresholds, referral defaults 10→5/10→3) — explicitly list changed tests in PR description.
- Acceptance: documented policy + tests for legacy path and new path.

#### C9.2 Cross-module wiring tests
- Nest module compilation tests (or lightweight dependency wiring spec) asserting `CaptainKycModule` exports used by payout/reward modules; no circular dependencies.
- Route wiring/manifest specs if repository checks controller route manifests (check `ride-controllers.wiring.spec.ts`, index manifests).
- Acceptance: new routes present under `/api/v1/captain/kyc/*` and `/api/v1/privacy/*`; guards applied.

#### C9.3 Final verification gates
- `car-rental-backend`: `npx tsc --noEmit`; targeted Jest suites:
  - `npx jest src/captain-kyc src/privacy src/delivery/rewards src/delivery/finance src/rides/referrals src/rides/finance src/rides/rides --runInBand`
  - plus full `npm test` if runtime allows.
- `car-rental-captain`: `npm run typecheck` (`tsc --noEmit`) + `npm test`.
- `car-rental-mobile`: `npx tsc --noEmit`.
- Scope check: `git status` confirms only `car-rental-backend`, `car-rental-captain`, `car-rental-mobile`, and this plan doc changed (no `car-rental-frontend`).
- Acceptance: all commands green; no raw sensitive values in snapshots/logs.

#### C9.4 Observability, runbook & rollout
- Log cleanup counts (no PII), provider failures, duplicate identity rejections (safe counters); add audit entries.
- Document ops runbook (scheduler job, env keys incl. `KYC_HASH_PEPPER` secret management, provider mode, rollback of payout gate flag).
- Rollout: deploy backend behind `CAPTAIN_KYC_PAYOUT_GATE=false` → enable provider mock in staging → verify captain app flow → enable gate for pilot tenants → full rollout.
- Acceptance: runbook note in docs/PR; config flags verified.

---

## 4. Requirement traceability matrix (100% coverage)

### Workstream A — Staged Captain KYC & Bank-at-Payout Gating

| Requirement | Chunks |
|---|---|
| Stage 0 format validation (DL/RC/bank/UPI) before external calls | C1.2, C2.3, C2.4, C3.1, C2.7, C4.6 |
| Deterministic SHA-256 peppered hashes `dlHash`/`rcHash`/`bankOrUpiHash` | C1.3, C0.1 |
| Duplicate active verified hash on another captain → `duplicate_identity`, 0 paid calls | C1.6, C2.3, C2.4, C2.5, C3.1, C2.7 |
| `IVerificationProvider` with `verifyDl`, `verifyRc`, `startDigiLockerSession`, `completeDigiLockerSession`, `verifyBankOrUpi` + mock/sandbox + 0 calls invalid/dup | C2.1, C2.3–C2.6 |
| Consent timestamp + purpose, status enum, `identityVerifiedAt`, `bankVerifiedAt`, `nameMatchScore`, masked/hashed only | C1.1, C1.3, C1.4, C2.4, C2.5, C4.1, C4.2 |
| Cross-match normalized holder names; mismatch tolerance → `needs_review` | C1.4, C2.4, C2.5, C2.7 |
| Allow `identity_verified` without Stage 2 bank verification | C2.4, C2.7, C3.7 |
| `ensureBankVerifiedForPayout` only at payout/settlement or cash milestone/Free-Day claim | C3.2–C3.5 |
| Cache `bankVerified=true` per `bankOrUpiHash`; no re-bill unless details change | C3.1, C3.2, C3.6, C3.7 |
| Block cash bonus/Free-Day if `status !== 'identity_verified'` or `!bankVerified` with `KYC_INCOMPLETE` / `BANK_VERIFICATION_REQUIRED` | C3.5, C3.7, C8.6 |
| Endpoint `GET /api/v1/captain/kyc/status` exact response keys | C0.2, C2.2, C2.7 |
| Endpoint `POST /api/v1/captain/kyc/verify-vehicle-dl` | C2.4 |
| Endpoint `POST /api/v1/captain/kyc/digilocker/session` | C2.5 |
| Endpoint `POST /api/v1/captain/kyc/verify-bank` | C3.1 |
| Captain staged KYC screen, unchecked plain-language consent, Step 1 no camera, Step 2 bank-at-payout, badges on profile/payout/milestone screens | C6.1–C6.9 |
| Customer mobile Verified Captain badge only when `identityVerified === true`, no PII | C7.1–C7.4 |
| Unit tests: invalid formats 0 calls; duplicate dlHash/rcHash before calls; Stage 1 w/o Stage 2; payout enforces Stage 2 + caches | C2.7, C3.7, C4.6, C9.3 |

### Workstream B — Consent Timestamps, Masking/Hashing & TTL Cleanup

| Requirement | Chunks |
|---|---|
| Require explicit `consentGiven: true` before Stage 1/2; never default true | C1.2, C2.3, C3.1, C4.1, C4.6 |
| Persist `consentGivenAt`, `consentVersion` (`kyc-consent-v1`), `consentPurposes`, `consentWithdrawnAt`, `lastVerifiedAt`, `expiresAt` | C0.1, C1.1, C2.3, C2.4, C4.1 |
| Reject 400/422 `CONSENT_REQUIRED` if consent false or withdrawn | C2.3, C3.1, C4.6, C5.3 |
| Never store raw IDs/account/photos; only hashes, masks, metadata; strip raw from responses/logs | C1.1, C1.3, C2.6, C4.2, C4.6 |
| `KYC_UNVERIFIED_TTL_DAYS` default 30; set `expiresAt` for unverified/abandoned; clear on `identity_verified` | C0.1, C1.5, C4.3 |
| `cleanupExpiredUnverifiedKyc` deletes in batches, logs purged count without PII | C4.4, C4.5, C4.6 |
| Captain app unchecked itemized consent + privacy link; display masks/status/consent | C6.1–C6.5, C6.9 |
| Unit tests: consent blocks provider calls; stored masks/hashes only; cleanup purges expired/touches active unaffected | C4.6, C9.3 |

### Workstream C — Consent Withdrawal & Data-Deletion Request

| Requirement | Chunks |
|---|---|
| `POST /api/v1/privacy/consent/withdraw` with 5 purposes | C0.2, C5.1, C5.3 |
| Record `consentWithdrawnAt`, update notification & KYC flags immediately (forward-looking) | C5.2, C5.3 |
| Withdrawing `payout_bank_check`/`identity_vehicle_check` blocks bonus/Free-Day until fresh consent+verification | C5.3, C3.2, C3.5, C3.7, C5.6 |
| Emit outbox event to stop downstream processing | C5.3, C5.6 |
| Return `{ withdrawnPurposes, withdrawnAt, activeRestrictions }` | C0.2, C5.3 |
| `POST /api/v1/privacy/deletion-request` + optional GET status | C5.4 |
| `privacy_deletion_requests` fields (`requestId`, `subjectType`, `subjectId`, `status`, `requestedAt`, `completedAt`, `retainedCategories`, `erasedCategories`) | C0.3, C5.4 |
| Retention-aware erasure: profile/prefs/push tokens/unverified KYC erased; financial/tax/trip/dispute/fraud retained with `retained_for_legal_or_settlement` reason + processor hooks | C5.5, C5.6 |
| Captain Privacy & Data Controls settings with warnings + deletion modal/status | C6.7, C6.8 |
| Unit tests: withdrawal stops flags/blocks payout; deletion partial retention | C5.6, C9.3 |

### Workstream D — Anti-Fraud (rides, milestones, referrals)

| Requirement | Chunks |
|---|---|
| Qualifying fare & completion gate: completed + `farePaise >= 6000` only | C8.1, C8.2, C8.11 |
| GPS & route integrity: real pickup→drop movement, no instant completion/spoof | C8.1, C8.3, C8.11 |
| Anti-collusion pair cap per day/week + shared device/IP/payment flags | C8.1, C8.4, C8.11 |
| Acceptance ≥ 0.70 / cancel ≤ 0.10 + cancellation abuse check | C8.1, C8.5, C8.11 |
| Payout/Free-Day hold `pending_review` until settlement clean + verified KYC/bank | C8.6, C3.5, C8.11 |
| Referral zero upfront + 3 qualifying rides (`>=₹60` passenger, `>=₹100` parcel) in 30 days | C8.1, C8.7, C8.11 |
| Same-device/account graph block (device, phone/SIM, UPI/bank, address cluster) | C8.1, C8.8, C8.11 |
| Minimum trip distance + distinct drop/route rule | C8.1, C8.7, C8.8, C8.11 |
| Caps: max 5 paid referrals/referrer/IST month + monthly budget cap (default 10% projected net profit), pause until next cycle | C8.1, C8.9, C8.11 |

---

## 5. Test & verification checklist

### New/updated backend test files
- `src/captain-kyc/captain-kyc.rules.spec.ts` — format/mask/hash/name/TTL/eligibility.
- `src/captain-kyc/captain-kyc.service.spec.ts` — consent gate, Stage 0 duplicate, Stage 1 DL/RC, DigiLocker, name mismatch, provider outage, no raw storage.
- `src/captain-kyc/captain-kyc.payout-gate.spec.ts` — `ensureBankVerifiedForPayout`, `KYC_INCOMPLETE`/`BANK_VERIFICATION_REQUIRED`, caching, detail-change invalidation, withdrawal blocking.
- `src/captain-kyc/captain-kyc-cleanup.spec.ts` — TTL lifecycle, batched purge, verified untouched, PII-free log.
- `src/privacy/privacy-self.rules.spec.ts` / `privacy-self.service.spec.ts` — withdrawal + deletion + retention classifications + outbox + processor hook.
- `src/delivery/fraud/ride-milestone-fraud.rules.spec.ts` — fare/GPS/pair/cancel-abuse.
- `src/rides/referrals/referral-fraud.spec.ts` (or extend `referral.rules.spec.ts`/`referral.service.spec.ts`) — qualification thresholds, distinct destinations, graph blocks, 5/month cap, budget pause/resume.
- Updates to existing specs: `milestone-engine.rules.spec.ts`, `milestone-engine.service.spec.ts`, `free-day-credit.service.spec.ts`, `ride-payout-request.service.spec.ts`, `rider-payout.service.spec.ts`, `notification-preferences.service.spec.ts`, `ride-view`/controller specs, manifest specs.

### Captain app tests
- `src/lib/kyc-view.test.mjs`, `src/lib/privacy-view.test.mjs`, updated `payout-view.test.mjs` if labels added.

### Commands
```powershell
# Backend
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend
npx tsc --noEmit
npx jest src/captain-kyc src/privacy src/delivery/rewards src/delivery/finance src/rides/referrals src/rides/finance src/rides/rides --runInBand

# Captain
cd ../car-rental-captain
npm run typecheck
npm test

# Mobile
cd ../car-rental-mobile
npx tsc --noEmit
```

---

## 6. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Existing captains locked out by new gate | C9.1 legacy compatibility/backfill + rollout flag `CAPTAIN_KYC_PAYOUT_GATE`. |
| Existing milestone/referral unit tests fail due new thresholds/defaults | Update fixtures intentionally in C8.2/C8.7/C8.9; document changed expectations. |
| Provider outage blocks payouts | Fail-closed with typed 503 for manual verification; cached verified hashes unaffected; no partial write. |
| Pepper rotation breaks duplicate detection | Document rotation runbook (dual-hash migration window) — C9.4. |
| Raw PII leaks via logs/audit/responses | Central allowlist + redaction helper + C4.2 scan tests. |
| Payout/reward tests instantiate services without new deps | Optional-safe injection where needed; module wiring tests in C9.2 ensure prod has gate. |
| Deletion request wipes legal records | Pure classification rules + `partially_retained` tests; retain ledger/settlement/dispute/audit categories. |
| Consent withdrawal breaks active trips/settlement | Withdrawal blocks new payouts/claims and future processing only; settled statements remain; KYC history kept. |
| Shared fingerprints stored as raw data | Hash with existing salted helper, store hash only, never log raw. |

---

## 7. Execution checklist (single-line tracker)

- [x] C0.1 Config & constants
- [x] C0.2 DTO contracts
- [x] C0.3 Index manifests
- [x] C0.4 Module wiring
- [x] C0.5 Audit/redaction helper
- [x] C1.1 KYC schema
- [x] C1.2 Format validators
- [x] C1.3 Mask/hash
- [x] C1.4 Name matching
- [x] C1.5 TTL helpers
- [x] C1.6 Eligibility/duplicate rules
- [x] C1.7 Phase 1 tests
- [x] C2.1 IVerificationProvider + mock
- [x] C2.2 Status endpoint/service
- [x] C2.3 Consent + Stage 0 orchestration
- [x] C2.4 verify-vehicle-dl
- [x] C2.5 DigiLocker session
- [x] C2.6 Provider outage handling
- [x] C2.7 Phase 2 tests
- [x] C3.1 verify-bank + cache
- [x] C3.2 ensureBankVerifiedForPayout
- [x] C3.3 Ride payout integration
- [x] C3.4 Delivery rider payout integration
- [x] C3.5 Milestone/Free-Day gating
- [x] C3.6 Cache invalidation hooks
- [x] C3.7 Phase 3 tests
- [x] C4.1 Consent audit enforcement
- [x] C4.2 Minimization/log safety
- [x] C4.3 TTL lifecycle
- [x] C4.4 cleanupExpiredUnverifiedKyc
- [x] C4.5 Scheduler job
- [x] C4.6 Phase 4 tests
- [x] C5.1 Purpose taxonomy
- [x] C5.2 Notification purpose flags
- [x] C5.3 consent/withdraw endpoint
- [x] C5.4 deletion-request schema/endpoints
- [x] C5.5 Retention-aware erasure + processor hooks
- [x] C5.6 Phase 5 tests
- [x] C6.1 Captain API+view helpers
- [x] C6.2 Staged Step 1 DL/RC + consent
- [x] C6.3 DigiLocker UI
- [x] C6.4 Step 2 bank/UPI UI
- [x] C6.5 Status/consent summary
- [x] C6.6 Badges + blockers
- [x] C6.7 Privacy & Data Controls screen
- [x] C6.8 Navigation/deep links
- [x] C6.9 Captain typecheck/tests
- [x] C7.1 Backend identityVerified boolean exposure
- [x] C7.2 Mobile Verified Captain badge
- [x] C7.3 Mobile verification
- [x] C7.4 Badge tests/allowlist
- [x] C8.1 Pure anti-fraud rules
- [x] C8.2 Fare/completion gate
- [x] C8.3 GPS/route integrity
- [x] C8.4 Pair cap + shared signals
- [x] C8.5 Acceptance/cancel abuse
- [x] C8.6 Hold window pending_review
- [x] C8.7 Referral 3-ride qualification
- [x] C8.8 Graph + distinct destinations
- [x] C8.9 Caps + budget pause
- [x] C8.10 Fraud events/audit
- [x] C8.11 Phase 8 tests
- [x] C9.1 Compatibility/backfill
- [x] C9.2 Wiring tests
- [x] C9.3 Full verification gates
- [x] C9.4 Runbook/rollout

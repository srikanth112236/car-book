# Delivery KYC/KYB/RC/Insurance/PUC Provider (Track 8 / Chunk 8.2)

Date: 20 Dec 2026
Status: **Chunk 8.2 code foundations landed; NOT DONE — blocked on provider account/DPA + real verification/sandbox evidence, provider-specific API/webhook mapping, Ops manual-fallback SLA sign-off and legal/DPDP approval.**

Scope: live generic HTTP KYC/KYB provider adapter, signed KYC result webhook, document recheck + manual-review SLA tracking, readiness checklist, and honest fail-closed boundaries. No real KYC verification is claimed.

---

## 1. What landed

### Provider abstraction + generic HTTP live adapter

- `KycProvider` (`src/delivery/providers/provider.interfaces.ts`) adds `verifyWebhook` plus optional `providerReference` on document/selfie results and recheck inputs (opaque provider-side reference; never a raw document number).
- `HttpKycProvider` (`src/delivery/providers/http-kyc.provider.ts`) implements `DELIVERY_KYC_PROVIDER=provider`:
  - required env: `DELIVERY_KYC_API_KEY`, `DELIVERY_KYC_BASE_URL`, `DELIVERY_KYC_WEBHOOK_SECRET`; production requires an HTTPS base URL and non-placeholder secrets; invalid/missing/insecure config fails closed (`PROVIDER_NOT_CONFIGURED`).
  - `verifyDocument`: `POST {base}/verify/document` with Bearer auth, `X-Idempotency-Key` (hash-only), rider/document type/ref/raw number (submission only) or providerReference/fileRef (recheck). Strict response validation (`verified|rejected|manual_review`), optional reason/providerReference; HTTP errors/timeouts/network/invalid responses throw 503 `KYC_PROVIDER_UNAVAILABLE`.
  - `verifySelfie`: `POST {base}/verify/selfie` with rider/selfieReference/challengeNonce/deviceId; validates status and verified flag consistency; no liveness bypass.
  - `verifyWebhook`: HMAC-SHA256 over `${timestamp}.${rawBody}` with `DELIVERY_KYC_WEBHOOK_SECRET`, timestamp tolerance (`DELIVERY_KYC_WEBHOOK_TOLERANCE_SEC` default 300s), timing-safe compare, event id from header/payload or deterministic hash.
- `DevKycProvider` adds signed dev webhook verification (`DELIVERY_DEV_KYC_WEBHOOK_SECRET`, default `dev-delivery-kyc-webhook-secret`), deterministic `providerReference` fixtures and unchanged document/selfie fixture rules. `ManualKycProvider` webhook fails closed (`MANUAL_KYC_REVIEW_ONLY`); `UnavailableKycProvider` fails closed (`PROVIDER_NOT_CONFIGURED`).
- Provider selection/validation (`delivery-provider-config.ts`): `provider` now requires `DELIVERY_KYC_WEBHOOK_SECRET` and resolves ready live (`mode:'live'`, `live:true`, provider `kyc-provider`) when validated; `manual` remains allowed in production as manual review (never auto-approves).

### KYC result webhook (`POST /webhook/delivery/kyc`)

- New `src/delivery/kyc/` module (`DeliveryKycController`, `DeliveryKycService`, `DeliveryKycModule`, `kyc.rules.ts`), registered in `AppModule`; global prefix excludes `/webhook/delivery/kyc` and `main.ts` preserves exact raw body for `/webhook/*`.
- Route was already in the manifest contract; it is now implemented and removed from the documented security-suite gaps (remaining known later-scope routes: public cancel/proof-verify/rate, rider chat GET/POST, call-session).
- Webhook headers: existing required `X-Delivery-Signature` + `X-Delivery-Timestamp` (dev/generic HMAC) or mirror `X-KYC-Signature`; optional `X-KYC-Event-Id`/`X-Delivery-Event-Id`. OpenAPI documents optional `X-KYC-Signature`/`X-KYC-Event-Id`.
- Payload normalization (`normalizeKycWebhookPayload`) accepts flat or nested payloads (`payload`/`data`/`result`/`document`/`metadata`), maps explicit status or event type to `verified|rejected|manual_review`, and ignores unrelated events (`handled:false, reason:'UNSUPPORTED_KYC_EVENT'`).
- Processing:
  - signature fail -> 401 `KYC_WEBHOOK_SIGNATURE_INVALID`; provider unconfigured/manual-only -> 503 `PROVIDER_NOT_CONFIGURED`; malformed JSON/refs/expiry -> 400.
  - tenant scoped lookup by `companyId + riderId + documentId`; unknown/cross-tenant -> `200 {handled:false, reason:'KYC_DOCUMENT_NOT_FOUND'}` without mutation.
  - idempotency: conditional `findOneAndUpdate` excludes already-processed event ids and stores bounded `processedWebhookEvents` (last 20) on the document; duplicate events return `duplicate:true, handled:true` without refresh/audit.
  - verified -> `status:'verified'`, `verifiedAt`, `manualReview:false`, `recheckAt = now + interval`, clears rejection/manual SLA markers; optional `expiresAt` update; rejected -> `status:'rejected'`, `rejectionReason`, clears verification/recheck/SLA; manual_review -> `status:'pending'`, `manualReview:true`, `manualReviewDueAt = now + SLA`, clears prior resolution/recheck markers.
  - rider readiness snapshot refreshed through `RiderProfileService.refreshReadinessSnapshot`; audit `delivery.kyc.webhook_processed` stores statuses/provider/reason/event id only (no raw document number/file refs).

### Document recheck + manual-review SLA

- Env: `DELIVERY_KYC_MANUAL_REVIEW_SLA_HOURS=24` (clamp 1-168), `DELIVERY_KYC_RECHECK_INTERVAL_DAYS=30` (clamp 1-365), `DELIVERY_KYC_RECHECK_WINDOW_DAYS=7` (clamp 1-60), `DELIVERY_KYC_RECHECK_BATCH_SIZE=50` (clamp 1-500), `DELIVERY_KYC_WEBHOOK_TOLERANCE_SEC=300` (clamp 30-3600).
- On document submission (`RiderProfileService.submitDocument`): verified docs record `providerReference` + `recheckAt`; manual-review docs record `manualReviewDueAt = now + SLA`; rejected docs unchanged; raw number still sent only to provider and never stored.
- Scheduled maintenance job `delivery-kyc-maintenance` every 15 minutes (`MAINTENANCE_JOBS`, scheduler + BullMQ worker path via `SchedulerService.runJob`):
  - manual-review SLA sweep: documents `manualReview:true`, `manualReviewDueAt <= now`, not yet marked are atomically marked `manualReviewSlaBreachedAt` once and audited `delivery.kyc.manual_review_sla_breached`.
  - recheck sweep: `status in [verified, approved]` with `recheckAt <= now` or legacy docs without `recheckAt` expiring within the recheck window; calls provider `verifyDocument` with `documentNumber:''` plus `fileReference`/`providerReference` (never raw number). Verified/rejected/manual_review outcomes apply the same document update mapping and `lastRecheckAt`; provider errors store sanitized `lastRecheckError` and leave status/recheckAt unchanged (retry next run, no fake validity). Audit `delivery.kyc.document_rechecked`; run summary `delivery.kyc.maintenance_run` when actions/failures occur.
- Admin rider detail (`GET /admin/riders/{id}` documents) now includes additive operational fields `manualReviewDueAt`, `manualReviewSlaBreached`, `recheckAt`, `lastRecheckAt`, `lastRecheckError`; admin KYC approve/reject clears manual-review SLA markers and sets `recheckAt` on approval.
- Readiness script `scripts/check-delivery-kyc-readiness.js` (`npm run verify:delivery-kyc [-- --json] [-- --require-live]`): checks delivery enabled, live KYC provider ready, `DELIVERY_KYC_PROVIDER_ACCOUNT_REF`, webhook secret, `DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF`, webhook code wiring and effective policy. Production exits 1 until live provider + external refs pass; references are never fabricated.

## 2. Env additions

Added to `.env.example` / `docs/delivery/ENV-CHECKLIST.md`:

| Env var | Meaning |
|---|---|
| `DELIVERY_KYC_PROVIDER=provider` | Selects generic HTTP KYC/KYB adapter; production requires API key + HTTPS base URL + webhook secret (`dev` and `manual` are non-live/manual fallback) |
| `DELIVERY_KYC_WEBHOOK_SECRET` | HMAC secret for signed KYC result webhook (required for live provider) |
| `DELIVERY_KYC_TIMEOUT_MS=15000` | HTTP provider timeout (clamp 1000-60000) |
| `DELIVERY_DEV_KYC_WEBHOOK_SECRET=dev-delivery-kyc-webhook-secret` | Non-production dev webhook fixture secret |
| `DELIVERY_KYC_MANUAL_REVIEW_SLA_HOURS=24` | Manual-review SLA due window (clamp 1-168) |
| `DELIVERY_KYC_RECHECK_INTERVAL_DAYS=30` | Next recheck interval after verified result (clamp 1-365) |
| `DELIVERY_KYC_RECHECK_WINDOW_DAYS=7` | Legacy expiring-doc recheck horizon (clamp 1-60) |
| `DELIVERY_KYC_RECHECK_BATCH_SIZE=50` | Max docs per maintenance sweep (clamp 1-500) |
| `DELIVERY_KYC_WEBHOOK_TOLERANCE_SEC=300` | Webhook timestamp replay window (clamp 30-3600) |
| `DELIVERY_KYC_PROVIDER_ACCOUNT_REF` | Required in production readiness; provider account/DPA evidence reference (never fabricated) |
| `DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF` | Required in production readiness; Ops manual fallback SLA sign-off reference |

## 3. Schema / contract / docs

- Additive fields only on `riderdocuments`: `providerReference`, `manualReviewDueAt`, `manualReviewSlaBreachedAt`, `recheckAt`, `lastRecheckAt`, `lastRecheckError`, `processedWebhookEvents`. Manifest unchanged **39 collections / 114 indexes / 153 ops** (rollback OK).
- OpenAPI unchanged counts **123 routes / 107 paths / 149 schemas** (KYC webhook optional headers documented; `WebhookAckDto` adds optional `documentStatus`/`documentId`/`riderId`); frontend `delivery-api-types.ts` regenerated. No new routes (existing manifest KYC webhook implemented).
- Security suite inventory updated (KYC webhook now enforced as public signed webhook with no staff permission/rider guard; remaining 6 known later-scope gaps).

## 4. Verification evidence

- Targeted Jest: `delivery-kyc.spec.ts` + providers + security **3 suites / 33 tests passed**; with rider-profile/rider-admin/contracts **6 suites / 59 tests passed**.
- Full delivery Jest: `npx jest --runInBand delivery` **55 suites / 562 tests passed** (was 54 / 551).
- Backend `npm run build` / `npx tsc --noEmit` exit 0; ESLint on changed TS files exit 0. Frontend `npx tsc --noEmit` exit 0; Vitest **49 files / 226 tests passed**; delivery Playwright **24/24 tests across 11 specs** passed (3.6m).
- Static quality gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates green** (12/12 static checks; backend ESLint 0 errors / 9549 warnings, frontend ESLint 0 errors / 2482 warnings).
- OpenAPI `npm run openapi:delivery:check`: **123 routes / 107 paths / 149 schemas**, lint 84 required routes OK, frontend types regenerated.
- Migration `delivery-migrations.js plan` / `rollback-check`: **39 collections / 114 indexes / 153 ops**, rollback OK.
- `verify:delivery-kyc` non-production: exit 0 with `ok:true, liveVerificationReady:false` warnings (dev provider, missing provider-account and manual-fallback-SLA refs); production exits **1** with blockers.
- Provider/webhook tests use injected fetch/dev HMAC fixtures only; **no live KYC provider network calls** were made and no real KYC/KYB verification evidence exists.

## 5. External blockers / go-live checklist (Track 8.2 closure)

- [ ] Select KYC/KYB provider(s) for Aadhaar/PAN/DL, RC, insurance, PUC/permit and selfie/liveness; sign provider account/DPA/DPDP terms; record `DELIVERY_KYC_PROVIDER_ACCOUNT_REF`.
- [ ] Provision live API key + HTTPS base URL + webhook secret in deployment secret store; confirm provider endpoints/payload shape (or add provider-specific adapter mapping if provider paths/fields differ from generic `/verify/document`, `/verify/selfie`).
- [ ] Real sandbox/production verification evidence for each document type + selfie/liveness (verified/rejected/manual_review), including providerReference and expiry update, attached under `backups/`.
- [ ] Real signed webhook deliveries to `/webhook/delivery/kyc` (valid/invalid signature, replay/duplicate event, cross-tenant/unknown doc, manual-review escalation) with provider secret rotated.
- [ ] Manual fallback SLA signed by Ops (staffed queue, review response SLA, escalation path); record `DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF`; confirm admin review workflow in production.
- [ ] Scheduled live recheck run evidence (verified/expiring docs, provider failure backoff, no status corruption on outage).
- [ ] Legal/DPDP/retention approval for document references/verification metadata; D8 insurance/liability policy remains Track 8.6.

---

## 8. Manual-entry KYC bypass (non-production) & strict format validation (20 Dec 2026)

- `DELIVERY_KYC_PROVIDER=manual_entry` selects `ManualEntryKycProvider` (`manual-entry-kyc`): a clearly labelled
  **non-production/demo manual-entry bypass** for rider onboarding tests. In production it fails closed with
  `DEV_ADAPTER_DISABLED_IN_PRODUCTION` (not selectable); it is distinct from `DELIVERY_KYC_PROVIDER=manual`
  (production-safe review-only, never auto-approves). Rider UI shows a manual-entry provider label/note, and admin rider
  detail exposes `verificationProvider: 'manual-entry-kyc'`; valid required KYC docs + vehicle auto-activate a
  `pending_kyc` rider only when this provider is selected.
- Strict document/vehicle format validation now runs on both client (`rider-app-view.ts`) and server
  (`riders/rider-document-format.rules.ts`) for all providers: Aadhaar 12 digits (spaces tolerated), PAN
  `[A-Z]{5}[0-9]{4}[A-Z]`, DL 12–16 chars matching `^[A-Z]{2}[0-9]{2}[A-Z0-9]{8,12}$`, RC/vehicle registration standard
  `^[A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{4}$` or BH `^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$`, insurance/PUC/permit 6–30 chars
  alphanumeric/`-`/`/`.
- Evidence: backend `rider-profile.spec.ts` / `manual-entry-kyc.spec.ts` / `delivery-providers.spec.ts`; frontend
  `rider-app-view.test.ts`; real browser E2E `e2e/delivery-realtime-kyc-manual.spec.ts` (invalid client/server refusals,
  vehicle format, 7 valid manual docs, provider label, admin detail `manual-entry-kyc`, auto-activation, go online/offline).
- Still blocked: real provider account/DPA, live KYC/KYB/RC/insurance/PUC verification sandbox/production evidence,
  provider-specific webhook mapping, Ops manual-review SLA sign-off and legal/DPDP approval.

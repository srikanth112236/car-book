# Local Rides Security/Legal Gate, DPDP/PII Review and DPIA (Phase 8.7)

Date: 21 Dec 2026
Status: **LOCAL CONTROLS/RULES/SCAN/TESTS/GATE REPORT AND CONTROLLED EXTERNAL-APPROVAL / SECURITY-OPS EVIDENCE REGISTRY CAPTURE/EXPORT TOOLING COMPLETE; ALL EXTERNAL SECURITY/LEGAL/DATA-PROTECTION/INSURANCE/STATE AND DEPLOYED OPERATIONS EVIDENCE REMAIN OPEN.** Real third-party penetration test, DPDP/DPIA/legal sign-off, consent/terms publication approval, insurance/declared-value policy approval, state AVS/aggregator/permit approval, production secret-manager/rotation integration and production WAF/paging evidence cannot be created by code and are explicitly listed as OPEN below. Controlled external legal/DPDP/insurance/state approval registry workflow: `LEGAL-DPDP-INSURANCE-STATE-APPROVALS.md`; controlled security/operations evidence registry workflow: `SECURITY-OPERATIONS-EVIDENCE.md`.

No rides HTTP route, DTO, schema, collection, index, migration, OpenAPI or frontend change was made. Contract remains **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest remains **24 collections / 98 indexes / 122 migration ops**.

## Scope delivered

- **Pure security/legal gate rules** (`src/rides/security/rides-security-legal-gate.rules.ts`) covering:
  - penetration-test evidence closure, freshness, required scope, open findings and residual-risk acceptance;
  - DPDP/PII data-category review, grievance/breach/erasure process refs and retention schedule;
  - consent/terms/privacy policy version publication, acceptance storage, withdrawal process and versioned acceptance validation;
  - insurance policy evidence plus declared-value threshold/max/coverage checks;
  - state AVS / Motor Vehicle Aggregator Guidelines: state code, permit flags per vehicle class, base-fare cap, commission cap, minimum 80% driver payout share, surge cap and grievance officer ref;
  - DPIA for location storage: allowed purposes, retention <= configured policy, TTL enforcement, sampled persistence, encryption at rest, bounded access roles, erasure/breach process refs, India data-localization confirmation and consent version;
  - secrets management: manager/rotation refs, rotation age, required production secret groups, placeholder/dev fallback rejection and test gateway keys prohibited in production;
  - local rate-limit/abuse verification.
- **PII classification/redaction + DPDP data inventory** (`src/rides/security/rides-pii-redaction.rules.ts`) for phone/email/UPI/PAN/Aadhaar/card/IFSC/bank-account/token patterns, recursive log/audit redaction (including location masking/coarse coordinate rounding), secret-safe scan results and `RIDE_PII_DATA_CATEGORIES`.
- **Secret/placeholder/source-scan rules** (`src/rides/security/rides-security-scan.rules.ts`) for hardcoded-key/private-key/database-URI/JWT/bearer patterns, placeholder/dev fallback detection, unsafe `console` PII logging heuristics and URI credential redaction.
- **Rate-limit/abuse pure rules** (`src/rides/security/rides-abuse.rules.ts`) with env-clamped buckets, sliding-window evaluation, OTP/webhook/tracking/quote/idempotency abuse signals and SHA-256 privacy-safe abuse keys.
- **Class-level HTTP throttling** added to all 21 rides controllers that previously relied only on the global 5,000/min default: `240/min` for customer/rider/pass/penalty/safety controllers and `120/min` for admin controllers; existing public quote/serviceability/tracking/webhook method throttles remain (`60`/`120`/`240`/`60` per minute, webhook `600`).
- **Gate report CLI** (`scripts/rides-security-legal-gate.js`) with env/JSON evidence-ref input, source/controller scan and evidence JSON output under `backups/`.
- **Regression specs** for PII/secret scans, abuse/rate limits, each gate rule, and a rides pen-test-style suite (RBAC/cross-tenant scopes, permission mapping, webhook signature/tamper/staleness/fail-closed, tracking token hash-only/tamper/expiry/wrong secret, controller throttle/flag/bearer guard and source leak scan).
- **Documentation** (this file), roadmap status and API contract status note.

## Gate rule semantics (no fabricated pass)

Every evidence ref is validated by `classifyRideEvidenceRef`:

- `present=false` -> missing evidence -> gate status `open`.
- Invalid length/characters/whitespace or placeholder tokens (`change-me`, `placeholder`, `todo`, `tbd`, `pending`, `open`, `none`, `example`, `sample`, `dummy`, `fake`, `test`, `dev`, `local`, `mock`, `unsigned`, `unapproved` as standalone tokens) -> gate status `fail`.
- Missing evidence produces `blockers`/`missingEvidence`; invalid/unsafe policy produces `blockers`/`policyFailures`.
- Gate result: `fail` if any policy failure, else `open` if any missing evidence, else `pass`.
- Aggregate `readyForLaunch` is true only when all eight gates are `pass`; the CLI exits non-zero with `--fail-on-open` unless that is true. Missing evidence is never filled in, guessed or considered accepted.

### 1. Penetration test (`evaluateRidePenTestGate`)

| Check | Requirement |
| --- | --- |
| Report ref | `RIDES_PEN_TEST_REF` valid non-placeholder ref |
| Freshness | `RIDES_PEN_TEST_COMPLETED_AT` valid, not future, age <= `RIDES_PEN_TEST_MAX_AGE_DAYS` (default 180, clamp 30..730) |
| Scope | must cover `auth`, `payments`, `webhooks`, `tracking`, `realtime`, `admin` (`RIDES_PEN_TEST_SCOPE` CSV) |
| Findings | `RIDES_PEN_TEST_CRITICAL_OPEN` / `HIGH_OPEN` / `MEDIUM_OPEN` / `LOW_OPEN` non-negative integers; critical/high must be 0 |
| Residual risk | medium+low > 0 requires valid `RIDES_PEN_TEST_ACCEPTED_RISK_REF` |
| Retest | optional `RIDES_PEN_TEST_RETEST_COMPLETED_AT` must be valid and not before report |

Default report age from local run is OPEN (no real report attached). A real independent pen test against the live/staging rides deployment remains an external gate.

### 2. DPDP / PII review (`evaluateRideDpdpPiiReviewGate`)

Required valid refs: `RIDES_DPDP_APPROVAL_REF`, `RIDES_PII_REVIEW_REF`, `RIDES_DPDP_BREACH_PROCESS_REF`, `RIDES_DPDP_ERASURE_PROCESS_REF`, `RIDES_DPDP_GRIEVANCE_OFFICER_REF`, `RIDES_DPDP_RETENTION_SCHEDULE_REF`.

`RIDES_DPDP_REVIEWED_CATEGORIES` must explicitly cover every category in `RIDE_PII_DATA_CATEGORIES`:

| Category | Sensitive data / notes |
| --- | --- |
| `identity` | customer/rider/vehicle/ride ids and display mapping |
| `contact` | phone/email/contact (masked in public/general outputs) |
| `location` | pickup/drop, lat/lng, H3 presence, arrival/tracking/safety snapshots; retention config `RIDES_LOCATION_RETENTION_DAYS` |
| `payment` | payment intents, financials, transfers, refunds; card/bank webhook fields redacted |
| `kyc_payout` | bank/UPI/IFSC/account holder/KYC; AES-256-GCM encrypted at rest, masked only in APIs/audits |
| `communication` | chat/call sessions/rating comments; masked call relay, sanitized text, internal sender ids dropped |
| `safety` | SOS events and labelled location snapshots; admin-only queue |
| `device` | device/push identifiers |
| `audit` | hash-chained audit/timeline/events; retention config `RIDES_AUDIT_RETENTION_DAYS` |

This is a code data-inventory/review aid, not legal advice or DPDP sign-off.

### 3. Consent / terms (`evaluateRideConsentTermsGate`, `validateRideConsentAcceptance`)

Required refs: `RIDES_CONSENT_LEGAL_APPROVAL_REF`, `RIDES_TERMS_LEGAL_APPROVAL_REF`, `RIDES_PRIVACY_POLICY_APPROVAL_REF`, `RIDES_CONSENT_ACCEPTANCE_STORAGE_REF`, `RIDES_CONSENT_WITHDRAWAL_PROCESS_REF`.

Published versions must exactly match configured policy versions:

- `RIDES_CONSENT_VERSION` / `RIDES_PUBLISHED_CONSENT_VERSION` (default `rides-consent-v1`)
- `RIDES_TERMS_VERSION` / `RIDES_PUBLISHED_TERMS_VERSION` (default `rides-terms-v1`)
- `RIDES_PRIVACY_POLICY_VERSION` / `RIDES_PUBLISHED_PRIVACY_VERSION` (default `rides-privacy-v1`)

Acceptance validation (`validateRideConsentAcceptance`) requires `companyId`, `customerId`, matching consent/terms/privacy versions, accepted timestamp (not future), essential purposes `ride_booking`, `location_tracking`, `payment_processing`, `safety_communications`, explicit optional purposes (`marketing`, `analytics`, `product_improvement`) as booleans/list entries, rejects unknown accepted purposes and rejects withdrawn records (including withdraw-before-accept). Optional acceptance samples can be supplied in JSON input; invalid samples fail the gate.

### 4. Insurance / declared value (`evaluateRideInsuranceDeclaredValueGate`, `evaluateRideDeclaredValueCoverage`)

Required refs: `RIDES_INSURANCE_POLICY_REF`, `RIDES_INSURANCE_LEGAL_APPROVAL_REF`. Policy must be explicitly active (`RIDES_INSURANCE_ACTIVE=true`) and coverage positive (`RIDES_INSURANCE_COVERAGE_PAISE`, 0 default means OPEN `INSURANCE_COVERAGE_NOT_CONFIGURED`, not a pass).

Declared-value rule:

- threshold default 50,000 paise (`RIDES_DECLARED_VALUE_THRESHOLD_PAISE`), max default 10,000,000 paise (`RIDES_DECLARED_VALUE_MAX_PAISE`, clamp 1,000..100,000,000,000; threshold clamped <= max);
- if trip value (`RIDES_TRIP_VALUE_PAISE`) exceeds threshold, a positive declared value (`RIDES_DECLARED_VALUE_PAISE`) and declaration timestamp (`RIDES_DECLARED_VALUE_DECLARED_AT`) are required;
- declared value must be a safe non-negative integer paise <= max, declared timestamp valid/not future, and coverage must be >= declared value;
- zero/missing declared value for a trip above threshold leaves the gate OPEN (`DECLARED_VALUE_REQUIRED`), invalid/over-coverage fails.

Insurance policy wording, liability limits, exclusions and claim process require external legal/insurer approval.

### 5. State AVS / aggregator guidelines (`evaluateRideStateAvsAggregatorGate`)

Inputs/env: `RIDES_STATE_CODE`, `RIDES_STATE_ZONE_ID`, `RIDES_STATE_VEHICLE_CLASS`, `RIDES_LEGAL_AGGREGATOR_APPROVAL_REF`, `RIDES_STATE_AVS_GUIDELINES_REF`, `RIDES_STATE_GRIEVANCE_OFFICER_REF`, `RIDES_INSURANCE_POLICY_REF`, permit flags (`RIDES_STATE_PERMIT_FLAGS` JSON or `RIDES_STATE_PERMIT_BIKE_TAXI`/`AUTO`/`CAB`), `RIDES_STATE_BASE_FARE_PAISE`, `RIDES_STATE_BASE_FARE_MAX_PAISE`, `RIDES_STATE_COMMISSION_BPS`, `RIDES_STATE_DRIVER_PAYOUT_PCT`, `RIDES_STATE_SURGE_BPS`.

Checks:

- state code format; valid refs;
- vehicle class must be one of `BIKE`, `AUTO`, `CAB_MINI`, `CAB_PRIME`, `CAB_SUV`;
- permit flag must be explicitly `true` for the class (`bikeTaxi`, `auto`, `cab`), matching the existing dispatch `permitFlags` fail-closed check;
- state base-fare cap positive and sample base fare <= cap;
- commission rate <= `RIDES_LEGAL_MAX_COMMISSION_BPS` (default 2,000 bps / 20%, clamp 0..5,000);
- driver payout share >= `RIDES_LEGAL_MIN_DRIVER_PAYOUT_PCT` (default 80%, clamp 50..100);
- optional surge multiplier (>= 1.0x = 10,000 bps) <= `RIDES_LEGAL_MAX_SURGE_BPS` (default 12,000 bps, clamp 0..50,000).

Per-state real AVS/aggregator base fares, permits, bike-taxi/auto legality, insurance and grievance officer details remain OPEN legal sign-offs.

### 6. DPIA for location storage (`evaluateRideDpiaLocationGate`)

Required refs: `RIDES_DPIA_REF`, `RIDES_DPIA_LEGAL_APPROVAL_REF`, erasure process (`RIDES_DPDP_ERASURE_PROCESS_REF`), breach process (`RIDES_DPDP_BREACH_PROCESS_REF`).

Rules:

- purposes `RIDES_LOCATION_PURPOSES` (CSV/JSON) must include `ride_booking`, `live_tracking`, `safety_sos`; only `dispute_evidence` and `pickup_eta` are additionally allowed; anything else (e.g. `marketing`) fails;
- `RIDES_LOCATION_RETENTION_DAYS` positive integer <= configured `RIDES_LOCATION_RETENTION_DAYS` policy (default 30, clamp 1..365; DPIA input can be shorter, never longer);
- `RIDES_LOCATION_TTL_ENFORCED=true`, `RIDES_LOCATION_SAMPLED_PERSISTENCE=true`, `RIDES_LOCATION_ENCRYPTION_AT_REST=true` are required (missing -> OPEN, false -> FAIL);
- `RIDES_LOCATION_ACCESS_ROLES` CSV must be non-empty and only from `admin`, `ops`, `support`, `safety`, `dispute_officer`, `auditor`;
- `RIDES_DATA_LOCALIZATION_REGION` must be `IN`/`india`;
- `RIDES_CONSENT_VERSION` must match the configured consent version.

The DPIA approval itself, data-localization/retention legal review, erasure/breach procedures, DPO/grievance contact and actual production retention-job evidence remain OPEN external gates.

### 7. Secrets management (`evaluateRideSecretsManagementGate`)

Required refs: `RIDES_SECRET_MANAGER_REF`, `RIDES_SECRET_ROTATION_POLICY_REF`, `RIDES_SECRET_ROTATED_AT`; rotation age <= `RIDES_SECRET_ROTATION_MAX_AGE_DAYS` (default 90, clamp 30..365) and timestamp not future.

Required secret groups (env names only; values never returned):

| Group | Env keys | When required |
| --- | --- | --- |
| `jwt_access` | `JWT_ACCESS_SECRET` | always |
| `field_encryption` | `FIELD_ENCRYPTION_KEY` | always |
| `quote_signing` | `RIDE_QUOTE_SECRET` or `RIDES_QUOTE_SECRET` | always |
| `tracking_signing` | `RIDE_TRACKING_SECRET` or `RIDE_QUOTE_SECRET` | always |
| `otp_signing` | `RIDE_OTP_SECRET` or `RIDE_QUOTE_SECRET` | always |
| `webhook_verification` | `RIDES_WEBHOOK_SECRET` or `RAZORPAY_WEBHOOK_SECRET` | always |
| `gateway_keys` | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | settlement mode `prepaid_direct` / `route_split*` |
| `payout_api` | `RIDES_PAYOUT_API_KEY` | `RIDES_PAYOUT_PROVIDER=http` |
| `upi_qr_api` | `RIDES_UPI_QR_API_KEY` | `RIDES_UPI_QR_PROVIDER=http` |

Notes:

- Missing/placeholder values are OPEN in non-production and FAIL in production; known dev fallback markers (`change-me`, `dev-rides-*`, `rides-dev-*`, `wheelhouse-dev-*`, `dev-field-encryption-key`, etc.) are never accepted as launch secrets.
- `rzp_test_*` gateway keys in production fail (`TEST_GATEWAY_KEY_IN_PRODUCTION`); dev adapters never report money paid/moved.
- Leaked repo findings and unsafe `console` PII logs fail the gate.
- `scripts/rides-security-legal-gate.js` scans `src/rides` non-spec `.ts` files; local smoke found **0** secret findings and **0** unsafe-log findings across **187** files.
- Production secret-manager integration, credential issuance, rotation automation and access audit evidence remain OPEN; the local `.env` dev fallback is intentionally reported OPEN for launch.

### 8. Rate limiting / abuse (`resolveRidesAbusePolicy`, `evaluateRideRateLimit`, `evaluateRideAbuseSignals`, `evaluateRideRateLimitControlGate`)

- Every rides controller now carries `@Throttle` metadata (`src/rides/**/*.controller.ts`, **21/21** locally).
- Buckets (all env-overridable, 1..100,000 per minute): `RIDES_RATE_LIMIT_SERVICEABILITY_PER_MIN` 60, `QUOTE` 120, `TRACKING` 240, `TRACKING_EVENTS` 240, `TRACKING_STREAM` 60, `WEBHOOK` 600, `BOOKING` 30, `PAYMENT_ORDER` 30, `OTP_VERIFY` 20, `CHAT` 60, `CALL_SESSION` 20, `SOS` 20, `FINANCE` 120, `CUSTOMER_RIDER` 240, `ADMIN` 120; window `RIDES_RATE_LIMIT_WINDOW_SEC` default 60 (10..3600).
- Abuse signals (window `RIDES_ABUSE_WINDOW_SEC` default 300, 30..86,400): OTP failures >= `RIDES_ABUSE_OTP_MAX_FAILURES` (5) over `RIDES_ABUSE_OTP_COOLDOWN_SEC` (900) -> cooldown; invalid webhook signatures >= 20 -> block; invalid tracking tokens >= 30 -> block; quote spam >= 60 -> throttle warning; idempotency conflicts >= 10 -> throttle warning.
- Abuse keys are `rides:abuse:<scope>:<sha256 prefix>` so phone/token/actor identifiers never appear raw.
- Pen-test/abuse tests also verify raw-body webhook signature tampering/staleness/fail-closed, tracking-token tamper/expiry/wrong-secret and PII redaction.
- Real WAF/CDN/edge rate limiting, production traffic thresholds, installed `@nestjs/throttler` storage backend (shared Redis) and human security monitoring remain external operations gates.

## CLI usage and local evidence

```powershell
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend

# human summary + evidence JSON
node scripts/rides-security-legal-gate.js

# machine-readable report
node scripts/rides-security-legal-gate.js --json

# CI gate: exit 1 until every external + local gate passes
node scripts/rides-security-legal-gate.js --fail-on-open

# supply structured evidence samples (acceptance samples, gate details, etc.)
node scripts/rides-security-legal-gate.js --input=backups/rides-gate-input.json

# controlled external legal/DPDP/insurance/state approval registry workflow
node scripts/rides-legal-approvals.js packet --company=<tenant> --zone-id=<zone> --state-code=TG --json
node scripts/rides-legal-approvals.js record --registry=backups/rides-legal-approvals.json \
  --entry-file=<domain-entry.json> --confirm=external-approval-evidence-attached --json
node scripts/rides-legal-approvals.js validate --registry=backups/rides-legal-approvals.json --json
node scripts/rides-legal-approvals.js export-input --registry=backups/rides-legal-approvals.json \
  --out=backups/rides-legal-gate-input.json --json
node scripts/rides-security-legal-gate.js --input=backups/rides-legal-gate-input.json --json
```

See `LEGAL-DPDP-INSURANCE-STATE-APPROVALS.md` for the legal/DPDP/insurance/state registry workflow. Controlled security/operations evidence (pen-test, secrets, production WAF/monitoring, on-call/paging, deployed E2E/soak/backup+PITR/rollback/fault injection):

```powershell
node scripts/rides-security-ops-evidence.js packet --company=<tenant> --zone-id=<zone> --environment=staging --json
node scripts/rides-security-ops-evidence.js record --registry=backups/rides-security-ops-evidence.json \
  --entry-file=<domain-entry.json> --confirm=security-ops-evidence-attached --json
node scripts/rides-security-ops-evidence.js validate --registry=backups/rides-security-ops-evidence.json --json
node scripts/rides-security-ops-evidence.js export-input --registry=backups/rides-security-ops-evidence.json \
  --out=backups/rides-security-ops-gate-input.json --json
node scripts/rides-security-legal-gate.js --input=backups/rides-security-ops-gate-input.json --json
```

See `SECURITY-OPERATIONS-EVIDENCE.md` for entry schema, attestor/freshness/policy checks and smoke evidence. Both registries capture/validate human-supplied external evidence refs only; they never create or authenticate approvals/tests/credentials/drills. Other external gates (actual secret env/scans, legal/DPDP/insurance/state, deployed operations) remain OPEN until separately evidenced.

Options/env: `--input=<json path>` (merged over env-built input), `--evidence-dir=<dir>` (default `backups`), `--json`, `--fail-on-open`. Evidence: `backups/rides-security-legal-gate-<timestamp>.json`. Exit codes: 0 report written (or all pass), 1 not ready with `--fail-on-open`, 2 error.

### Local smoke evidence (21 Dec 2026)

Command: `node scripts/rides-security-legal-gate.js` from `car-rental-backend` with local `.env` loaded. Evidence: `backups/rides-security-legal-gate-2026-12-21T13-25-12-544Z.json`.

- Overall `OPEN`; `readyForLaunch=false`; `localControlsPassed=true`; counts **1 pass / 7 open / 0 fail**.
- `rate_limit_abuse` PASS (21/21 controllers throttled, source abuse smoke true); all seven external gates OPEN with missing evidence refs; secrets gate OPEN on local dev fallback/unset production secrets.
- Local source scan: **187** non-spec `.ts` files, **21** controllers, **0** unthrottled, **0** secret findings, **0** unsafe-log findings.
- No external approval was fabricated; the local report explicitly lists `openExternalGates`.

## OPEN external gates (not claimed)

| Gate | Owner | Required real evidence | Status |
| --- | --- | --- | --- |
| Independent rides penetration test + remediation/retest | Security / Vendor | Signed report ref, scope covering auth/payments/webhooks/tracking/realtime/admin, findings closure | OPEN |
| DPDP/PII legal review, DPO grievance, breach/erasure process | Legal / DPO / Security | Approval refs + data-category review + retention schedule | OPEN |
| Consent/terms/privacy publication & acceptance/withdrawal UX/evidence | Legal / Product | Versioned legal refs, published versions, acceptance samples/storage, withdrawal process | OPEN |
| Insurance/liability policy & declared-value terms | Legal / Finance / Insurer | Policy + legal approval refs, coverage amount, declared-value wording | OPEN |
| State AVS/Motor Vehicle Aggregator Guidelines & permits | State Legal / Ops | State approval/guidelines refs, permits per class/zone, base-fare/commission/payout/surge and grievance officer evidence | OPEN |
| DPIA for location storage, localization, retention/erasure | Legal / DPO / Security | Signed DPIA/legal refs, retention/erasure/breach/localization approvals and production job evidence | OPEN |
| Secret manager, rotation, live credentials & access audit | Security / DevOps | Secret-manager/rotation refs, production secrets in secret manager, rotation evidence | OPEN |
| Production WAF/edge rate limits, shared throttler storage and abuse monitoring | Security / Platform / Ops | Deployed WAF/rate-limit config, monitoring evidence | OPEN |
| External finance/CA/GST/TDS/escrow/refund/Route approvals (from prior phases) | Finance / CA / Legal | Existing approval refs in `PAYMENTS-AND-ROUTE-COMPLIANCE.md` | OPEN |

## Files

- `src/rides/security/rides-security-legal-gate.rules.ts` - gate rules/policy/env input aggregation.
- `src/rides/security/rides-security-legal-gate.rules.spec.ts` - gate/policy/consent/insurance/AVS/DPIA/secrets/rate-limit tests.
- `src/rides/security/rides-legal-approval-registry.rules.ts` + `.rules.spec.ts` - controlled external legal/DPDP/insurance/state approval registry validation/cross-domain/gate-input rules and tests.
- `scripts/rides-legal-approvals.js` - controlled packet/record/validate/export-input CLI (`LEGAL-DPDP-INSURANCE-STATE-APPROVALS.md`).
- `src/rides/security/rides-security-ops-evidence.rules.ts` + `.rules.spec.ts` - controlled security/operations evidence registry validation/policy/hardening checks and tests.
- `scripts/rides-security-ops-evidence.js` - controlled security/ops packet/record/validate/export-input CLI (`SECURITY-OPERATIONS-EVIDENCE.md`).
- `src/rides/security/rides-pii-redaction.rules.ts` - PII classification/redaction + DPDP data inventory.
- `src/rides/security/rides-pii-redaction.rules.spec.ts` - PII scan/redaction/coordinate tests.
- `src/rides/security/rides-security-scan.rules.ts` - secret/placeholder/log-scan helpers.
- `src/rides/security/rides-security-scan.rules.spec.ts` - placeholder/secret/unsafe-log/URI tests.
- `src/rides/security/rides-abuse.rules.ts` - rate-limit/abuse policy/evaluators/safe keys.
- `src/rides/security/rides-abuse.rules.spec.ts` - bucket/window/abuse/key tests.
- `src/rides/security/rides-security-pentest.spec.ts` - RBAC/route/permission/webhook/tracking/controller/source regression suite.
- `src/rides/**/*.controller.ts` - class-level `@Throttle` additions on 17 previously unthrottled controllers.
- `scripts/rides-security-legal-gate.js` - gate CLI/report/source scan.
- `docs/rides/SECURITY-LEGAL-GATE-AND-DPIA.md` - this document.

## Verification (21 Dec 2026)

- Targeted security specs: **8 suites / 42 tests passed** (5 new specs, 3 existing security specs; new security/pentest tests = 30).
- Full backend rides Jest: **118 suites / 681 tests passed**.
- `npx tsc --noEmit`: clean; ESLint on new/changed security + controller files: 0 errors; `node --check scripts/rides-security-legal-gate.js`: exit 0; `npm run build`: green.
- Gate CLI smoke: overall `OPEN`, `readyForLaunch=false`, `localControlsPassed=true`, **1 pass / 7 open / 0 fail**, source scan **187** files / **21** controllers / **0** unthrottled / **0** secret findings / **0** unsafe-log findings, abuse smoke true; evidence `backups/rides-security-legal-gate-2026-12-21T13-25-12-544Z.json`.
- Contract/manifest unchanged: **84 routes / 73 paths / 104 schemas / 33 global error codes**; **24 collections / 98 indexes / 122 migration ops**.

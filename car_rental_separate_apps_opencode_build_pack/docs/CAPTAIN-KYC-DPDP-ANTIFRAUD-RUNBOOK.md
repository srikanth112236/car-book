# Captain KYC, DPDP Privacy & Anti-Fraud — Ops Runbook (Phase 9 / C9.4)

Scope: `car-rental-backend`, `car-rental-captain`, `car-rental-mobile`. This runbook covers configuration, rollout/rollback, legacy compatibility/backfill, scheduler cleanup, and observability.

## 1. Feature flags & configuration

| Env var | Default | Notes |
|---|---|---|
| `CAPTAIN_KYC_PAYOUT_GATE` | `true` | Master payout/reward gate switch. When `true`, `ensureBankVerifiedForPayout` requires `identity_verified` + active consent + bank verification. When explicitly `false`, payout/reward gate checks pass through (rollout/rollback safety valve); `GET /captain/kyc/status` also stops reporting gate blockers. |
| `CAPTAIN_KYC_PROVIDER` | `mock` in dev/test, `disabled` in production | `mock`/`sandbox` uses the deterministic mock adapter; `live`/`http` is reserved for the live adapter; `disabled`/unset in production fails closed with `KYC_PROVIDER_UNAVAILABLE` (503). |
| `KYC_HASH_PEPPER` | dev-only fallback | **Required in production, min 16 chars.** Store in the secret manager only; never log/return. Pepper rotation invalidates deterministic DL/RC/bank duplicate lookups; plan a dual-read window before rotating. |
| `KYC_CONSENT_VERSION` | `kyc-consent-v1` | Persisted on every KYC record/consent event. |
| `KYC_UNVERIFIED_TTL_DAYS` | `30` | TTL for `unverified`/`needs_review`/`rejected` records (1–365). |
| `KYC_NAME_MATCH_TOLERANCE` | `0.85` | DL vs RC holder-name cross-match tolerance (0.5–1.0). |
| `CAPTAIN_KYC_CLEANUP_BATCH_SIZE` | `500` | Batch purge size per cleanup job run (1–5000). |
| `MILESTONE_MIN_RIDE_FARE_PAISE` | `6000` | Phase 8 qualifying ride fare gate (₹60). |
| `MILESTONE_MAX_SAME_PAIR_RIDES_PER_DAY` | `2` | Anti-collusion same customer–captain daily cap. |
| `MILESTONE_MIN_TRIP_DISTANCE_KM` | `0.25` | Route integrity minimum pickup→drop distance. |
| `MILESTONE_MIN_TRIP_DURATION_SEC` | `30` | Minimum trip duration. |
| `MILESTONE_CANCEL_ABUSE_WINDOW_MINUTES` | `30` | Cancellation abuse rolling window. |
| `MILESTONE_CANCEL_ABUSE_MAX_CANCELS` | `3` | Driver-cancel abuse threshold. |
| `RIDE_REFERRAL_CAPTAIN_TRIPS` | `3` | Qualifying trips to unlock captain referral rewards. |
| `RIDE_REFERRAL_CAPTAIN_WINDOW_DAYS` | `30` | Referral qualification window. |
| `RIDE_REFERRAL_MAX_PER_MONTH` | `5` | Max paid referrals per referrer per IST month. |
| `REFERRAL_PASSENGER_MIN_FARE_PAISE` | `6000` | Min qualifying passenger ride fare. |
| `REFERRAL_PARCEL_MIN_VALUE_PAISE` | `10000` | Min qualifying parcel job value. |
| `REFERRAL_MONTHLY_BUDGET_PCT_OF_NET_PROFIT` | `10` | Platform monthly referral budget cap % of projected net profit. |
| `REFERRAL_PROJECTED_MONTHLY_NET_PROFIT_PAISE` | `10000000` | Projected monthly net profit input for the cap. |
| `REFERRAL_MIN_TRIP_DISTANCE_KM` | `0.25` | Min distance for referral-qualifying trips. |

Verify config before deploy:
```powershell
# In production, missing/short KYC_HASH_PEPPER must fail closed (no raw values in logs).
node -e "require('dotenv').config(); if ((process.env.KYC_HASH_PEPPER||'').length < 16) { console.error('KYC_HASH_PEPPER missing/short'); process.exit(1); }"
```

## 2. Rollout & rollback

1. **Deploy backend** with `CAPTAIN_KYC_PAYOUT_GATE=false` (gate bypassed; existing payouts/rewards continue).
2. **Staging provider** — set `CAPTAIN_KYC_PROVIDER=mock` and a staging `KYC_HASH_PEPPER`; run `/captain/kyc/status`, `/verify-vehicle-dl`, `/digilocker/session`, `/verify-bank`, and owner app staged KYC flow.
3. **Verify captain app flow** — staged DL/RC, DigiLocker, itemized unchecked consent, bank-at-payout, Privacy & Data Controls withdraw/deletion; confirm masks only in UI.
4. **Enable gate for pilot tenants** — set `CAPTAIN_KYC_PAYOUT_GATE=true`, restart, verify approved legacy captains are grandfathered by the lazy compatibility path (or run the backfill below first) and new captains complete KYC.
5. **Full rollout** — keep production `CAPTAIN_KYC_PROVIDER` fail-closed until live adapter/credentials are wired; monitor counters below.

**Rollback:** set `CAPTAIN_KYC_PAYOUT_GATE=false` and restart. Payout/reward gates pass through immediately; KYC records/audit history remain intact. `CAPTAIN_KYC_PROVIDER=disabled` additionally stops provider calls (503s on new verification attempts).

## 3. Legacy approved captains (C9.1 grandfather policy)

Legacy riders with `Rider.kycStatus === 'approved'` (or `documentsVerified === true`) have no `captain_kyc_records` row.

- **Lazy compatibility path:** on `GET /captain/kyc/status`, `POST /captain/kyc/verify-bank`, or `ensureBankVerifiedForPayout`, `CaptainKycService` materializes an idempotent `captain_kyc_records` row:
  - `status: identity_verified`, `identityVerified: true`, `provider: legacy_grandfathered`
  - `consentGivenAt`/`lastVerifiedAt` from `rider.kycVerifiedAt` (fallback now), `consentPurposes: ['identity_vehicle_check']`, `expiresAt: null`
  - `bankVerified: false` — legacy captains still must give `payout_bank_check` consent and verify bank on first payout/reward claim.
  - Writes audit action `captain.kyc.legacy_grandfathered` once (replay-safe) and syncs `Rider.identityVerified=true` for the mobile Verified Captain badge.
- **Batch backfill (optional, dry-run first):**
```powershell
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend
npm run backfill:captain-kyc-legacy                        # dry-run counts only
node scripts/backfill-captain-kyc-legacy.js --companyId=<id> --apply
```
The script only reads safe rider fields, inserts missing legacy records, sets `Rider.identityVerified=true`, and logs counts only (no PII). Lazy path remains safe for riders not covered by a batch run.

## 4. Scheduler cleanup job

- Job name: `captain-kyc-cleanup` (registered in `MAINTENANCE_JOBS`, runs every 24h; also callable through `SchedulerService.runJob('captain-kyc-cleanup')` and queue path).
- Deletes only `status in [unverified, needs_review, rejected]`, `identityVerified != true`, `bankVerified != true`, `expiresAt <= now` in bounded batches. Verified records are untouched.
- Logs only counts/batches (no ids, hashes, masks, or identifiers).

## 5. Observability & audit

Safe in-process counters (`DeliveryMetricsService`, exposed via existing `/health/metrics` flow):
- `captain_kyc_provider_failures_total{stage}` — stages: `vehicle_dl`, `digilocker_start`, `digilocker_complete`, `verify_bank`, `payout_bank`.
- `captain_kyc_duplicate_identity_blocked_total{stage}` — stages: `vehicle_dl`, `digilocker_complete`, `verify_bank`, `payout_bank`.
- `captain_kyc_cleanup_purged_total{job="captain-kyc-cleanup"}` and `captain_kyc_cleanup_runs_total{job="captain-kyc-cleanup"}`.

Audit actions written through the redacting `CaptainKycAuditService` / `PrivacySelfService`:
- `captain.kyc.identity_verified`, `captain.kyc.needs_review`, `captain.kyc.rejected`
- `captain.kyc.bank_verified`, `captain.kyc.bank_rejected`, `captain.kyc.bank_cache_invalidated`
- `captain.kyc.provider_unavailable`, `captain.kyc.duplicate_identity_blocked`, `captain.kyc.consent_withdrawn`
- `captain.kyc.legacy_grandfathered`
- `privacy.consent.withdrawn`, `privacy.deletion.requested`, `privacy.deletion.processor_purge`

All audit/log metadata is reduced to masks/hashes/counts; raw DL/RC/bank/UPI values, raw device/IP fingerprints and photos are never stored or logged. Fraud evidence records use hashed identifiers only (no raw shared-signal values).

## 6. Pre-release verification commands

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

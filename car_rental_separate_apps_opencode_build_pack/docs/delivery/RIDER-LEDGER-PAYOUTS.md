# Rider Ledger, Payouts, Penalties & Appeals

Status: Chunk 5.9 implemented and verified (19 Dec 2026). Phase 3 update (21 Dec 2026): added rider-facing `GET /rider/incentives` (only real `type:'incentive'` ledger rows, paginated, rider/tenant-scoped) and `GET /rider/milestones` progress/badges from real counters + current-week `job_earning` entries; no automatic milestone credits or payout behaviour changed. See `RIDER-MILESTONES.md`.

Scope: append-only rider financial ledger, earning credit on job completion, incentives, penalties with guarded appeal workflow and reversal entries, payout batches with dev-only provider reference, reconciliation and CSV export, rider earnings summary/ledger/payouts/penalties APIs.

## 1. Ledger model (`riderledgerentries`)

Implemented in `src/delivery/finance/schemas/rider-ledger-entry.schema.ts`; uses the existing manifest collection/indexes (no manifest change: **33 collections / 88 indexes / 121 ops**):

- Indexes: `ux_riderledgerentries_entry_id` (unique `entryId`), `ix_riderledgerentries_rider_created` (`riderId`, `createdAt:-1`), `ux_riderledgerentries_idempotency` (unique `riderId`, `referenceType`, `referenceId`, `type`).
- Fields: `entryId` (`rle_<sha256(company|rider|refType|refId|type) slice 24>`), `companyId`, `riderId`, `type`, `direction`, `amount` (signed INR rupees: positive credit, negative debit), `currency: 'INR'`, `balanceAfter`, `referenceType`, `referenceId`, `jobId?`, `penaltyId?`, `payoutId?`, `reversalOfEntryId?`, `description?`, `snapshot`, `createdBy?`, `occurredAt`, timestamps.
- Types: `job_earning`, `incentive`, `penalty`, `reversal`, `payout`, `adjustment`.
- Append-only: `RiderLedgerService` exposes only insert paths (`appendEntry`/typed helpers), no update/delete methods. Corrections are new reversing entries (`reversal`) linked via `reversalOfEntryId`; original debits/credits are never edited or deleted.
- Idempotency: every typed write has a natural reference (`job/jobId`, `incentive/referenceId`, `penalty/penaltyId`, `payout_batch/payoutId`). Duplicate callbacks return the existing entry (`duplicate: true`, `created: false`) without touching `riders.ledgerBalance` or counters. If an insert loses a unique race, rider snapshot increments are compensated before returning the existing entry.
- Rider snapshot fields added to `riders`: `ledgerBalance` (signed unpaid balance), `lifetimeEarnings`, `lifetimePenalties`, `totalPaidOut`, `lastPayoutAt`, `payoutMethod`, `payoutDestinationMasked` (masked only; reserved for 5.10 profile/onboarding UI).

### Earning on completion

`DeliveryJobStateMachineService.transitionJob` (inside the delivered transaction, alongside the Chunk 5.7 usage hook) calls `RiderLedgerService.recordJobEarning` when the job reaches `delivered`:

- Amount = `pricingSnapshot.payoutPreview` (net rider payout after platform commission) with fallback `subtotal * (1 - commissionPct/100)` if payout preview is absent; rounded to paise.
- Snapshot stored on the entry: `jobId`, `jobNumber`, `quoteId`, `vehicleClass`, `assignmentId`, `subtotal`, `total`, `payoutPreview`, `commissionPct`, `commissionAmount = subtotal - payoutPreview`, `distanceKm`.
- Duplicate delivered transitions are rejected by the state machine; direct duplicate `recordJobEarning` calls return the existing entry. A rider is credited exactly once per job.
- `riders.completedJobs` increments once per created `job_earning`; `lastJobCompletedAt` is set.

### Incentives

`POST /admin/riders/:id/incentives` (and `RiderLedgerService.recordIncentive`) appends a credit of type `incentive` with snapshot `{ incentiveType, reason, referenceId? }`; duplicate `riderId + referenceId` returns the existing entry without double credit. No negative balances are blocked at ledger level (a rider may owe penalties); payouts only pay positive payable amounts.

## 2. Rider APIs (`riderBearer`, token company/rider scoped)

| Method | Path | Query/Body | Response |
|---|---|---|---|
| GET | `/rider/earnings/summary` | — | `RiderEarningsSummaryDto` |
| GET | `/rider/ledger` | `PageQueryDto` (`page`, `limit` ≤100) | `RiderLedgerEntryDto[]` newest-first |
| GET | `/rider/payouts` | `PageQueryDto` | `RiderPayoutDto[]` flattened own payout items newest-first |
| GET | `/rider/penalties` | `PageQueryDto` | `RiderPenaltyDto[]` newest-first |
| POST | `/rider/penalties/:id/appeal` | `RiderPenaltyAppealDto { reason (10-500), evidenceRefs? (≤10) }`, requires `Idempotency-Key` | `RiderPenaltyDto` (200) |

### Earnings summary semantics

- Windows use IST (UTC+05:30, no DST): `today` = IST calendar day start; `week` = rolling 7 IST days inclusive of today; `month` = rolling 30 IST days inclusive of today.
- `today`/`week`/`month` sum signed ledger entries of types `job_earning`, `incentive`, `penalty`, `reversal`, `adjustment` in each window (net earnings; `payout` settlement entries are excluded).
- `completedJobs` = `riders.completedJobs` (fallback count of `job_earning` rows in window if snapshot is 0); `rating`, `acceptanceRate`, `completionRate`, `planStatus`, `nextRenewalAt` (for `active|renewal_due|grace|past_due|cancelled_at_period_end`), `planCode` from rider snapshot; additive `currency: 'INR'`, `availableBalance`, `lifetimeEarnings`, `lifetimePenalties`, `totalPaidOut`.

## 3. Penalties + appeal workflow

Model `RiderPenalty` (`riderpenalties`) uses existing manifest indexes (`ux_riderpenalties_penalty_id`, `ix_riderpenalties_rider_status_created`). Fields: `penaltyId` (`pen_*`), `companyId`, `riderId`, `type` (`post_accept_cancel|no_show|policy_violation|cod_variance|other`), `amount`, `reason`, `evidenceRefs[]`, `cooldownMinutes` (0-10080), `status`, `ledgerEntryId`, `reversalEntryId`, `cooldownUntil`, `penaltyHoldUntil`, appeal fields (`appealReason`, `appealEvidenceRefs`, `appealSubmittedAt`, `appealResolvedAt`, `appealResolvedBy`, `appealResolutionNote`), `createdBy`, `version`.

State machine: `applied -> appealed -> upheld | waived`. Only `applied` can be appealed; only `appealed` can be resolved; single appeal per penalty.

| Method | Path | Auth | Body/Notes |
|---|---|---|---|
| GET | `/admin/riders/:id/penalties` | `bearerAuth` + `settings.manage` | `RiderPenaltyDto[]` (tenant+rider scoped, newest first, max 200) |
| POST | `/admin/riders/:id/penalties` | `bearerAuth` + `settings.manage` + `Idempotency-Key` (201) | `RiderPenaltyCreateDto` → `RiderPenaltyDto` |
| POST | `/admin/riders/:id/penalties/:penaltyId/resolve` | `bearerAuth` + `settings.manage` + `Idempotency-Key` (200) | `RiderPenaltyResolveDto { decision: 'uphold'|'waive', note }` → `RiderPenaltyDto` |
| POST | `/admin/riders/:id/incentives` | `bearerAuth` + `settings.manage` + `Idempotency-Key` (201) | `RiderIncentiveCreateDto` → `RiderLedgerEntryDto` |

- **Create penalty**: validates policy fields, generates `penaltyId`, creates `applied` penalty, appends ledger debit (`type: 'penalty'`, negative amount, `referenceType: 'penalty'`, `referenceId: penaltyId`), links `ledgerEntryId`, increments `riders.activeWarnings`, sets `riders.cooldownUntil`/`penaltyHoldUntil` to `max(existing, now + cooldownMinutes)` (not past existing later holds), audits `delivery.rider.penalty.created`.
- **Appeal**: rider-owned/tenant-owned penalty only (`404 PENALTY_NOT_FOUND` otherwise); `409 PENALTY_APPEAL_ALREADY_FILED` for duplicate appeal; `409 PENALTY_NOT_APPEALABLE` for non-applied status; atomic conditional update to `appealed`; audit `delivery.rider.penalty.appealed`.
- **Resolve uphold**: atomic `appealed -> upheld`; debit remains; audit `delivery.rider.penalty.resolved` (decision `uphold`).
- **Resolve waive**: appends reversing ledger credit (`type: 'reversal'`, positive amount, same `penalty` reference, `reversalOfEntryId` = original debit entry), sets penalty `waived` + `reversalEntryId`; releases rider `penaltyHoldUntil`/`cooldownUntil` when they are not later than the waived penalty's holds; decrements `activeWarnings` (floor 0); audit `delivery.rider.penalty.resolved` (decision `waive`). Original debit entry is untouched.
- Duplicate/replayed resolve or appeal after resolution fails with `409 PENALTY_APPEAL_ALREADY_RESOLVED`.

## 4. Payout batches, reconciliation and CSV

Model `RiderPayout` (`riderpayouts`) uses existing manifest indexes (`ux_riderpayouts_payout_id`, `ix_riderpayouts_company_status_created`). One document per batch with `payoutId` (`rpay_*`, also exposed as `batchId`), `companyId`, `status`, `method` (`bank|upi`), `periodFrom`, `periodTo`, `totalAmount`, `riderCount`, `provider`, `providerReference`, `live`, `devMode`, `disclosure`, `notes?`, `items[]`, `createdBy`.

Item fields: `payoutId` (`rpi_*`, per-rider payout record id), `itemId`, `riderId`, `amount`, `status`, `reference`, `ledgerEntryId`, `balanceAfter`, `method`, `destinationMasked?` (rider masked destination if present).

### Adapter policy

`resolveRiderPayoutAdapter` mirrors delivery providers: non-production `DELIVERY_PAYOUT_PROVIDER=dev` (default) uses `DevRiderPayoutAdapter` — deterministic `dev_payout_<sha256 slice 20>` reference, `status: 'pending'`, `live: false`, `devMode: true`, disclosure `Dev payout adapter (no-op): no real bank/UPI transfer was initiated; provider reference is a local fixture.` `DELIVERY_PAYOUT_PROVIDER=http` (alias `provider`) selects `HttpRiderPayoutAdapter` when `DELIVERY_PAYOUT_BASE_URL` + `DELIVERY_PAYOUT_API_KEY` validate (production requires `https:` + non-placeholder key; optional `DELIVERY_PAYOUT_TIMEOUT_MS` default 15000). Missing/invalid credentials, `dev` in production and unknown provider values resolve `UnavailableRiderPayoutAdapter` and batch creation fails closed with `503 PAYOUT_PROVIDER_UNAVAILABLE` **before** persisting a batch or appending ledger entries. No payout provider credentials or default live payout claim is fabricated.

### Live HTTP adapter + rider payout destination onboarding (Chunk 8.1)

- `HttpRiderPayoutAdapter.createPayout` calls `POST {base}/payouts` with Bearer auth, `x-idempotency-key` `payout-batch:<companyId>:<batchId>`, paise `totalAmountPaise`, `riderCount`, `periodFrom`/`periodTo`, optional notes and per-rider `items[]` (`itemId`, `riderId`, `amountPaise`, `method`, `destination` with decrypted `accountHolderName` + bank `accountNumber`/`ifscCode` or `upiId`, `destinationMasked`). It requires a destination per item (`400 PAYOUT_DESTINATION_REQUIRED`), positive amounts, total equal to item sum (`PAYOUT_TOTAL_MISMATCH`), integer rider count equal to item count (`PAYOUT_RIDER_COUNT_MISMATCH`), strict response reference/status, maps per-rider `itemReferences` from response `items[]` (falling back to batch reference), rejects failed/rejected/cancelled status with 503 `PAYOUT_PROVIDER_REJECTED`, and fails closed on HTTP/network/timeout/invalid responses. Success returns `live:true`, `devMode:false`, `DELIVERY_LIVE_PAYOUT_DISCLOSURE`; batch items persist per-rider reference and masked destination only.
- Rider payout destination onboarding (`Chunk 8.1`): `PATCH /rider/me` accepts optional `payoutDestination` (`RiderPayoutDestinationDto`: `method bank|upi`, `accountHolderName` 2-120, bank `accountNumber` 6-18 digits + `ifscCode` `ABCD0123456`, UPI `local@domain`). Validation/masking lives in `src/delivery/finance/rider-payout-destination.rules.ts`; `RiderProfileService.updateMe` stores `payoutMethod`, `payoutDestinationMasked` and `payoutDetails` with `bankAccountNumber`/`ifscCode`/`upiId` encrypted using `encryptValue` (`enc:v1:...` AES-256-GCM via existing `FIELD_ENCRYPTION_KEY`; production missing key throws rather than storing plaintext). `GET /rider/me` exposes only masked `payoutMethod`/`payoutDestinationMasked` + `payoutDestinationOnboarded`; admin rider detail `finance` exposes only masked fields (tests assert raw `payoutDetails` never appear in API/audit output). `RiderPayoutService` decrypts destination details only for the outbound provider call via `decryptValue`; dev adapter ignores items (preserving local dev flows) while HTTP adapter rejects missing destinations before persistence.

### Batch creation

`POST /admin/rider-payouts` (`bearerAuth` + `settings.manage`, required `Idempotency-Key`, 201):

1. Validate unique `riderIds` (1-500), `periodFrom < periodTo`, `method` (`bank|upi`), `notes ≤500`.
2. Every rider must exist in the admin tenant (`404 RIDER_NOT_FOUND` otherwise).
3. For each rider: `periodNet` = net non-payout ledger entries in `[periodFrom, periodTo]`; `ledgerBalance` = rider snapshot (fallback sum of entries); payable = `min(max(0, ledgerBalance), max(0, periodNet))` rounded to paise. Riders with payable ≤0 are omitted; if nobody is payable → `400 NO_PAYOUT_DUE`.
4. Call payout adapter **before persistence** (outage/fail-closed leaves no writes).
5. Persist batch (`status` from adapter, currently `pending`), append exactly one `payout` ledger debit per item (`amount = -item.amount`, `referenceType: 'payout_batch'`, `referenceId: batchId`, `payoutId: batchId`), link `ledgerEntryId` and `balanceAfter` onto each item, update `riders.lastPayoutAt` (balance/totalPaidOut updated by ledger service), audit `delivery.rider.payoutBatch.create`.
6. Re-running a batch for the same period finds zero payable and returns `400 NO_PAYOUT_DUE` — no double payout.

### Admin list, reconciliation, CSV

| Method | Path | Auth | Response |
|---|---|---|---|
| GET | `/admin/rider-payouts` | `bearerAuth` + `settings.manage` | `RiderPayoutBatchDto[]` (filters: `status`, `from`, `to`, `q` on payoutId/providerReference/riderId; pagination) |
| GET | `/admin/rider-payouts/reconciliation` | `bearerAuth` + `settings.manage` | `RiderPayoutReconciliationDto[]` for filtered batches |
| GET | `/admin/rider-payouts/:id/csv` | `bearerAuth` + `settings.manage` | `RiderPayoutCsvDto` (`batchId`, `filename`, `contentType: 'text/csv'`, `rowCount`, `csv`, `generatedAt`) |

Reconciliation checks per batch: exactly one payout ledger entry per item, amount equals `-item.amount`, `entryId` matches `item.ledgerEntryId`, `entry.balanceAfter` matches `item.balanceAfter`, rider ledger entries sum equals rider `ledgerBalance` snapshot, batch `totalAmount` equals items total, `riderCount` equals item count, non-empty items. Each report has `matchedCount`, `mismatchCount`, human-readable `mismatches[]`, `balanced` and `ledgerEntryCount`.

CSV: header `batchId,payoutId,itemId,riderId,amount,status,method,provider,providerReference,periodFrom,periodTo,ledgerEntryId,disclosure`, one row per item, RFC-4180 quoting and spreadsheet formula-injection neutralization (`'` prefix on string cells starting with `= + - @`), trailing newline. Audit `delivery.rider.payoutBatch.csv`.

## 5. Contract + schema summary

- New routes (6): `GET /rider/penalties`, `POST /rider/penalties/{id}/appeal`, `POST /admin/riders/{id}/penalties/{penaltyId}/resolve`, `POST /admin/riders/{id}/incentives`, `GET /admin/rider-payouts/reconciliation`, `GET /admin/rider-payouts/{id}/csv`.
- OpenAPI counts: **94 routes / 82 paths / 120 schemas** (was 88/76/115); lint 84 required routes OK; frontend `delivery-api-types.ts` regenerated.
- Additive DTO fields only on `RiderEarningsSummaryDto`, `RiderLedgerEntryDto`, `RiderPayoutDto`, `RiderPenaltyDto`, `RiderPayoutBatchDto`; new DTOs `RiderPenaltyAppealDto`, `RiderPenaltyResolveDto`, `RiderIncentiveCreateDto`, `RiderPayoutCsvDto`, `RiderPayoutReconciliationDto`.
- Manifest unchanged: **33 collections / 88 indexes / 121 ops** (no new collection/index; `riderledgerentries`, `riderpenalties`, `riderpayouts` already existed in manifest; add only document fields to `riders`). No migration ops change.
- Env: `DELIVERY_PAYOUT_PROVIDER=dev` added to `.env.example` / `ENV-CHECKLIST.md`.

## 6. Verification (Chunk 5.9)

- Targeted `npx jest --runInBand rider-finance`: **1 suite / 11 tests passed** (pure rules/IST windows/payable/reconciliation/CSV/adapter; schema-manifest parity; duplicate job earning no double credit + incentive idempotency + append-only; earnings summary; delivered transition hook once; penalty create/appeal/waive reversal/unlink; uphold + incentive admin; payout batch creation/reconciliation/tamper detection/CSV/rider list/tenant isolation; period/rider validation + production fail-closed; controller metadata/permissions/idempotency + manifest routes).
- Full `npx jest --runInBand delivery`: **38 suites / 405 tests passed**.
- `npm run build`: exit 0.
- `npm run openapi:delivery:check`: exit 0 — **94 routes / 82 paths / 120 schemas**, lint 84 required routes OK, frontend types regenerated.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **33 collections / 88 indexes / 121 ops**, rollback OK.
- Frontend `npx tsc --noEmit` + existing Vitest suite + static gate re-run as part of chunk verification (no new frontend UI in 5.9; only generated delivery types changed).

## 7. Deferred / open items

- Live payout provider account/credentials + bank/UPI transfer confirmation webhook + real provider smoke/reconciliation evidence remain **external Track 8.1 blockers**: the `HttpRiderPayoutAdapter` code and rider destination onboarding API are landed, but production defaults/invalid config still fail closed (`PAYOUT_PROVIDER_UNAVAILABLE`) and no real transfer is claimed; `verify:delivery-payments` requires a live configured payout adapter + `DELIVERY_FINANCE_SIGNOFF_REF`/`DELIVERY_GST_APPROVAL_REF`/`DELIVERY_FINANCE_RECON_REF`/`DELIVERY_ESCROW_POLICY_REF`/`DELIVERY_REFUND_POLICY_REF` in production.
- Rider objective/penalty deduction from future earnings (negative balance recovery) and penalty policy configuration UI: later admin/ops chunks.
- Rider payout destination onboarding UI/screen (driver PWA form calling `PATCH /rider/me` `payoutDestination`) and owner financial/contractor sign-off remain Track 5.10 / Track 8 follow-up.
- Bulk payout reconciliation export beyond per-batch CSV: Track 7.2/7.6.
- Tax/TDS reporting, GST invoicing for incentives, and contractor payout compliance sign-off remain external owner items (D3/Track 8).

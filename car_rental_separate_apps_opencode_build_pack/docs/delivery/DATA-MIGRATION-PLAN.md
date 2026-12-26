# Delivery & Rider Data/Index Migration Plan + Retention Policy (Chunk 0.4)

Date: 19 Dec 2026
Status: **Track 0 / Chunk 0.4 complete - extended by Chunk 1.1 (geo indexes), Chunk 2.6 (idempotency + booking locks), Chunk 2.7 (payment intents + ledger stub) and Chunk 3.1 (rideravailability geo/H3 indexes) and verified on local MongoDB 8.3.4**
Source of truth: `car-rental-backend/src/delivery/schemas/delivery-index-manifest.ts`
Runner: `car-rental-backend/scripts/delivery-migrations.js`
Migration id: `delivery-track0-2026-12-19`

> **Chunk 1.1 extension (19 Dec 2026):** manifest is now **26 collections / 66 indexes / 92 ops**:
> - `pincodecentroids` adds `ix_pincodecentroids_geo_2dsphere` (`{ geo: '2dsphere' }`), `ix_pincodecentroids_h3r9`, `ix_pincodecentroids_h3r8`
> - new manifest entry `marketplace_listings` (pre-existing marketplace collection) adds `ix_marketplacelistings_geo_2dsphere`, `ix_marketplacelistings_h3r9`, `ix_marketplacelistings_h3r8`
> - migration runner accepts `'2dsphere'` index directions in dry-run/verify; rollback keeps the pre-existing `marketplace_listings` collection. See `docs/delivery/GEO-DATA.md` for seed/verify/backfill evidence.

> **Chunk 2.6 extension (19 Dec 2026):** added 2 collections (manifest was **28 collections / 71 indexes / 99 ops** at that point):
> - `deliveryidempotencykeys`: `ux_deliveryidempotencykeys_key_hash` (unique `{ keyHash: 1 }`), `ttl_deliveryidempotencykeys_expires_at` (`{ expiresAt: 1 }`, `expireAfterSeconds: 0`), `ix_deliveryidempotencykeys_scope_created` (`{ scope: 1, createdAt: -1 }`)
> - `deliverybookinglocks`: `ux_deliverybookinglocks_lock_key` (unique `{ lockKey: 1 }`), `ix_deliverybookinglocks_lease` (`{ leaseExpiresAt: 1 }`)
> - The 26/66/92 verification figures in `GEO-DATA.md` / `TRACK-1-STATUS.md` are historical (pre-2.6).

> **Chunk 2.7 extension (19 Dec 2026):** added 2 collections (manifest was **30 collections / 77 indexes / 107 ops** at that point):
> - `deliverypaymentintents`: `ux_deliverypaymentintents_intent_id` (unique `{ intentId: 1 }`), `ux_deliverypaymentintents_company_quote` (unique `{ companyId: 1, quoteId: 1 }`), `ix_deliverypaymentintents_job` (`{ jobId: 1 }`)
> - `deliveryledgerentries`: `ux_deliveryledgerentries_entry_id` (unique `{ entryId: 1 }`), `ux_deliveryledgerentries_job_type` (unique `{ jobId: 1, type: 1 }`), `ix_deliveryledgerentries_company_created` (`{ companyId: 1, createdAt: -1 }`)
> - No data rewrite required (both new collections); `delivery-migrations.js plan` / `rollback-check` reported 30/77/107 at that point.

> **Chunk 3.1 extension (19 Dec 2026):** manifest is now **30 collections / 80 indexes / 110 ops**:
> - `rideravailability` adds dispatch candidate geo/H3 indexes: `ix_rideravailability_geo_2dsphere` (`{ geo: '2dsphere' }`), `ix_rideravailability_h3r9` (`{ h3r9: 1 }`), `ix_rideravailability_h3r8` (`{ h3r8: 1 }`)
> - `deliveryassignments` unique partial indexes (`ux_deliveryassignments_active_job`, `ux_deliveryassignments_active_rider`, `{ isActive: true }`) now have matching Mongoose schema indexes; `riders`/`deliveryoffers` schemas match existing manifest indexes. No new collections; rollback for all 110 ops OK.

> **Chunk 5.3 extension (19 Dec 2026):** manifest is now **31 collections / 82 indexes / 113 ops**:
> - Added `safetyevents` (`SafetyEvent`, domain `rider`, tenant-scoped) for SOS alert evidence + selfie/liveness attempt audit: `ux_safetyevents_event_id` (unique `{ eventId: 1 }`) and `ix_safetyevents_company_type_status_created` (`{ companyId: 1, type: 1, status: 1, createdAt: -1 }`).
> - No indexes added to existing collections (`riders`/`rideravailability` only gained additive fields); `scripts/delivery-migrations.js plan` -> 31 collections / 82 indexes / 113 ops; rollback-check OK for all 113 ops.

> **Chunk 5.5 extension (19 Dec 2026):** manifest is now **33 collections / 87 indexes / 120 ops**:
> - Added `riderplans`: `ux_riderplans_company_code` (unique `{ companyId: 1, code: 1 }`), `ix_riderplans_company_active` (`{ companyId: 1, active: 1 }`).
> - Added `riderinvoices`: `ux_riderinvoices_invoice_id` (unique `{ invoiceId: 1 }`), `ux_riderinvoices_company_number` (unique `{ companyId: 1, invoiceNumber: 1 }`), `ix_riderinvoices_company_rider_issued` (`{ companyId: 1, riderId: 1, issuedAt: -1 }`).
> - No data rewrite required (both new collections); `delivery-migrations.js plan` -> 33 collections / 87 indexes / 120 ops; rollback-check OK for all 120 ops.

> **Chunk 5.6 extension (19 Dec 2026):** manifest is now **33 collections / 88 indexes / 121 ops**:
> - Added index `ix_ridersubscriptions_company_payment_order` (`{ companyId: 1, paymentOrderId: 1 }`) on `ridersubscriptions` for payment-webhook order lookup; additive lifecycle/payment fields only (no data rewrite).
> - `delivery-migrations.js plan` -> 33 collections / 88 indexes / 121 ops; rollback-check OK for all 121 ops.

---

## 1. Scope

| Metric | Count |
|---|---|
| Collections | 30 (19 delivery + 10 rider + 1 marketplace geo extension) |
| Indexes | 80 (including 2 anti-double-booking unique partial indexes, 1 one-active-subscription unique partial index, 2 TTL indexes, 9 geo 2dsphere/H3 indexes (3 pincode + 3 listings + 3 rideravailability), idempotency key-hash + booking lock + payment intent + ledger unique indexes) |
| Migration ops | 110 (30 createCollection + 80 createIndex), every op has a matching rollback action |

Collection names (Mongoose schemas added in chunks 2.5/3.1/5.x MUST pass `{ collection: '<name>' }` and register their indexes in this manifest, not ad hoc):

Delivery: `servicezones`, `pincodecentroids`, `deliverypricingrules`, `deliveryquotes`, `deliveryjobs`, `deliverystops`, `deliveryparcels`, `deliveryslots`, `deliveryoffers`, `deliveryassignments`, `proofofdelivery`, `proofmedia`, `equipmentshifts`, `deliveryevents`, `deliverydisputes`, `codcollections`, `codremittances`, `rtocases`, `deliveryidempotencykeys`, `deliverybookinglocks`, `deliverypaymentintents`, `deliveryledgerentries`.

Rider: `riders`, `rideravailability`, `riderdocuments`, `ridervehicles`, `ridersubscriptions`, `riderledgerentries`, `riderpayouts`, `riderdevices`, `riderpenalties`, `riderlocations`.

Marketplace geo extension (Chunk 1.1): `marketplace_listings` (pre-existing collection; only geo indexes added by this migration).

Reference: `deliverymigrations` (migration ledger written by the runner, not part of the 30 collections).

## 2. Critical invariants encoded at DB level

### 2.1 Anti-double-booking (Plan Section 7.4 / Layer 2)

`deliveryassignments` has two unique partial indexes:

| Index | Key | Filter | Guarantee |
|---|---|---|---|
| `ux_deliveryassignments_active_job` | `{ jobId: 1 }` | `{ isActive: true }` | At most ONE active assignment per job |
| `ux_deliveryassignments_active_rider` | `{ riderId: 1 }` | `{ isActive: true }` | At most ONE active job per rider unless explicit batching |

**Contract for the state machine (chunk 3.5):** `isActive` is a required boolean on every `deliveryAssignments` document:
- `isActive: true` for exactly the active statuses: `assigned`, `accepted`, `en_route_pickup`, `arrived_pickup`, `picked_up`, `in_transit`, `arrived_drop`.
- Atomically set `isActive: false` (with terminal/reassigned status) in the same transaction as assigning the next rider; otherwise the unique index throws `E11000`, which is the intended last-line guard behind the Redis lock + conditional update.
- Equality-style partial filters (`isActive: true`) are portable across MongoDB versions (avoids `$in` partial index restrictions).

### 2.2 One active rider subscription (D4/D5)

`ridersubscriptions`:
- `ux_ridersubscriptions_one_active_per_rider` unique partial on `{ riderId: 1 }` where `{ status: 'active' }`.
- History rows (`expired`, `cancelled_at_period_end`, etc.) are unlimited.

### 2.3 Idempotent money/events

- `riderledgerentries.ux_riderledgerentries_idempotency`: unique `{ riderId, referenceType, referenceId, type }` so duplicate completion/webhooks never double-credit a rider.
- `deliveryevents.ux_deliveryevents_job_sequence`: unique `{ jobId, sequence }` for the append-only timeline/resume contract.
- `deliverystops.ux_deliverystops_job_sequence` + `ux_deliverystops_job_type`: Phase 1 single pickup + single drop (D1).

### 2.4 Reference pin codes

`pincodecentroids.ux_pincodecentroids_pincode` unique `{ pincode: 1 }` for the 19,586 PIN centroid rows added in chunk 1.1.

## 3. Retention & PII policy (Plan Section 13 / docs/delivery/DECISIONS.md)

| Data | Collection(s) | Retention / handling |
|---|---|---|
| Rider live location history | `riderlocations` | **TTL index `ttl_riderlocations_at` on `{ at: 1 }`, default 30 days (env `DELIVERY_LOCATION_RETENTION_DAYS`, max 90).** Highest-PII: never expose history to customers; only active-job location via job-scoped expiring tracking token. |
| Rider profile / documents / bank | `riders`, `riderdocuments`, `riderdevices` | PII encrypted at rest with existing `FIELD_ENCRYPTION_KEY`; phone/address/bank masked in APIs/logs; retained while active + statutory retention; device rows kept until revoked + 1 year. |
| Job / stops / parcel / proof | `deliveryjobs`, `deliverystops`, `deliveryparcels`, `proofofdelivery`, `proofmedia` | Job/audit retention 7 years; proof photos/signatures minimum 365 days with legal-hold override; orphaned unlinked proof media purged after `DELIVERY_PROOF_ORPHAN_TTL_HOURS` (default 24h); declared value/insurance disclosure snapshotted (D8). |
| Quotes | `deliveryquotes` | Token expires in 5 minutes; rows kept 90 days for dispute/audit then purged by scheduled job (no TTL index so disputes can still read them until job runs). |
| Offers | `deliveryoffers` | 1 year for matching / penalty appeals. |
| Events / disputes / penalties / RTO | `deliveryevents`, `deliverydisputes`, `riderpenalties`, `rtocases` | Append-only / audit retained 7 years; corrections only via reversing ledger entries. |
| Financial | `riderledgerentries`, `riderpayouts`, `ridersubscriptions`, `codcollections` | 7 years (finance/tax); COD is disabled in Phase 1 (D7) but collections are pre-provisioned. |
| Slots / pricing rules / zones | `deliveryslots`, `deliverypricingrules`, `servicezones` | Slots aggregated after 1 year; pricing/zone rules never deleted because quotes snapshot them. |

Purges for non-TTL collections are implemented as scheduled jobs in later chunks using these rules; the TTL index is the only automatic deletion at Track 0.

## 4. Migration runner

```powershell
cd car-rental-backend
npm run delivery:migrate:plan             # offline: print 25 collections / 60 indexes / 85 ops
npm run delivery:migrate:rollback-check   # offline: every op declares matching rollback
npm run delivery:migrate:dry-run          # connects, prints pending work + index conflicts; NO writes
npm run delivery:migrate:up               # create missing collections + indexes, write ledger (idempotent)
npm run delivery:migrate:verify           # fails exit 1 on any missing/mismatched collection/index
node scripts/delivery-migrations.js down --confirm   # rollback (requires --confirm; refuses otherwise)
```

URI resolution: `--uri=<mongo-uri>` arg -> `MONGODB_URI` env -> `.env` -> `mongodb://localhost:27017/car-rental`.

Runner behavior details:
- `up` is idempotent: re-running creates nothing new, `createIndexes` succeeds when definitions match, and the ledger unions `createdCollections` with `$addToSet` so a later rollback still knows which collections this migration created.
- Ledger document `{ migrationId, appliedAt, updatedAt, checksum, createdCollections, createdAt }` stored in `deliverymigrations`.
- `down --confirm` drops the manifest's indexes from existing collections, then drops only collections recorded in `createdCollections` (pre-existing collections are preserved), then removes the ledger row. Without `--confirm` it exits 2 and changes nothing.
- `dry-run` and `verify` detect conflicts where an existing index has the same name but a different key/unique/partial/TTL definition.

## 5. Staging dry-run procedure

1. Take/copy the staging backup (`npm run backup:mongo` or snapshot) and restore into a staging/staging-copy database.
2. Point `--uri` at the staging copy (never production) and run `node scripts/delivery-migrations.js dry-run --uri=<staging-copy-uri>`; expect no conflicts because these 25 collections are new.
3. Run `up --uri=<staging-copy-uri>`, then `verify --uri=<staging-copy-uri>` -> expect `VERIFY OK`.
4. Sanity-check index usage with `db.deliveryassignments.getIndexes()` / `db.riderlocations.getIndexes()` and confirm `ttl_riderlocations_at.expireAfterSeconds = DELIVERY_LOCATION_RETENTION_DAYS * 86400`.
5. Rollback rehearsal: `down --confirm --uri=<staging-copy-uri>` -> `verify` must fail with missing collection/index list; re-run `up` + `verify` to restore.
6. Only then apply to production during the release window (`dry-run` -> `up` -> `verify`).
7. Rollback in production: `down --confirm` is safe only while no delivery data exists; after launch prefer reverting the app and leaving additive collections in place, or drop only unused collections after a backup.

## 6. Verification evidence (local run, 19 Dec 2026)

On local MongoDB 8.3.4 with a throwaway database (`wh_delivery_migration_verify2`, dropped afterwards):
- `plan`: `Collections: 25, indexes: 60, ops: 85`
- `rollback-check`: `Rollback check OK: all 85 migration ops declare a matching rollback action.`
- `dry-run`: `collections to create: 25, indexes to create: 60, indexes already matching: 0` -> no conflicts, no writes
- `up`: `UP applied: 25 collections ensured (25 created), 60 indexes ensured.`
- `verify`: `VERIFY OK: 25 collections and 60 indexes match the manifest (incl. unique partial assignment/subscription indexes + location TTL).`
- second `up` (idempotency): `0 created, 60 indexes ensured` -> `verify` still OK
- DB-level probes:
  - second active assignment for same **rider** rejected with `E11000`
  - second active assignment for same **job** rejected with `E11000`
  - after marking the first assignment `isActive: false`, the rider accepts a new job successfully (`activeCount = 1`)
  - second `status: 'active'` subscription for same rider rejected with `E11000`; expired row allowed
  - `ttl_riderlocations_at` has `expireAfterSeconds: 2592000` (30d), key `{ at: 1 }`
- `down` without `--confirm`: refused, exit 2
- `down --confirm`: `60 indexes dropped, 25 migration-created collections dropped (pre-existing collections kept)`
- `verify` after rollback: failed with 25 problem(s), exit 1 (as expected)
- re-`up` + `verify`: OK

## 7. Notes for later chunks

- Chunk 2.5/3.1/5.x schemas must include `isActive` on `deliveryAssignments` and maintain it transactionally; add a schema-level test asserting this invariant.
- Chunk 1.1 is done: 19,586 rows seeded into `pincodecentroids` (`npm run seed:pincode-centroids`, idempotent) and geo 2dsphere/H3 indexes added for `pincodecentroids` + `marketplace_listings` (see `docs/delivery/GEO-DATA.md` for the 26/66/92 verification run and `backfill:listing-geo`).
- Any new index must be added to `delivery-index-manifest.ts` (with purpose + rollback via ops) and re-verified with `dry-run`/`verify`; never create indexes ad hoc on the production database.
- Chunk 5.7 adds only document fields to `ridersubscriptions` (`countedJobIds`, `lastJobCompletedAt`) and `riders` (`usageCountedJobIds`, `lastJobCompletedAt`) for idempotent fair-use usage; no collections/indexes/ops change (manifest stays 33 collections / 88 indexes / 121 ops).
- Chunk 5.8 adds document fields to `deliveryjobs` (`pickupOtpHash`, `dropOtpHash`, `pickupOtpExpiresAt`, `dropOtpExpiresAt`, `pickupOtpAttempts`, `dropOtpAttempts`, assignment snapshot fields) and `deliverystops` (`otpHash`), and implements the `proofofdelivery` model against the manifest collection/indexes already present (`ix_proofofdelivery_job_stage`, `ix_proofofdelivery_job_image_hash`, `ix_proofofdelivery_captured_at`). No collections/indexes/ops change (manifest stays 33 collections / 88 indexes / 121 ops); no new migration op required. `imageHash` on `proofofdelivery` is reserved for Chunk 6.2 image hashing/duplicate detection.
- Chunk 5.9 implements the `riderledgerentries`, `riderpenalties` and `riderpayouts` models against the manifest collections/indexes already present (`ux/ix` ledger entry/idempotency/statement indexes, penalty id + rider/status/created indexes, payout id + company/status/created indexes) and adds document fields to `riders` (`ledgerBalance`, `lifetimeEarnings`, `lifetimePenalties`, `totalPaidOut`, `lastPayoutAt`, `payoutMethod`, `payoutDestinationMasked`). No collections/indexes/ops change (manifest stays 33 collections / 88 indexes / 121 ops); no new migration op required. Ledger is append-only (no update/delete path); deductions/reversals are new entries.
- Chunk 5.10 adds a new collection `ridernotifications` (tenant-scoped, in-app rider inbox + reminder dedupe) with indexes `ux_ridernotifications_notification_id` (unique), `ix_ridernotifications_company_rider_created` and `ix_ridernotifications_company_rider_read` -> **34 collections / 91 indexes / 125 ops**; rollback check OK. Reminder job `delivery-rider-reminders` is a scheduler/queue maintenance job, not a schema migration.
- Chunk 6.1 adds only document fields to `deliveryjobs` for handover OTP delivery/consume state (`pickupOtpSentAt`, `dropOtpSentAt`, `pickupOtpChannel`, `dropOtpChannel`, `pickupOtpResendCount`, `dropOtpResendCount`, `pickupOtpConsumedAt`, `dropOtpConsumedAt`); raw OTPs are never stored. No collection/index/op change (manifest stays 34 collections / 91 indexes / 125 ops).
- Chunk 6.2 adds a new collection `proofmedia` (tenant-scoped proof photo/signature metadata + hashes; raw bytes live in private storage only) with indexes `ux_proofmedia_media_id` (unique), `ix_proofmedia_company_job_stage_uploaded`, `ux_proofmedia_company_image_hash` (unique duplicate-image guard per tenant), `ix_proofmedia_uploaded_at` (orphan cleanup sweep) -> **35 collections / 95 indexes / 130 ops**; rollback check OK. `proofofdelivery` fields/indexes unchanged; `imageHash` is now populated from linked uploaded media. Orphan cleanup job `delivery-proof-cleanup` is a scheduler/queue maintenance job, not a schema migration.
- Chunk 6.3 adds only additive document fields on existing legacy collections (`inspections.batteryLevel`, `inspections.selfDrive`, `bookings.damageEvidence`) for self-drive 360 inspection/e-sign/damage evidence; no collection/index/op change (manifest stays 35 collections / 95 indexes / 130 ops); rollback OK.
- Chunk 6.4 adds a new collection `equipmentshifts` (tenant-scoped commercial equipment shift proof: hour-meter start/end photos + readings, operator/attachment checks, geofence snapshot, pings/activity timers, shift log, dispute evidence bundle hash) with indexes `ux_equipmentshifts_shift_id` (unique), `ix_equipmentshifts_company_booking`, `ix_equipmentshifts_company_vehicle_status`, `ix_equipmentshifts_company_site_status` -> **36 collections / 99 indexes / 135 ops**; rollback check OK.
- Chunk 6.5 implements `codcollections` ledger (existing collection; adds `ix_codcollections_company_rider_status`) and adds new collection `codremittances` with `ux_codremittances_remittance_id` (unique), `ux_codremittances_company_ref` (unique per tenant remittanceRef), `ix_codremittances_company_rider_recorded`, `ix_codremittances_company_status_recorded` -> **37 collections / 104 indexes / 141 ops**; rollback check OK. Additive `deliveryjobs` fields `codOtpConfirmedAt`, `codCollectionStatus`, `codCollectionId`; no other collection changes.
- Chunk 6.6 adds additive fields to `rtocases` (existing collection): `returnOtpHash`, `returnOtpExpiresAt`, `returnOtpAttempts`, `returnOtpSentAt`, `returnOtpConsumedAt`, `returnOtpChannel`, `returnOtpRequired`, `waitingFee`, `refundQuote`, `feeBreakdown`, `returnFare`, `noShowFee` (hash-only OTP; raw OTP never stored) and one index `ix_rtocases_company_status_created` on `{ companyId: 1, status: 1, createdAt: -1 }` for the admin RTO/no-show queue -> **37 collections / 105 indexes / 142 ops**; rollback check OK. No new collections; no legacy collection schema change beyond additive `edgeCase`/JSON fields already present on `deliveryjobs`.
- Chunk 6.7 implements the `deliverydisputes` model against the existing manifest collection (dispute lifecycle/evidence/SLA/resolution/refund-reserve quote/penalty link/timeline; binary evidence stays private in `StorageProvider`) and adds one index `ix_deliverydisputes_company_job_created` on `{ companyId: 1, jobId: 1, createdAt: -1 }` for job dispute history/duplicate-open checks -> **37 collections / 106 indexes / 143 ops**; rollback check OK. Existing indexes `ux_deliverydisputes_dispute_id` and `ix_deliverydisputes_company_status_sla` unchanged; maintenance job `delivery-dispute-sla` is a scheduler/queue job, not a schema migration.

- Chunk 7.1 admin live ops board reads existing `deliveryjobs` (status/created index), `rideravailability` (company/status/heartbeat index), `riders` and `servicezones` collections only; it adds no collections, fields or indexes (manifest stays **37 collections / 106 indexes / 143 ops**; rollback check OK). The live projection is computed on request from tenant-scoped rows with configurable SLA env thresholds; no migration op required.
- Chunk 7.2 adds only additive `riders` document fields for admin KYC review metadata (`kycReviewNote`, `kycReviewedAt`, `kycReviewedBy`); no collection/index/op changes (manifest stays **37 collections / 106 indexes / 143 ops**; rollback OK). Admin rider directory/detail reads existing `riders`, `rideravailability`, `riderdocuments`, `ridervehicles`, `ridersubscriptions`, `riderdevices`, `riderpenalties` collections/indexes; rider plans and payout batches reuse existing Chunk 5.5/5.9 collections/indexes and endpoints.
- Chunk 7.3 adds no collections, fields or indexes (manifest stays **37 collections / 106 indexes / 143 ops**; rollback OK). The new seller delivery jobs endpoint (`GET /api/v1/seller/delivery/jobs`) reads existing `deliveryjobs` (`ix_deliveryjobs_company_status_created` / `ix_deliveryjobs_assigned_rider_status`) and `marketplace_sellers` collections only; no migration op required.
- Chunk 7.4 adds two collections: `deliveryfraudevents` (append-only fraud/spoof/abuse evidence; HMAC hashes + masked metadata only, no raw PII) with `ux_deliveryfraudevents_event_id`, `ix_deliveryfraudevents_company_created`, `ix_deliveryfraudevents_company_rider_action_created`, `ix_deliveryfraudevents_company_identifier_action_created`; and `deliveryfraudblacklist` (tenant-scoped HMAC hash + masked identifier blacklist, reactivatable; raw values never stored) with `ux_deliveryfraudblacklist_entry_id`, `ux_deliveryfraudblacklist_company_type_hash` (unique), `ix_deliveryfraudblacklist_company_active_type`, `ix_deliveryfraudblacklist_company_created` -> **39 collections / 114 indexes / 153 ops** (was 37/106/143; rollback OK). Additive `deliveryassignments.deviceId` field (no index) binds the accepting device for mid-job device-change guards; no legacy data rewrite required.
- Chunk 7.5 adds no collections, fields or indexes (manifest stays **39 collections / 114 indexes / 153 ops**; rollback OK). Observability uses in-process bounded metrics/traces plus read-only aggregation of existing `outboxevents`, notification queue state/DLQ (in-process + `ridernotifications` dedupe), and payout reconciliation over existing `riderpayouts`/`riderledgerentries`/`riders`; no migration op required.
- Chunk 7.6 adds no collections, fields or indexes (manifest stays **39 collections / 114 indexes / 153 ops**; rollback OK). New scheduled jobs `delivery-outbox-replay`, `delivery-payout-reconcile`, `delivery-cod-reconcile` reuse existing `outboxevents`, `tenant-webhooks`, `tenants`, `riderpayouts`, `riderledgerentries`, `riders`, `codcollections`, `codremittances` collections/indexes; the load/chaos harness creates/drops its own throwaway scratch database and persists no application data.
- Chunk 7.7 adds no collections, fields, indexes or migration ops (manifest stays **39 collections / 114 indexes / 153 ops**; rollback OK). It adds only Playwright specs (`ui-delivery-multi-context.spec.ts`, `manual-delivery-multi-context-tour.spec.ts`, shared in-memory test helper) and quality-gate/config/CI wiring; all browser state is mocked in-memory.
- Chunk 8.1 adds additive document fields only to `deliverypaymentintents` (`paymentReference`, `paymentEventId`, `paidAt`, `failedAt`, `failureReason`) and `deliveryledgerentries` (`postedAt`, `paymentReference`, `paymentEventId`) for verified live webhook settlement; no collections, indexes or migration ops change (manifest stays **39 collections / 114 indexes / 153 ops**; rollback OK). OpenAPI counts stay **123 routes / 107 paths / 149 schemas** (optional Razorpay webhook headers documented; frontend delivery types regenerated). Refund/readiness rules are pure modules/scripts only; no new collection for refunds/evidence (external evidence remains file/store references).
- Chunk 8.2 adds no collections, fields or indexes (manifest stays **39 collections / 114 indexes / 153 ops**; rollback OK). New scheduled `delivery-kyc-maintenance` (15m) is scheduler/queue only.
- Chunk 8.1 remaining platform pieces add additive `riders` field `payoutDetails` (encrypted payout destination details; `payoutMethod`/`payoutDestinationMasked` snapshots already present from 5.9) and no collections/indexes/ops change (manifest stays **39 collections / 114 indexes / 153 ops**; rollback OK). OpenAPI counts are **123 routes / 107 paths / 150 schemas** (+1 schema `RiderPayoutDestinationDto`; rider profile/me payout fields; frontend delivery types regenerated). `HttpUpiQrAdapter`/`HttpRiderPayoutAdapter` and readiness rules are pure adapters/env checks with no collection for evidence (external finance/GST/escrow/refund policy refs remain file/store references).
- Chunk 8.3 adds no collections, fields, indexes or migration ops (manifest stays **39 collections / 114 indexes / 153 ops**; rollback OK). Live routing/map/geocoding adapters, daily budget guard and `verify:delivery-maps` consume env/provider config only; no schema for budgets/evidence (daily counters are process-local; budget approval refs are external file/store references). OpenAPI counts stay **123 routes / 107 paths / 150 schemas** (no route/DTO changes).
- Chunk 8.4 adds no collections, fields, indexes or migration ops (manifest stays **39 collections / 114 indexes / 153 ops**; rollback OK). Live push/OTP/SMS-WhatsApp DLT adapters and `verify:delivery-messaging` use existing provider interfaces/env config only; no new storage for delivery receipts or DLT templates (external provider/gateway evidence remains file/store references). OpenAPI counts stay **123 routes / 107 paths / 150 schemas** (no route/DTO changes).
- Chunk 8.5 adds no collections, fields, indexes or migration ops (manifest stays **39 collections / 114 indexes / 153 ops**; rollback OK). It is a frontend-only rider GPS policy/tracker/native bridge + shift panel reusing the existing `/rider/location` route and `riderlocations`/`rideravailability` schemas; OpenAPI stays **123 routes / 107 paths / 150 schemas**. Native wrapper/store artifacts are external and add no backend migration.
- Chunk 8.6 adds no collections, fields, indexes or migration ops (manifest stays **39 collections / 114 indexes / 153 ops**; rollback OK). `compliance-readiness.rules.ts` and `verify:delivery-compliance` are env-reference readiness checks only (no new storage; external legal/insurance refs and signed documents stay file/store references). OpenAPI stays **123 routes / 107 paths / 150 schemas** (no route/DTO changes).
- Chunk 8.7 adds no collections, fields, indexes or migration ops (manifest stays **39 collections / 114 indexes / 153 ops**; rollback OK). `launch-gates.rules.ts` and `verify:delivery-launch-gates` aggregate existing env/reference readiness reports only (no new storage; operational evidence refs stay file/store references). OpenAPI stays **123 routes / 107 paths / 150 schemas** (no route/DTO changes). Rollback rehearsal evidence must still be produced externally under `docs/RELEASE-ROLLBACK.md`.
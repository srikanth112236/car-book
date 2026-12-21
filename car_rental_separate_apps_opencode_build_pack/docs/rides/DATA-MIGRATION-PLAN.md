# Local Rides Data & Index Migration Plan (Phase 0.4)

Date: 20 Dec 2026
Status: **Manifest + migration runner + lint spec landed. No Mongoose schemas/controllers yet; Phase 1+ schemas must use these collection names and the migration runner creates collections/indexes.**

Source of truth: `car-rental-backend/src/rides/schemas/rides-index-manifest.ts`
Runner: `car-rental-backend/scripts/rides-migrations.js` (`npm run rides:migrate:*`)
Spec: `src/rides/schemas/rides-index-manifest.spec.ts`

Current manifest: **24 collections / 98 indexes / 122 migration ops** (each collection + index has a matching rollback op). Phase 4.1 added `ride_payment_intents` (5 indexes); Phase 4.2 adds no collection/index (QR state is stored on the existing ride payment snapshot); Phase 4.3 added `ride_webhook_events` (7 indexes: unique `dedupeKey` for exactly-once ingestion, queue claim, tenant listing, ride lookup, provider-order correlation and DLQ sweep); Phase 5.1 added `rider_linked_accounts` (3 indexes: unique `(companyId, riderId)`, provider account lookup, tenant KYC status review); Phase 5.5 added `settlement_provider_report_entries` (5 indexes: unique `reportEntryId`, unique `(companyId, provider, providerEntryId)`, tenant date/status, provider reference and transfer lookup) and `settlement_bank_credits` (4 indexes: unique `bankCreditId`, unique `(companyId, bankReference)`, tenant credit date and provider reference lookup); Phase 5.6 added `settlement_manual_payout_batches` (4 indexes: unique `batchId`, unique `idempotencyKey`, tenant status listing and tenant zone listing; per-zone `launchConfig` is an unindexed additive object field on the existing `ridezones` collection); Phase 6.1 added `customer_pass_usages` (3 indexes: unique `usageId`, unique `(companyId, customerId, istMonthKey)`, tenant month/updated listing) and implemented the already-declared `customer_passes` schema/indexes (4 indexes incl. unique partial active pass per customer). Phase 6.2 adds no collection or index (role/permission/flag/env-only enforcement); `ride_quotes.customerId` is an unindexed additive field on the existing `ride_quotes` collection used to bind pass-waived quotes to the entitlement-holding customer. Phase 6.3 added `ride_penalties` (new collection + 4 indexes: unique `penaltyId`, unique `penaltyKey` dedupe per company/ride/type, `(companyId, riderId, status, createdAt)` rider/appeal lookup, `(companyId, status, createdAt)` admin queue); zone `cancellationPolicy` v2 fields (`customerFeeMatrix`, `driverPenaltyPolicy`, wrong-way evidence fields) live in the existing unindexed `ridezones.cancellationPolicy` object and are snapshotted into `rides.cancellationPolicy`. Phase 6.4 adds no collection or index (manifest unchanged 22 collections / 94 indexes / 116 ops): `rides.pickupCompensation`, `rides.fareFinalization`, `rides.fareSnapshot.lineItems` and `ride_disputes.evidenceSnapshot` / `evidenceSnapshotHash` / `resolutionSnapshot` are unindexed additive object/string fields on existing collections; `rides.dispatch.zoneSnapshot.fallbackDistanceAllowed` is an unindexed additive boolean snapshot used to gate approximate pickup routing evidence. Phase 6.5 adds two collections: `ride_safety_events` (3 indexes: unique `eventId`, `(companyId, type, status, createdAt)`, `(companyId, rideId, createdAt)`) for SOS alert/location snapshots and `ride_customer_preferences` (1 index: unique `(companyId, customerId)`) for the minimal stored-only preferences profile; `rides.chatMessages` / `rides.callSessions` / `rides.safety` / `rides.smoothDriverSignals` / `rides.smoothDriverSummary` and `rides.rating*` fields are unindexed additive fields on the existing `rides` collection.

---

## 1. Collections and indexes

| Collection | Domain | Key indexes |
|---|---|---|
| `ridezones` | rides | unique `(companyId, zoneId)`; `(companyId, active)`; `(companyId, pincodes)`; `(companyId, city, tier)` |
| `ride_ratecards` | rides | unique `(companyId, rateCardId, version)`; `(companyId, zoneId, vehicleClass, active, effectiveFrom)`; `(companyId, cityTier, vehicleClass, active)` |
| `ride_quotes` | rides | unique `quoteId`; unique `tokenHash`; `(companyId, createdAt)`; TTL `expiresAt` after retention days (default 90, max 365) |
| `rides` | rides | unique `rideId`; `(companyId, status, createdAt)`; `(companyId, customerId, createdAt)`; `(zoneId, status)`; `('assignment.riderId', status)`; `(companyId, createdAt)` |
| `ride_offers` | rides | unique `offerId`; `(rideId, status)`; `(riderId, status)`; `(expiresAt)` |
| `ride_assignments` | rides | unique `assignmentId`; **unique partial** `rideId` / `riderId` / `vehicleId` where `isActive: true`; `(rideId, createdAt)`; `(riderId, createdAt)` |
| `ride_financials` | rides | unique `rideId`; `(companyId, completedAt)`; `(companyId, riderId, completedAt)`; `(companyId, paymentMode, paymentStatus)`; `(riderId, istDayKey)` |
| `ride_payment_intents` | rides | unique `intentId`; unique `(companyId, rideId, mode)`; `(providerOrderId)`; `(companyId, rideId)`; `(companyId, status)` |
| `ride_webhook_events` | rides | unique `dedupeKey` (`scheme:eventId`); `(eventId)`; `(status, nextAttemptAt, createdAt)`; `(companyId, status, createdAt)`; `(companyId, rideId, createdAt)`; `(providerOrderId)`; `(status, deadLetteredAt)` |
| `mobility_ledger_entries` | rider | unique `entryId`; **unique idempotency** `(riderId, referenceType, referenceId, type)`; `(companyId, riderId, occurredAt)`; `(companyId, rideId)`; `(companyId, type, occurredAt)` |
| `ride_daily_counters` | rider | unique `(riderId, istDayKey)`; `(companyId, istDayKey)` |
| `rider_compliance_states` | rider | unique `(companyId, riderId)`; `(companyId, paymentPolicy)`; `(companyId, updatedAt)` |
| `customer_passes` | customer | unique `passId`; **unique partial** `(companyId, customerId)` where `isActive: true`; `(companyId, customerId, createdAt)`; `(companyId, status, periodEnd)` |
| `customer_pass_usages` | customer | unique `usageId`; unique `(companyId, customerId, istMonthKey)`; `(companyId, istMonthKey, updatedAt)` |
| `settlement_transfers` | settlement | unique `transferId`; unique `idempotencyKey`; `(companyId, status, createdAt)`; `(companyId, riderId, createdAt)`; `(companyId, rideId)`; `(providerReference)` |
| `settlement_provider_report_entries` | settlement | unique `reportEntryId`; unique `(companyId, provider, providerEntryId)`; `(companyId, reportDate, status)`; `(companyId, providerReference)`; `(companyId, transferId)` |
| `settlement_bank_credits` | settlement | unique `bankCreditId`; unique `(companyId, bankReference)`; `(companyId, creditDate)`; `(companyId, providerReference)` |
| `settlement_manual_payout_batches` | settlement | unique `batchId`; unique `idempotencyKey`; `(companyId, status, createdAt)`; `(companyId, zoneId, createdAt)` |
| `ride_disputes` | rides | unique `disputeId`; `(companyId, status, createdAt)`; `(companyId, rideId)`; `(companyId, riderId)` |
| `ride_safety_events` | rides | unique `eventId`; `(companyId, type, status, createdAt)`; `(companyId, rideId, createdAt)` — SOS alert/location snapshot + ops ack/resolve, no raw phones |
| `ride_customer_preferences` | customer | unique `(companyId, customerId)` — minimal quiet/AC/extra-luggage profile stored for later |
| `rider_linked_accounts` | rider | unique `(companyId, riderId)`; `(provider, providerAccountId)`; `(companyId, kycStatus, updatedAt)` — raw bank/UPI/account-holder values encrypted at rest, only masked destination persisted for display |
| `ride_penalties` | rider | unique `penaltyId`; unique `penaltyKey` (company/ride/type); `(companyId, riderId, status, createdAt)`; `(companyId, status, createdAt)` — penalty + appeal records, ledger reversals append-only |
| `ride_idempotency_keys` | rides | unique `(scope, keyHash)`; TTL `expiresAt` (0s -> delete at expiry, default 24h, clamp 1-168h via `RIDE_IDEMPOTENCY_TTL_HOURS`); `(createdAt)` |
| `ridemigrations` (reference, created by runner) | rides | migration ledger (`RIDE_REFERENCE_COLLECTIONS`) |

(The 8 roadmap-required collection names are all present: `rides`, `ridezones`, `ride_ratecards`, `ride_financials`, `mobility_ledger_entries`, `rider_compliance_states`, `customer_passes`, `settlement_transfers`.)

---

## 2. Locked index rules

- **Zero double-booking:** `ride_assignments` keeps `isActive=true` exactly while status is one of `RIDE_ACTIVE_ASSIGNMENT_STATUSES` (`driver_assigned`, `en_route_pickup`, `arrived_pickup`, `in_progress`, `arrived_drop`, `payment_pending`); unique partial indexes allow one active ride, one active driver and one active vehicle. `isActive=false` (or unset) on terminal/reassigned rows.
- **Equality-style partial filters only** (`{ isActive: true }`) for MongoDB portability; no `$in`/`$exists` in partial filters.
- **Exactly-once money:** `mobility_ledger_entries` unique `(riderId, referenceType, referenceId, type)`; `ride_financials` unique `rideId`; `settlement_transfers` unique `transferId` + `idempotencyKey`.
- **Slab counters:** `ride_daily_counters` unique `(riderId, istDayKey)` with atomic `$inc` for slab position/online counters.
- **Single active pass per customer:** `customer_passes` unique partial `(companyId, customerId)` where `isActive: true`.
- **One-time quotes:** `ride_quotes` unique `quoteId` + `tokenHash`; raw quote token never stored; TTL purge after expiry + retention window.
- **Idempotency:** `ride_idempotency_keys` unique `(scope, keyHash)`, TTL on `expiresAt`; webhook dedupe uses provider event id stored in payment/settlement process records (same pattern).
- **Retention:** finance/ledger/settlement/financial/pass billing records 8 years, assignment/dispute/offer/counter audit windows documented per collection; schemas must not include contradicting TTL indexes.
- **Schema convention (Phase 1+):** Mongoose schemas must pass `{ collection: '<name>' }` matching this manifest; index names/keys must match (or be added to this manifest + spec together).

---

## 3. Runner commands

From `car-rental-backend`:

```powershell
npm run rides:migrate:plan             # print collections/indexes/ops (17 / 74 / 91)
npm run rides:migrate:rollback-check   # every op has a matching rollback action
npm run rides:migrate:dry-run          # needs MongoDB; no writes, reports conflicts
npm run rides:migrate:up               # create collections/indexes + record in ridemigrations
npm run rides:migrate:verify           # verify manifest matches DB
# node scripts/rides-migrations.js down --confirm   # destructive: drops recorded migration-created collections
```

Runner defaults to `MONGODB_URI` (or `.env`) and never drops data without `--confirm`.

## 4. Environment additions (planned for Phase 1 .env.example wiring)

| Env var | Purpose |
|---|---|
| `RIDE_QUOTE_RETENTION_DAYS` | Days after `expiresAt` before quote rows are TTL-purged (default 90, max 365) |
| `RIDE_IDEMPOTENCY_TTL_HOURS` | Idempotency record TTL hours (default 24, clamp 1-168) |

## 5. Verification evidence (Phase 0.4)

- `npx jest --runInBand "src/rides"` -> 5 suites / 50 tests passed (includes index manifest lint).
- `node scripts/rides-migrations.js plan` -> 14 collections, 59 indexes, 73 ops.
- `node scripts/rides-migrations.js rollback-check` -> all 73 ops have matching rollback.
- Actual Mongo `dry-run/up/verify` not executed in this pass (no Mongo instance in this environment); manifest/spec verified statically.

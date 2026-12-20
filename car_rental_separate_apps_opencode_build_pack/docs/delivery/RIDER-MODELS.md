# Rider & Dispatch Models + Eligibility Fields + Geo Indexes (Chunk 3.1)

Date: 19 Dec 2026
Status: **Track 3 / Chunk 3.1 complete - riders, riderAvailability, deliveryAssignments, deliveryOffers models + eligibility fields + H3/2dsphere + unique partial active-assignment indexes verified at DB level**

Sources of truth:
- Rider schema: `car-rental-backend/src/delivery/riders/schemas/rider.schema.ts`
- Rider availability schema/geo helper: `car-rental-backend/src/delivery/riders/schemas/rider-availability.schema.ts`
- Assignment schema/status helpers: `car-rental-backend/src/delivery/dispatch/schemas/delivery-assignment.schema.ts`
- Offer schema/status helpers: `car-rental-backend/src/delivery/dispatch/schemas/delivery-offer.schema.ts`
- Modules: `src/delivery/riders/delivery-riders.module.ts`, `src/delivery/dispatch/delivery-dispatch.module.ts` (registered in `AppModule`)
- Manifest: `src/delivery/schemas/delivery-index-manifest.ts`
- Unit/schema tests: `src/delivery/riders/delivery-rider-models.spec.ts`
- Real DB verifier: `car-rental-backend/scripts/verify-rider-models.js`

---

## 1. Collections / models

### `riders` (`Rider`)
Profile + dispatch-eligibility snapshot (manifest indexes only: `ux_riders_company_phone` unique `{companyId, phone}`, `ix_riders_company_status`, `ix_riders_company_kyc`).

- Identity/PII: `riderId`, `companyId`, `phone` (10-digit Indian mobile pattern), `phoneVerifiedAt?`, `fullName?`, `email?`, `city?`, `emergencyContact? {name, phone}`, `lastLoginAt?`, `lastActiveAt?`.
- Onboarding/KYC: `status` (`pending_kyc|active|suspended|inactive|blocked`, default `pending_kyc`), `onboardingStatus` (`registered|pending_kyc|active|suspended`), `kycStatus` (`pending|under_review|approved|rejected|expired`), `kycVerifiedAt?`, `kycRejectionReason?`.
- Document/vehicle eligibility fields: `documentsVerified` (default false), `documentsExpireAt?`, `activeVehicleId?`, `vehicleClasses[]` (enum `2W|3W|TEMPO|MINI_TRUCK|TRUCK`), `zoneIds[]`.
- Gate/cooldown fields: `suspended` (default false), `suspendedAt?`, `suspendedUntil?`, `suspensionReason?`, `cooldownUntil?`, `penaltyHoldUntil?`, `supportBlocked` (default false).
- Subscription snapshot for the dispatch gate (authoritative rows live in `ridersubscriptions`, Track 5): `subscriptionStatus` enum `none|scheduled|active|renewal_due|grace|past_due|expired|cancelled_at_period_end|admin_suspended` default `none`, `subscriptionPlanCode?`, `subscriptionExpiresAt?`, `subscriptionGraceEndsAt?`, `jobQuotaFairUse?`, `jobsUsedInPeriod` default 0.
- Performance signals for matching/penalties: `rating` 0–5 default 0, `ratingCount`, `acceptanceRate` 0–100, `completionRate` 0–100, `completedJobs`, `cancelledJobs`.
- Validation: phone regex + enum/range checks tested; safe defaults ensure a new rider is not accidentally eligible (`pending_kyc`, docs false, suspended false, plan none, rates 0).

### `rideravailability` (`RiderAvailability`)
Presence + current location (one row per rider). Manifest indexes:
- `ux_rideravailability_rider` unique `{riderId:1}`
- `ix_rideravailability_company_status_heartbeat` `{companyId:1,status:1,lastHeartbeatAt:1}`
- **new Chunk 3.1 geo/H3 indexes**: `ix_rideravailability_geo_2dsphere` `{geo:'2dsphere'}`, `ix_rideravailability_h3r9` `{h3r9:1}`, `ix_rideravailability_h3r8` `{h3r8:1}`

Fields: `riderId`, `companyId`, `status` (`ONLINE|IDLE|BUSY|OFFLINE|PAUSED`, default `OFFLINE`), `acceptingJobs` default false, `since` default now, `lastHeartbeatAt?`, `lastLocationAt?`, `lat?` (-90..90), `lng?` (-180..180), `geo? {type:'Point',coordinates:[lng,lat]}`, `h3r9?`, `h3r8?`, `accuracyM?` 0–5000, `heading?` 0–360, `speedKph?` 0–300, `batteryPct?` 0–100, `platform?` (`pwa|android|ios`), `stale` default false, `lastSeq?` (null default; out-of-order ping guard for Track 4).

- `buildRiderAvailabilityGeo(lat,lng)` validates coordinate bounds and returns GeoJSON `[lng,lat]` + H3 r8/r9 cells (`h3-js` via `h3CellPair`).
- `pre('validate')` hook auto-derives `geo`, `h3r8`, `h3r9` from `lat`/`lng` when not explicitly supplied; explicit values are preserved; invalid coordinates fail validation and skip derivation.

### `deliveryassignments` (`DeliveryAssignment`)
Assignment + lease history. Manifest indexes exact:
- `ux_deliveryassignments_active_job` unique partial `{jobId:1}` where `{isActive:true}`
- `ux_deliveryassignments_active_rider` unique partial `{riderId:1}` where `{isActive:true}`
- `ix_deliveryassignments_job_created` `{jobId:1,createdAt:-1}`
- `ix_deliveryassignments_rider_created` `{riderId:1,createdAt:-1}`

Fields: `assignmentId`, `companyId`, `jobId`, `riderId`, `offerId?`, `vehicleId?`, `status` enum of 7 active statuses (`assigned`, `accepted`, `en_route_pickup`, `arrived_pickup`, `picked_up`, `in_transit`, `arrived_drop`) + 6 terminal statuses (`delivered`, `completed`, `cancelled`, `reassigned`, `expired`, `failed`), `isActive` default true, `leaseToken?`, `leaseIssuedAt?`, `leaseExpiresAt?`, `leaseRevokedAt?`, `assignedAt` default now, `acceptedAt?`, `pickedUpAt?`, `deliveredAt?`, `endedAt?`, `assignedBy?`, `reassignmentReason?`, `version` default 0.
- `pre('validate')` synchronizes `isActive = isActiveAssignmentStatus(status)` so active statuses are indexed by the partial unique indexes and terminal statuses are excluded (historical rows can repeat per job/rider).
- Exports `ASSIGNMENT_ACTIVE_STATUSES` (asserted equal to manifest `DELIVERY_ACTIVE_ASSIGNMENT_STATUSES`), `ASSIGNMENT_TERMINAL_STATUSES`, `ASSIGNMENT_STATUSES`, `isActiveAssignmentStatus`, `isTerminalAssignmentStatus`.

### `deliveryoffers` (`DeliveryOffer`)
Dispatch offer snapshot. Manifest indexes exact:
- `ux_deliveryoffers_offer_id` unique `{offerId:1}`
- `ix_deliveryoffers_job_status` `{jobId:1,status:1}`
- `ix_deliveryoffers_rider_status_expiry` `{riderId:1,status:1,expiresAt:1}`

Fields: `offerId`, `companyId`, `jobId`, `riderId`, `score` default 0, `scoreBreakdown` object, `wave` 1–10 default 1, `expiresAt` required, `sentAt` default now, `respondedAt?`, `acceptedAt?`, `cancelledAt?`, `status` (`sent|accepted|declined|expired|cancelled`, default `sent`), `declineReason?` (`too_far|vehicle_issue|personal|fare_too_low|unsafe_item|other`), `declineNote?`, `cancelReason?`, `deviceId?`, `offerSnapshot` object (upfront pickup/drop area, distance, fare, earnings, weight, item type, prepaid mode; no full address/phone), `version` default 0.
- `OFFER_STATUSES`, `OFFER_DECLINE_REASONS`, `isOpenOfferStatus`.

## 2. Manifest extension (Chunk 3.1)

Manifest totals: **30 collections / 80 indexes / 110 ops** (was 30 / 77 / 107). Only additive rideravailability indexes:
- `ix_rideravailability_geo_2dsphere` `{ geo: '2dsphere' }`
- `ix_rideravailability_h3r9` `{ h3r9: 1 }`
- `ix_rideravailability_h3r8` `{ h3r8: 1 }`

`delivery-migrations.js plan` / `rollback-check`: 30 collections, 80 indexes, 110 ops; rollback OK for all 110. Existing `deliveryassignments` unique partial indexes were already in the manifest and now have matching Mongoose schema indexes.

## 3. Verification

| Check | Result |
|---|---|
| `jest delivery-rider-models` | **11 passed** (schema/index parity for 4 collections; rider eligibility defaults/enums/ranges; availability geo/H3 derivation + validation; assignment `isActive` sync/all active+terminal statuses; offer defaults/enums/bounds; DB verifier summary assertions; fallback partial-unique simulator) |
| `node scripts/verify-rider-models.js` | **OK** on local MongoDB (throwaway DB dropped) |
| `jest delivery` | **15 suites / 185 tests passed** |
| `npm run build` | exit 0 |
| `delivery-migrations.js plan` / `rollback-check` | 30 collections / 80 indexes / 110 ops; rollback OK |
| `quality-gate.mjs static` | 3/3 gates green |

### Real MongoDB evidence (`scripts/verify-rider-models.js`)
The verifier connects outside Jest (Jest's VM realm breaks the MongoDB driver's BSON-Map client-metadata handshake), creates a random throwaway DB, initializes the four schemas, asserts DB index shapes, runs the probes and drops the DB. Actual output summary:

```
collections:
  riders: _id_, ix_riders_company_kyc, ix_riders_company_status, ux_riders_company_phone
  rideravailability: _id_, ix_rideravailability_company_status_heartbeat,
    ix_rideravailability_geo_2dsphere, ix_rideravailability_h3r8,
    ix_rideravailability_h3r9, ux_rideravailability_rider
  deliveryassignments: _id_, ix_deliveryassignments_job_created,
    ix_deliveryassignments_rider_created, ux_deliveryassignments_active_job,
    ux_deliveryassignments_active_rider
  deliveryoffers: _id_, ix_deliveryoffers_job_status,
    ix_deliveryoffers_rider_status_expiry, ux_deliveryoffers_offer_id
activeAssignmentConflicts:
  duplicateActiveJobRejected: true      (E11000 ux_deliveryassignments_active_job)
  duplicateActiveRiderRejected: true    (E11000 ux_deliveryassignments_active_rider)
  reassignmentAfterTerminalAllowed: true (cancelled -> isActive=false -> new active allowed)
  concurrentSameJobRiderWinners: 1
  concurrentSameJobRiderLosers: 1       (E11000)
geoQuery:
  near2km: ["rider_1"]; near8km: ["rider_1","rider_2"]; h3r9: "8960145b483ffff" (MG Road, Bengaluru)
result: OK
```

Additional DB-level probes in the verifier: unique rider phone per company (same phone other company allowed, duplicate same company E11000), unique availability row per rider (E11000), `$near` 2dsphere distance query with 2 km / 8 km radius ordering, H3 r9 bucket lookup, unique offerId (E11000) while allowing multiple historical offers for same job/rider, and duplicate active assignment rejected with the exact index name in the error message.

The Jest spec runs this verifier in a child process and asserts its summary when MongoDB is reachable; if MongoDB is unavailable it falls back to manifest/schema-index assertions plus an in-memory partial-unique simulator that asserts the same active job/rider conflict behavior. On this machine the child verifier ran successfully (summary assertions executed, not the fallback).

## 4. Follow-ups
- **Chunk 3.2** hard eligibility gate will consume `Rider` + `RiderAvailability` fields (KYC/docs/subscription/vehicle/zone/online/heartbeat/no-active-job/cooldown checks).
- **Chunk 3.3/3.4/3.5** matching score, wave dispatch offers and atomic accept/lease will use `deliveryoffers` / `deliveryassignments` plus the existing `DeliveryBookingLockService` and Redis lock layer.

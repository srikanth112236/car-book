# Delivery Jobs, Stops, Parcels, State Machine & Outbox (Chunk 2.5)

Date: 19 Dec 2026
Status: **Track 2 / Chunk 2.5 complete - delivery job/stop/parcel models, optimistic state machine, append-only events, transactional outbox**

Sources of truth:
- State table: `car-rental-backend/src/delivery/jobs/delivery-job-state.ts`
- Service: `car-rental-backend/src/delivery/jobs/delivery-job-state.service.ts`
- Module: `car-rental-backend/src/delivery/jobs/delivery-jobs.module.ts`
- Schemas: `car-rental-backend/src/delivery/jobs/schemas/delivery-{job,stop,parcel,event}.schema.ts`
- Outbox enqueue/worker seam: `car-rental-backend/src/common/outbox/outbox.service.ts`
- Tests: `car-rental-backend/src/delivery/jobs/delivery-job-state.spec.ts`

---

## 1. Collections and indexes

All four schemas use the manifest collection names and exact index names/keys (`delivery-index-manifest.ts` parity asserted by test):

| Collection | Model | Key fields | Manifest indexes |
|---|---|---|---|
| `deliveryjobs` | `DeliveryJob` | `jobId`, `jobNumber`, `companyId`, `customerId?`, `customerUserId?`, `sellerId?`, `status`, `pickup`, `drop`, `stops[]`, `parcel`, `vehicleClass`, `schedule`, `pricingSnapshot`, `quoteId?`, `payment`, `assignment`, `proofOfPickup`, `proofOfDrop`, `timeline[]`, `riskFlags[]`, `version`, `eventSequence` | `ux_deliveryjobs_company_number` unique `{companyId, jobNumber}`, `ix_deliveryjobs_company_status_created`, `ix_deliveryjobs_customer_created`, `ix_deliveryjobs_assigned_rider_status` |
| `deliverystops` | `DeliveryStop` | `stopId`, `jobId`, `companyId`, `sequence`, `type` (`pickup`/`drop`), `address`, `geo`, `contact`, `otpHash?`, `status` (`pending`/`arrived`/`completed`/`skipped`/`failed`), `arrivedAt?`, `completedAt?`, `proofRefs[]`, `notes?` | `ux_deliverystops_job_sequence` unique `{jobId, sequence}`, `ux_deliverystops_job_type` unique `{jobId, type}` |
| `deliveryparcels` | `DeliveryParcel` | `parcelId`, `jobId`, `companyId`, `category?`, `description?`, `weightKg`, `dimensions`, `volumeCbm?`, `declaredValue`, `fragile`, `coldChain`, `loadingHelp`, `prohibitedAttestation`, `photos[]` | `ux_deliveryparcels_job` unique `{jobId}` |
| `deliveryevents` | `DeliveryEvent` | `eventId`, `jobId`, `companyId`, `type`, `actor`, `at`, `payload`, `sequence`, `correlationId?` | `ux_deliveryevents_job_sequence` unique `{jobId, sequence}`, `ix_deliveryevents_job_at` |

**D1 enforcement**: one pickup stop (sequence 1) + one drop stop (sequence 2) + one parcel per job. The unique `(jobId, type)` and unique `jobId` indexes back the service-level validation at the database level. Passing `stops` with anything other than exactly one `pickup` and one `drop` throws `400`.

**Parcel snapshot**: `volumeCbm` is derived from `dimensionsCm` (`lengthCm * widthCm * heightCm / 1_000_000`) when not supplied; `weightKg` must be within `0.01..2000`; `declaredValue` is stored as a non-negative number or `null`; `photos` accepts `photos[]` or `photoIds[]`. `payment` defaults to `{ mode: 'prepaid', status: 'pending' }` (D7: no COD in Phase 1).

## 2. State machine (plan Section 9.1)

`DELIVERY_JOB_TRANSITIONS` is a pure table over the 19 canonical `DELIVERY_JOB_STATUSES`:

```
quoted               -> booked, cancelled_by_customer, failed
booked               -> searching_rider, cancelled_by_customer, failed
searching_rider      -> rider_assigned, no_rider_found, cancelled_by_customer, failed
rider_assigned       -> en_route_pickup, cancelled_by_customer, cancelled_by_rider, failed
en_route_pickup      -> arrived_pickup, cancelled_by_customer, cancelled_by_rider, failed
arrived_pickup       -> picked_up, cancelled_by_customer, cancelled_by_rider, failed
picked_up            -> in_transit, rto_in_progress, disputed, failed
in_transit           -> arrived_drop, rto_in_progress, disputed, failed
arrived_drop         -> delivered, rto_in_progress, disputed, failed
delivered            -> closed, disputed
closed               -> (terminal)
no_rider_found       -> searching_rider, cancelled_by_customer, failed, refunded
cancelled_by_customer-> refunded, closed
cancelled_by_rider   -> searching_rider, cancelled_by_customer, failed, refunded
rto_in_progress      -> rto_completed, disputed, failed
rto_completed        -> closed, disputed, refunded
disputed             -> closed, refunded, rto_completed
failed               -> refunded, closed
refunded             -> closed
```

Helpers: `isDeliveryJobStatus`, `allowedDeliveryTransitions`, `isValidDeliveryTransition`, `isTerminalDeliveryStatus`, `assertValidDeliveryTransition` (throws `ConflictException` 409).
Note: `offer_pending` is internal to dispatch (Track 3) and is not a persisted job status.

## 3. `DeliveryJobStateMachineService`

### `createJob(input)`
- Validates `companyId`, `pickup`, `drop`, canonical vehicle class (`2W`/`3W`/...), status, exactly-one-pickup/one-drop stops and parcel snapshot (400 on failure).
- Generates `jobId` (`job_<base36-time>_<rand>`) / `jobNumber` (`DEL-YYYYMMDD-XXXXX`) when omitted; default status `booked` (pass `quoted` for quote-stage jobs).
- Initializes `version: 0`, `eventSequence: 1`, timeline entry, and `payment` default.
- In **one transaction (same `ClientSession`)** inserts the job, the two stop rows, the parcel row, the `job.created` event (sequence 1) and enqueues the `job.created` outbox event.
- Writes an additive `delivery.job.create` audit log entry after commit (audit failure never rolls back a committed job).
- Returns the created job document (with `stops`, `parcel`, initial `timeline`).

### `transitionJob(input)` / `transition(input)`
- Inputs: `jobId`, optional `companyId` (tenant filter), optional `expectedVersion`, optional `from` assertion, `to`, required `actor` (string type or `{ type, id?, role?, ... }`), optional `leaseToken`, optional `reason`/`note`, restricted `patch` (only `assignment`, `payment`, `proofOfPickup`, `proofOfDrop`, `riskFlags`, `schedule`, `pricingSnapshot`), optional `payload`, `correlationId`, `now`.
- Inside one transaction:
  1. Reads the current job (404 when missing or cross-tenant).
  2. Validates `from` assertion, transition legality (**409**), `expectedVersion` (**409**), and assignment lease when `assignment.leaseToken` is set (**409**).
  3. Applies an atomic conditional update `findOneAndUpdate({ jobId, companyId?, status: from, version: currentVersion }, { $set: { ...patch, status: to }, $inc: { version: 1, eventSequence: 1 }, $push: { timeline } })` — a concurrent winner that already bumped the version yields `null` and is mapped to **409**.
  4. Inserts the append-only `job.state_changed` event with the job's monotonic `sequence`, `payload { eventId, jobId, jobNumber, companyId, prevState, nextState, status, sequence, seq, version, actor, reason?, note?, ...payload }`.
  5. Enqueues the outbox event with the same deterministic `eventId = evt_<jobId>_<sequence>` in the same session (`strict: true`).
- Any invalid transition, version mismatch, lease failure or optimistic race throws **409 Conflict** and writes **no** event, outbox row or state change.
- Additive `delivery.job.transition` audit after commit with before/after status/version.

### Reads
- `getJob(jobId, companyId?)` (404 when missing/cross-tenant), `listEvents(jobId, companyId?)` sorted by `sequence`, `getStops(jobId, companyId?)` sorted by `sequence`, `getParcel(jobId, companyId?)`.

## 4. Events and outbox

- **Event log**: `deliveryevents` is append-only in application code (the service only inserts and lists); `eventId = evt_<jobId>_<sequence>` and unique `(jobId, sequence)` guarantee no duplicate or out-of-order rows. Event types: `job.created` (sequence 1) and `job.state_changed` (sequence 2..N).
- **Outbox table**: existing `outboxevents` collection (`OutboxService`). `enqueue(event, { session?, strict? })`:
  - upsert with `$setOnInsert` keyed by `eventId` — retrying the same event id is idempotent and never resets a published row;
  - joins the caller's transaction session when supplied;
  - `strict: true` rethrows storage errors so the job/event transaction aborts atomically (delivery transitions always use strict); legacy fire-and-forget callers keep swallow-and-log behavior.
- **Worker skeleton**: existing scheduler job `outbox` runs `OutboxService.processBatch(50)` under a distributed lock. It claims `pending`/`failed` rows with a 120 s visibility lease, delivers webhooks with HMAC signatures, marks `published` once, and on failure increments `attempts` with exponential backoff up to 8 attempts then dead-letters (`dead`). Replay resets `attempts` and returns the row to `pending`.
- **Timeout fix**: the webhook abort timer in `deliver()` is now cleared in a `finally`, so failed fetch attempts no longer leak timers.

## 5. Verification

`npx jest --runInBand delivery-job-state` — **14 passed**:
- Full happy-path transition table + terminal `closed`; branch flows (no-rider retry, cancel -> refund -> closed, RTO -> completed, dispute, failed -> refunded).
- Invalid transitions (e.g. `booked -> delivered`, `closed -> booked`, `quoted -> searching_rider`, unknown statuses) throw 409.
- `createJob` creates job + 2 stops + 1 parcel + `job.created` event + outbox + audit in one session; validates D1 stops/parcel/class/status; generates ids; works without a DB session.
- Full lifecycle walk (9 transitions): version increments 0→9, event sequence 1→10, timeline entries, actor/patch/lease enforcement, outbox `seq`/`version` payload.
- 400/404/409 paths (bad actor, unsupported patch, unknown/cross-tenant job, `from` mismatch, missing/wrong lease, `expectedVersion` mismatch, optimistic race returning `null`) write nothing to events/outbox.
- Strict outbox failure aborts create and transition with the same session used on every write.
- Schema collection names + manifest index parity for all four collections.
- `OutboxService.enqueue` session/strict/upsert idempotency.
- Worker retry: first attempt fails (`attempts: 1`, backoff window blocks re-claim), retry after backoff succeeds with identical event id/body/signature, row published once, no duplicate rows, published rows are never re-delivered.

Suite/build gate (SQLite-less unit harness; Mongo transaction path shares `withTransaction`):
- `npx jest --runInBand delivery`: **10 suites / 121 tests passed**
- `npx jest --runInBand outbox.service`: **5 passed**
- `npm run build`: exit 0
- `node scripts/quality-gate.mjs static --no-report`: 3/3 green

## 6. Notes / follow-ups
- Audit entries are written after commit via `AuditLogService` (it owns its own per-company lock/connection); job event + state + outbox are the atomic transactional set.
- Chunk 2.6 adds idempotency middleware + atomic booking lock; Chunk 2.7 wires `consumeQuoteToken` into `createJob` (`quoteId`/pricing snapshot binding).
- `deliveryevents` append-only is currently a service-level invariant; no update/delete paths are exposed.

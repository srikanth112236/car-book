# Idempotency Middleware + Atomic Booking Lock (Chunk 2.6)

Date: 19 Dec 2026
Status: **Track 2 / Chunk 2.6 complete - Idempotency-Key storage/hash/TTL/replay + booking lock lease keys + unique constraints verified**

Sources of truth:
- Idempotency service: `car-rental-backend/src/delivery/idempotency/delivery-idempotency.service.ts`
- Idempotency interceptor: `car-rental-backend/src/delivery/idempotency/delivery-idempotency.interceptor.ts`
- Idempotency schema/module: `car-rental-backend/src/delivery/idempotency/schemas/delivery-idempotency-record.schema.ts`, `delivery-idempotency.module.ts`
- Booking lock service/module: `car-rental-backend/src/delivery/booking/delivery-booking-lock.service.ts`, `delivery-booking-lock.module.ts`, `schemas/delivery-booking-lock.schema.ts`
- Manifest: `car-rental-backend/src/delivery/schemas/delivery-index-manifest.ts`
- Tests: `car-rental-backend/src/delivery/idempotency/delivery-idempotency.spec.ts`, `car-rental-backend/src/delivery/booking/delivery-booking-lock.spec.ts`

---

## 1. `deliveryidempotencykeys` collection

Collection name + indexes match `delivery-index-manifest.ts` exactly (asserted by test):

| Field | Purpose |
|---|---|
| `keyHash` (unique) | `sha256(`${scope}:${rawKey}`)` — raw `Idempotency-Key` is **never stored** |
| `scope` | `METHOD /path\|company:<id>\|actor:<id>` (route + tenant/actor isolation) |
| `requestHash` | `sha256(stableStringify({ query, body }))` (key-order independent) |
| `method`, `path`, `companyId?`, `actorId?` | diagnostic metadata |
| `status` | `in_progress` \| `completed` |
| `statusCode`, `responseBody`, `isError` | cached response replayed verbatim |
| `leaseToken`, `leaseExpiresAt` | in-progress owner lease (default 60 s, clamped 5–600 s) |
| `expiresAt` | replay TTL (default 24 h, env `DELIVERY_IDEMPOTENCY_TTL_SECONDS`, clamped 60 s–7 d) + TTL index `expireAfterSeconds: 0` |
| `completedAt` / timestamps | audit |

Indexes:
- `ux_deliveryidempotencykeys_key_hash` unique `{ keyHash: 1 }`
- `ttl_deliveryidempotencykeys_expires_at` `{ expiresAt: 1 }` `expireAfterSeconds: 0`
- `ix_deliveryidempotencykeys_scope_created` `{ scope: 1, createdAt: -1 }`

## 2. `DeliveryIdempotencyService`

Constants / config helpers:
- `DELIVERY_IDEMPOTENCY_KEY_PATTERN` = `^[A-Za-z0-9._:-]{8,128}$`; `normalizeDeliveryIdempotencyKey` trims and throws `400` on missing/invalid.
- `resolveIdempotencyTtlSeconds` (default `86400`, clamp `60..604800`), `resolveIdempotencyLeaseSeconds` (default `60`, clamp `5..600`), `resolveIdempotencyWaitMs` (default `3000`, clamp `0..10000`).
- `stableStringify` / `hashDeliveryRequestPayload`: canonical JSON hashing (sorted keys, `undefined` omitted, nested dates ISO, array order preserved).
- `buildDeliveryRequestScope`: `POST /api/v1/...|company:<id>|actor:<id>` (query stripped, trailing slash normalized).

`begin({ scope, key, requestHash, method?, path?, companyId?, actorId?, ttlSeconds?, leaseSeconds?, waitMs?, now? })`:
1. Validates key/scope/hash (400).
2. Atomically inserts an `in_progress` record (unique `keyHash`). Success → `{ owner: true, leaseToken }`.
3. On duplicate key:
   - expired `expiresAt <= now` → delete expired row and reserve fresh (`owner: true`).
   - `scope`/`requestHash` mismatch → **409 `IDEMPOTENCY_KEY_REUSED`**.
   - `completed` → `{ owner: false, replayed: true, statusCode, body, isError }`.
   - `in_progress` with expired lease → atomic `findOneAndUpdate` lease takeover (`owner: true`, new `leaseToken`).
   - `in_progress` with active lease → poll until owner completes (returns replay), lease expires (takeover), or wait budget elapses → **409 `IDEMPOTENCY_IN_PROGRESS`**.

`complete({ keyHash, leaseToken, statusCode, body, isError? })`: only the current `leaseToken` can complete an `in_progress` record; stores sanitized JSON response and marks `completed`.
`release({ keyHash, leaseToken })`: deletes the reservation (for 5xx/retryable failures) so a retry can run.
`pruneExpired(now?)`: deletes records past `expiresAt` (backup for TTL index).
`findReplay(key, scope)`: ops/debug peek by key + scope.

## 3. `DeliveryIdempotencyInterceptor`

Applied via `@UseInterceptors(DeliveryIdempotencyInterceptor)` on delivery admin POST creates (`POST /api/v1/admin/delivery/{zones,pricing-rules,slots}`) and available for the Chunk 2.7 `POST /public/marketplace/delivery/book` route.

- Reads `Idempotency-Key` header (case-insensitive), validates format (400), computes scope from `method + originalUrl path + user.companyId/query/body companyId + user id` and request hash from `{ query, body }`.
- Sets response header `Idempotency-Replayed: false` on owner execution and `true` on replay; replays restore stored status code and body without invoking the handler.
- Stores deterministic 4xx `HttpException` responses (`isError: true`) so duplicates see the same error; releases the reservation on 5xx/unknown exceptions so the client can retry.
- Concurrent duplicate requests wait up to `DELIVERY_IDEMPOTENCY_WAIT_MS` and receive the owner's response; after the wait budget → 409 `IDEMPOTENCY_IN_PROGRESS`.
- Same key with a different payload/query → 409 `IDEMPOTENCY_KEY_REUSED`.
- Same key on a different route/tenant/actor scope is an independent reservation.

## 4. `deliverybookinglocks` collection + `DeliveryBookingLockService`

Collection name + indexes match manifest:
- `ux_deliverybookinglocks_lock_key` unique `{ lockKey: 1 }`
- `ix_deliverybookinglocks_lease` `{ leaseExpiresAt: 1 }`

Fields: `lockKey`, `token?`, `owner?`, `leaseExpiresAt`, `acquiredAt?`, `releasedAt?`, timestamps.

`buildDeliveryBookingLockKeys({ companyId, quoteId?, idempotencyKeyHash?, customerPhone?, slotId?, extraKeys? })`:
- returns deterministic **sorted, de-duplicated** keys:
  - `booking:quote:<companyId>:<quoteId>`
  - `booking:idem:<companyId>:<idempotencyKeyHash>`
  - `booking:slot:<companyId>:<slotId>`
  - `booking:customer:<companyId>:<sha256(normalizedPhone).slice(0,32)>` (no raw phone)
  - `booking:<companyId>:<extraKey>` for extra keys
- throws 400 when `companyId` missing or no components supplied.

`DeliveryBookingLockService`:
- Options/env: lock TTL default 15 s (`DELIVERY_BOOKING_LOCK_TTL_MS`, clamp 1–120 s), wait budget default 5 s (`DELIVERY_BOOKING_LOCK_WAIT_MS`, clamp 0–30 s), poll 25 ms.
- `withBookingLock(components, fn, opts)` / `withBookingLocks(keys, fn, opts)`:
  - acquires locks sequentially in sorted key order (deadlock-free) via atomic `findOneAndUpdate` on `{ lockKey, leaseExpiresAt <= now }` with upsert + unique `lockKey`; duplicate-key means busy, retry until wait budget;
  - busy past wait budget → **409 `{ code: 'BOOKING_LOCK_BUSY', statusCode: 409 }`**;
  - runs `fn` while all leases are held; releases in reverse order in `finally` (sets `leaseExpiresAt` epoch, clears token/owner), including partial-acquisition failure and callback throws;
  - expired leases are taken over automatically (crash-safe); wrong-token release cannot clear another owner's lease.
- `withLockedTransaction(components, fn, opts)`: acquires the booking locks then runs `fn(session)` inside `withTransaction` on the lock model's DB connection (falls direct callback `fn(undefined)` when no replica-set connection exists / unit harness), releasing locks afterwards.
- Unique constraints backing atomic booking/idempotency are asserted in manifest tests: `deliveryidempotencykeys.keyHash`, `deliverybookinglocks.lockKey`, `deliveryjobs.(companyId, jobNumber)`, `deliverystops.(jobId, sequence)`, `deliverystops.(jobId, type)`, `deliveryparcels.jobId`, `deliveryquotes.quoteId`.

## 5. Wiring / env

- `DeliveryIdempotencyModule` + `DeliveryBookingLockModule` registered in `AppModule`; `DeliveryAdminModule` imports `DeliveryIdempotencyModule`.
- `.env.example`: `DELIVERY_IDEMPOTENCY_TTL_SECONDS=86400`, `DELIVERY_IDEMPOTENCY_LEASE_SECONDS=60`, `DELIVERY_IDEMPOTENCY_WAIT_MS=3000`, `DELIVERY_BOOKING_LOCK_TTL_MS=15000`, `DELIVERY_BOOKING_LOCK_WAIT_MS=5000`.
- Manifest totals: **28 collections / 71 indexes / 99 ops** (`delivery-migrations.js plan` / `rollback-check` green).

## 6. Verification

| Check | Result |
|---|---|
| `jest delivery-idempotency` | **11 passed** (key/config validation; stable hashing; hash-only storage + replay; 409 reuse; 4xx replay; 5xx release; TTL expiry + stale lease takeover + prune; concurrent duplicate one-handler execution + same 201 response; wait-budget 409; admin interceptor wiring; schema/manifest/TTL parity) |
| `jest delivery-booking-lock` | **12 passed** (deterministic sorted key building/no PII; env clamps; acquire/hold/release; release on throw; sorted multi-lock acquire + reverse release; busy 409; wait-then-acquire; expired lease takeover; partial-failure release; concurrent serialisation `maxActive=1`; withLockedTransaction; schema/manifest parity + unique constraints) |
| `jest delivery` | **12 suites / 144 tests passed** |
| `npm run build` | exit 0 |
| `node scripts/delivery-migrations.js plan` / `rollback-check` | 28 collections, 71 indexes, 99 ops; rollback OK for all 99 |
| `quality-gate.mjs static` | 3/3 gates green |

## 7. Follow-ups (Chunk 2.7)

- `POST /api/v1/public/marketplace/delivery/book` should use `DeliveryIdempotencyInterceptor` + `DeliveryBookingLockService.withLockedTransaction({ companyId, quoteId, idempotencyKeyHash, customerPhone?, slotId? }, ...)`, call `DeliveryQuoteService.consumeQuote`, then `DeliveryJobStateMachineService.createJob` inside the same transaction.
- Admin POST routes already obtain replay behavior via the interceptor (controller-level format validation retained for direct unit callers).

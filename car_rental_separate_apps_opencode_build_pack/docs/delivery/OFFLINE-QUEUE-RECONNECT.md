# Offline Action Queue + Reconnect UX (Chunk 4.7)

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 8.4 + Track 4 Chunk 4.7
Status: **DONE**

## Delivered

- **Durable IndexedDB offline queue** for delivery rider actions (`status`, `otp`, `photo`) with blob attachments, per-scope isolation, FIFO ordering, pending/failed states and bounded in-memory/IndexedDB store abstraction.
- **Idempotency replay** using one stable `Idempotency-Key` per queued action from enqueue time through every retry; success removes the action only after a 2xx response; dropped responses are retried with the same key so the backend idempotency interceptor replays the cached response without a second job/proof mutation.
- **Reconnect controller + React hook**: listens to browser `online`/`offline` events, tracks pending/failed counts/sync state, auto-replays when connectivity returns, exposes retry/discard/clear, and drives the reconnect banner.
- **Reconnect banner** integrated into the customer tracking page (and reusable for the rider app): offline, reconnecting, queued-action and syncing states with honest non-fabricated messaging.
- **No duplicate mutation safeguards**:
  - queue coalesces repeated status/OTP taps before any attempt while preserving id/key; after an attempt may have reached the server, repeated taps return the existing row instead of creating another mutation;
  - each photo upload is its own queued action with its own idempotency key (multiple photos never overwrite each other);
  - concurrent flush calls for the same queue+scope are skipped (`inProgress`) rather than sending twice;
  - transient network/5xx/429/408 failures stay pending in FIFO order and reuse the same key;
  - permanent 4xx responses (400/401/403/404/409/422) are marked `failed` and never auto-retried; explicit `retryFailed` reuses the same idempotency key;
  - no auth tokens are persisted in queue rows; caller supplies headers at replay time.

## Files

- `car-rental-frontend/src/features/public/lib/delivery-offline-queue.ts`
  - `DeliveryOfflineAction` (`scope`, `kind: status|otp|photo`, `path`, `body`, `attachments` with Blob, `idempotencyKey`, `coalesceKey`, `status`, `attempts`, errors/timestamps).
  - `DeliveryOfflineQueueStore` + `createMemoryDeliveryOfflineQueueStore()` + `createIndexedDbDeliveryOfflineQueueStore()` (separate DB `WheelHouseDeliveryOfflineDB` v1 / store `delivery_actions`, scope index, blob-safe, no bump to the existing handover DB).
  - `DeliveryOfflineQueue`: validation, enqueue/coalesce, list/get/remove/clear/retryFailed, `flush()` with `headers`/`baseUrl`/`fetchImpl`/`isOnline` options, JSON or multipart FormData (`payload` JSON + `files` blobs), stable `Idempotency-Key` header, `Idempotency-Replayed` response detection, 2xx removal, transient retry-in-place, permanent 4xx failed state, concurrency lock, offline skip.
  - `buildDeliveryOfflineIdempotencyKey()`, `isValidDeliveryOfflinePath()`, `resolveDefaultDeliveryApiBaseUrl()`.
  - `DeliveryOfflineQueueController`: online/offline listeners, snapshot `{online,pending,failed,syncing,lastSynced,lastError,lastResult}`, `enqueue`, `flush`, `retryFailed`, `discard`, `clear`, auto-flush on online/start.
- `car-rental-frontend/src/features/public/lib/use-delivery-offline-queue.ts`
  - `useDeliveryOfflineQueue(options)` React binding via `useSyncExternalStore` for rider screens (Track 5) and delivery surfaces.
- `car-rental-frontend/src/features/public/components/delivery/DeliveryReconnectBanner.tsx`
  - `DeliveryReconnectBanner` with `data-testid="delivery-reconnect-banner"`, `data-state` (`offline|reconnecting|queued|syncing`), `data-online`, `data-pending-actions`, `data-failed-actions`; renders nothing when online with no reconnecting/queued/failed state.
- `car-rental-frontend/src/features/public/pages/DeliveryTrackingPage.tsx`
  - Tracks browser `online`/`offline` events and renders `DeliveryReconnectBanner` above the tracking card; existing WS→SSE→polling fallback remains unchanged.

## Backend guarantee reused

No backend contract/schema change was required. The queue calls existing/planned rider endpoints with required `Idempotency-Key` header; backend guarantees already tested:
- `DeliveryIdempotencyInterceptor` (`src/delivery/idempotency/delivery-idempotency.interceptor.ts`): same key + same payload replays cached success/4xx without re-running the handler (`Idempotency-Replayed: true`), concurrent duplicates execute once, 5xx releases reservation for safe retry.
- Rider arrival endpoints (`POST /api/v1/rider/jobs/:id/arrived-pickup|arrived-drop`) are wired with `DeliveryIdempotencyInterceptor` and idempotent arrival replay tests.

## Verification

- Frontend Vitest: new `delivery-offline-queue.test.ts` **5 passed** (enqueue/validation/coalescing, multipart photo replay, dropped-response idempotency with exactly 3 server mutations for 3 logical actions, transient/permanent failure handling + retry same key, offline/concurrent-flush guard, controller auto-replay on `online` event, failed review/discard) + `delivery-reconnect-banner.test.ts` **2 passed**.
- Full frontend Vitest: **43 files / 197 tests passed**; `tsc --noEmit` exit 0.
- Playwright desktop-chrome: new `ui-delivery-reconnect-banner.spec.ts` **1 passed** (offline event shows offline banner + verified status remains; online event clears banner and polling fallback remains live) + existing delivery specs green.
- Backend targeted idempotency/arrival: `npx jest --runInBand delivery-idempotency rider-arrival` green (existing 29 suites / 324 tests full delivery baseline unchanged; OpenAPI 88 routes / 76 paths / 115 schemas; manifest 30/80/110 unchanged).
- Static quality gate: **3/3 green**.

## Honest limits / next tracks

- IndexedDB is the browser durable store; SQLite is reserved for a future native rider app. If IndexedDB is unavailable the queue falls back to an in-memory store for the current session (no durability promise in private/unsupported environments).
- Rider job screens (status taps, OTP entry, proof photo capture) are built in Track 5; this chunk provides and tests the reusable queue/hook/banner they will consume. `OfflineSyncBridge` is not auto-wired to the delivery queue because rider bearer auth headers do not exist until Chunk 5.1; rider screens pass `headers`/scope to `useDeliveryOfflineQueue`.
- Queue rows contain action payloads (including OTP/photo blobs) per the offline requirement and are scoped per rider; rider logout should call `clear()` for that scope (wired with rider auth in Chunk 5.1).
- Synchronising proof/photo upload endpoints beyond current rider arrival endpoints remains Track 6.2; queue supports multipart replay with idempotency headers ready for those endpoints.

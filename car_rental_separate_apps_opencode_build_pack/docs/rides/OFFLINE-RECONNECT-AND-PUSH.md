# Local Rides Offline Resilience, Realtime Reconnect & Push Deep Links (Phase 7.4)

Status: **COMPLETE** (21 Dec 2026)

Scope: offline queue for rider OTP/status actions and customer cancellation with stable `Idempotency-Key` replay, ride-scoped WebSocket reconnect/resume from persisted ride events, and safe push notification deep links. All ride state/money still comes from the server; queued actions never mark a ride arrived/verified/cancelled locally, and no GPS, driver, ETA, fee or refund is fabricated.

## Backend: `/rides` realtime WebSocket

New module `src/rides/realtime/rides-realtime.module.ts` (registered in `AppModule`) provides a Socket.IO namespace `/rides` with sequence-numbered replay/resume:

- **Auth** (`RidesRealtimeAuthService`): verifies rider JWT, customer JWT, staff JWT (ops/support roles or rides permissions) or an HMAC ride-scoped share tracking token. Namespaces stay isolated like HTTP routes; rider/customer/staff roles outside rides scope are rejected (`AUTH_INVALID`). `RIDES_ENABLED` defaults off and fails closed on connect/subscribe (`RIDES_DISABLED`).
- **Rooms**: `ride:{rideId}` only. Subscribe authorizes against the tenant ride row:
  - customer: `ride.customerId` / `ride.customerUserId` matches customer principal;
  - rider: `ride.assignment.riderId` or an active `ride_assignments` row matches rider principal;
  - admin/support: tenant-scoped ops/support principal;
  - tracking: share token ride id matches, stored `tracking.share.tokenHash` matches the token hash, not revoked, and stored expiry is still in the future.
- **Events**: handshake emits `realtime:ready`; client emits `ride:subscribe { rideId, lastSeq, resume: true }`; gateway replays `ride.events` with `seq > lastSeq` as `ride:event` envelopes `{ v:1, id, type, rideId, room, stream:{type:'ride',id}, seq, ts, data }` then emits `room:joined { ok, room, rideId, fromSeq, replayed, latestSeq, earliestSeq, hasGap, hasMore, pollIntervalMs }`. Subsequent events are emitted exactly once in ascending seq order from the same persisted event log (no separate replay buffer; safe across gateway instances without sticky sessions).
- Limits/diagnostics: `RIDES_REALTIME_POLL_INTERVAL_MS` clamped 250..10000 (default 1000); replay page size 500; max 5 ride subscriptions per socket; `ride:unsubscribe` and `ride:ping` supported. Public tracking share token SSE/poll routes remain unchanged.
- No HTTP route/DTO/manifest/OpenAPI change: contract stays **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest stays **24 collections / 98 indexes / 122 migration ops**.

## Frontend: durable rides offline queue

New `src/shared/lib/rides-offline-queue.ts` stores small JSON actions in `localStorage` under `wh-rides-offline-queue-v1` (prefix wiped on full session cleanup; rider sign-out clears the rider scope). No auth token is stored in queued actions. Each action contains `scope` (`rider:<riderId>` or `rider:token:<fingerprint>`, `customer:<companyId>:<customerId>`), `role`, `kind`, `rideId`, body, stable `idempotencyKey`, coalesce key, status (`pending`/`failed`), attempts, timestamps and last error/status.

Queued kinds:

| Kind | API replay | Notes |
| --- | --- | --- |
| `rider-arrive-pickup` / `rider-arrive-drop` | `POST /rider/rides/:id/arrived-pickup|arrived-drop` | Body captures device GPS/accuracy/capturedAt at tap time; server still geofence-verifies. |
| `rider-pickup-verify` / `rider-drop-verify` | `POST /rider/rides/:id/pickup-verify|drop-verify` | OTP stays only in the scoped local action until replay/discard; no local verification state. |
| `rider-cancel` | `POST /rider/rides/:id/cancel` | Reason body; no local fee/refund. |
| `customer-cancel` | `POST /portal/rides/:id/cancel` | Reason/note body; no local fee/refund. |

Replay semantics (`flushRidesOfflineQueue` / `rides-offline-actions.ts`):

- The `Idempotency-Key` generated for the failed request is reused in the queued action and every retry (if the response was lost after server commit, replay safely returns the stored result).
- Actions are replayed FIFO per scope with a per-scope lock; success deletes the row; network/timeout/408/425/429/5xx leaves it pending for automatic retry; permanent 4xx marks it `failed` for explicit user review and is never auto-replayed. Users can retry failed or discard failed; the shared `RidesOfflineQueueBanner` shows pending/failed counts, first error and sync/retry/discard controls (never claims local success).
- `OfflineSyncBridge` runs `flushRidesOfflineActions()` on startup, browser `online`, service-worker sync, foreground push, and `WH_PUSH_RECEIVED` even when no staff session is present (rider/customer sessions). Pages also refresh verified snapshots after sync and `Sync now`.
- Customer cancellation (`RideCancelPanel`) queues on network failure and shows the offline notice; `CustomerRideDetailPage` reloads the verified ride after replay. `RiderRideModePage` queues arrival, pickup/drop OTP verification and cancellation with same-key reuse and surfaces saved-offline notices.

## Frontend: realtime reconnect/resume

New `src/shared/lib/rides-realtime.ts` (`RidesRealtimeClient`) connects the `/rides` namespace with the rider/customer/share-tracking token, subscribes to `ride:{rideId}` with `{ lastSeq, resume: true }`, validates/normalizes envelopes, ignores duplicates/out-of-order events, reports sequence gaps or truncated replays (`onResumeTruncated`) so pages reload the verified snapshot, and reconnects with exponential backoff + jitter while resubscribing from the last confirmed cursor. Browser offline pauses the socket and online reconnects. Fatal auth/authorization/flag errors stop retrying and surface an honest error.

- `CustomerRideDetailPage` and `RiderRideModePage` use the live stream as primary updates plus the existing verified 4s snapshot polling fallback; both expose transport/last-seq state (`ride-realtime-transport` / `rider-ride-realtime`) and offline/reconnecting notices. `RidePublicTrackingPage` also opens the WS stream with the share token while keeping its SSE + 5s polling + events fallback.
- `REALTIME` is best-effort: every event triggers a verified HTTP snapshot refresh; event payloads are never used to invent status, driver, fare or GPS.

## Push notification deep links

- `src/shared/lib/push-deep-links.ts` resolves only safe same-origin http(s) paths (`resolveSafePushDeepLink` / `resolvePushPayloadDeepLink`), rejecting external origins, protocol-relative URLs, `javascript:`/data URLs, control characters, backslashes and `..` traversal. `buildRidePushDeepLink` maps payloads to canonical routes: customer `/customer/rides/:rideId`, rider `/rider/ride`, tracking `/rides/track/:token`, ops `/admin/rides/ops?rideId=...`, settlements `/admin/rides/settlements`.
- `public/sw.js` now validates push `deepLink` and `notificationclick` targets against same-origin http(s) before showing/focusing/opening. `OfflineSyncBridge` handles `WH_PUSH_OPEN` through `resolveSafePushDeepLink` and ignores unsafe links; `WH_PUSH_RECEIVED` triggers queue replay and dispatches `wh:ride-push-received` so rider/customer pages refresh their verified snapshot.
- Existing rider device push enrollment (`/rider/devices`, `rider-push.ts`) and staff push (`/push/subscriptions`) are unchanged; no new push subscription route or server-side ride push dispatch was added in this chunk (see OPEN).

## Verification

- Backend: new `src/rides/realtime/rides-realtime.spec.ts` (7 tests: contracts/rooms/cursors/timing, envelope mapping, principal normalization, JWT + tracking token auth, replay/resume live dedupe, rider/customer/admin/tracking authorization + denial, fail-closed flag/auth). `npx jest --runInBand "src/rides"` -> **100 suites / 585 tests passed**; `npx tsc --noEmit`, ESLint rides, `npm run build` green.
- Frontend unit: `rides-offline-queue.test.ts` (5), `rides-offline-actions.test.ts` (3), `rides-realtime.test.ts` (8), `push-deep-links.test.ts` (3) = **4 files / 19 tests passed**; full `npm test` -> **68 files / 328 tests passed**; `npx tsc --noEmit` and ESLint on changed files clean; `npm run build` green (entry 530 kB / 550 kB OK; total JS 7218 kB / 6800 kB OVER on the already-red concurrent-delivery baseline; budget not raised; ride queue code is dynamic-imported from `OfflineSyncBridge` so entry stays under budget).
- Playwright: new `e2e/ui-rides-resilience.spec.ts` (**3 passed**: offline pickup OTP queue persists across reload and replays with the same key; permanent 4xx stays failed for explicit retry/discard; push deep link rejects external origin and navigates same-origin `/rider/earnings`). Extended `e2e/ui-rides-customer.spec.ts` with offline cancel queue/replay (**4 passed**). Existing `e2e/ui-rides-rider.spec.ts` (3) and `e2e/ui-rides-admin.spec.ts` (3) remain green.
- Contract/manifest/OpenAPI unchanged from P7.3 (**84 routes / 73 paths / 104 schemas / 33 global error codes**; **24 collections / 98 indexes / 122 migration ops**).

## OPEN / not claimed

- Server-side ride push notification dispatch for every ride event (rider/customer subscriptions, provider delivery/pruning/retries) and native push (APNs/FCM) are not added; existing browser push service worker/deep-link handling is hardened and ride deep links are tested.
- Live multi-instance Redis Pub/Sub fan-out for `/rides` is implemented in P8.3 (`docs/rides/REALTIME-SCALE-AND-PUBSUB.md`): per-ride/zone channels, sequence gap replay, SSE/poll fallback and in-process connection load harness. Real Socket.IO/Redis Cluster network soak/failover remains OPEN (P8.5).
- Real GPS/geofence quality, device attestation, background/native GPS, live Razorpay/Route/webhook/provider staging E2E, external finance/CA/GST/TDS/escrow/legal/insurance/DPDP sign-offs and customer chat/call/SOS/preferences UI remain OPEN. P7.5 accessibility/responsive/copy E2E matrix for customer/rider rides surfaces is complete (`docs/rides/ACCESSIBILITY-RESPONSIVE-AND-COPY.md`).

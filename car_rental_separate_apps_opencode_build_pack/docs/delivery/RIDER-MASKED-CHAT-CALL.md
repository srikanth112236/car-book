# Rider Masked Chat & Masked Call Sessions (manifest gap closure)

Date: 20 Dec 2026
Status: **IMPLEMENTED (backend routes + rider UI + tests)** â€” the last three previously documented manifest gaps are now implemented.
Live telephony carrier bridging (dialing the masked relay number through an Exotel/Twilio-style virtual-number provider) remains an
external provider account/integration item; the route now issues and persists masked call sessions and never exposes personal numbers.

**Phase 4 update (21 Dec 2026):** masked-call session creation now goes through the `MaskedCallProvider` port with explicit
`DELIVERY_MASKED_CALL_PROVIDER` selection: `none` (default) fails closed, `stub` is non-production only (labelled non-dialable
placeholder), and `carrier` is recognized but the live carrier adapter is not integrated yet and fails closed. The legacy static
`DELIVERY_MASKED_CALL_RELAY_NUMBERS` pool is no longer used and cannot make production claim live bridging. See
`docs/delivery/MASKED-CALL-PROVIDER.md`.

## 1. Routes (all previously 404)

| Method | Path | Auth | Idempotency | Success | Purpose |
|---|---|---|---|---|---|
| `GET` | `/api/v1/rider/jobs/{id}/chat` | rider bearer (`RiderBearerGuard`) | none | `200 RiderChatThreadDto` | Read masked chat thread for assigned rider's current/last job |
| `POST` | `/api/v1/rider/jobs/{id}/chat` | rider bearer | required (`DeliveryIdempotencyInterceptor`) | `201 RiderChatMessageDto` | Send masked in-app chat message |
| `POST` | `/api/v1/rider/jobs/{id}/call-session` | rider bearer | required | `201 RiderCallSessionResultDto` | Create masked call session; returns masked/relay number, never personal phone |

Rate limits: chat send 60/min, chat read 120/min, call session 20/min per rider/route throttle bucket.
Manifest/OpenAPI: **123 routes / 107 paths / 150 schemas** unchanged (routes and DTOs already existed in manifest; optional response
metadata fields added to `RiderChatMessageDto`/`RiderCallSessionResultDto`; `openapi:delivery:check` green, lint 84 required routes OK).
Security inventory: `KNOWN_UNIMPLEMENTED_ROUTES` is now empty â€” **123/123 manifest routes implemented/audited**.

## 2. Access, privacy and fail-closed behavior

| Case | Behavior |
|---|---|
| Wrong rider / cross-tenant / unknown job | `404 JOB_NOT_FOUND` (same shape; no job number/contact/chat leak) |
| Missing rider identity scope | `403 Rider identity is required` (guard also requires valid rider bearer; no bearer â†’ 401) |
| Job terminal/closed for chat (`delivered`, `closed`, `failed`, `cancelled_*`, `disputed`, etc.) | `409 JOB_CHAT_CLOSED` on send; `409 JOB_CALL_CLOSED` on call session |
| Open statuses | `rider_assigned`, `en_route_pickup`, `arrived_pickup`, `picked_up`, `in_transit`, `arrived_drop`, `rto_in_progress` |
| Blank/oversized message | `400 CHAT_TEXT_REQUIRED` / `CHAT_TEXT_TOO_LONG` (>1000 chars) / `CHAT_QUICK_REPLY_TOO_LONG` (>80 chars); text trimmed and control chars stripped |
| Invalid call purpose | `400 CALL_PURPOSE_INVALID` (`pickup`, `drop`, `support`; default `pickup`) |
| Provider `none` (default) / production without live provider | `503 MASKED_CALL_PROVIDER_NOT_CONFIGURED` (fails closed before persistence/audit/realtime; `reason` distinguishes `MASKED_CALL_PROVIDER_DISABLED`, `DEV_ADAPTER_DISABLED_IN_PRODUCTION`, `LIVE_ADAPTER_NOT_IMPLEMENTED`, etc.) |
| Non-production `DELIVERY_MASKED_CALL_PROVIDER=stub` | labelled non-dialable placeholder `+910000000000` returned with `provider:'stub-masked-call', devMode:true`; UI labels it non-dialable and renders no `tel:` link |
| `DELIVERY_MASKED_CALL_PROVIDER=carrier` | recognized future live carrier selection; live adapter not integrated yet, so fails closed `503` (`reason:'LIVE_ADAPTER_NOT_IMPLEMENTED'`) until provider/credentials/legal/telecom work lands |
| Legacy `DELIVERY_MASKED_CALL_RELAY_NUMBERS` | ignored/deprecated; static relay-number pool no longer makes production claim live bridging |

Privacy invariants verified by tests:

- Raw customer/rider phone numbers are never read, stored, logged, audited, published or returned by chat/call endpoints.
- Chat messages are stored embedded on `deliveryjobs.chatMessages` capped to the latest 100 via atomic `$push` + `$slice`; internal
  `senderId` is stripped by `toPublicRiderChatMessage` (public fields: `messageId`, `jobId`, `senderRole`, `text`, optional `quickReply`,
  `createdAt`).
- Call sessions are stored embedded on `deliveryjobs.callSessions` capped to the latest 20. Session TTL from
  `DELIVERY_MASKED_CALL_SESSION_TTL_SEC` (default 900s, clamp 60â€“3600s).
- Audit rows store metadata only (`delivery.rider.chat_message_sent`: message id, job/rider, sender role, text length, quickReply
  presence â€” no message content/phones; `delivery.rider.call_session_created`: session id, purpose, provider, devMode, expiry â€” no phones).
- Realtime events published to `job:{jobId}`: `chat:message` (public message) and `call:session_created` (masked relay number/session
  metadata only); publish failures are logged and never roll back the persisted message/session.
- No new collection/index/migration: embedded arrays on existing `deliveryjobs` collection; existing job/tracking/admin projections do not
  expose `chatMessages`/`callSessions` arrays (admin detail manually projects fields).

## 3. Env additions

| Env var | Default | Meaning |
|---|---|---|
| `DELIVERY_MASKED_CALL_PROVIDER` | `none` | Explicit provider selection: `none` fail-closed default; `stub` non-production placeholder only; `carrier` future live-carrier selection (adapter not integrated, fails closed). |
| `DELIVERY_MASKED_CALL_SESSION_TTL_SEC` | `900` | Call session expiry TTL, clamped 60â€“3600 seconds. |

No real relay number or live carrier credential is committed; `.env.example` defaults provider to `none`. Local realtime/duo E2E
backend runs explicitly set `DELIVERY_MASKED_CALL_PROVIDER=stub` to exercise the labelled placeholder UI. Actual carrier call
bridging/recording/consent and provider account/legal sign-off remain external telephony-provider work (Track 8/8.6).

## 4. Rider UI (`RiderCommunicationPanel`)

Mounted under `RiderActiveJobPanel` in `RiderJobFlowPage` (keyed by job, mobile 390Ã—844 safe, no native select/date inputs):

- Explicit masked-contact disclosure (`rider-masked-contact-disclosure`).
- **Open/Refresh masked chat** lazily loads `GET /chat`; shows empty state, message list (`rider-chat-message[data-sender-role]`) and form
  with 1000-char textarea, 4 quick-reply chips, send button; sends with `Idempotency-Key` (`rider-chat-send-...`), appends returned
  message and shows notice; errors render `role="alert"`.
- **Call customer (masked)** posts `POST /call-session` with purpose derived from job status (`pickup`/`drop`/`support`) and
  `Idempotency-Key` (`rider-call-session-...`); displays session id, masked relay number, purpose, expiry; a dev/stub placeholder is
  labelled non-dialable with no dial link; future live provider output with `devMode:false` may render a `tel:` link.
- Control disabled when job status is not open; component cleans up with job unmount; panel itself never displays raw personal numbers.

## 5. Verification (local)

- Backend new `src/delivery/rider-flow/rider-communication.spec.ts`: **1 suite / 11 tests** (rules + validation, public projection/caps,
  dev/configured/production-fail-closed relay + TTL, chat send/read/audit/realtime/no raw phone, closed/reassigned/wrong-tenant errors,
  call session creation/cap/validation/closed errors, controller metadata/idempotency, schema fields).
- Targeted backend Jest `rider-communication.spec.ts` + `delivery-rbac-idor.spec.ts`: **2 suites / 16 tests passed** (security suite now
  expects zero missing manifest routes: 123/123 implemented).
- OpenAPI `npm run openapi:delivery:check`: exit 0, **123 routes / 107 paths / 150 schemas**, lint 84 required routes OK, frontend
  generated types regenerated.
- Frontend `rider-job-flow.test.ts`: **7 tests passed** (added masked chat/call API + helper coverage); `npx tsc --noEmit` exit 0.
- Mocked UI E2E `ui-delivery-rider-flow.spec.ts`: **1 passed** (chat open/send/quick reply, masked call dev placeholder, idempotency keys,
  no raw phone in panel).
- Real full-stack E2E `delivery-realtime-flow.spec.ts` (Bengaluru + Mumbai): **2 passed** against real backend/MongoDB; rider sends chat,
  backend GET returns persisted message without `senderId`/raw phone, call-session returns 201 with masked number/no raw phone,
  `devMode` labelled. `delivery-realtime-actions-negative.spec.ts`: **3 passed** including 401 no-bearer and 404 unassigned-rider
  chat/call refusal (auth-scoped, not 404 "unimplemented").
- Full regression results:
  - Backend delivery Jest `npx jest --runInBand delivery`: **64 suites / 633 tests passed** (includes new `rider-communication.spec.ts` 11 tests and the realtime scale/bounded-sequence tests).
  - Backend `npx tsc --noEmit` / `npm run build`: exit 0; `npm run openapi:delivery:check`: exit 0 (**123 routes / 107 paths / 150 schemas**, lint 84 required routes OK); `delivery-migrations.js rollback-check`: OK (**153/153 ops**); manifest unchanged **39 collections / 114 indexes / 153 ops**.
  - Frontend `npx tsc --noEmit` / `npm run build`: exit 0; full Vitest `npm test -- --run`: **56 files / 261 tests passed** (`rider-job-flow.test.ts` 7 tests, tracking realtime-state reducer 6 tests, realtime client 8 tests).
  - Static quality gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates GREEN, 12/12 checks** (backend ESLint 0 errors, frontend ESLint 0 errors; warning totals move with concurrent rides work).
  - Real full-stack realtime E2E `npx playwright test -c playwright.realtime.config.ts --project=desktop-chrome`: **19/19 passed headless (4.2m)** and **19/19 passed headed (4.3m)** including the multi-customer spec; logs `C:\Users\USER\AppData\Local\Temp\opencode\realtime-headless-final3.log` / `realtime-headed-final3.log`.
  - Delivery Playwright `npm run test:e2e:delivery`: **24/24 passed (3.4m)** including updated `ui-delivery-rider-flow.spec.ts` (masked chat send/quick reply + masked call session UI).
  - Pre-closure focused runs: `rider-communication.spec.ts` + `delivery-rbac-idor.spec.ts` **2 suites / 16 tests passed**; real backend `delivery-realtime-flow.spec.ts` **2/2 passed** (Bengaluru + Mumbai); `delivery-realtime-actions-negative.spec.ts` **3/3 passed** (401/404 auth-scoped refusals).
  - Detail: `docs/QUALITY-GATE.md` and `docs/delivery/REALTIME-BROWSER-E2E-REPORT.md`.

## 6. Honest limits

- Chat is rider-side in this manifest; the public customer tracking page's masked call/chat buttons remain disabled placeholders until a
  customer contact-session/chat route is scoped and built (not in the current manifest). Incoming customer chat messages are rendered by
  the same thread if persisted with `senderRole:'customer'`, but no customer send endpoint exists yet.
- The masked call route creates/serves a masked relay session and relay number; Phase 4 routes call-session creation through the
  `MaskedCallProvider` port with explicit `DELIVERY_MASKED_CALL_PROVIDER` selection (`none` default fail-closed, `stub` non-production
  only placeholder, `carrier` future live-carrier selection not integrated yet and fail-closed). Actual PSTN call bridging,
  recording/consent, DLT/number provisioning, provider credentials/account and carrier SLA/legal sign-off remain external telephony
  provider work (no live call is placed locally). See `docs/delivery/MASKED-CALL-PROVIDER.md`.
- Existing rider active-job contact fields (`pickupContactPhone`/`dropContactPhone`) remain governed by the post-accept job-detail policy
  documented in `RIDER-JOB-FLOW.md`; the new chat/call endpoints never read or return those raw values.
- Phase 5 closeout (21 Dec 2026): integrated four-gaps E2E, final regression and docs closeout completed — see `docs/delivery/FOUR-GAPS-CLOSEOUT.md`.


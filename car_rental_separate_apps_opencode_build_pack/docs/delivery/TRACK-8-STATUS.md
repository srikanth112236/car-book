# Delivery & Rider Platform - Track 8 Status (External launch gates)

Date: 20 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 16, Track 8 + Section 19

| Chunk | Deliverable | Status | Evidence |
|---|---|---|---|
| 8.1 | Payment gateway/escrow/payouts/COD | **BLOCKED - code foundations + live HTTP UPI QR/payout adapters + payout destination onboarding + Razorpay test/demo support + unsigned finance/GST sign-off draft landed; external closure pending** | `docs/delivery/PAYMENTS-ESCROW-PAYOUTS-COD.md`; `docs/delivery/SIGNOFF-PACK/LEGAL-FINANCE-INSURANCE-DPDP-CONTRACTOR-DRAFT.md` §1; external keys/sandbox/live evidence, COD remittance owner, live payout provider/fund-account evidence, finance reconciliation, Finance+GST approval, escrow/refund policy sign-off still required |
| 8.2 | KYC/KYB/RC/insurance/PUC provider | **BLOCKED - code foundations + non-production manual-entry KYC bypass + strict client/server document/vehicle format validation landed; external closure pending** | `docs/delivery/KYC-KYB-PROVIDER.md`; `e2e/delivery-realtime-kyc-manual.spec.ts`; real provider account/DPA + keys, provider-specific API/webhook mapping, sandbox/production verification evidence, Ops manual-fallback SLA sign-off and legal/DPDP approval still required |
| 8.3 | Maps/routing/geocoding provider | **BLOCKED - code foundations (OSRM/Google/Mapbox routing, OSM/Mapbox/Google map config, OSM/Google/Mapbox geocoding, daily call caps + readiness script) + keyless Google Maps embed/directions frontend integration landed; external closure pending** | `docs/delivery/MAPS-ROUTING-GEOCODING-PROVIDERS.md`; real provider account/keys/quota, `DELIVERY_MAPS_BUDGET_APPROVAL_REF` + positive call caps, staging/production route matrix/ETA/geocoding evidence, cost-alert/quota monitoring sign-off and legal/attribution terms still required |
| 8.4 | Push + SMS/WhatsApp DLT | **BLOCKED - code foundations (Web Push/FCM/APNs push transports, MSG91/Twilio OTP with DLT/WhatsApp templates, HTTP SMS/WhatsApp fallback transport, readiness script) + local browser Web Push/VAPID enrollment/offer-inbox flow + OTP dev mode verified landed; external closure pending** | `docs/delivery/PUSH-MESSAGING-DLT.md`; `e2e/delivery-realtime-push.spec.ts`; real provider accounts/keys/APNs key/VAPID/FCM (Firebase project creation blocked on Google login), registered DLT + WhatsApp templates, `DELIVERY_DLT_TEMPLATE_APPROVAL_REF`, `DELIVERY_PUSH_PROVIDER_ACCOUNT_REF`, real-device push/OTP/fallback delivery + receipt evidence and legal/DPDP approval still required |
| 8.5 | Rider native app/background GPS | **BLOCKED - client foundations (GPS policy/adaptive schedule, PWA foreground tracker, injectable native bridge contract, shift GPS panel) + Expo/React Native WebView rider wrapper scaffold with expo-location background task/permissions and local unit tests landed; external closure pending** | `docs/delivery/RIDER-NATIVE-BACKGROUND-GPS.md`; `car-rental-mobile` wrapper files + `bridgePolicy.test.mjs`; Play/App Store accounts, native build/signing/release pipeline, background-location permission review, real store approval + real-device background tracking test evidence still required |
| 8.6 | Legal/compliance/insurance | **BLOCKED - readiness/sign-off foundations (env reference checks + `verify:delivery-compliance` script, existing prohibited-attestation/insurance-disclosure/DPDP retention/GST hooks) + unsigned legal/finance/insurance/DPDP/contractor sign-off pack drafts landed; external closure pending** | `docs/delivery/LEGAL-COMPLIANCE-INSURANCE.md`; `docs/delivery/SIGNOFF-PACK/LEGAL-FINANCE-INSURANCE-DPDP-CONTRACTOR-DRAFT.md` (DRAFT/UNSIGNED); goods-in-transit insurance policy/cover note, final prohibited-items + liability terms, DPDP/data-retention approval, rider contractor agreement/tax terms, GST invoicing approval and consolidated Legal/insurance sign-off refs still required |
| 8.7 | Production readiness | **BLOCKED - launch-gate readiness aggregate + local technical drills (backup/restore copy, reduced soak, rollback check, security Jest) + unsigned HA/DR, on-call, rollback, UAT, pen-test readiness and signed-launch checklist templates landed; external closure pending** | `docs/delivery/PRODUCTION-LAUNCH-GATES.md`; `docs/delivery/SIGNOFF-PACK/` incl. `LOCAL-DRILLS-EVIDENCE-2026-12-20.md` (local only); real HA/DR plan/failover drill, provider MongoDB/PITR + private media restore rehearsal, staging 5,000-job/30m soak, external pen-test closure, human UAT sign-off, staffed on-call rota/paging, staging rollback rehearsal and signed `docs/MARKETPLACE-LAUNCH-GATES.md` checklist still required |

---

## Chunk 8.1 summary (partial, not DONE)

Landed:
- Live Razorpay delivery payment adapter `RazorpayPaymentProvider` (`createOrder`, `verifyWebhook`, `createRefund`) wired behind `DELIVERY_PAYMENT_PROVIDER=razorpay`; production requires `rzp_live_*` key + non-placeholder key/webhook secrets; non-production accepts `rzp_test_*` test/demo keys (`mode:'test'`, `live:false`) for sandbox verification; dev adapters rejected in production; errors/timeouts/invalid responses fail closed.
- Webhook path `POST /webhook/delivery/payment` accepts Razorpay signature/event headers alongside dev delivery HMAC headers; raw body HMAC verification; nested Razorpay payload normalization; deterministic event-id fallback; amount/currency checks for subscription activation; verified live booking payment settlement (`intent pending -> paid`, `ledger stub_pending -> posted`, job payment snapshot, audit capture/failure); dev/no-op intents never marked paid; replays deduped; non-prod test-mode intents settle for sandbox verification while remaining `live:false`.
- Refund adapter contract + dev no-op/live Razorpay/unavailable implementations + `DeliveryPaymentService.refundBookingPayment` validation/delegation. No admin/dispute auto-refund execution route wired yet.
- Live HTTP UPI QR adapter `HttpUpiQrAdapter` (`DELIVERY_UPI_QR_PROVIDER=http|provider`, HTTPS base URL + API key in production, timeout, strict response/amount/ref verification, fail-closed 503 `UPI_QR_UNAVAILABLE`); dev fixture remains non-production only and production defaults still fail closed.
- Live HTTP rider payout adapter `HttpRiderPayoutAdapter` (`DELIVERY_PAYOUT_PROVIDER=http|provider`, HTTPS base URL + API key in production, per-rider decrypted destinations, total/count/destination validation, per-rider provider references, fail-closed 503 `PAYOUT_PROVIDER_UNAVAILABLE`) + rider payout destination onboarding: `PATCH /rider/me` accepts `payoutDestination` (bank/UPI validated), `riders.payoutDetails` stored encrypted at rest (`enc:v1:`), `GET /rider/me` exposes masked destination + `payoutDestinationOnboarded`; admin detail/tests confirm raw details never leak. Dev payout adapter remains deterministic no-op outside production; production default still fails closed.
- Finance/GST/escrow/refund readiness rules/script (`verify:delivery-payments`): checks payment/refund/COD/payout/finance/GST/escrow-policy/refund-policy readiness and reconciles optional GST invoice snapshots (`--gst-invoices=<json-file>`, `--out=<json-file>`); reports blockers and never fabricates approvals/sign-off.
- OpenAPI **123 routes / 107 paths / 150 schemas** (new `RiderPayoutDestinationDto` + rider profile/me payout fields; frontend delivery types regenerated); manifest unchanged **39 collections / 114 indexes / 153 ops**; delivery Jest **57 suites / 580 tests** (Chunk 8.3 extends); backend build/tsc/eslint, frontend tsc/Vitest **49 files / 226 tests**, delivery Playwright **24/24 across 11 specs**, static quality gate **3/3 green** (12/12 checks). Test-mode Razorpay verification is local/injected-fetch only; no live network call or sandbox credential evidence is claimed.

Still blocked (external, cannot be faked):
- Live Razorpay account keys + webhook secret in deployment secret store and registered webhook URL; real sandbox/production order -> capture -> refund evidence and provider smoke evidence (`rzp_test_*` demos are not production evidence).
- COD: remittance owner sign-off, live UPI QR provider account/endpoint/key (`DELIVERY_UPI_QR_PROVIDER=http` code ready, live defaults fail closed), provider smoke/COD remittance/reconciliation run evidence if pilot enables COD.
- Payouts: live payout provider account/endpoint/key (`DELIVERY_PAYOUT_PROVIDER=http` code ready, defaults fail closed), rider bank/UPI destination/fund-account onboarding verified for pilot riders, provider payout confirmation/reconciliation evidence.
- Finance reconciliation evidence (`DELIVERY_FINANCE_RECON_REF`), Finance sign-off (`DELIVERY_FINANCE_SIGNOFF_REF`), GST approval (`DELIVERY_GST_APPROVAL_REF`), escrow/reserve policy (`DELIVERY_ESCROW_POLICY_REF`), refund/dispute policy (`DELIVERY_REFUND_POLICY_REF`) sign-off.

---

## Chunk 8.2 summary (partial, not DONE)

Landed:
- Generic live HTTP KYC/KYB adapter `HttpKycProvider` wired behind `DELIVERY_KYC_PROVIDER=provider` (`verifyDocument`, `verifySelfie`, `verifyWebhook`); production requires API key + HTTPS base URL + non-placeholder webhook secret; strict response validation; HTTP/network/timeout failures fail closed; `ManualKycProvider` and `UnavailableKycProvider` fail closed for webhooks.
- `POST /webhook/delivery/kyc` now implemented (removed from security known-gaps): raw-body HMAC verification (delivery or KYC headers), flat/nested payload normalization, tenant-scoped document lookup, idempotent conditional update with bounded `processedWebhookEvents`, verified/rejected/manual_review document transitions, optional expiry update, rider readiness snapshot refresh, and audit without raw numbers/file refs.
- Manual-review SLA + recheck: `DELIVERY_KYC_MANUAL_REVIEW_SLA_HOURS=24`, `DELIVERY_KYC_RECHECK_INTERVAL_DAYS=30`, `DELIVERY_KYC_RECHECK_WINDOW_DAYS=7`, `DELIVERY_KYC_RECHECK_BATCH_SIZE=50`; document submissions record `providerReference`/`manualReviewDueAt`/`recheckAt`; scheduled `delivery-kyc-maintenance` job (15m) marks manual-review SLA breaches once, rechecks due/expiring verified docs via provider without raw numbers, records provider failures without corrupting status, and audits actions; admin rider detail documents expose lifecycle fields; admin KYC approval/rejection clears SLA metadata and schedules recheck on approval.
- Readiness script `verify:delivery-kyc` / `scripts/check-delivery-kyc-readiness.js` checks live provider, webhook secret, `DELIVERY_KYC_PROVIDER_ACCOUNT_REF`, `DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF`, webhook code and policy; production exits 1 until live provider + external refs pass; never fabricates verification/approval.
- Additive fields only on `riderdocuments`; OpenAPI counts unchanged **123 routes / 107 paths / 149 schemas** (optional KYC webhook headers + `WebhookAckDto` document fields); manifest unchanged **39 collections / 114 indexes / 153 ops**; delivery Jest **55 suites / 562 tests**; frontend Vitest **49 files / 226 tests**; delivery Playwright **24/24 across 11 specs**; backend build/tsc/eslint, frontend tsc/static quality gate **3/3 green** (12/12 checks). Recorded in `docs/delivery/KYC-KYB-PROVIDER.md` and `docs/QUALITY-GATE.md`.

Still blocked (external, cannot be faked):
- Provider account(s)/DPA for KYC/KYB/RC/insurance/PUC/selfie-liveness; live API key + webhook secret + provider account reference; provider-specific API/webhook payload mapping if vendor paths differ from generic HTTP adapter contract.
- Real sandbox/production document + selfie verification evidence, signed webhook delivery/replay evidence, and live recheck run evidence.
- Ops manual-fallback SLA sign-off/reference and staffed review queue; legal/DPDP/retention approval; D8 insurance/liability policy.

Track 8 progress: **8.1-8.7 code foundations partial - all external closure blocked; Track 8 NOT complete.**

---

## Chunk 8.3 summary (partial, not DONE)

Landed:
- Live routing adapters behind `DELIVERY_ROUTING_PROVIDER=osrm|google|mapbox`: OSRM route v1 GeoJSON, Google Routes API v2 (`X-Goog-Api-Key`, encoded polyline decode), Mapbox Directions v5; strict distance/duration/geometry validation, timeout, fail-closed 503 `ROUTING_PROVIDER_UNAVAILABLE`, production HTTPS/placeholder validation; existing `DeliveryDistanceService` exact `allowApproximate:false` flow verified with live result.
- Live map tile providers behind `DELIVERY_MAP_PROVIDER=osm|mapbox`: OSM `tileUrl` + attribution, Mapbox `styleUrl` (token or validated `DELIVERY_MAP_STYLE_URL`), `offlinePlaceholder:false`; additive `MapTileConfig.tileUrl?`.
- Live geocoding provider key (`DELIVERY_GEOCODING_PROVIDER=osm|google|mapbox`, bundle now 7 statuses): Nominatim `/search`, Google Geocoding, Mapbox Geocoding with optional proximity; dev fixture resolves PIN centroid approximately outside production; strict validation, fail-closed 503 `GEOCODING_PROVIDER_UNAVAILABLE`.
- Cost/quota guard: `DELIVERY_ROUTING_DAILY_CALL_BUDGET` + `DELIVERY_GEOCODING_DAILY_CALL_BUDGET` in-process UTC-day caps fail closed 503 `PROVIDER_QUOTA_EXCEEDED` before provider calls; `ProviderDailyBudget` + `evaluateProviderBudgetAlert` (warning >=80%, critical >=100%).
- Readiness script `verify:delivery-maps` (`scripts/check-delivery-maps-readiness.js [--json] [--require-live]`): checks routing/map/geocoding live readiness, `DELIVERY_MAPS_BUDGET_APPROVAL_REF`, positive daily call caps; non-prod `ok:true, liveReady:false`; production exits 1 with blockers; never fabricates approval/route matrix evidence.
- No API/schema changes: OpenAPI unchanged **123 routes / 107 paths / 150 schemas** (frontend types unchanged/regenerated); manifest unchanged **39 collections / 114 indexes / 153 ops**; delivery Jest **57 suites / 580 tests**; backend build/tsc/eslint exit 0; new targeted geo providers spec **11 tests**; static quality gate **3/3 green** (12/12 checks). No live network calls made.

Still blocked (external, cannot be faked):
- Real provider accounts/keys/token scopes (OSRM hosting, Google Maps Platform billing, Mapbox project) in deployment secret store; quota/budget approval (`DELIVERY_MAPS_BUDGET_APPROVAL_REF`) and positive daily call caps signed off by Finance/Ops + provider-side cost alerts.
- Real staging/production route matrix + ETA evidence (multiple Bengaluru pairs, <=40 km / >40 km boundary, fail-closed outage/timeout drill, reference comparison) and geocoding accuracy/attribution evidence.
- Distributed/multi-instance budget + cost-alert monitoring sign-off (current caps are process-local) and provider quota/on-call drill; legal/provider attribution terms remain Track 8.6.

---

## Chunk 8.4 summary (partial, not DONE)

Landed:
- Live push provider `LivePushProvider` (`DELIVERY_PUSH_PROVIDER=webpush|fcm|apns|multi`): Web Push (VAPID, `web-push`, JSON subscription token), FCM legacy HTTP (`DELIVERY_FCM_SERVER_KEY`), APNs token-based HTTP/2 (ES256 JWT, `DELIVERY_APNS_*`, `DELIVERY_APNS_ENVIRONMENT`/`DELIVERY_APNS_BASE_URL`), `multi` platform routing; strict response validation, timeouts (`DELIVERY_PUSH_TIMEOUT_MS`), invalid-token mapping, fail-closed 503 `PUSH_PROVIDER_UNAVAILABLE`/`PROVIDER_NOT_CONFIGURED`; placeholder/HTTPS/production validation.
- Live OTP providers behind `DELIVERY_OTP_PROVIDER=msg91|twilio`: MSG91 flow API and Twilio Messages API (SMS + WhatsApp), required `DELIVERY_OTP_DLT_TEMPLATE_ID`, WhatsApp template `DELIVERY_OTP_WHATSAPP_TEMPLATE_ID`, Twilio `<AccountSid>:<AuthToken>` key format/Messaging Service SID/ContentSid support, fail-closed 503 `OTP_PROVIDER_UNAVAILABLE`, no raw OTP logging/storage.
- Live HTTP SMS/WhatsApp fallback transport `DELIVERY_MESSAGING_PROVIDER=http|provider` (`DELIVERY_MESSAGING_BASE_URL`, `DELIVERY_MESSAGING_API_KEY`, `DELIVERY_MESSAGING_SMS_TEMPLATE_ID`, `DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID`, timeout): POST `/sms` or `/whatsapp` with idempotency header, strict response validation, invalid-recipient `invalidToken` mapping, fail-closed 503 `MESSAGING_PROVIDER_UNAVAILABLE`; dev default remains non-production only and production defaults fail closed.
- Readiness `npm run verify:delivery-messaging` (`scripts/check-delivery-messaging-readiness.js [--json] [--require-live]`): checks live OTP/push/messaging transport, DLT/WhatsApp template IDs, `DELIVERY_DLT_TEMPLATE_APPROVAL_REF` and `DELIVERY_PUSH_PROVIDER_ACCOUNT_REF`; non-prod `ok:true, liveReady:false`; production exits 1 with blockers; never fabricates delivery evidence/approvals.
- No API/DTO/schema changes: OpenAPI unchanged **123 routes / 107 paths / 150 schemas** (frontend types regenerated); manifest unchanged **39 collections / 114 indexes / 153 ops**; delivery Jest **58 suites / 592 tests** (new `delivery-live-messaging.spec.ts` 12 tests); backend build/tsc/eslint exit 0; static quality gate **3/3 green** (12/12 checks; backend 0 errors / 9670 warnings). No live network calls made.

Still blocked (external, cannot be faked):
- Real Web Push VAPID keys/subject, FCM server key/project (or HTTP v1 service account), APNs `.p8` auth key/key id/team id/bundle id in deployment secret store; record `DELIVERY_PUSH_PROVIDER_ACCOUNT_REF`.
- Registered DLT entity/sender/SMS templates + WhatsApp templates/language with MSG91/Twilio or chosen gateway; DLT/WhatsApp template IDs and `DELIVERY_DLT_TEMPLATE_APPROVAL_REF`; HTTP messaging gateway endpoint/key/templates.
- Real device/sandbox evidence: installed-PWA Web Push, Android FCM, iOS APNs, MSG91/Twilio SMS+WhatsApp OTP on real numbers, fallback SMS/WhatsApp dispatch + delivery receipts/status callbacks, invalid-token pruning with real provider responses, rate-limit/quota/cost monitoring and fallback/DLQ drill; legal/DPDP/consent/retention approval remains Track 8.6.

---

## Chunk 8.5 summary (partial, not DONE)

Landed (client-only, frontend; no backend/API/schema/env changes):
- `rider-gps-policy.ts`: honest runtime capability/disclosure (`pwa` foreground-only vs native Android/iOS background), permission normalization, server-aligned adaptive schedule (active 2-4 s / 10 m, idle 15-30 s / 50 m clamped from `nextPingAfterSec`), fix validation, movement/heartbeat send decision, ping payload builder (monotonic `seq`, real fix timestamp, optional heading/speed/battery/jobId/deviceId/appVersion/mock flag), retry backoff helper and status view builder.
- `native-background-gps.ts`: injectable `WheelHouseNative` container bridge contract + strict detection (invalid/missing bridge stays an honest PWA), native foreground/background permission read/request, browser permission read, and `RiderGpsTracker` using real `navigator.geolocation.watchPosition` (PWA foreground; pauses/clears on hidden with `PWA_FOREGROUND_ONLY`) or bridge background service/listener (native). No fabricated fixes; failures surface as denied/paused/error with no ping.
- `RiderGpsStatusPanel.tsx` mounted in `RiderShiftPage`: runtime badge, disclosure, permission check, explicit Start/Stop live GPS (signed-in rider, start disabled offline, nothing auto-starts), tracker status/ping count/last ping/`nextPingAfterSec` hint, offline hint, accessible notices/errors; stops on unmount and pauses/restarts with shift online state. Uses existing rider `/rider/location` ping API from Chunk 4.7, never displays coordinates/tokens.
- `rider-gps.test.ts` (11 tests, injected watch/bridge/permission stubs + SSR only) and `ui-delivery-rider-app.spec.ts` assertions (panel visible, PWA foreground-only disclosure, Start enabled after going online).
- No API/schema/migration changes: OpenAPI stays **123 routes / 107 paths / 150 schemas**; manifest stays **39 collections / 114 indexes / 153 ops**; backend untouched (prior baseline delivery Jest **58 suites / 592 tests**).
- Frontend `npx tsc --noEmit` exit 0; full Vitest **50 files / 237 tests passed**; static quality gate **3/3 green** (12/12 checks; backend 0 errors / 9674 warnings, frontend 0 errors / 2506 warnings). Delivery Playwright result recorded in `docs/QUALITY-GATE.md`.

Still blocked (external, cannot be faked):
- Google Play Console + Apple Developer/App Store Connect accounts, app/bundle IDs, tax/banking agreements; native Android/iOS wrapper project (Capacitor/React Native/WebView) implementing the `WheelHouseNative` bridge, permissions (`ACCESS_BACKGROUND_LOCATION` / Always + `UIBackgroundModes: location`), foreground service/background location modes.
- Build/signing keys, certificates/profiles, release CI pipeline, store listings/privacy/data-safety forms, Play background-location declaration + review, App Store review notes/approval.
- Real-device background tracking test evidence (Android foreground service + iOS background fixes across live shifts, hidden/locked screen, battery/Doze/OS-kill, mock-location/battery signals, reconnect/sequence with real backend) and legal/DPDP/privacy approval (Tracks 8.6/8.7).

Honest limitation: the shipped rider app is still the PWA and remains foreground-only; background GPS requires the future native app.

---

## Chunk 8.6 summary (partial, not DONE)

Landed (readiness/sign-off foundations; no runtime/API/schema changes):
- `car-rental-backend/src/delivery/compliance/compliance-readiness.rules.ts` + `scripts/check-delivery-compliance-readiness.js` + npm script `verify:delivery-compliance` (`[--json] [--require-live]`): env-only readiness evaluator for `DELIVERY_ENABLED`, `DELIVERY_INSURANCE_POLICY_REF` (goods-in-transit), `DELIVERY_PROHIBITED_ITEMS_POLICY_REF`, `DELIVERY_LIABILITY_TERMS_REF`, `DELIVERY_DPDP_RETENTION_POLICY_REF`, `DELIVERY_CONTRACTOR_TERMS_REF`, shared `DELIVERY_GST_APPROVAL_REF` and `DELIVERY_LEGAL_SIGNOFF_REF`. Placeholder/blank refs rejected; `externalEvidence` booleans only; production exits 1 until `DELIVERY_ENABLED=true` + all refs supplied (`ok:true, legalReady:true`); non-production exits 0 with warnings/`ok:true, legalReady:false`; `--require-live` enforces non-prod failure; report note states it is not legal/insurer/CA/DPDP sign-off.
- Existing foundations linked/documented: quote `insurance` disclosure inactive until D8 closes, mandatory `prohibitedAttestation`, prohibited/oversized/unsafe parcel flag policy, DPDP retention owner sign-off/tooling, location/proof-media retention, D3 contractor model, Chunk 8.1 GST/finance readiness refs.
- `.env.example` adds the new reference placeholders; `docs/delivery/LEGAL-COMPLIANCE-INSURANCE.md` records implementation, evidence, blockers and honest limitations. No OpenAPI/manifest changes (stays **123 routes / 107 paths / 150 schemas**; **39 collections / 114 indexes / 153 ops**).
- New `delivery-compliance-readiness.spec.ts` **1 suite / 5 tests**; backend tsc/build/eslint, full delivery Jest and static gate recorded in `docs/QUALITY-GATE.md`.

Still blocked (external, cannot be faked):
- Goods-in-transit insurance policy/cover note issued by insurer/broker, sum insured/declared-value/exclusions/claims process; final prohibited-items list + customer terms + liability/claims policy; DPDP notice/consent/retention/grievance/DPO approval; rider independent-contractor agreement/TDS/tax terms (D3); GST invoicing approval + templates (shared with 8.1); consolidated Legal/insurance sign-off reference and signed evidence attachments.

---

## Chunk 8.7 summary (partial, not DONE)

Landed (readiness/evidence-reference aggregation only; no runtime/API/schema changes):
- `car-rental-backend/src/delivery/launch/launch-gates.rules.ts` + `scripts/check-delivery-launch-gates-readiness.js` + npm script `verify:delivery-launch-gates` (`[--json] [--require-live]`): aggregates Chunk 8.1-8.6 readiness reports (`payments` liveReady, `kyc` liveVerificationReady, `maps` liveReady, `messaging` liveReady, `compliance` legalReady) and checks `DELIVERY_ENABLED` plus 8 operational evidence refs: `DELIVERY_HA_DR_PLAN_REF`, `DELIVERY_BACKUP_RESTORE_REHEARSAL_REF`, `DELIVERY_PENTEST_CLOSURE_REF`, `DELIVERY_UAT_SIGN_OFF_REF`, `DELIVERY_ONCALL_RUNBOOK_REF`, `DELIVERY_ROLLBACK_REHEARSAL_REF`, `DELIVERY_STAGING_LOAD_SOAK_REF`, `DELIVERY_LAUNCH_GATE_SIGN_OFF_REF`. Placeholder/blank refs rejected; `sections` summarizes each track; `externalEvidence` booleans only; non-prod exits 0 with warnings/`ok:true, launchReady:false`; production exits 1 until all tracks ready + refs supplied (`launchReady:true`); `--require-live` enforces non-prod failure. Report note states it is not HA/DR/restore/pen-test/UAT/on-call/rollback/soak/launch sign-off evidence and supplements existing production gates/pilot sign-off/launch checklist.
- `.env.example` adds the 8.7 reference placeholders; `docs/delivery/PRODUCTION-LAUNCH-GATES.md` records implementation, evidence, blockers and limitations; `docs/MARKETPLACE-LAUNCH-GATES.md` cross-links the delivery supplement. No OpenAPI/manifest changes (stays **123 routes / 107 paths / 150 schemas**; **39 collections / 114 indexes / 153 ops**).
- New `delivery-launch-gates.spec.ts` **1 suite / 6 tests** (incl. full production fixture env `launchReady:true`); backend tsc/build/eslint, full delivery Jest and static gate recorded in `docs/QUALITY-GATE.md`.

Still blocked (external, cannot be faked):
- Real HA/DR plan + failover drill; real Mongo + private media backup/restore rehearsal; staging benchmark + full 5,000-job/30m soak + chaos/reconciliation report; pen-test report + closure/accepted-risk disposition; pilot UAT owner sign-off; on-call rota/escalation/runbook publication; rollback rehearsal (flag/tag/schema); signed `docs/MARKETPLACE-LAUNCH-GATES.md` checklist and `DELIVERY_LAUNCH_GATE_SIGN_OFF_REF`; plus all 8.1-8.6 external credentials/sign-offs remain open. Track 8 NOT complete.

---

## Local implementation pass (20 Dec 2026) — local/demo only; external closure still blocked

This pass converted the remaining Track 8.1-8.7 external/blocked items into working, tested **local** implementations/materials
without fabricating provider, legal, pen-test, store, UAT or signature evidence:

- **8.2 Manual-entry KYC bypass + format validation:** `DELIVERY_KYC_PROVIDER=manual_entry` non-production bypass
  (`manual-entry-kyc`, fails closed in production), explicit UI/admin provider label, strict client+server Aadhaar/PAN/DL/RC/
  vehicle/insurance/PUC/permit format rules; real browser E2E `delivery-realtime-kyc-manual.spec.ts` passed.
- **8.3 Google Maps:** backend `DELIVERY_MAP_PROVIDER=google` config/validation provider; frontend keyless Google Maps embed
  iframe + directions link on tracking map, Google Maps link on marketplace map, CSP `frame-src` allowlist; unit tests plus real
  browser assertion of embed/link URLs in `ui-delivery-tracking-fallback.spec.ts` (no live Google key).
- **8.4 Browser push + OTP dev mode:** Web Push/VAPID enrollment helper + `/sw.js` service worker flow + rider shift UI
  disclosure/status; `wave-dispatch.service.ts` sends `delivery.offer.received` after offers; fixed notification inbox upsert
  `updatedAt` conflict; real browser E2E `delivery-realtime-push.spec.ts` passed (PushManager mocked in automation; no real push
  delivery/Firebase project claim). OTP dev mode existing dev code verified locally; production remains fail-closed.
- **8.5 Native wrapper:** `car-rental-mobile` route `/rider-native` (Expo/React Native WebView) hosting rider PWA, same-origin
  navigation lock, injected `WheelHouseNative` bridge backed by `expo-location` background task + Expo config plugin permissions;
  mobile `tsc --noEmit` exit 0, `node --test` bridge policy/injection **5/5 passed**; no device build/store approval claimed.
- **8.6/8.7 Sign-off pack + local drills:** created `docs/delivery/SIGNOFF-PACK/` with unsigned working drafts/blank signatures
  for legal/finance/insurance/DPDP/contractor, HA/DR, on-call/rota, UAT, pen-test readiness, rollback, signed launch checklist,
  and `LOCAL-DRILLS-EVIDENCE-2026-12-20.md` recording actual local backup/restore (152 collections / 97,359 docs twice),
  rollback manifest check (153/153 ops), reduced soak (500 jobs + 20s, 0 mismatches/invariant failures), security/OTP/provider
  Jest 29 tests (plus `delivery-rider-auth.spec.ts` 1 suite / 8 tests). All external evidence/signatures remain PENDING/UNSIGNED.

Final local regression after this pass: backend delivery Jest **63 suites / 618 tests passed**; frontend Vitest **54 files / 250
tests passed**; frontend `tsc`/build, backend build/tsc exit 0; realtime browser E2E **18/18 headless + 18/18 headed**; delivery
Playwright **24/24** (plus updated tracking-fallback spec 3/3 with Google embed assertions); static quality gate **3/3 green**
(12/12 checks). Details in `docs/delivery/REALTIME-BROWSER-E2E-REPORT.md`, `docs/QUALITY-GATE.md` and `SIGNOFF-PACK/`.

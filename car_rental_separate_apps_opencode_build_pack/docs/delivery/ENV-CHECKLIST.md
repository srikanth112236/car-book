# Delivery Provider Environment Checklist (Chunk 0.3)

Date: 20 Dec 2026
Date: 20 Dec 2026
Status: **Chunk 0.3 complete + Chunk 8.1 payment/UPI/payout live adapters + Chunk 8.2 KYC live adapter/webhook/recheck/SLA + Chunk 8.3 routing/map/geocoding live adapters/budget caps + Chunk 8.4 push/OTP/SMS-WhatsApp DLT live adapters**
Code:
- Interfaces: `car-rental-backend/src/delivery/providers/provider.interfaces.ts`
- Config/resolution: `car-rental-backend/src/delivery/providers/delivery-provider-config.ts`
- Dev adapters: `dev-routing.provider.ts`, `dev-otp.provider.ts`, `dev-push.provider.ts`, `dev-payment.provider.ts`, `dev-kyc.provider.ts`, `dev-map.provider.ts`, `dev-geocoding.provider.ts`, `manual-kyc.provider.ts`
- Live adapters: `razorpay-payment.provider.ts` (Chunk 8.1), `http-kyc.provider.ts` (Chunk 8.2), `live-routing.providers.ts` + `live-map.providers.ts` + `live-geocoding.providers.ts` (Chunk 8.3), `live-push.providers.ts` + `live-otp.providers.ts` + `http-delivery-messaging.transport.ts` (Chunk 8.4)
- Shared helpers: `provider-budget.rules.ts` (daily call caps + alert levels, Chunk 8.3), `maps-readiness.rules.ts` (Chunk 8.3 readiness), `messaging-readiness.rules.ts` (Chunk 8.4 readiness)
- Fail-closed adapters: `unavailable.providers.ts`
- Module: `DeliveryProvidersModule` registered in `car-rental-backend/src/app.module.ts`
- Checklist scripts: `car-rental-backend/scripts/check-delivery-providers.js` (`npm run verify:delivery-providers`), `scripts/check-delivery-payments-readiness.js` (`npm run verify:delivery-payments`), `scripts/check-delivery-kyc-readiness.js` (`npm run verify:delivery-kyc`), `scripts/check-delivery-maps-readiness.js` (`npm run verify:delivery-maps`), `scripts/check-delivery-messaging-readiness.js` (`npm run verify:delivery-messaging`)

---

## 1. Feature flags

| Env var | Default | Meaning |
|---|---|---|
| `DELIVERY_ENABLED` | `false` | Master switch. Delivery controllers/services call `DeliveryProvidersService.assertDeliveryEnabled()` and return 503 `DELIVERY_DISABLED` while false. |
| `DELIVERY_COD_ENABLED` | `false` | D7: COD/UPI QR endpoints stay flagged off by default; Chunk 6.5 implements COD collection, UPI QR fallback and remittance reconciliation behind this flag. Track 8.1 adds an optional live HTTP UPI QR adapter (`DELIVERY_UPI_QR_PROVIDER=http`); production defaults/invalid config still fail closed with 503 `UPI_QR_UNAVAILABLE`. |
| `DELIVERY_COD_REMITTANCE_OWNER` | unset | Chunk 8.1/readiness: assigned COD cash/UPI remittance owner reference; required in production when `DELIVERY_COD_ENABLED=true` (reference only; owner sign-off still required). |
| `DELIVERY_FINANCE_SIGNOFF_REF` | unset | Chunk 8.1/readiness: Finance sign-off evidence reference checked by `verify:delivery-payments` (never fabricated; production blocker when missing). |
| `DELIVERY_GST_APPROVAL_REF` | unset | Chunk 8.1/readiness: GST approval evidence reference checked by `verify:delivery-payments` (never fabricated; production blocker when missing). |
| `DELIVERY_FINANCE_RECON_REF` | unset | Chunk 8.1/readiness: Finance reconciliation evidence reference checked by `verify:delivery-payments` (never fabricated; production blocker when missing). |
| `DELIVERY_ESCROW_POLICY_REF` | unset | Chunk 8.1/readiness: escrow/reserve policy sign-off reference checked by `verify:delivery-payments` (never fabricated; production blocker when missing). |
| `DELIVERY_REFUND_POLICY_REF` | unset | Chunk 8.1/readiness: refund/dispute auto-refund policy sign-off reference checked by `verify:delivery-payments` (never fabricated; production blocker when missing). |
| `DELIVERY_MAPS_BUDGET_APPROVAL_REF` | unset | Chunk 8.3/readiness: maps/routing/geocoding budget/quota approval reference checked by `verify:delivery-maps` (never fabricated; production blocker when missing). |
| `DELIVERY_OTP_DLT_TEMPLATE_ID` | unset | Chunk 8.4/readiness: DLT SMS template ID required for live MSG91/Twilio OTP and checked by `verify:delivery-messaging` (registration still external). |
| `DELIVERY_OTP_WHATSAPP_TEMPLATE_ID` | unset | Chunk 8.4/readiness: WhatsApp template ID for WhatsApp OTP; adapter fails closed without it, production readiness requires it. |
| `DELIVERY_OTP_TIMEOUT_MS` | `15000` (clamp 1000-60000) | Chunk 8.4 live OTP provider HTTP timeout. |
| `DELIVERY_PUSH_TIMEOUT_MS` | `15000` (clamp 1000-60000) | Chunk 8.4 FCM/APNs HTTP timeout. |
| `DELIVERY_APNS_ENVIRONMENT` | unset (production in production, sandbox outside) | Chunk 8.4 APNs environment `production|sandbox`; sandbox rejected in production. |
| `DELIVERY_APNS_BASE_URL` | unset | Chunk 8.4 optional HTTPS APNs host override (must be HTTPS). |
| `DELIVERY_MESSAGING_PROVIDER` | `dev` | Chunk 8.4 SMS/WhatsApp DLT fallback selection: `dev` fixture outside production only; `http`/`provider` live HTTP transport (invalid/missing fails closed 503 `PROVIDER_NOT_CONFIGURED`). |
| `DELIVERY_MESSAGING_BASE_URL` | unset | Chunk 8.4 live HTTP messaging gateway base URL (HTTPS required in production). |
| `DELIVERY_MESSAGING_API_KEY` | unset | Chunk 8.4 live HTTP messaging Bearer key (non-placeholder; never logged). |
| `DELIVERY_MESSAGING_SMS_TEMPLATE_ID` | unset | Chunk 8.4 DLT SMS template ID sent with fallback messages; production readiness requires it. |
| `DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID` | unset | Chunk 8.4 WhatsApp template ID sent with fallback messages; production readiness requires it. |
| `DELIVERY_MESSAGING_TIMEOUT_MS` | `15000` (clamp 1000-60000) | Chunk 8.4 live HTTP messaging timeout. |
| `DELIVERY_DLT_TEMPLATE_APPROVAL_REF` | unset | Chunk 8.4/readiness: registered DLT/WhatsApp template approval reference checked by `verify:delivery-messaging` (never fabricated). |
| `DELIVERY_PUSH_PROVIDER_ACCOUNT_REF` | unset | Chunk 8.4/readiness: Web Push/FCM/APNs account + credentials evidence reference checked by `verify:delivery-messaging` (never fabricated). |
| `DELIVERY_ROUTING_TIMEOUT_MS` | `15000` (clamp 1000-60000) | Chunk 8.3 shared timeout for live routing and geocoding provider HTTP calls. |
| `DELIVERY_ROUTING_DAILY_CALL_BUDGET` | unset (0 = no in-process cap) | Chunk 8.3 server-side routing call cap per UTC day; exceeded calls fail closed 503 `PROVIDER_QUOTA_EXCEEDED` before any provider request; production readiness requires a positive cap. |
| `DELIVERY_GEOCODING_DAILY_CALL_BUDGET` | unset (0 = no in-process cap) | Chunk 8.3 server-side geocoding call cap per UTC day; exceeded calls fail closed 503 `PROVIDER_QUOTA_EXCEEDED`; production readiness requires a positive cap. |
| `DELIVERY_GEOCODING_PROVIDER` | `dev` | Chunk 8.3 geocoding provider selection (`dev` non-prod fixture; live `osm`/`google`/`mapbox`). |
| `DELIVERY_GEOCODING_BASE_URL` | unset | Chunk 8.3 OSM/Nominatim geocoding base URL (HTTPS required in production). |
| `DELIVERY_MAP_STYLE_URL` | unset (Mapbox default style URL) | Chunk 8.3 optional Mapbox style URL override (HTTPS required in production). |
| `DELIVERY_KYC_PROVIDER_ACCOUNT_REF` | unset | Chunk 8.2/readiness: KYC/KYB provider account/DPA evidence reference checked by `verify:delivery-kyc` (never fabricated; production blocker when missing). |
| `DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF` | unset | Chunk 8.2/readiness: Ops manual-fallback SLA sign-off reference checked by `verify:delivery-kyc` (never fabricated; production blocker when missing). |
| `DELIVERY_KYC_WEBHOOK_SECRET` | unset (dev fixture `DELIVERY_DEV_KYC_WEBHOOK_SECRET`) | Chunk 8.2 KYC webhook HMAC secret; required for live `DELIVERY_KYC_PROVIDER=provider` (production blocker if missing/placeholder). |
| `DELIVERY_KYC_TIMEOUT_MS` | `15000` (clamp 1000-60000) | Chunk 8.2 HTTP KYC provider request timeout. |
| `DELIVERY_KYC_MANUAL_REVIEW_SLA_HOURS` | `24` (clamp 1-168) | Chunk 8.2 manual-review SLA due window; breaches flagged once by `delivery-kyc-maintenance`. |
| `DELIVERY_KYC_RECHECK_INTERVAL_DAYS` | `30` (clamp 1-365) | Chunk 8.2 interval before rechecking verified/approved documents. |
| `DELIVERY_KYC_RECHECK_WINDOW_DAYS` | `7` (clamp 1-60) | Chunk 8.2 legacy expiring-document recheck horizon when `recheckAt` is absent. |
| `DELIVERY_KYC_RECHECK_BATCH_SIZE` | `50` (clamp 1-500) | Chunk 8.2 max SLA/recheck documents per maintenance sweep. |
| `DELIVERY_KYC_WEBHOOK_TOLERANCE_SEC` | `300` (clamp 30-3600) | Chunk 8.2 KYC webhook timestamp replay window. |
| `DELIVERY_APPROXIMATE_DISTANCE_ALLOWED` | `false` | D2: approximate distance allowed only for explicitly labelled non-dispatch estimates; never enables production dispatch. |
| `DELIVERY_LOCATION_RETENTION_DAYS` | `30` (max `90`) | TTL retention for `riderlocations` (chunk 0.4). |
| `DELIVERY_LOCATION_INGEST_MAX_ACCURACY_M` | `50` (clamp 5-500) | Chunk 4.3 ingest rejects pings above this accuracy; separate from eligibility `DELIVERY_LOCATION_MAX_ACCURACY_M` (150). |
| `DELIVERY_LOCATION_MAX_SPEED_KPH` | `120` (clamp 20-300) | Chunk 4.3 impossible speed/teleport threshold. |
| `DELIVERY_LOCATION_ACTIVE_INTERVAL_SEC` | `3` (clamp 2-4) | Active GPS cadence hint returned in `nextPingAfterSec`. |
| `DELIVERY_LOCATION_IDLE_INTERVAL_SEC` | `20` (clamp 15-30) | Online idle GPS cadence hint returned in `nextPingAfterSec`. |
| `DELIVERY_LOCATION_PRESENCE_SWEEP_INTERVAL_MS` | `15000` (clamp 1000-60000) | Stale presence auto-offline sweep interval. |
| `DELIVERY_MAP_SNAP_MAX_DISTANCE_M` | `40` (clamp 5-200) | Chunk 4.4 max distance from route polyline for smoothed display snap. |
| `DELIVERY_ARRIVAL_GEOFENCE_M` | `100` (clamp 25-100) | Chunk 4.4 arrival geofence radius (capped at <=100 m). |
| `DELIVERY_NOTIFICATION_MAX_ATTEMPTS` | `3` (clamp 1-10) | Chunk 4.5 delivery notification retry attempts before permanent DLQ move. |
| `DELIVERY_NOTIFICATION_RETRY_BACKOFF_MS` | `5000` (clamp 0-600000) | Chunk 4.5 base exponential retry backoff for delivery notifications. |
| `DELIVERY_NOTIFICATION_INCLUDE_OPTIONAL` | `true` | Chunk 4.5 flag: allow optional fallback channels (e.g. rider assignment SMS) when caller opts in; `false` disables all optional channels. |
| `DELIVERY_RIDER_OTP_SECRET` | `dev-rider-otp-secret` (prod required, falls back to quote/tracking/JWT access secret) | Chunk 5.1 keyed HMAC secret for rider login OTP hashes; production fails closed if no secret is configured. |
| `DELIVERY_RIDER_OTP_TTL_SEC` | `300` (clamp 60-900) | Chunk 5.1 rider login OTP validity window. |
| `DELIVERY_RIDER_OTP_RESEND_SEC` | `60` (clamp 15-300) | Chunk 5.1 rider OTP resend cooldown per rider account. |
| `DELIVERY_RIDER_OTP_MAX_ATTEMPTS` | `5` (clamp 3-10) | Chunk 5.1 max wrong OTP attempts before lockout (new OTP required). |
| `DELIVERY_RIDER_REFRESH_TTL_DAYS` | `30` (clamp 1-90) | Chunk 5.1 rider rotating refresh-token session lifetime. |
| `DELIVERY_RIDER_ACCESS_TTL_SECONDS` | `900` (clamp 60-3600) | Chunk 5.1 rider access JWT lifetime. |
| `DELIVERY_RIDER_DEFAULT_COMPANY_ID` | unset | Chunk 5.1 optional phone-first login fallback company when a single tenant is not resolvable; otherwise `?companyId=` is required. |
| `DELIVERY_DOCUMENT_EXPIRY_WARN_DAYS` | `30` (clamp 7-90) | Chunk 5.2 documents expiring within this many days report `expiryState: 'expiring_soon'` (still valid until actual expiry). |
| `DELIVERY_SHIFT_SELFIE_TTL_SEC` | `28800` (clamp 3600-86400) | Chunk 5.3 how long a verified shift-start selfie keeps shift online readiness valid. |
| `DELIVERY_SHIFT_SELFIE_CHALLENGE_TTL_SEC` | `120` (clamp 30-600) | Chunk 5.3 single-use randomized selfie challenge nonce validity window. |
| `DELIVERY_SOS_LOCATION_SHARE_MINUTES` | `30` (clamp 5-120) | Chunk 5.3 SOS live location share window (`rider:sos_location` to ops zone rooms). |
| `DELIVERY_SUBSCRIPTION_RENEWAL_LEAD_HOURS` | `1` (clamp 1-24) | Chunk 5.6 auto-renew plans enter `renewal_due` within this many hours before `endsAt` (rolling UTC hours; still eligible). |
| `DELIVERY_SUBSCRIPTION_PENDING_PAYMENT_TTL_MINUTES` | `30` (clamp 5-1440) | Chunk 5.6 pending `scheduled` purchase window before lifecycle marks it `expired` (`PAYMENT_PENDING_EXPIRED`) and voids the unpaid invoice. |
| `DELIVERY_JOB_OTP_SECRET` | `dev-delivery-job-otp-secret` (prod required; falls back to `DELIVERY_RIDER_OTP_SECRET` / `DELIVERY_QUOTE_SECRET` / `DELIVERY_TRACKING_SECRET` / `JWT_ACCESS_SECRET`) | Chunk 5.8 keyed HMAC-SHA256 secret for pickup/drop handover OTP hashes stored on jobs/stops; production fails closed if no secret is configured. |
| `DELIVERY_JOB_OTP_TTL_SEC` | `86400` (clamp 300-259200) | Chunk 5.8 pickup/drop handover OTP validity window measured from job creation. |
| `DELIVERY_JOB_OTP_MAX_ATTEMPTS` | `5` (clamp 3-10) | Chunk 5.8 max wrong handover OTP attempts per stage before lockout (`*_OTP_ATTEMPTS_EXCEEDED`). |
| `DELIVERY_JOB_OTP_RESEND_COOLDOWN_SEC` | `30` (clamp 10-300) | Chunk 6.1 minimum seconds between handover OTP resends for the same job+stage (`*_OTP_RESEND_COOLDOWN` 429 with `retryAfterSec`). |
| `DELIVERY_JOB_OTP_MAX_RESENDS` | `5` (clamp 1-20) | Chunk 6.1 max manual handover OTP resends per job+stage (`*_OTP_RESEND_LIMIT_EXCEEDED` 429). |
| `DELIVERY_DEV_JOB_OTP_CODE` | `123456` (4-6 numeric digits) | Chunk 5.8 non-production handover OTP fixture code; production generates a random 4-digit code and ignores this value. |
| `DELIVERY_PAYOUT_PROVIDER` | `dev` | Chunk 5.9/8.1 rider payout adapter selection. `dev` (deterministic no-op reference, pending status, explicit no-transfer disclosure) outside production only; `http`/`provider` wires `HttpRiderPayoutAdapter` (needs `DELIVERY_PAYOUT_BASE_URL` + `DELIVERY_PAYOUT_API_KEY`; production requires HTTPS + non-placeholder key and fails closed 503 `PAYOUT_PROVIDER_UNAVAILABLE` otherwise). Riders must onboard a payout destination (`payoutDetails` encrypted at rest) before live HTTP payouts; live evidence/finance sign-off remain external. |
| `DELIVERY_PAYOUT_BASE_URL` | unset | Chunk 8.1 live HTTP payout provider base URL (HTTPS required in production). |
| `DELIVERY_PAYOUT_API_KEY` | unset | Chunk 8.1 live HTTP payout provider Bearer API key (non-placeholder required; never logged). |
| `DELIVERY_PAYOUT_TIMEOUT_MS` | `15000` (clamp 1000-60000) | Chunk 8.1 live HTTP payout provider request timeout. |
| `DELIVERY_PROOF_MAX_BYTES` | `5242880` (5 MiB; clamp 1024-7340032) | Chunk 6.2 max decoded bytes per proof photo/signature upload (`PROOF_FILE_TOO_LARGE` 400 above limit). Capped at 7 MiB so base64 JSON fits the 10 MiB express body limit. |
| `DELIVERY_PROOF_ORPHAN_TTL_HOURS` | `24` (clamp 1-720) | Chunk 6.2 age after which unlinked proof media rows/files are purged by the orphan cleanup sweep (linked media and `legalHold` rows are never purged). |
| `DELIVERY_PROOF_URL_TTL_SEC` | `900` (clamp 60-86400) | Chunk 6.2 signed private media URL lifetime returned by proof media reads (HMAC token bound to file ref + expiry + companyId). |
| `EQUIPMENT_IDLE_THRESHOLD_MIN` | `5` (clamp 1-120) | Chunk 6.4 commercial equipment shift idle/waiting timer threshold in minutes; contiguous geofence-backed idle or waiting stretches at/above this mark episodes `thresholdExceeded` / `idleThresholdExceeded`. |
| `EQUIPMENT_HOUR_MISMATCH_TOLERANCE_H` | `0.25` (clamp 0-2) | Chunk 6.4 allowed hour-meter delta over elapsed wall-clock shift hours before shift end is rejected with `EQUIPMENT_HOUR_MISMATCH`. |
| `DELIVERY_UPI_QR_PROVIDER` | `dev` | Chunk 6.5/8.1 UPI QR fallback adapter selection. `dev` (deterministic fixture UPI URI/verification, explicit no-real-payment disclosure) outside production only; `http`/`provider` wires `HttpUpiQrAdapter` (needs `DELIVERY_UPI_QR_BASE_URL` + `DELIVERY_UPI_QR_API_KEY`; production requires HTTPS + non-placeholder key and fails closed 503 `UPI_QR_UNAVAILABLE` otherwise). Live provider/remittance owner evidence remains external. |
| `DELIVERY_UPI_QR_BASE_URL` | unset | Chunk 8.1 live HTTP UPI QR provider base URL (HTTPS required in production). |
| `DELIVERY_UPI_QR_API_KEY` | unset | Chunk 8.1 live HTTP UPI QR provider Bearer API key (non-placeholder required; never logged). |
| `DELIVERY_UPI_QR_TIMEOUT_MS` | `15000` (clamp 1000-60000) | Chunk 8.1 live HTTP UPI QR provider request timeout. |
| `DELIVERY_COD_QR_TTL_SEC` | `900` (clamp 60-3600) | Chunk 6.5 UPI QR expiry lifetime in seconds embedded in `expiresAt`/stored on the COD collection. |
| `DELIVERY_UNREACHABLE_TIMER_MINUTES` | `10` (clamp 1-60) | Chunk 2.8/6.6 customer-unreachable/wrong-address waiting countdown. Starting the timer requires a masked call/chat attempt; pickup expiry transitions to `failed`/no-show, drop expiry to `rto_in_progress`. |
| `DELIVERY_MASKED_CALL_PROVIDER` | `none` | Masked call provider port selection. `none` (default) fails closed `503 MASKED_CALL_PROVIDER_NOT_CONFIGURED` before persistence/audit/realtime; `stub` is non-production only and returns a labelled non-dialable placeholder `+910000000000` (`provider:'stub-masked-call', devMode:true`; selecting it in production fails closed `DEV_ADAPTER_DISABLED_IN_PRODUCTION`); `carrier` is recognized as the future live-carrier selection but the live adapter is not integrated yet and fails closed `503 LIVE_ADAPTER_NOT_IMPLEMENTED` (blocked on provider/credentials/legal/telecom sign-off). Legacy static `DELIVERY_MASKED_CALL_RELAY_NUMBERS` is ignored and no longer claims live bridging. Local realtime/duo/four-gaps E2E backend runs must set `DELIVERY_MASKED_CALL_PROVIDER=stub`. |
| `DELIVERY_MASKED_CALL_SESSION_TTL_SEC` | `900` (clamp 60-3600) | TTL for `POST /rider/jobs/{id}/call-session` masked call sessions. |
| `DELIVERY_RTO_RETURN_FARE_PCT` | `50` (clamp 0-100) | Chunk 2.8/6.6 provisional D9 RTO return fare as a percent of the job's pre-tax delivery subtotal; returned with a provisional breakdown and audit. |
| `DELIVERY_RTO_OTP_TTL_SEC` | `3600` (clamp 300-86400) | Chunk 6.6 RTO return OTP hash validity window from issuance/resend; expiry rejects completion with `RTO_OTP_EXPIRED` until the rider resends. |
| `DELIVERY_WAITING_FREE_MINUTES` | `10` (clamp 0-60) | Chunk 6.6 waiting-fee free window; waiting minutes beyond this are billed per started minute at snapshot `waitingFeePerMin`. |
| `DELIVERY_WAITING_FEE_CAP_MINUTES` | `10` (clamp 0-120) | Chunk 6.6 cap on chargeable waiting minutes per timer; the D9 default is 10 free + up to 10 chargeable minutes. |
| `DELIVERY_DISPUTE_SLA_HOURS` | `48` (clamp 1-168) | Chunk 6.7 support SLA window for opening a dispute; `slaDeadline = now + hours`; maintenance job `delivery-dispute-sla` escalates overdue open/under-review disputes. |
| `DELIVERY_DISPUTE_RESERVE_PCT` | `100` (clamp 0-100) | Chunk 6.7 provisional D8 dispute reserve hold percentage of an approved refund (`reserveAmount = refundAmount * pct / 100` unless an explicit `reserveAmount` is provided). |
| `DELIVERY_DISPUTE_EVIDENCE_MAX_BYTES` | `5242880` (5 MiB; clamp 1024-7340032) | Chunk 6.7 max decoded bytes per dispute evidence image upload (`PROOF_FILE_TOO_LARGE` 400 above limit). |
| `DELIVERY_OUTBOX_REPLAY_COOLDOWN_MINUTES` | `30` (clamp 5-1440) | Chunk 7.6 scheduled `delivery-outbox-replay` only replays dead outbox rows whose `deadLetteredAt` is older than this cooldown (prevents webhook hot loops while still recovering after receiver repair). |
| `DELIVERY_OUTBOX_REPLAY_LIMIT` | `25` (clamp 1-100) | Chunk 7.6 max cooldown-eligible dead outbox rows replayed per tenant per 15-minute job run. |

## 2. Provider selection

| Key | Env var | Dev value | Supported live values (Track 8 wiring) | Required env when live selected |
|---|---|---|---|---|
| routing | `DELIVERY_ROUTING_PROVIDER` | `dev` | `osrm`, `google`, `mapbox` (live adapters wired Chunk 8.3) | `DELIVERY_OSRM_BASE_URL` (HTTPS in production) / `DELIVERY_ROUTING_API_KEY` |
| otp | `DELIVERY_OTP_PROVIDER` | `dev` | `msg91`, `twilio` (live adapters wired Chunk 8.4) | `DELIVERY_OTP_API_KEY`, `DELIVERY_OTP_SENDER_ID`, `DELIVERY_OTP_DLT_TEMPLATE_ID`; Twilio API key format `<AccountSid>:<AuthToken>`; WhatsApp OTP requires `DELIVERY_OTP_WHATSAPP_TEMPLATE_ID` |
| push | `DELIVERY_PUSH_PROVIDER` | `dev` | `webpush`, `fcm`, `apns`, `multi` (live adapters wired Chunk 8.4) | `WEB_PUSH_VAPID_PUBLIC_KEY` + `WEB_PUSH_VAPID_PRIVATE_KEY` / `DELIVERY_FCM_SERVER_KEY` / `DELIVERY_APNS_KEY_ID`, `DELIVERY_APNS_TEAM_ID`, `DELIVERY_APNS_PRIVATE_KEY`, `DELIVERY_APNS_BUNDLE_ID` (`multi` requires all) |
| messaging | `DELIVERY_MESSAGING_PROVIDER` | `dev` | `http`/`provider` (HTTP live adapter wired Chunk 8.4) | `DELIVERY_MESSAGING_BASE_URL` (HTTPS in production), `DELIVERY_MESSAGING_API_KEY`, `DELIVERY_MESSAGING_SMS_TEMPLATE_ID`, `DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID` |
| payment | `DELIVERY_PAYMENT_PROVIDER` | `dev` | `razorpay` (REST adapter wired Chunk 8.1) | `RAZORPAY_KEY_ID` (`rzp_live_*` required in production), `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`; non-prod may use `rzp_test_*` test/demo keys (`mode:'test'`, `live=false`) |
| kyc | `DELIVERY_KYC_PROVIDER` | `dev` | `manual`, `provider` (HTTP live adapter wired Chunk 8.2), `manual_entry` (non-production manual-entry bypass only; disabled in production) | `manual` needs no keys (always manual_review, no webhook); `provider` needs `DELIVERY_KYC_API_KEY`, `DELIVERY_KYC_BASE_URL` (HTTPS in production), `DELIVERY_KYC_WEBHOOK_SECRET`; `manual_entry` is dev/demo only, labels provider `manual-entry-kyc`, and still enforces client+server document/vehicle format rules |
| map | `DELIVERY_MAP_PROVIDER` | `dev` | `osm`, `mapbox`, `google` (live map configs wired Chunk 8.3; `google` renders client-side keyless embed/links) | `DELIVERY_MAP_TILE_URL` (HTTPS in production) / `DELIVERY_MAPBOX_TOKEN` (+ optional `DELIVERY_MAP_STYLE_URL`) / `DELIVERY_ROUTING_API_KEY` for `google` config validation |
| frontend maps/push | `VITE_MAPS_PROVIDER`, `VITE_WEB_PUSH_VAPID_PUBLIC_KEY` | `google` (map default), unset | `google`/`osm`; VAPID public key | `VITE_MAPS_PROVIDER=google` renders keyless Google Maps embed/directions links (`frame-src` allows `maps.google.com`/`www.google.com`); `VITE_WEB_PUSH_VAPID_PUBLIC_KEY` (public half of backend VAPID key) enables browser PushManager enrollment on rider shift page |
| mobile rider wrapper | `EXPO_PUBLIC_RIDER_WEB_URL` | unset | rider PWA URL (`https://...` in release; `http://localhost` / `127.0.0.1` / `10.0.2.2` dev only) | Hosts `/rider` inside `car-rental-mobile` native WebView wrapper with `WheelHouseNative` background-location bridge; rejected other origins and missing config shows honest setup screen |
| geocoding | `DELIVERY_GEOCODING_PROVIDER` | `dev` | `osm`, `google`, `mapbox` (live adapters wired Chunk 8.3) | `DELIVERY_GEOCODING_BASE_URL` (HTTPS in production) / `DELIVERY_ROUTING_API_KEY` |
| upiQr | `DELIVERY_UPI_QR_PROVIDER` | `dev` | `http`/`provider` (HTTP live adapter wired Chunk 8.1) | `DELIVERY_UPI_QR_BASE_URL` (HTTPS in production), `DELIVERY_UPI_QR_API_KEY`; production defaults/invalid config fail closed 503 `UPI_QR_UNAVAILABLE` |
| masked_call | `DELIVERY_MASKED_CALL_PROVIDER` | `none` (default fail-closed) | `stub` (non-production placeholder only); `carrier` recognized future live carrier selection (adapter not integrated yet, fail-closed `LIVE_ADAPTER_NOT_IMPLEMENTED`) | No live carrier wired yet; carrier provider choice, credentials, legal/telecom sign-off remain external. Static relay-number pool ignored. |

Dev-only fixtures:
- `DELIVERY_DEV_OTP_CODE` (default `123456`) - fixed dev OTP fixture code.
- `DELIVERY_DEV_JOB_OTP_CODE` (default `123456`) - fixed non-production handover OTP code for pickup/drop verification (ignored in production).
- `DELIVERY_DEV_WEBHOOK_SECRET` (default `dev-delivery-webhook-secret`) - HMAC secret for dev payment webhook tests.

Order follows D11: routing/maps -> SMS/OTP -> payment -> push -> KYC.

## 3. Production fail-closed behavior (current state = Track 8.1 payment + 8.2 KYC + 8.3 routing/maps/geocoding + 8.4 push/OTP/SMS-WhatsApp DLT live adapters + 8.5 rider client GPS bridge + 8.6 compliance refs + 8.7 launch-gate refs; no new runtime env toggles)

`NODE_ENV=production` never falls back to a dev adapter. Resolution rules:

| Situation in production | Result |
|---|---|
| Provider env var unset | `NOT_CONFIGURED` (missing `DELIVERY_*_PROVIDER`) - calls throw 503 `PROVIDER_NOT_CONFIGURED`; webhook verify returns `{ valid: false }` |
| Provider env var = `dev` | `DEV_ADAPTER_DISABLED_IN_PRODUCTION` - 503 |
| Live value selected, required keys missing | `MISSING_PROVIDER_CREDENTIALS` with exact `missingEnv` list - 503 |
| Live payment `razorpay` selected with valid keys | Chunk 8.1: ready live adapter (`mode: 'live'`); production requires `rzp_live_*` key + non-placeholder secrets (`RAZORPAY_LIVE_KEY_REQUIRED_IN_PRODUCTION` / `RAZORPAY_PLACEHOLDER_CREDENTIALS` / `RAZORPAY_INVALID_KEY_ID` otherwise); non-prod `rzp_test_*` is ready but `live: false` |
| Other live value / unsupported value selected | `UNSUPPORTED_PROVIDER:<value>` - 503 (all supported live provider values are wired by Chunks 8.1-8.4) |
| Live KYC `provider` selected with valid config | Chunk 8.2: ready live adapter (`mode:'live'`, `live:true`); production requires API key + HTTPS base URL + non-placeholder webhook secret (`KYC_INSECURE_BASE_URL_IN_PRODUCTION` / `KYC_INVALID_BASE_URL` / `KYC_PLACEHOLDER_CREDENTIALS` otherwise) |
| Live routing `osrm`/`google`/`mapbox` with valid config | Chunk 8.3: ready live adapter (`mode:'live'`, `live:true`, `approximate:false`); `osrm` requires HTTPS `DELIVERY_OSRM_BASE_URL` in production (`OSRM_INSECURE_BASE_URL_IN_PRODUCTION`/`OSRM_PLACEHOLDER_BASE_URL`/`OSRM_INVALID_BASE_URL`); `google`/`mapbox` require non-placeholder `DELIVERY_ROUTING_API_KEY` (`ROUTING_PLACEHOLDER_CREDENTIALS`); errors/timeouts/invalid responses fail closed 503 `ROUTING_PROVIDER_UNAVAILABLE` |
| Live map `osm`/`mapbox` with valid config | Chunk 8.3: ready live provider (`live:true`, `offlinePlaceholder:false`); `osm` requires HTTPS `DELIVERY_MAP_TILE_URL` in production; `mapbox` requires non-placeholder `DELIVERY_MAPBOX_TOKEN` + optional HTTPS `DELIVERY_MAP_STYLE_URL` |
| Live geocoding `osm`/`google`/`mapbox` with valid config | Chunk 8.3: ready live adapter (`live:true`); `osm` requires HTTPS `DELIVERY_GEOCODING_BASE_URL` in production; `google`/`mapbox` require non-placeholder `DELIVERY_ROUTING_API_KEY`; errors/timeouts/invalid responses fail closed 503 `GEOCODING_PROVIDER_UNAVAILABLE` |
| Live OTP `msg91`/`twilio` with valid config | Chunk 8.4: ready live adapter (`live:true`, `devMode:false`); requires non-placeholder `DELIVERY_OTP_API_KEY`, `DELIVERY_OTP_SENDER_ID`, `DELIVERY_OTP_DLT_TEMPLATE_ID` (Twilio key `<AccountSid>:<AuthToken>`); WhatsApp channel requires `DELIVERY_OTP_WHATSAPP_TEMPLATE_ID`; errors/timeouts fail closed 503 `OTP_PROVIDER_UNAVAILABLE` |
| Live push `webpush`/`fcm`/`apns`/`multi` with valid config | Chunk 8.4: ready live adapter (`live:true`, `devMode:false`); placeholder keys rejected (`PUSH_PLACEHOLDER_CREDENTIALS`); APNs sandbox rejected in production (`APNS_SANDBOX_NOT_ALLOWED_IN_PRODUCTION`); errors/timeouts fail closed 503 `PUSH_PROVIDER_UNAVAILABLE` |
| `DELIVERY_KYC_PROVIDER=manual` | Allowed without keys: mode `manual`, `ready=true`, `live=false`; `verifyDocument` always returns `manual_review` (never auto-approves); webhook fails closed (`MANUAL_KYC_REVIEW_ONLY`) |
| Unsupported provider value | `UNSUPPORTED_PROVIDER:<value>` - 503 |

Separate channel adapters resolved directly at call time (not in the provider bundle statuses):

| Situation | Result |
|---|---|
| `DELIVERY_UPI_QR_PROVIDER=http`/`provider` with valid `DELIVERY_UPI_QR_BASE_URL` + `DELIVERY_UPI_QR_API_KEY` (HTTPS in production) | Ready `HttpUpiQrAdapter` (`live:true`); invalid/placeholder/insecure production config or `dev` in production fails closed 503 `UPI_QR_UNAVAILABLE` |
| `DELIVERY_PAYOUT_PROVIDER=http`/`provider` with valid `DELIVERY_PAYOUT_BASE_URL` + `DELIVERY_PAYOUT_API_KEY` (HTTPS in production) | Ready `HttpRiderPayoutAdapter` (`live:true`); invalid/placeholder/insecure production config or `dev` in production fails closed 503 `PAYOUT_PROVIDER_UNAVAILABLE` before any batch/ledger write |
| `DELIVERY_MESSAGING_PROVIDER=http`/`provider` with valid `DELIVERY_MESSAGING_BASE_URL` + `DELIVERY_MESSAGING_API_KEY` + SMS/WhatsApp template IDs (HTTPS in production) | Ready `HttpDeliveryMessagingTransport` (`live:true`); invalid/placeholder/insecure production config or `dev` in production fails closed 503 `PROVIDER_NOT_CONFIGURED` |

Non-production (`development`/`test`/`staging`):
- Unset provider env vars default to `dev` adapters, each status reports `mode: 'dev'`, `devMode: true`, `ready: true`.
- `verify:delivery-providers` exits 0 with warnings; in production it exits 1 if delivery is disabled or any provider is not ready.

## 4. Deterministic dev adapter behaviors

| Adapter | Behavior |
|---|---|
| `dev-haversine` routing | Haversine straight-line km x 1.25 road factor, 22 km/h city speed, `approximate: true`, `source: 'dev-haversine'`; invalid lat/lng -> 400 |
| `dev-otp` | Stable `messageId` hash, `delivered: true`, returns `fixtureCode`; never selected in production |
| `dev-push` | Chunk 4.5: routes Web Push (`dev-webpush`), FCM (`dev-fcm`), APNs (`dev-apns`) dev transports by transport/device platform; records sends in memory (`recent()`, per transport `recent()`); tokens containing `invalid-token` return `invalidToken: true, delivered: false`; never selected in production |
| `dev-sms-whatsapp` (Chunk 4.5) | Deterministic SMS/WhatsApp OTP/link fallback dev transport; numbers containing `invalid-phone` return `invalidToken: true, delivered: false`; production uses fail-closed `UnavailableDeliveryMessagingTransport` (503 `PROVIDER_NOT_CONFIGURED`) until Track 8.4 |
| `dev-payment` | Deterministic `dev_order_<hash>` from idempotency key/receipt+amount; webhook HMAC-SHA256 over `timestamp.rawBody`, ±300s replay window, returns `eventId` + parsed `type`; `createRefund` returns deterministic `dev_rfnd_<hash>` no-op fixture with explicit no-refund disclosure (never selected in production) |
| `razorpay` (Chunk 8.1) | Live REST adapter: order create/refund with Basic auth + paise amounts + idempotency header; webhook raw-body HMAC-SHA256 (`X-Razorpay-Signature`), deterministic raw-body event id fallback; production requires live key and fails closed on errors/timeouts/invalid responses (`PAYMENT_PROVIDER_UNAVAILABLE`) |
| `dev-kyc` | Doc number/ref containing `FAIL` -> `rejected`; ending in `0` -> `manual_review`; otherwise `verified`; returns deterministic `providerReference`. Chunk 5.3 selfie: reference containing `FAIL` -> `rejected`; containing `MANUAL` or ending in `0` -> `manual_review`; otherwise `verified`. Chunk 8.2 webhook: timestamped HMAC-SHA256 (`DELIVERY_DEV_KYC_WEBHOOK_SECRET`) with replay window |
| `http-kyc` (`kyc-provider`, Chunk 8.2) | Live HTTP adapter: POST `/verify/document` + `/verify/selfie` with Bearer auth, hashed idempotency key, strict status/verified validation, `providerReference` capture; timestamped raw webhook HMAC; production requires HTTPS + webhook secret; errors/timeouts/invalid responses fail closed `KYC_PROVIDER_UNAVAILABLE` |
| `http-upi-qr` (Chunk 8.1) | Live HTTP adapter: POST `/upi/qr` + `/upi/verify` with Bearer auth + idempotency header, strict QR/amount/currency/ref validation; production requires HTTPS + non-placeholder API key; errors/timeouts/invalid responses fail closed 503 `UPI_QR_UNAVAILABLE` |
| `http-payout` (Chunk 8.1) | Live HTTP adapter: POST `/payouts` with Bearer auth + idempotency header, per-rider decrypted destination items, total/count/destination validation, per-rider provider references; production requires HTTPS + non-placeholder API key; errors/timeouts/invalid responses fail closed 503 `PAYOUT_PROVIDER_UNAVAILABLE` |
| `osrm`/`google`/`mapbox` routing (Chunk 8.3) | Live routing: OSRM `GET /route/v1/driving/...` GeoJSON geometry; Google Routes v2 POST with `X-Goog-Api-Key` + encoded polyline decoding; Mapbox Directions v5 GET GeoJSON geometry; strict distance/duration geometry validation, search-only keys/tokens never logged, daily call cap 503 `PROVIDER_QUOTA_EXCEEDED` |
| `osm`/`mapbox` map tiles (Chunk 8.3) | Live tile config: OSM `tileUrl` + attribution; Mapbox `styleUrl` (default streets-v12 with token or `DELIVERY_MAP_STYLE_URL`); `offlinePlaceholder:false`, `devMode:false` |
| `osm`/`google`/`mapbox` geocoding (Chunk 8.3) | Live geocoding: Nominatim `GET /search` with User-Agent; Google Geocoding with key/region=in; Mapbox Geocoding v5 with optional proximity; strict coordinates/label validation, daily call cap 503 `PROVIDER_QUOTA_EXCEEDED` |
| `dev-geocoding` | Non-production fixture: 6-digit Indian PIN resolves local pincode centroid labelled `approximate:true`; free text returns empty results; never selected in production |
| `msg91` OTP (Chunk 8.4) | Live MSG91 flow API `POST /api/v5/flow/` with `authkey`, template id (DLT SMS / WhatsApp template), sender, `91<phone>` + OTP; strict response id + error fail closed `OTP_PROVIDER_UNAVAILABLE` |
| `twilio` OTP (Chunk 8.4) | Live Twilio Messages API `POST /Accounts/<sid>/Messages.json` Basic auth; SMS From/MessagingServiceSid + ContentSid or Body; WhatsApp ContentSid/template; strict `sid`/status validation, fail closed |
| `webpush`/`fcm`/`apns`/`multi` (Chunk 8.4) | Live push: Web Push VAPID (`web-push`, JSON subscription token), FCM legacy HTTP `key=<serverKey>`, APNs ES256 JWT + HTTP/2 (`apns-topic`, alert/background), `multi` routes by platform; invalid-token responses prune, errors/timeouts fail closed 503 `PUSH_PROVIDER_UNAVAILABLE` |
| `http-sms-whatsapp` (Chunk 8.4) | Live generic HTTP fallback: POST `/sms` or `/whatsapp` with Bearer key + idempotency header + templateId; invalid recipient -> `invalidToken:true`; errors/timeouts/invalid response fail closed 503 `MESSAGING_PROVIDER_UNAVAILABLE` |
| `dev-map` | `styleUrl: null`, `offlinePlaceholder: true`, attribution says development placeholder |
| `manual-kyc` (production-safe) | Always `manual_review`, `manualReview: true`, `devMode: false` for both documents and selfie/liveness (never auto-approves) |

## 5. How providers are used

Inject `DeliveryProvidersService` (has `.routing`, `.otp`, `.push`, `.payment`, `.kyc`, `.map`, `.geocoding`, `.flags`, `.getStatus()`, `.assertDeliveryEnabled()`) or the symbol tokens from `provider.tokens.ts` (`DELIVERY_ROUTING_PROVIDER`, `DELIVERY_OTP_PROVIDER`, `DELIVERY_PUSH_PROVIDER`, `DELIVERY_PAYMENT_PROVIDER`, `DELIVERY_KYC_PROVIDER`, `DELIVERY_MAP_PROVIDER`, `DELIVERY_GEOCODING_PROVIDER`) exported by `DeliveryProvidersModule`.

Later chunks must:
- call `assertDeliveryEnabled()` on delivery-facing endpoints;
- surface provider `approximate`/`source` labels and `devMode` honestly in API responses/UI;
- keep all live keys/flags undocumented here only by name - real secrets live in deployment secret stores, never in `.env` committed files;
- gate COD routes with `flags.codEnabled` and never enable approximate distance for if-construction dispatch.

## 6. Ops commands and verification

```powershell
cd car-rental-backend
npm run verify:delivery-providers              # table + warnings/errors; exit 1 on production problems
node scripts/check-delivery-providers.js --json # machine-readable statuses
npm run verify:delivery-payments               # env/finance/GST/escrow/refund readiness report; blockers + liveReady=false unless all external refs/providers ready
node scripts/check-delivery-payments-readiness.js --json [--require-live] [--gst-invoices=<file>] [--out=<file>]
npm run verify:delivery-kyc                    # env/KYC provider/SLA readiness report; blockers + liveVerificationReady=false unless live provider + external refs ready
node scripts/check-delivery-kyc-readiness.js --json [--require-live]
npm run verify:delivery-maps                   # env/maps/routing/geocoding provider + budget approval/caps readiness; blockers + liveReady=false unless all live + refs/caps configured
node scripts/check-delivery-maps-readiness.js --json [--require-live]
npm run verify:delivery-messaging              # env/OTP/push/messaging transport + DLT templates/approval refs readiness; blockers + liveReady=false unless all live + refs/templates configured
node scripts/check-delivery-messaging-readiness.js --json [--require-live]
npm run verify:delivery-compliance             # env legal/compliance refs readiness (insurance/prohibited/liability/DPDP/contractor/GST/legal sign-off); blockers + legalReady=false unless refs present
node scripts/check-delivery-compliance-readiness.js --json [--require-live]
npm run verify:delivery-launch-gates          # aggregates 8.1-8.6 readiness + HA/DR/restore/pen-test/UAT/on-call/rollback/soak/launch-checklist refs; blockers + launchReady=false unless all ready
node scripts/check-delivery-launch-gates-readiness.js --json [--require-live]
npx jest --runInBand delivery                  # includes prod fail-closed + adapter fixture tests
```

Production go-live checklist (Track 8):
- [ ] `DELIVERY_ENABLED=true` set explicitly
- [ ] Each provider set to a supported live value with all required env keys present
- [ ] Live adapters implemented and wired (routing, map tiles, geocoding, OTP, push, SMS/WhatsApp fallback; **payment razorpay Chunk 8.1, KYC http-kyc Chunk 8.2, routing/map/geocoding Chunk 8.3, push/OTP/messaging Chunk 8.4 landed, live device/receipt evidence pending**; **8.5 rider client GPS bridge/panel landed, native wrapper + store approval pending**) |
- [ ] `verify:delivery-providers` exits 0 with `Nodeenv=production`
- [ ] Webhook secrets rotated and registered with providers (`RAZORPAY_WEBHOOK_SECRET` + `/webhook/delivery/payment`; `DELIVERY_KYC_WEBHOOK_SECRET` + `/webhook/delivery/kyc`)
- [ ] `verify:delivery-payments` exits 0 with live payment keys + `DELIVERY_FINANCE_SIGNOFF_REF`, `DELIVERY_GST_APPROVAL_REF`, `DELIVERY_FINANCE_RECON_REF`, `DELIVERY_ESCROW_POLICY_REF`, `DELIVERY_REFUND_POLICY_REF`, live HTTP payout provider (+ live HTTP UPI QR provider and `DELIVERY_COD_REMITTANCE_OWNER` if COD enabled) and any GST invoice snapshot file clean (currently blocked; script must still report blockers honestly)
- [ ] `verify:delivery-kyc` exits 0 with live KYC provider keys + `DELIVERY_KYC_PROVIDER_ACCOUNT_REF`, `DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF` + real verification/webhook/recheck evidence
- [ ] `verify:delivery-maps` exits 0 with live routing/map/geocoding provider keys + `DELIVERY_MAPS_BUDGET_APPROVAL_REF` + positive `DELIVERY_ROUTING_DAILY_CALL_BUDGET`/`DELIVERY_GEOCODING_DAILY_CALL_BUDGET` + real route matrix/ETA/geocoding evidence
- [ ] `verify:delivery-messaging` exits 0 with live OTP/push/messaging credentials + `DELIVERY_OTP_DLT_TEMPLATE_ID`, `DELIVERY_OTP_WHATSAPP_TEMPLATE_ID`, `DELIVERY_MESSAGING_SMS_TEMPLATE_ID`, `DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID`, `DELIVERY_DLT_TEMPLATE_APPROVAL_REF`, `DELIVERY_PUSH_PROVIDER_ACCOUNT_REF` + real-device push/OTP/fallback receipt evidence
- [ ] `verify:delivery-compliance` exits 0 in production with `DELIVERY_ENABLED=true` + `DELIVERY_INSURANCE_POLICY_REF`, `DELIVERY_PROHIBITED_ITEMS_POLICY_REF`, `DELIVERY_LIABILITY_TERMS_REF`, `DELIVERY_DPDP_RETENTION_POLICY_REF`, `DELIVERY_CONTRACTOR_TERMS_REF`, `DELIVERY_GST_APPROVAL_REF`, `DELIVERY_LEGAL_SIGNOFF_REF` + signed legal/insurance/GST/DPDP documents attached (refs only, never fabricated)
- [ ] `verify:delivery-launch-gates` exits 0 in production with all 8.1-8.6 readiness flags true (delivery enabled + live provider/policy refs) + `DELIVERY_HA_DR_PLAN_REF`, `DELIVERY_BACKUP_RESTORE_REHEARSAL_REF`, `DELIVERY_PENTEST_CLOSURE_REF`, `DELIVERY_UAT_SIGN_OFF_REF`, `DELIVERY_ONCALL_RUNBOOK_REF`, `DELIVERY_ROLLBACK_REHEARSAL_REF`, `DELIVERY_STAGING_LOAD_SOAK_REF`, `DELIVERY_LAUNCH_GATE_SIGN_OFF_REF` + signed `docs/MARKETPLACE-LAUNCH-GATES.md` checklist/evidence attached
- [ ] Real provider sandbox/production order/capture/refund/COD/payout/KYC/selfie/routing/maps/push/OTP/SMS/WhatsApp evidence recorded per Track 8.1-8.5
- [ ] Rider native app (Track 8.5): Play Console + App Store Connect accounts, native wrapper implementing `WheelHouseNative` bridge, Android `ACCESS_BACKGROUND_LOCATION` + foreground service / iOS Always location + `UIBackgroundModes: location`, signing/build/release pipeline, background-location permission review, store approval + real-device background tracking evidence (no backend env var; see `docs/delivery/RIDER-NATIVE-BACKGROUND-GPS.md`)

- Chunk 7.1 admin live ops: `DELIVERY_OPS_DISPATCH_SLA_MINUTES=5` (clamp 1-60), `DELIVERY_OPS_PICKUP_SLA_MINUTES=30` (clamp 5-240), `DELIVERY_OPS_DELIVERY_SLA_MINUTES=60` (clamp 10-480) define dispatch/pickup/delivery SLA deadlines on `GET /admin/delivery/ops/live`; stale-GPS detection reuses `DELIVERY_HEARTBEAT_MAX_AGE_SECONDS` and `DELIVERY_LOCATION_MAX_ACCURACY_M`.

- Chunk 7.4 fraud/spoof/abuse (see `docs/delivery/FRAUD-SPOOF-ABUSE.md`): `DELIVERY_FRAUD_HASH_SECRET` (HMAC-SHA256 identifier hashing; falls back to `DELIVERY_TRACKING_SECRET`/`DELIVERY_QUOTE_SECRET`; production fails closed `503 FRAUD_HASH_SECRET_UNAVAILABLE` when none configured; dev/test fallback only), `DELIVERY_FRAUD_VELOCITY_WINDOW_MINUTES=60` (clamp 5-1440), `DELIVERY_FRAUD_REPEAT_WINDOW_MINUTES=1440` (clamp 5-10080), `DELIVERY_FRAUD_BOOKING_MAX_PER_PHONE=5` (clamp 1-100), `DELIVERY_FRAUD_CANCEL_WARN_COUNT=3` (clamp 1-50), `DELIVERY_FRAUD_CANCEL_HOLD_COUNT=6` (clamp 2-100), `DELIVERY_FRAUD_DECLINE_WARN_COUNT=8` (clamp 1-100), `DELIVERY_FRAUD_DECLINE_HOLD_COUNT=15` (clamp 2-200); location thresholds reuse `DELIVERY_LOCATION_INGEST_MAX_ACCURACY_M`, `DELIVERY_LOCATION_MAX_SPEED_KPH`, `DELIVERY_HEARTBEAT_MAX_AGE_SECONDS`.

- Chunk 7.5 observability (see `docs/delivery/OBSERVABILITY-SLO.md`): `DELIVERY_TRACE_MAX_SPANS=500` (clamp 50-5000), `DELIVERY_OBS_TIMING_SAMPLES=2000` (clamp 50-10000), `DELIVERY_OBS_MIN_SAMPLES=5` (clamp 1-1000), `DELIVERY_OBS_RECONCILE_CACHE_MS=30000` (clamp 0-600000), `DELIVERY_SLO_API_AVAILABILITY_PCT=99.9` (clamp 90-100), `DELIVERY_SLO_API_P95_MS=1500` (clamp 50-30000), `DELIVERY_OBS_API_P95_CRITICAL_MS=3000` (clamp 100-120000), `DELIVERY_OBS_ERROR_RATE_CRITICAL=0.01` (clamp 0.0001-1), `DELIVERY_SLO_ASSIGN_P95_MS=90000` (clamp 5000-600000), `DELIVERY_OBS_DISPATCH_P95_CRITICAL_MS=180000` (clamp 10000-1200000), `DELIVERY_SLO_REALTIME_P95_MS=2000` (clamp 100-30000), `DELIVERY_OBS_REALTIME_ACK_RATE_MIN=0.9` (clamp 0.5-1), `DELIVERY_OBS_REALTIME_ACK_RATE_CRITICAL=0.75` (clamp 0.4-1), `DELIVERY_OBS_NO_RIDER_RATE_WARN=0.2` (clamp 0-1), `DELIVERY_OBS_NO_RIDER_RATE_CRITICAL=0.4` (clamp 0-1), `DELIVERY_OBS_STALE_GPS_RATE_WARN=0.25` (clamp 0-1), `DELIVERY_OBS_PUSH_FAILURE_RATE_WARN=0.1` (clamp 0-1), `DELIVERY_OBS_PUSH_FAILURE_RATE_CRITICAL=0.5` (clamp 0-1), `DELIVERY_OBS_OUTBOX_PENDING_WARN=100` (clamp 1-100000), `DELIVERY_SLO_OUTBOX_DEAD_MAX=0` (clamp 0-1000), `DELIVERY_OBS_OUTBOX_DEAD_AGE_MINUTES=15` (clamp 1-1440), `DELIVERY_OBS_NOTIFICATION_RETRY_WARN=50` (clamp 1-100000), `DELIVERY_SLO_NOTIFICATION_DLQ_MAX=0` (clamp 0-1000).

- Chunk 7.6 load/soak/chaos + reconciliation jobs (see `docs/delivery/LOAD-SOAK-CHAOS-RECONCILIATION.md`): `DELIVERY_OUTBOX_REPLAY_COOLDOWN_MINUTES=30` (clamp 5-1440), `DELIVERY_OUTBOX_REPLAY_LIMIT=25` (clamp 1-100); maintenance jobs `delivery-outbox-replay` (15m), `delivery-payout-reconcile` (60m), `delivery-cod-reconcile` (60m, skipped when `DELIVERY_COD_ENABLED=false`). Local harness scripts/commands: `npm run load:delivery`, `npm run soak:delivery:30m`, `npm run test:delivery:chaos`; load/soak scripts also accept `DELIVERY_LOAD_JOBS`, `DELIVERY_LOAD_CONCURRENCY`, `DELIVERY_SOAK_SECONDS`, `DELIVERY_SOAK_BATCH`, `DELIVERY_SOAK_INTERVAL_MS`, `DELIVERY_LOAD_P95_MS`, `DELIVERY_FIXTURE_BATCHES`, `DELIVERY_LOAD_URI`.

- Chunk 8.1 payments/escrow/payouts/COD (see `docs/delivery/PAYMENTS-ESCROW-PAYOUTS-COD.md`): `DELIVERY_PAYMENT_PROVIDER=razorpay` wires REST adapter (reuses `RAZORPAY_KEY_ID` where production requires `rzp_live_*`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_API_BASE`, `RAZORPAY_TIMEOUT_MS`); non-prod `rzp_test_*` test/demo keys are allowed with `mode:'test'` and `live:false`. `DELIVERY_UPI_QR_PROVIDER=http` + `DELIVERY_UPI_QR_BASE_URL`/`DELIVERY_UPI_QR_API_KEY`/`DELIVERY_UPI_QR_TIMEOUT_MS` wires live HTTP UPI QR; `DELIVERY_PAYOUT_PROVIDER=http` + `DELIVERY_PAYOUT_BASE_URL`/`DELIVERY_PAYOUT_API_KEY`/`DELIVERY_PAYOUT_TIMEOUT_MS` wires live HTTP per-rider payouts (rider destination onboarding via `PATCH /rider/me` `payoutDestination`; raw details encrypted at rest, masked in responses). Defaults/invalid config remain fail-closed in production. Readiness refs: `DELIVERY_FINANCE_SIGNOFF_REF`, `DELIVERY_GST_APPROVAL_REF`, `DELIVERY_FINANCE_RECON_REF`, `DELIVERY_ESCROW_POLICY_REF`, `DELIVERY_REFUND_POLICY_REF`, `DELIVERY_COD_REMITTANCE_OWNER` (owner when COD enabled); `verify:delivery-payments` supports `--gst-invoices=<json-file>` and `--out=<json-file>`. Refs are not sign-off evidence.

- Chunk 8.2 KYC/KYB provider (see `docs/delivery/KYC-KYB-PROVIDER.md`): `DELIVERY_KYC_PROVIDER=provider` wires `HttpKycProvider` (`DELIVERY_KYC_API_KEY`, HTTPS `DELIVERY_KYC_BASE_URL`, `DELIVERY_KYC_WEBHOOK_SECRET`, `DELIVERY_KYC_TIMEOUT_MS`) and implements `POST /webhook/delivery/kyc`; dev webhook fixture `DELIVERY_DEV_KYC_WEBHOOK_SECRET`. Manual-review/recheck env: `DELIVERY_KYC_MANUAL_REVIEW_SLA_HOURS=24`, `DELIVERY_KYC_RECHECK_INTERVAL_DAYS=30`, `DELIVERY_KYC_RECHECK_WINDOW_DAYS=7`, `DELIVERY_KYC_RECHECK_BATCH_SIZE=50`, `DELIVERY_KYC_WEBHOOK_TOLERANCE_SEC=300`; maintenance job `delivery-kyc-maintenance` (15m). Readiness refs: `DELIVERY_KYC_PROVIDER_ACCOUNT_REF`, `DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF`; refs are not verification/sign-off evidence.

- Chunk 8.3 maps/routing/geocoding providers (see `docs/delivery/MAPS-ROUTING-GEOCODING-PROVIDERS.md`): `DELIVERY_ROUTING_PROVIDER=osrm|google|mapbox` wires live routing (`DELIVERY_OSRM_BASE_URL` HTTPS in production / `DELIVERY_ROUTING_API_KEY` non-placeholder); `DELIVERY_MAP_PROVIDER=osm|mapbox` wires live map configs (`DELIVERY_MAP_TILE_URL` HTTPS / `DELIVERY_MAPBOX_TOKEN` + optional `DELIVERY_MAP_STYLE_URL`); `DELIVERY_GEOCODING_PROVIDER=osm|google|mapbox` wires live geocoding (`DELIVERY_GEOCODING_BASE_URL` HTTPS in production / `DELIVERY_ROUTING_API_KEY`). Shared timeout `DELIVERY_ROUTING_TIMEOUT_MS=15000`; server-side daily call caps `DELIVERY_ROUTING_DAILY_CALL_BUDGET` / `DELIVERY_GEOCODING_DAILY_CALL_BUDGET` fail closed 503 `PROVIDER_QUOTA_EXCEEDED`; readiness ref `DELIVERY_MAPS_BUDGET_APPROVAL_REF` and script `verify:delivery-maps` (`node scripts/check-delivery-maps-readiness.js [--json] [--require-live]`). Non-production `dev` fixtures remain deterministic/labelled; production `dev`/missing/insecure/placeholder config fails closed; refs/caps are not sign-off evidence.

- Chunk 8.4 push + SMS/WhatsApp DLT (see `docs/delivery/PUSH-MESSAGING-DLT.md`): `DELIVERY_OTP_PROVIDER=msg91|twilio` wires live OTP (`DELIVERY_OTP_API_KEY`, `DELIVERY_OTP_SENDER_ID`, `DELIVERY_OTP_DLT_TEMPLATE_ID`, `DELIVERY_OTP_WHATSAPP_TEMPLATE_ID`, `DELIVERY_OTP_TIMEOUT_MS=15000`); `DELIVERY_PUSH_PROVIDER=webpush|fcm|apns|multi` wires live push (`WEB_PUSH_VAPID_PUBLIC_KEY`/`WEB_PUSH_VAPID_PRIVATE_KEY`, `DELIVERY_FCM_SERVER_KEY`, `DELIVERY_APNS_KEY_ID`/`TEAM_ID`/`PRIVATE_KEY`/`BUNDLE_ID`, `DELIVERY_APNS_ENVIRONMENT`, `DELIVERY_APNS_BASE_URL`, `DELIVERY_PUSH_TIMEOUT_MS=15000`); `DELIVERY_MESSAGING_PROVIDER=http|provider` wires live HTTP SMS/WhatsApp fallback (`DELIVERY_MESSAGING_BASE_URL` HTTPS in production, `DELIVERY_MESSAGING_API_KEY`, `DELIVERY_MESSAGING_SMS_TEMPLATE_ID`, `DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID`, `DELIVERY_MESSAGING_TIMEOUT_MS=15000`). Readiness refs `DELIVERY_DLT_TEMPLATE_APPROVAL_REF`, `DELIVERY_PUSH_PROVIDER_ACCOUNT_REF`; script `verify:delivery-messaging` (`node scripts/check-delivery-messaging-readiness.js [--json] [--require-live]`). Production dev/missing/placeholder config fails closed; refs/templates are not registration or delivery evidence.

- Chunk 8.5 rider native app/background GPS (see `docs/delivery/RIDER-NATIVE-BACKGROUND-GPS.md`): **no new backend env vars, routes or storage** (reuses existing `/rider/location` and location env thresholds). Client-only GPS policy/tracker/native bridge contract + shift GPS panel; PWA mode is explicitly foreground-only (`backgroundSupported:false`), native mode activates only when a `WheelHouseNative` bridge is injected by the future Android/iOS wrapper. Wrapper permissions/config (`ACCESS_BACKGROUND_LOCATION` + foreground service on Android, Always + `UIBackgroundModes: location` on iOS), signing keys/store listings and store approval are external Track 8.5 blockers and must not be placed in backend env or claimed as done.

- Chunk 8.6 legal/compliance/insurance (see `docs/delivery/LEGAL-COMPLIANCE-INSURANCE.md`): `verify:delivery-compliance` (`node scripts/check-delivery-compliance-readiness.js [--json] [--require-live]`) checks `DELIVERY_ENABLED` + external reference env `DELIVERY_INSURANCE_POLICY_REF` (goods-in-transit), `DELIVERY_PROHIBITED_ITEMS_POLICY_REF`, `DELIVERY_LIABILITY_TERMS_REF`, `DELIVERY_DPDP_RETENTION_POLICY_REF`, `DELIVERY_CONTRACTOR_TERMS_REF`, shared `DELIVERY_GST_APPROVAL_REF` and `DELIVERY_LEGAL_SIGNOFF_REF`. These are reference placeholders only (never fabricated); production exits 1 until all are supplied and delivery is enabled, and passing the check does not replace signed Legal/insurer/CA/DPDP documents.

- Chunk 8.7 production readiness (see `docs/delivery/PRODUCTION-LAUNCH-GATES.md`): `verify:delivery-launch-gates` (`node scripts/check-delivery-launch-gates-readiness.js [--json] [--require-live]`) aggregates the 8.1-8.6 readiness reports and checks external refs `DELIVERY_HA_DR_PLAN_REF`, `DELIVERY_BACKUP_RESTORE_REHEARSAL_REF`, `DELIVERY_PENTEST_CLOSURE_REF`, `DELIVERY_UAT_SIGN_OFF_REF`, `DELIVERY_ONCALL_RUNBOOK_REF`, `DELIVERY_ROLLBACK_REHEARSAL_REF`, `DELIVERY_STAGING_LOAD_SOAK_REF`, `DELIVERY_LAUNCH_GATE_SIGN_OFF_REF`. Refs are placeholders only; production exits 1 until all track readiness flags and refs pass, and passing does not replace owner-audited HA/DR drills, restore/rollback rehearsals, staging soak, pen-test closure, UAT sign-off, runbook/rota publication or the signed `docs/MARKETPLACE-LAUNCH-GATES.md` checklist. Supplements existing `verify:production-gates`/`verify:provider-restore`/`pilot:uat` gates.

- Four-gaps Phase 2 customer login-to-book (see `docs/delivery/CUSTOMER-LOGIN-BOOKING.md`): verification email uses the existing provider config (`RESEND_API_KEY`, `SENDGRID_API_KEY` or `EMAIL_WEBHOOK_URL` + `EMAIL_FROM`); if none is configured in production, customer signup/resend fails closed `503 EMAIL_PROVIDER_NOT_CONFIGURED`. Non-production without a provider writes a clearly dev-only `devemailoutbox` collection read by `GET /api/v1/portal/auth/dev/verification` (always 404 in production; never a production verification mechanism). `CUSTOMER_SIGNUP_COMPANY_SLUG` or `CUSTOMER_SIGNUP_COMPANY_ID` selects the default workspace for self-signup; production requires one of them (or an explicit `companySlug` on `/customer/register`), non-production falls back to `comp_demo_seed01` for local/E2E. Set `WEB_URL` to the browser-facing frontend URL so verification links open the right origin. Live verification email delivery/domain authentication remains an external launch blocker.

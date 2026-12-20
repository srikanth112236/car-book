# Rider PWA, Screens, Notifications Inbox & Reminder Jobs

Status: Chunk 5.10 implemented and verified (19 Dec 2026).

Scope: rider PWA shell/screens on the existing frontend, phone-OTP login using the rider auth namespace, rider manifest/install metadata, offline app-shell + cached dashboard snapshot, persisted rider in-app notification inbox, and scheduled document/subscription reminder jobs.

## 1. Rider PWA shell + routes

`src/app/router.tsx` mounts a nested `/rider` workspace wrapped by `RiderAppShell` (`src/features/rider/components/RiderAppShell.tsx`):

| Route | Screen | Component |
|---|---|---|
| `/rider` | Home dashboard + live offers/active job section (keeps Chunk 5.8 selectors on `/rider`) | `RiderHomePage` |
| `/rider/jobs` | Full offers & active job flow | `RiderJobFlowPage` |
| `/rider/earnings` | Earnings summary, ledger, payouts, penalties + appeal form | `RiderEarningsPage` |
| `/rider/plan` (`/rider/subscription` alias) | Plan store, current plan, purchase, cancel-at-period-end, invoices | `RiderPlanPage` |
| `/rider/shift` | Availability/online/pause/offline, shift selfie challenge, SOS, device registration | `RiderShiftPage` |
| `/rider/documents` (`/rider/onboarding` alias) | Onboarding checklist, profile/emergency contact, document upload + expiry reminders, vehicles | `RiderDocumentsPage` |
| `/rider/inbox` | Persisted notifications list, mark read / mark all read, deep links | `RiderInboxPage` |
| `/rider/support` | SOS, safety basics, emergency contact, helpful links, PWA info | `RiderSupportPage` |

Shell behavior:
- **Auth gate**: without a rider token (`localStorage['wh-rider-access-token']`), renders `RiderAuthScreen` (phone OTP request -> verify; stores access + refresh tokens under `wh-rider-access-token` / `wh-rider-refresh-token`, device id under `wh-rider-device-id`; separate from staff cookies). Sign-out calls `/rider/auth/logout` and clears local tokens.
- **Mobile layout**: 390 px mobile viewport tested; sticky header, horizontally scrollable tab navigation (`Home · Jobs · Earnings · Plan · Shift · Docs · Inbox · Support`), 44 px touch targets, no page-level horizontal overflow. No native `<select>`/`<input type="date">` used.
- **Manifest**: `RiderAppShell` swaps `<link rel="manifest">` to `/manifest-rider.webmanifest` while mounted; `public/manifest-rider.webmanifest` has `start_url: '/rider'`, `scope: '/rider'`, `display: standalone`, `theme_color: '#1f6b3a'`, icons + shortcuts (`/rider/jobs`, `/rider/shift`, `/rider/earnings`).
- **Install**: captures `beforeinstallprompt`, shows an Install button when the browser offers it.
- **Offline**: online/offline listener shows an Offline banner; service worker caches the app shell + runtime lazy chunks and `manifest-rider.webmanifest`; the dashboard persists a small `wh-rider-offline-snapshot-v1` snapshot (name, today/week/month, balance, plan, unread count) so `/rider` still renders meaningful cached values offline. Mutations are never faked offline (errors surface honestly; retry when online).

## 2. Rider app API client + view helpers

- `src/features/rider/api/rider-app.api.ts`: typed client for auth, profile/docs/vehicles, earnings/ledger/payouts/penalties/appeal, plans/subscription/invoices, selfie/SOS/devices, and notifications/inbox. Reuses `RiderApiError` and `newRiderIdempotencyKey`; sends rider bearer + `Idempotency-Key` on mutations required by contract.
- `src/features/rider/lib/rider-app-view.ts`: session/offline snapshot storage helpers, device id, money/date/relative-time formatters, labels (plan, document, ledger, penalty, notification), deep-link validation, form validators (profile phone/OTP, document upload, vehicle, appeal) and nav items.
- `src/features/rider/lib/rider-geo.ts`: shared real device geolocation helper (never fabricates coordinates).
- `src/features/rider/lib/rider-gps-policy.ts` + `native-background-gps.ts` + `components/RiderGpsStatusPanel.tsx` (Track 8.5 client foundation): honest runtime capability/disclosure, permission states, server-aligned adaptive schedule, real foreground `watchPosition` tracker (pauses when hidden with `PWA_FOREGROUND_ONLY`), injectable `WheelHouseNative` bridge contract for future native Android/iOS background GPS, and the Shift page GPS panel with explicit Start/Stop live GPS while online. PWA remains foreground-only; see `docs/delivery/RIDER-NATIVE-BACKGROUND-GPS.md`.

## 3. Backend notification inbox (persisted)

New model `RiderNotification` (`src/delivery/notifications/schemas/rider-notification.schema.ts`, collection `ridernotifications`):
- Fields: `notificationId` (unique), `companyId`, `riderId`, `type` (event key), `title`, `body?`, `data` (including matrix deepLink), `eventSeq`, `read`, `readAt?`, `deliveredAt`.
- Indexes: `ux_ridernotifications_notification_id` (unique), `ix_ridernotifications_company_rider_created` (`companyId, riderId, createdAt:-1`), `ix_ridernotifications_company_rider_read` (`companyId, riderId, read`).
- `DeliveryNotificationService.dispatch` persists an inbox row for rider-audience routes containing the `in_app` channel; persistent duplicate check by `(companyId, notificationId)` suppresses replays across process restarts; deterministic reminder ids keep jobs idempotent.
- New routes (`RiderNotificationController` in `DeliveryNotificationsModule`):

| Method | Path | Behavior |
|---|---|---|
| GET | `/rider/notifications` | Paged `RiderNotificationDto[]`, newest-first, company+rider scoped |
| POST | `/rider/notifications/read-all` | 200 `DeliveryActionAckDto`, marks unread rows read (`Idempotency-Key` required) |
| POST | `/rider/notifications/{id}/read` | 200 `DeliveryActionAckDto`, marks one owned row read; 404 `NOTIFICATION_NOT_FOUND` otherwise (`Idempotency-Key` required) |

## 4. Document + subscription reminder job

- Rules `src/delivery/notifications/rider-reminder.rules.ts`:
  - Documents: D-30 / D-7 / D-1 buckets (`resolveDocumentReminderThreshold`, `daysUntilExpiry` rounded up); expired/rejected docs skipped.
  - Subscriptions: D-3 / D-1 / D0 buckets for active/renewal_due/grace plans, plus a recent expired notice (`delivery.rider.subscription_expired`) for `expired` rows whose `endsAt` is within the last 7 days.
  - Deterministic notification ids: `rem_doc_<24hex>`, `rem_sub_<24hex>`, `rem_subx_<24hex>` from `(companyId, riderId, id, threshold)`.
  - Messages include document/plan labels, days remaining and expiry date.
- Service `DeliveryRiderReminderService` (`src/delivery/notifications/delivery-rider-reminder.service.ts`): scans `riderdocuments` and `ridersubscriptions`, dispatches matrix events `delivery.rider.document_expiring` (push + in_app) and `delivery.rider.subscription_expiring` / `delivery.rider.subscription_expired` (push + ws + in_app) through `DeliveryNotificationService`; returns scanned/due/notification/duplicate counts; audits `delivery.rider.reminders.run`. Repeated runs report duplicates and create no extra inbox rows.
- Maintenance job registry: `delivery-rider-reminders` every 6 hours (`src/common/scheduler/maintenance-jobs.ts`); implemented in `SchedulerService.runJob` and delegated in the BullMQ queue worker; idempotent via notification ids + persisted inbox rows. Push transport remains dev-only/fail-closed until Track 8.4; in-app inbox rows are always persisted.

## 5. Contracts / migration / env

- New routes: 2 notification read routes (+ existing GET notification route now implemented) -> OpenAPI **96 routes / 84 paths / 120 schemas** (was 94/82/120); lint 84 required routes OK; frontend delivery types regenerated.
- Manifest: new collection `ridernotifications` (+3 indexes) -> **34 collections / 91 indexes / 125 ops** (was 33/88/121); rollback check OK.
- Env: no new env vars required for 5.10 (reminder thresholds are fixed by the notification matrix: D-30/D-7/D-1 and D-3/D-1/D0). Existing `DELIVERY_NOTIFICATION_*` and provider env docs still apply.

## 6. Verification (Chunk 5.10)

- Backend targeted `npx jest --runInBand rider-notifications-reminders`: **1 suite / 4 tests passed** (inbox persist/idempotency/list/mark-read/scope; notification controller manifest parity + schema index parity; reminder threshold/rule boundaries; full document + subscription reminder sweep with duplicate re-run idempotency and inbox rows).
- Full backend `npx jest --runInBand delivery`: **39 suites / 409 tests passed**.
- `npm run build`: exit 0.
- `npm run openapi:delivery:check`: exit 0 — **96 routes / 84 paths / 120 schemas**, lint 84 required routes OK, frontend types regenerated.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **34 collections / 91 indexes / 125 ops**, rollback OK.
- Frontend `npx tsc --noEmit`: exit 0; Vitest (includes new `rider-app-view.test.ts`, 5 tests): **46 files / 212 tests passed**.
- Playwright mobile viewport (`--project=mobile-chrome`, 390×844):
  - `e2e/ui-delivery-rider-app.spec.ts`: **3 passed** — phone OTP login -> shell + manifest + mobile nav/no overflow; full screen tour (earnings + penalty appeal, plan cancel/purchase/invoices, shift online/selfie challenge/SOS/device, documents/profile/doc upload/vehicle, inbox mark read/all, support SOS, jobs); all rider mutations carried `Idempotency-Key`; rider manifest metadata + offline cached shell renders without bare offline page.
  - Regression: `e2e/ui-delivery-rider-flow.spec.ts` + `e2e/pwa.spec.ts` (desktop-chrome): **3 passed** (Chunk 5.8 flow selectors still work from `/rider`).
- Static quality gate: **3/3 green**.

## 7. Deferred / open items

- Live push/FCM/APNs/SMS/WhatsApp delivery credentials + DLT templates: Track 8.4.
- Rider native app/background GPS, store signing/release: Track 8.5 (PWA is the shipped shell per D12). Client foundations landed (`rider-gps-policy.ts`, `native-background-gps.ts`, `RiderGpsStatusPanel.tsx`); native wrapper, store accounts/signing/review and real-device background tracking evidence remain blocked - see `docs/delivery/RIDER-NATIVE-BACKGROUND-GPS.md`.
- Live payment gateway activation for plan purchase (dev adapter creates a pending scheduled order; signed webhook activates): Track 8.1.
- Payout destination onboarding capture + finance/tax (TDS/GST/contractor) sign-off: external owner items (D3/Track 8) and later profile/onboarding API extension.
- Full offline mutation queue for rider actions (reuse of Chunk 4.7 queue) is not enabled in 5.10; offline behavior is shell + cached snapshot + honest retry (no fake success).

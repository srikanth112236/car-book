# Notifications Push Pipeline (Phases 1–7 and app-side Phase 4)

Status: Phase 1 (unified pipeline + FCM v1), Phase 2 (ride lifecycle + captain offers), Phase 3 (transactional event coverage), Phase 4 (app sync), Phase 5 (daily & playful cadence scheduler), Phase 6 (observability, admin ops & rollout) and Phase 7 (verification & release checklist) are implemented (uncommitted working tree)
Scope: `car-rental-backend`, `car-rental-captain`, `car-rental-mobile`
Contract: `docs/rides/NOTIFICATION-EVENT-CATALOG.md` (86 frozen events), `src/push/notification-event-catalog.ts`

## 1. One pipeline for every mobile notification

Entry point: `NotificationDispatchService.dispatch()` (`src/push/notification-dispatch.service.ts`).
Callers that need a notification delivered to the customer or captain app hand it the
company, audience (`customer | captain`), principal id, event and optional copy/data; the
pipeline performs every side effect in order:

1. **Catalog + preference resolution** — looks up the frozen event definition (category,
   topic, critical flag, default priority, channels, TTL, default deep link). Unknown/legacy
   events fall back to `notificationCategoryForEvent`/`notificationTopicForEvent` and are
   treated as inbox+push allowed, so existing callers keep working.
2. **Preference gate** (unless `skipPreferenceCheck: true`):
   - engagement topic opt-out (`commuteReminders`, `offersAndSavings`, `milestoneAlerts`)
     skips everything (`skipped: 'topic_disabled'`);
   - per-category `push` / `inApp` switches; when both are off the dispatch is skipped
     (`category_push_disabled`);
   - IST quiet hours block non-critical pushes only; critical categories (`rides`,
     `offers` — ride/safety/offer alerts) bypass quiet hours. Callers that already enforced
     their own guard (engagement scheduler/rule engine, critical path) pass
     `skipPreferenceCheck: true`.
   - Preference read errors fail open so critical alerts are never lost.
3. **Unified inbox row** — writes `in_app_notifications` with a deterministic
   `notificationId` (explicit `notificationId`/`inboxNotificationId`, else SHA-256 of
   `companyId|audience|principalId|event|dedupeKey-or-IST-date`), catalog title/body/deep
   link, category, templateId/eventType, sanitized data (sensitive keys like phone/otp/token
   dropped) and metadata. Duplicate-key replay is idempotent (`inboxCreated: false`,
   `inboxOk: true`). On first create publishes the `inbox.updated` hint on the subject room
   through `RidesRealtimePubSubService` (`role: customer | captain`), which both apps use to
   invalidate inbox queries.
4. **Per-device FCM HTTP v1 push** — reads active devices from `PushDevicesService` and sends
   each through `FirebasePushProvider` (`src/push/firebase-push.provider.ts`), the single
   mobile transport:
   - Android: **data-only** FCM v1 messages (`v`, `notificationId`, `event`/`type`, `title`,
     `body`, `deepLink`, payload data) with `android.priority` + `android.ttl`; an optional
     collapse key keeps the notification tray clean. No `notification` block, so the app
     background handler builds the local notification and the system cannot duplicate it.
   - iOS: `notification` + APNs headers (`apns-priority`, `apns-collapse-id`) and
     `aps.sound` / `interruption-level` / `thread-id`; silent updates send
     `aps.content-available` with no alert.
   - invalid/unknown registration tokens are marked invalid on the device row
     (`PushDevicesService.markInvalid`) and counted as `prunedTokens`; transient errors are
     retryable and never throw into business flows; missing credentials fail closed with
     `skipped: true` / `PROVIDER_UNAVAILABLE`.
5. **Delivery log** — `notification_deliveries` (`src/push/schemas/notification-delivery.schema.ts`)
   stores one row per `notificationId + deviceId + channel` (`push | inbox | sms`) with
   `sent | skipped | failed | dead` status, attempts, provider (`fcm_v1` /
   `fcm_v1_unavailable`), provider message id or error code. A previously `sent` push row
   for the same notification+device is deduped (`push.deduped`), making webhook/retry/worker
   replays safe. No tokens or secrets are persisted in this collection.
6. **Audit** — best-effort `notifications.dispatch` audit entry with counts/skip reason.

The dispatch result is structured (`ok`, `event`, `notificationId`, `inboxNotificationId`,
`inboxCreated`, `inboxOk`, top-level `sent/failed/devices/prunedTokens`, `push { allowed,
sent, failed, deduped, devices, prunedTokens, skipped }`, `skipped`), so nothing throws on
provider/handler failures.

## 2. Wiring

- `PushModule` (`src/push/push.module.ts`) registers `InAppNotification` and
  `NotificationDelivery`, imports `RidesRealtimeModule`, and provides/exports
  `FirebasePushProvider` and `NotificationDispatchService`.
- `RewardsPushService` (`src/delivery/rewards/rewards-push.service.ts`) takes an optional
  5th constructor argument (`NotificationDispatchService`) and delegates to it when injected
  (production DI); it maps the result back to `RewardsPushResult` and increments
  `rewards_push_total`. Its existing direct-provider path remains for unit harnesses that
  build it without the dispatcher and for web/delivery transport tests.
- `EngagementPushService` (`src/rides/engagement/engagement-push.service.ts`) takes an
  optional 12th constructor argument (`NotificationDispatchService`) and, when injected,
  routes `dispatchEngagement` and `dispatchCriticalNotification` inbox+push through the
  unified pipeline instead of `persistInbox`/`publishInboxHint`/`fcmDispatch`. Engagement
  still owns its templates, dedupe claims in `engagement_push_logs`, daily caps, auto-mute,
  22:00–07:00 IST quiet hours and strict critical-only SMS fallback; the unified dispatch is
  called with `skipPreferenceCheck: true` (guards already ran), `forceInbox: true` for inbox
  templates, and `disableInbox: true` for critical pushes without `persistInbox`.
- `RidePushProvider` (`src/rides/notifications/ride-push.providers.ts`) is now a thin
  compatibility wrapper over `FirebasePushProvider`; the existing `RidePushMessagePayload` /
  `RidePushSendResult` contract and `RIDES_PUSH_ENABLED` flag are preserved for
  `RidePushDispatcherService` and existing tests.

## 2.1 Phase 2 — ride lifecycle + captain offer dispatch

`RidePushDispatcherService` (`src/rides/notifications/ride-push-dispatcher.service.ts`) is the
ride-domain entry point over the unified pipeline. The frozen matrix
(`src/rides/notifications/ride-notification-matrix.ts`) now carries `audience` and
`deepLinkScheme` descriptors, resolves by event name as well as transition status, and adds:

- **Captain offers**: `offer.ride_offer` (critical fullscreen push, `wheelhouse-captain://offer/{offerId}`,
  deterministic `offer:{offerId}` dedupe) and inbox-only `offer.ride_offer_cancelled`
  (`wheelhouse-captain://home`).
- **Captain ride events**: `ride.cancelled_by_customer` (customer cancel transition),
  `ride.no_show_customer` (`no_show_customer` transition), `ride.payment_failed` (NSF/failure
  webhook), `payment.collected` (payment confirmation/completion), `ride.scheduled_assigned`.
- **Customer lifecycle additions**: `ride.booked` / `ride.scheduled_confirmed` (ride creation),
  `ride.payment_failed` (payment failure); existing status descriptors remain (assigned,
  en-route, arrived, started, arrived-drop, payment-pending, completed, cancelled, no-driver,
  no-show, expired) and `no_driver_found` deep link now matches the catalog
  (`wheelhouse://book?repeat=last`).
- Audience-scoped notification ids: customer ids keep `ntf_{rideId}_{seq}_{event}`; captain
  ids append `_captain`, so same-type customer/captain events never collide in the inbox or
  delivery log.

Public methods: `dispatchRideStateChange` (one audience/status), `dispatchRideTransition`
(customer + captain counterpart for a transition), `dispatchRideLifecycleCreated`,
`dispatchPaymentFailed`, `dispatchPaymentCollected`, `dispatchCaptainOffer`, and
`dispatchOfferCancelled`. Each delegates to `NotificationDispatchService` with catalog copy,
ride/offer data payload, and deterministic notification id + dedupe key; summaries preserve
the legacy `attempted/sent/deduped/pruned/failed` contract.

Wiring (all hooks are best-effort and never block the business transition; every hook is
idempotent, so direct hook + outbox replay produces one inbox row/push):

| Producer | Events |
| --- | --- |
| `RideCreateService.createRide` | customer `ride.booked` (or `ride.scheduled_confirmed` for scheduled status) |
| `RideDispatchService.dispatchWave` / `expireDueOffers` | captain `offer.ride_offer`, `offer.ride_offer_cancelled`; customer `ride.no_driver_found` |
| `RideAcceptService.acceptOffer` | customer `ride.driver_assigned`; captain `ride.scheduled_assigned` when the accepted ride carries `scheduledAt`/promotion metadata; sibling captain `offer.ride_offer_cancelled` |
| `RideTripService` (`arriveAtStage`, `verifyOtpAtStage`) | customer `ride.en_route_pickup` (auto first leg), `ride.driver_arrived`, `ride.started`, `ride.arrived_drop`, `ride.payment_pending` |
| `RideCancelService.cancelRide` | customer + captain cancel events (`ride.cancelled_by_customer`, `ride.cancelled_by_driver` where cataloged); open-offer `offer.ride_offer_cancelled` to each captain |
| `RideFinancialService.completeRideAndRecordFinancial` | customer `ride.completed`; captain `payment.collected` |
| `RidePaymentService.recordPaymentFailure` | customer `ride.payment_failed`; assigned captain `ride.payment_failed` (NSF) |
| `RidesBackboneWorkerService` `ride_event` consumer | fallback for every persisted `ride.created` and `ride.state_changed` outbox event (creation + all transitions, including `no_show_customer`), calling `dispatchRideLifecycleCreated` / `dispatchRideTransition` |

The outbox worker resolves `RidePushDispatcherService` lazily through `ModuleRef` (same pattern
as realtime Pub/Sub) and catches notification failures so stream ack/retry/DLQ semantics are
unchanged. `NotificationDispatchService` now also honours `RIDES_PUSH_ENABLED` via
`FirebasePushProvider.isEnabled`: when off, inbox rows are still written and push is skipped
with `push_disabled`.

## 2.2 App sync (Phase 4)

- **Customer background FCM handler**: `car-rental-mobile/src/lib/push.ts` exports
  `registerBackgroundPushHandler()` (registered once at boot in `src/app/_layout.tsx`),
  mirroring the captain app. It lazily loads `@react-native-firebase/messaging`, validates
  data-only messages against `shouldDisplayPush`/`shouldDisplayForEvent`, creates the MAX
  importance `wheelhouse-customer-alerts` Android channel and presents through the single
  `expo-notifications` presenter (notification+data messages are left to the OS). Foreground
  FCM display now uses the same channel instead of the default channel.
- **Captain inbox + unread badge unified**: `car-rental-captain/src/app/inbox.tsx` no longer
  queries or mutates legacy `/rider/notifications*`; it reads `GET /notifications/inbox` and
  marks read via `POST /notifications/inbox/:id/read` / `read-all`. The home unread badge query
  now reads the unified `unreadCount` only (no legacy `/rider/notifications` fallback), and
  `rewardQueryKeysForEvent` invalidates `captain-inbox-unread` / `customer-inbox-unread` for
  inbox and ride-hint invalidation in both apps.
- **Captain privacy purpose prefs unified**: `car-rental-captain/src/lib/kyc-api.ts`
  `getNotificationPurposePrefs()` now calls `GET /notifications/preferences` (same shape,
  `purposeConsents`) instead of the legacy `/rider/notification-preferences` path.
- Both apps consume the Phase 0 frozen `pushPolicy.ts` event allow-list + deep-link routing
  (byte-identical) and `notification-prefs-rules.ts` category/topic mapping (parity tests green).
  In-app `inbox.updated` hints invalidate inbox + unread query keys in both apps via
  `useRewardsSync`.

## 2.3 Phase 3 — transactional event coverage

All transactional catalog events now have server producers routed through
`NotificationDispatchService` (catalog copy/title/body/deep-link interpolation from `data`,
deterministic dedupe keys; every hook is best-effort through
`dispatchNotificationBestEffort` and never blocks the domain write):

| Domain | Events wired + producer |
| --- | --- |
| Payments / refunds / receipts | `payment.receipt_ready`, `rating.requested` (customer + captain), `payment.collected` on ride completion (`RideFinancialService.completeRideAndRecordFinancial`); `payment.prepaid_captured` (`RidePaymentService.confirmOnlinePayment` prepaid branch); `ride.refund_processed` (`RidePaymentService.recordPaymentRefund`, cancel provider refund); `payment.refund_initiated` (`RideCancelService`, `RideDisputeService` refund resolution) |
| Pass lifecycle | `pass.purchased` (`confirmPassPayment`), `pass.autopay_success` / `pass.autopay_failed` (`handleAutopayWebhook`) |
| Safety / support / chat | `safety.sos_acknowledged` + `safety.sos_triggered` (`RideSafetyService.raiseSosInternal`); `dispute.opened` (`RideDisputeService.openDispute` -> captain), `dispute.resolved` -> customer; `chat.message` (`RideCommunicationService.sendMessageInternal` -> other participant) |
| Referrals / loyalty / discounts | `referral.rewarded` (both referrer + referee audiences, `RideReferralService.evaluate`); `tier.level_up` on new tier badge (`RideLoyaltyService.getSnapshot`); `discount.unlocked` (`CustomerDiscountService.reserveForRide`) |
| Payouts / earnings / advances | `payout.failed`, `payout.scheduled` (`RidePayoutRequestService`); `earnings.adjustment`, `earnings.penalty` (`RideFinanceSummaryService.adjustRiderLedger`, `RidePenaltyService.applyForRideEvent`, delivery `RiderLedgerService.appendEntry`); `advance.offer` (`RideAdvanceService.createOffer`), `advance.repayment_due` (`runDueCollection`) |
| Captain KYC | `system.kyc_verified` on identity verification (+ bank verified) and `system.kyc_action_required` on needs-review/rejection or bank rejection (`CaptainKycService`) |
| Parcel delivery | customer `delivery.rider_assigned`, `delivery.picked_up`, `delivery.delivered`, `delivery.rto_initiated`, `delivery.failed` (`DeliveryJobStateMachineService.transitionJob`); captain `delivery.offer_received` (`WaveDispatchService` offer issuance) |

Already-covered producers from earlier phases now feed the same pipeline in production:
`ride.*` lifecycle/cancel/no-driver/expired/payment events, `offer.*`, rewards/milestones/free-day
(`RewardsPushService`/`RewardNotificationsService` -> dispatcher), engagement scheduler templates
(`commute.*`, `discount.reminder`, `pass.upsell`, `ride.scheduled_reminder`, `captain.morning_kickoff`,
`captain.afternoon_parcels`, `captain.slab_nudge`, `captain.milestone_nudge`,
`captain.free_day_expiry`), split fare (`ride.split_*`), shift reminder (`shift.window_starting`),
payout credited, and scheduled-ride lifecycle. Unit coverage: `phase3-domain-events.spec.ts` plus
the existing domain suites.

Remaining catalog events are cadence/scheduler-driven and are implemented in Phase 5:
`payment.pending_reminder`, `discount.expiring`, `pass.expiring`, `streak.at_risk`,
`favorite_captain.nearby`, `rewards.weekly_recap`, `captain.zone_busy`, `captain.weekly_recap`.
`ride.recurring_cancelled` has no recurring-cancel endpoint yet, and `ride.no_show` /
`captain.ride.no_show_customer` are supported by the dispatcher/outbox transition handler but no
local service currently plans a `no_show_customer` transition.

## 2.4 Phase 5 — daily & playful cadence scheduler

`NotificationDailySchedulerService` (`src/rides/engagement/notification-daily-scheduler.service.ts`,
registered/exported by `RideEngagementModule` alongside the engagement template scheduler) runs an
unref'd interval ticker (injectable `runTick(now, env)` for tests/ops) and sends the eight cadence
events through the unified `NotificationDispatchService` (`dispatchNotificationBestEffort`), so the
catalog copy/deep-links, preference + topic + quiet-hours gates, inbox rows, `inbox.updated` realtime
hints, FCM v1 push and delivery logs all apply. It is enabled by
`NOTIFICATION_DAILY_PUSHES_ENABLED` (when unset it follows `ENGAGEMENT_PUSHES_ENABLED`); the tick
interval/window come from `ENGAGEMENT_SCHEDULER_TICK_INTERVAL_MS` /
`ENGAGEMENT_SCHEDULER_WINDOW_MINUTES` (default 5-minute windows).

| Event | Trigger / window (IST) | Dedupe key |
| --- | --- | --- |
| `payment.pending_reminder` (customer, critical) | `payment_pending` ride idle ≥ 10 min; bounded 30-min slots (1–3); every tick including quiet hours since critical category bypasses quiet hours | `payment:{rideId}:pending_reminder:{slot}` |
| `pass.expiring` (customer) | Active pass with `periodEnd` within 3 days; 10:00 window | `pass:{passId}:expiring:{daysLeft}d` |
| `discount.expiring` (customer) | Current IST-month discount usage with an active entry during the last 3 days of the month; 10:00 window | `discount:{couponId}:expiring:{validUntil}` |
| `streak.at_risk` (customer) | Completed ride yesterday and none today; 18:00 window | `streak:{istDate}:at_risk` |
| `favorite_captain.nearby` (customer) | Repeat rider (≥ 2 completed rides) who is `ONLINE`, not stale and not on an active job; customer has not ridden today; 09:00–20:00 | `favorite_captain:{captainId}:{istDate}` |
| `rewards.weekly_recap` (customer) | Monday 09:00 window; completed rides in previous Monday–Sunday IST week | `rewards:weekly_recap:{istWeek}` |
| `captain.weekly_recap` (captain) | Monday 09:00 window; completed rides in previous Monday–Sunday IST week | `captain:weekly_recap:{istWeek}` |
| `captain.zone_busy` (captain) | Searching rides in the last 15 min in the captain's last completed zone; captain not on an active ride and not already live (`ONLINE`/`IDLE`/`BUSY` presence skipped); 07:00–22:00 | `captain:zone_busy:{istDate}` |

Playful cadences are suppressed during quiet hours (22:00–07:00 IST); only the critical payment
pending reminder still dispatches at night. Replays with the same dedupe key do not count as
dispatched (existing inbox row + deduped push => skipped), and unavailable optional models
(pass/discount/availability) simply disable their respective checks.

## 2.5 Phase 6 — observability, admin ops & rollout

- **Pure rules** (`src/push/notification-observability.rules.ts`): env-clamped thresholds
  (`NOTIFICATION_OBS_*`), delivery aggregation by channel/event/audience with critical catalog
  events flagged first, recent sanitized failures (no principalId/device tokens/secrets),
  delivery-health / provider-unavailable / inbox-failure / critical-event alerts with runbook ids,
  Prometheus text rendering, push-device coverage and rollout diagnostics/checks.
- **Read service** (`src/push/notification-observability.service.ts`, provided/exported by
  `PushModule`): bounded, read-only aggregation over `notification_deliveries` (window + optional
  tenant scope, max-row cap with `truncated` warning, short-lived cache, graceful
  `available:false` fallback when Mongo fails), paginated/filterable delivery triage search, and
  rollout device coverage from `pushdevices`. It accepts both Mongoose models and native Mongo
  collections (shared with the CLI).
- **Admin ops API** (`AdminNotificationOpsController` in `RideEngagementModule`, permission
  `notifications.manage`; tenant admins forced to JWT `companyId`, platform superadmins may pass
  optional `companyId` or omit it for all tenants; no new `rides.*` permission):

  | Endpoint | Purpose |
  | --- | --- |
  | `GET /api/v1/admin/engagement/notifications/health?windowMinutes=&companyId=&refresh=` | Delivery health: `overallStatus` (`healthy\|warning\|critical\|unknown`), `summary`, `rates`, `byChannel` (incl. top errors/reasons), `byEvent`, `recentFailures`, `alerts` with `runbookId`/`runbookTitle`, `runbooks`, `dataQuality` (window/cap/sample counts), `policy`. `windowMinutes` must be 5–1440 (400 `NOTIFICATION_OPS_INVALID_QUERY`). |
  | `GET /api/v1/admin/engagement/notifications/deliveries?companyId=&event=&audience=&channel=&status=&notificationId=&principalId=&deviceId=&provider=&since=&until=&page=&limit=` | Read-only paginated triage (`page` >=1, `limit` 1–200 default 50) over `notification_deliveries`; invalid enums/date ranges return 400 `NOTIFICATION_OPS_INVALID_QUERY`; items are whitelisted/sanitized (`sanitizeNotificationDelivery`) with no push tokens or arbitrary metadata. |
  | `GET /api/v1/admin/engagement/notifications/rollout` | Read-only rollout diagnostics: flags (`ridesPushEnabled`, `engagementPushesEnabled`, `notificationDailyPushesEnabled` + explicit vs fallback source, SMS fallback), FCM credentials configured/source/project-id-configured boolean + `pushState` (`disabled\|ready\|blocked_missing_credentials`), scheduler status/tick/window, push-device coverage by audience/platform, checks (`push_transport`, `inbox_pipeline`, schedulers, device coverage, SMS fallback) and rollout gates (`readyForTransactionalPush`, `readyForEngagementPushes`, `readyForFullCadence`). Never returns secrets/tokens. |

- **Health/metrics integration**: `GET /api/v1/health/metrics` appends
  `car_rental_notification_deliveries_total{channel,status}` (sent/skipped/failed/dead),
  `car_rental_notification_push_failure_rate`, `car_rental_notification_provider_unavailable_rate`,
  `car_rental_notification_inbox_failure_rate`,
  `car_rental_notification_observability_available` and
  `car_rental_notification_alerts{severity,code}`; `GET /api/v1/health/slo` includes
  `notifications` (full health snapshot) when observability is wired. Both degrade gracefully if
  aggregation fails (metrics text still served; snapshot omitted/failure returns `available:false`
  warning in admin health).
- **Ops report CLI** (`scripts/notifications-observability-report.js`, npm
  `notifications:obs`): read-only local/staging dashboard over MongoDB (discovers tenants from
  `notification_deliveries`/`pushdevices` or `--company=`), writes
  `backups/notifications-observability-<timestamp>.json`, supports `--window-minutes=`,
  `--json`, `--fail-on-warning`, `--uri=`, `--evidence-dir=`, env
  `MONGODB_URI`/`NOTIFICATION_OBS_COMPANY`. Exit codes 0 healthy (or warning without
  `--fail-on-warning`), 1 critical/warning gate failure, 2 MongoDB unavailable.

  | Rule / alert code | Condition (after `minSamples` unless noted) | Severity | Runbook |
  | --- | --- | --- | --- |
  | `notification_push_failure_rate` | `(failed+dead)/(sent+failed+dead)` >= `NOTIFICATION_OBS_PUSH_FAILURE_WARN` (0.05) / `_CRITICAL` (0.20) | warning / critical | `notification-delivery-health` |
  | `notification_provider_unavailable` | provider-unavailable skipped push rows / `(sent+failed+dead+providerUnavailable)` >= `NOTIFICATION_OBS_PROVIDER_UNAVAILABLE_WARN` (0.25) / `_CRITICAL` (0.75) | warning / critical | `notification-provider-unavailable` |
  | `notification_inbox_failure_rate` | `(failed+dead)/(sent+failed+dead)` on inbox >= `NOTIFICATION_OBS_INBOX_FAILURE_WARN` (0.01) / `_CRITICAL` (0.10) | warning / critical | `notification-inbox-failures` |
  | `notification_critical_event_failure` | failed/dead rows for catalog `critical=true` events > `NOTIFICATION_OBS_CRITICAL_FAILURE_MAX` (0) | critical | `notification-critical-event-failure` |
  | `notification_observability_truncated` | row window hit `NOTIFICATION_OBS_MAX_ROWS` (default 20,000) | warning | `notification-observability` |
  | `notification_observability_unavailable` | Mongo/read error during aggregation (`available:false`, status `unknown`) | warning | `notification-observability` |

- **Rollout stages & rollback** (flags remain env-only; no schema/migration change):
  1. `inbox_only` — all push flags off; unified inbox, preferences, feedback and admin APIs still
     work.
  2. `transactional_push` — `RIDES_PUSH_ENABLED=true` + FCM credentials configured on every pod;
     push transport must show `ready` (not `blocked_missing_credentials`) and device coverage
     checks should be reviewed. Missing credentials fail closed as `PROVIDER_UNAVAILABLE` while
     inbox rows + delivery log still record the skip.
  3. `full_cadence` — add `ENGAGEMENT_PUSHES_ENABLED=true` (daily cadence follows unless
     `NOTIFICATION_DAILY_PUSHES_ENABLED` is explicitly set) after both apps with background
     push handlers/action routing are live. SMS fallback stays off until provider/DLT/budget
     sign-off (`notification-rollout-preflight` runbook).
  4. **Rollback**: set the relevant env flag to false; inbox history, delivery logs, preferences
     and audit remain intact. No destructive rollback exists or is needed.

## 2.6 Phase 7 — verification & release checklist

- **Pure rules** (`src/push/notification-release.rules.ts`): combines local check results, external
  gate evidence and optional live probe results into a deterministic report. `ok`/`releaseCandidateReady`
  cover required local checks plus live probes when supplied; `productionReady` additionally requires
  every required external gate to have `satisfied=true` and a non-empty `evidenceRef`. Known gates:
  `fcm_live_credentials`, `android_device_e2e`, `ios_device_e2e`, `preferences_quiet_hours_e2e`,
  `staging_rollout_drill`, `deployed_observability_alerts`, `sms_fallback_provider_signoff` (required
  only when `ENGAGEMENT_SMS_FALLBACK_ENABLED` is truthy), `privacy_legal_signoff`,
  `oncall_release_signoff`, plus optional `admin_pwa_ops_panels`. Live probe rules reject missing/
  duplicate/unknown/failed/slow probes and unsafe local/HTTP base URLs unless `--local-fixture`
  (which always sets `deployedEnvironmentVerified:false`).
- **Release verification CLI** (`scripts/notifications-release-verification.js`, npm
  `notifications:verify`): static read-only checks (`catalog_contract`, `app_push_policy_parity`,
  `app_background_push_handlers`, `app_unified_inbox_cleanup`, `backend_pipeline_wiring`,
  `backend_admin_ops_routes`, `backend_schema_manifest_sync`, `env_and_flags_documented`,
  `docs_and_ops_tooling`), optional GET-only live probes (`--base-url=https://host
  --environment=staging|production`, `--metrics-token`, optional `--admin-token`; 7 required checks
  incl. `/health`, `/health/ready`, `/health/slo` notifications snapshot, `/health/metrics`
  notification series and 401/403 admin denials; optional authenticated admin probes), optional
  `--external-evidence=<json>` gate evidence, `--require-live`, `--require-external`,
  `--local-fixture`, `--json`, `--evidence-dir`. Tokens are sent in memory and never printed/stored;
  evidence JSON is written under `backups/notifications-release-verification-<timestamp>.json`.
  Exit codes: 0 local/live gate passed (and required external gates if `--require-external`),
  1 gate failed, 2 usage/setup/IO error.
- **Release checklist & runbook**: `docs/rides/NOTIFICATIONS-RELEASE-CHECKLIST.md` — local automated
  commands/evidence, pre-flight checklist, external gate table with evidence-ref format, staged rollout
  order (`inbox_only` → transactional push → full cadence), rollback flags, post-release monitoring and
  sign-off table. External/live device verification (real FCM credentials + native build), deployed
  Prometheus/paging and human approvals remain explicitly OPEN until evidenced.

## 3. Environment

| Variable | Purpose |
| --- | --- |
| `RIDES_PUSH_ENABLED` | Master mobile push flag for the FCM v1 pipeline. Missing/false => pushes skipped (inbox rows are still written). |
| `NOTIFICATION_DAILY_PUSHES_ENABLED` | Phase 5 daily cadence scheduler flag; unset follows `ENGAGEMENT_PUSHES_ENABLED`. |
| `ENGAGEMENT_PUSHES_ENABLED` | Engagement/daily push master flag + fallback for the daily cadence flag. |
| `ENGAGEMENT_SCHEDULER_TICK_INTERVAL_MS` / `ENGAGEMENT_SCHEDULER_WINDOW_MINUTES` | Cadence tick interval and send-window size (default 5 minutes). |
| `FCM_SERVICE_ACCOUNT_JSON` | Firebase service-account JSON (single line) for FCM HTTP v1. |
| `GOOGLE_APPLICATION_CREDENTIALS` | Path to a service-account JSON file (alternative to inline JSON). |
| `FCM_PROJECT_ID` | Optional explicit Firebase project id for FCM v1. |
| `DELIVERY_PUSH_PROVIDER` | Delivery/web push provider selection only; mobile app push is always FCM v1. |
| `DELIVERY_FCM_SERVER_KEY` | Legacy delivery/web push server key; not used by the mobile FCM v1 pipeline. |
| `NOTIFICATION_OBS_WINDOW_MINUTES` / `NOTIFICATION_OBS_MIN_SAMPLES` | Observability window (default 60m, clamp 5–1440) and minimum sample floor for rate alerts (default 10). |
| `NOTIFICATION_OBS_MAX_ROWS` / `NOTIFICATION_OBS_CACHE_MS` | Bounded delivery scan cap (default 20,000, clamp 100–200,000) and health cache TTL (default 15,000ms, 0 disables). |
| `NOTIFICATION_OBS_PUSH_FAILURE_WARN` / `_CRITICAL` | Push failure-rate thresholds (defaults 0.05 / 0.20; critical clamped >= warn). |
| `NOTIFICATION_OBS_PROVIDER_UNAVAILABLE_WARN` / `_CRITICAL` | FCM provider-unavailable thresholds (defaults 0.25 / 0.75). |
| `NOTIFICATION_OBS_INBOX_FAILURE_WARN` / `_CRITICAL` | Inbox persistence failure thresholds (defaults 0.01 / 0.10). |
| `NOTIFICATION_OBS_CRITICAL_FAILURE_MAX` | Allowed failed/dead rows for catalog-critical events before alerting (default 0). |

Without `FCM_SERVICE_ACCOUNT_JSON` or `GOOGLE_APPLICATION_CREDENTIALS`, pushes fail closed as
`PROVIDER_UNAVAILABLE` (logged, inbox + delivery log still work). No local credentials are
committed.

## 4. Compatibility and tests

- Existing unit specs that construct `RewardsPushService` (4 args) or `EngagementPushService`
  (11 args) keep exercising the legacy direct path; production DI resolves the dispatcher
  because `PushModule` exports it and both feature modules import `PushModule`.
- New tests:
  - `src/push/firebase-push.provider.spec.ts` — FCM v1 message shapes (Android data-only,
    iOS APNs/alert/silent), credential/config detection, invalid vs transient token errors,
    fail-closed skip.
  - `src/push/notification-dispatch.service.spec.ts` — inbox row + `inbox.updated`, FCM
    fan-out, `notification_deliveries` rows, topic/category/quiet-hours gates, critical
    bypass, `skipPreferenceCheck`, idempotent replay/dedupe, invalid-token pruning, provider
    unavailable/no-device skips, invalid input.
  - `src/delivery/rewards/rewards-push.service.spec.ts` and
    `src/rides/engagement/engagement-push.service.spec.ts` — dispatcher delegation,
    `skipPreferenceCheck` passthrough and critical inbox/SMS behavior.
  - `src/rides/engagement/notification-daily-scheduler.service.spec.ts` — all eight Phase 5
    cadence events against the real dispatcher (windows, thresholds, quiet-hours behavior for
    critical vs playful events, dedupe replay, expiry/topic gate, weekly IST bounds, flag
    fallback).
  - `src/push/notification-observability.rules.spec.ts` — policy clamps, aggregation by
    channel/event/audience, window/tenant filtering, failure/provider/inbox/critical/truncation/
    unavailable alerts, runbooks/Prometheus render, sanitization, rollout stages/FCM/gates and
    device coverage.
  - `src/push/notification-observability.service.spec.ts` — in-memory delivery/device aggregation,
    caching/refresh/invalidate, truncation/error degradation, filtered/paginated/validated
    delivery search, rollout coverage/missing-model/error handling and native-collection
    compatibility for the CLI.
  - `src/rides/engagement/admin-notification-ops.controller.spec.ts` — route/permission metadata,
    tenant scope enforcement (including no-tenant 403), superadmin optional tenant filter and
    window validation.
  - `src/health/health.controller.spec.ts` — notification Prometheus text appended to
    `/health/metrics`, `notifications` snapshot in `/health/slo` and graceful degradation.
  - `src/push/notification-release.rules.spec.ts` — release gate aggregation, external gate evidence
    validation (conditional SMS gate, unknown/duplicate/unverified refs), live probe URL/environment/
    missing/duplicate/unknown/latency checks and local-fixture disclosure.
  - `scripts/notifications-release-verification.js` — release verification CLI (static checks, optional
    live probes, external evidence gate, JSON/evidence output); smoke-tested with a local HTTP fixture
    only (never counts as deployed verification).
- Schema/index sync: `notification_deliveries` is part of `rides-index-manifest.ts`
  (`ux_notification_deliveries_notification_device_channel`,
  `ix_notification_deliveries_company_created`, `ix_notification_deliveries_event_created`,
  `ix_notification_deliveries_created`) and asserted by `rides-schema-index-sync.spec.ts`.

## 5. Known follow-ups (later phases)

- **Production external gates** remain open until evidenced per `docs/rides/NOTIFICATIONS-RELEASE-CHECKLIST.md`:
  live FCM credentials on deployed pods, real Android/iOS device push E2E (native dev/prod build required),
  preferences/quiet-hours E2E, staging rollout/rollback drill, deployed Prometheus/alerts/paging,
  privacy/legal and on-call release sign-offs, and SMS fallback provider/DLT/budget approval only if
  `ENGAGEMENT_SMS_FALLBACK_ENABLED` is enabled. No local fixture or static check counts as deployed
  production verification.
- Admin PWA notification-ops dashboard panels over the Phase 6 admin endpoints are a frontend
  follow-up (Phase 6 backend endpoints + ops CLI are complete; admin PWA was out of scope).
- `ride.recurring_cancelled` needs a recurring-schedule cancel endpoint before it can emit;
  `no_show_customer` needs a producer route (dispatcher/matrix/outbox handling is ready).

# Engagement Pushes, Inbox & SMS Fallback Guardrails (Phases 1–3)

Date: 23 Dec 2026
Status: **IMPLEMENTED + VERIFIED for Phases 1–3 (data model + pure rules, HTTP APIs, channel router + scheduler + reward/slab hooks; mobile/PWA UI and broadcast-template admin controls remain later phases).**

## 1. Data model (Phase 1)

New collections registered in `src/rides/schemas/rides-index-manifest.ts` (migration runner `scripts/rides-migrations.js` applies them):

| Collection | Purpose | Key indexes |
| --- | --- | --- |
| `engagement_push_logs` | One row per deterministic `{subjectId}:{templateId}:{istDate}` claim, final channel/status, `actionTaken` feedback and metric metadata | unique `dedupeKey`; `(subjectType, subjectId, istDate)`; `(companyId, subjectType, subjectId, istDate)`; `(templateId, sentAt:-1)` |
| `engagement_mute_rules` | Per-subject/template skip streak + 7-day mute window | unique `(companyId, subjectType, subjectId, templateId)`; `mutedUntil` |
| `engagement_template_configs` | Per-tenant template `enabled`, `smsFallbackEnabled`, `channelPolicy`, `topic` | unique `(companyId, templateId)`; `(companyId, enabled)` |
| `in_app_notifications` | Unified customer/captain inbox (read state, deepLink, data, expiry) | unique `notificationId`; `(companyId, subjectType, subjectId, createdAt:-1)`; `(..., read)` |
| `ride_recurring_schedules` | Persisted Mon–Fri/custom repeat ride schedule | unique `scheduleId`; `(companyId, customerId, createdAt:-1)`; `(active, nextOccurrenceAt)` |
| `sms_fallback_logs` | SMS/WhatsApp fallback attempts/skips/blocked reasons, cost and phone hash (never raw phone) | unique `dedupeKey`; `(subjectType, subjectId, istDate)`; `(companyId, istMonthKey)` |

`notification_preferences` gained topic opt-ins (`commuteReminders`, `offersAndSavings`, `milestoneAlerts`, default `true`) with `topics` alias support; privacy consent withdrawal also switches the mapped topic off.

## 2. Pure rules (`src/rides/engagement/`)

- `engagement-push.rules.ts`: IST day/week/month helpers; hard quiet hours **22:00–07:00 IST**; strict daily cap **max 2** (env may lower, never raise); dedupe key builder; guard evaluation (template/topic enabled, active mute, daily cap, quiet hours, duplicate); 2-consecutive-IST-day skip → 7-day auto-mute state machine; 11-template catalog with safe interpolation fallbacks and interactive action categories (`COMMUTE_SUGGESTION`, `FAVORITE_CAPTAIN`, `CAPTAIN_SLAB_NUDGE`); SMS fallback policy with hard block for all engagement/promo/discount/milestone/streak/free-day templates and critical-only fallback (`safety`, `active_ride`, `otp`, `scheduled_pickup` ≤15m); feature flag/runtime config resolvers.
- `rebook.rules.ts`: last-route response builder, reverse pickup↔drop swap, customer `ride/confirm` prefill params, 5-dot discount stamp card (eligible 1st/3rd/5th).
- `scheduling.rules.ts`: repeatDays normalization, Ist-anchored repeat expansion (Mon–Fri/custom), next-occurrence, `In 15 mins` quick-schedule payload.

## 3. Engagement APIs (Phase 2)

- `GET /api/v1/portal/rides/last-route` — latest completed customer route + `reverseRoute`/`estimatedFarePaise`; 404 `RIDE_LAST_ROUTE_NOT_FOUND`.
- `POST /api/v1/portal/rides/schedule` (canonical, customerBearer + Idempotency-Key) and alias `POST /api/v1/rides/schedule` — server-side quote + scheduled-ride creation; optional repeatDays persists `ride_recurring_schedules`; 400 `RIDE_SCHEDULE_INVALID`; 503 `RIDE_SCHEDULED_DISABLED`/`RIDE_SCHEDULE_UNAVAILABLE`.
- `GET/PATCH /api/v1/notifications/preferences` — unified either-audience preferences endpoint (legacy audience routes unchanged).
- `POST /api/v1/engagement/feedback` — idempotent `opened|booked|snoozed_15m|skipped` feedback; logs `engagement_push_logs`; 2 consecutive IST-day `skipped` mutes that template for 7 days in `engagement_mute_rules`.
- `GET /api/v1/notifications/inbox`, `POST /api/v1/notifications/inbox/:id/read`, `POST /api/v1/notifications/inbox/read-all` — unified customer/captain inbox with unread count, pagination, expiry filtering, tenant/subject isolation.
- Admin (`notifications.manage`): `GET/PATCH /api/v1/admin/engagement/templates[/:templateId]` + `GET /api/v1/admin/engagement/metrics` (channel split, cap/quiet/mute blocks, pruned tokens, per-template conversions, daily series).

## 4. Channel router (`EngagementPushService`, Phase 3)

Order for every engagement template dispatch (`dispatchEngagement`):

1. Check `ENGAGEMENT_PUSHES_ENABLED` (default OFF in `.env.example`).
2. Resolve template config + topic opt-in from `notification_preferences` + active mute rule + daily send count (`engagement_push_logs` status pending/sent, IST date).
3. `evaluateEngagementPushGuard`: template enabled, topic enabled, not auto-muted, `sentToday < dailyCap (≤2)`, not 22:00–07:00 IST, no duplicate `{subjectId}:{templateId}:{istDate}`.
   - A blocked attempt writes a `status: 'skipped'`, `reason` log row once per dedupe key (metrics: `capHits`, `quietHoursBlocks`, `mutedBlocks`) and sends nothing.
4. Claim `dedupeKey` by inserting a `pending` push log (unique index prevents concurrent double-send).
5. Render template with safe fallbacks; write the unified inbox row first (`in_app_notifications`, deterministic `inapp_<hash>`), emit realtime `inbox.updated` hint through `RewardsRealtimePublisherService` (customer or captain room).
6. Dispatch FCM through the extracted shared `RewardsPushService.sendToPrincipal(..., { skipPreferenceCheck: true })` using the existing device registry/provider; invalid tokens (`invalidToken`, including FCM `UNREGISTERED` / `InvalidArgument`) are pruned via `PushDevicesService.markInvalid`, returned as `prunedTokens`, and logged in push metadata.
7. If FCM did not deliver and template config requests SMS fallback (`smsFallbackEnabled` / `sms_fallback_allowed`), evaluate `evaluateSmsFallbackPolicy`; engagement templates are hard-blocked from SMS even with misconfiguration. Allowed sends go through `DELIVERY_MESSAGING_TRANSPORT` (dev/http) and write `sms_fallback_logs`; blocked attempts are recorded with reason (`hard_blocked`, `sms_fallback_disabled`, `not_critical`, `scheduled_too_early`, `daily_cap`, `monthly_budget`, `no_phone`, `provider_unavailable`) and counted in `smsBlockedByPolicyCount`.
8. Finalize log channel (`fcm` if FCM sent, `sms` if fallback sent, otherwise `in_app`), status (`sent` if inbox/FCM/SMS delivered else `failed`), `sentAt`, inbox id and metadata; audit `rides.engagement.push_dispatched`; emit `engagement_push_total` / `engagement_push_pruned_tokens_total` metrics.

`dispatchCriticalNotification` covers critical/transactional events (OTP, safety, active-ride, urgent pickup, scheduled pickup ≤15m): skips engagement cap/topic guards, optionally persists inbox, sends FCM first, then only falls back to SMS when the strict policy allows (no valid token or FCM failed; `ENGAGEMENT_SMS_FALLBACK_ENABLED=true`; daily SMS cap default 2; monthly tenant budget default 50000 paise; cost default 25 paise/attempt; critical kind/scheduled ≤15m; event not hard-blocked). Delivery notification optional SMS/WhatsApp paths also hard-block promo/milestone/discount/engagement event names.

## 5. Scheduler (`EngagementPushSchedulerService`, Phase 3)

Unref'd interval ticker (`ENGAGEMENT_SCHEDULER_TICK_INTERVAL_MS` default 60000ms) with public `runTick(now, env)` for tests/ops. No-ops when `ENGAGEMENT_PUSHES_ENABLED` is false. All sends pass through `EngagementPushService` so caps/quiet/opt-outs/mutes/dedupe/inbox/SMS policy stay central.

IST triggers (`ENGAGEMENT_SCHEDULER_WINDOW_MINUTES` default 5min window for time-based templates):
- Customer `commute.morning` 08:15 Mon–Fri for customers with ≥2 completed rides (frequent drop destination, latest vehicle/fare; nearest ETA default 4 min).
- Customer `commute.evening` 18:00 Mon–Fri (frequent pickup/home destination, same vars).
- Customer `ride.scheduled_reminder` within 30 minutes of a `scheduled` ride pickup (`scheduledTime` in IST), integrated with existing `RideSchedulingService` T-30 (falls back to legacy rewards push only when engagement flag disabled; shared dedupe prevents duplicate).
- Customer `discount.reminder` during daytime when inactive ≥3 days and next IST-month ride ordinal is 1/3/5; once per inactive stretch (no daily repeat until next completed ride).
- Customer `pass.upsell` during daytime once after the 3rd completed ride in the IST month (`savedThisMonth` summed from applied discounts/cashback); once per month.
- Captain `captain.morning_kickoff` 07:45 IST, `captain.afternoon_parcels` 12:30 IST for active roster/ride captains (top zone as `zoneName`, first name from rider profile).
- Captain `captain.slab_nudge` during daytime after today's trip #8/#9 (`tripsToNextSlab = max(1, 10 - tripsToday)`); also fired from `RideFinancialService` on completion of trip #8/#9.
- Captain `captain.milestone_nudge` at 80% or 1-trip-away weekly (100) / monthly (400) progress; also fired from `MilestoneEngineService` nudge path for outbox-processed trip/rating events (deduped by template/day).
- Captain `captain.free_day_expiry` during daytime when available free-day credits expire within 7 days (`creditsExpiringSoon` count).
- `favorite_captain.nearby` remains catalog-defined/flag-gated; no favorite-captain relationship capture exists yet, so no scheduler trigger.

Quiet hours (22:00–07:00 IST) produce zero scheduler sends; day windows and daytime guard align with the hard quiet-hours guard.

## 6. Feature flags / env (defaults OFF in `.env.example`)

```
ENGAGEMENT_PUSHES_ENABLED=false
ENGAGEMENT_SMS_FALLBACK_ENABLED=false
ENGAGEMENT_SCHEDULER_TICK_INTERVAL_MS=60000
ENGAGEMENT_SCHEDULER_WINDOW_MINUTES=5
ENGAGEMENT_SMS_DAILY_CAP=2
ENGAGEMENT_SMS_MONTHLY_BUDGET_CAP_PAISE=50000
ENGAGEMENT_SMS_COST_PAISE=25
ENGAGEMENT_DAILY_PUSH_CAP=2   # optional; clamped max 2
```

Local dev `.env` enables `ENGAGEMENT_PUSHES_ENABLED=true`, `ENGAGEMENT_SMS_FALLBACK_ENABLED=true` with dev providers. ADR-0007 lists both flags.

## 7. Verification (Phase 3)

- `npx tsc --noEmit`, `npm run build`, `npm run lint` → clean / 0 errors.
- Targeted Jest: engagement push rules/service/scheduler (incl. 21 channel-router/scheduler tests + rules), rewards push pruning + FCM invalid codes, ride scheduling, milestone engine, ride financial, delivery notifications/providers → green.
- Full targeted suite (`src/rides src/push src/delivery/rewards src/delivery/notifications src/delivery/providers src/portal`) → recorded in `docs/P0-QA-MATRIX.md` Phase 3 evidence.
- Live backend health 200; existing/new routes respond 401 unauthenticated.

## 8. Acceptance coverage

- Daily frequency cap: dispatch blocks third template same subject/IST date (`daily_cap`), env cannot raise above 2.
- Quiet hours: 22:00 IST dispatch blocked (`quiet_hours`), 07:00 allowed; scheduler sends nothing at 23:00.
- Dedupe: repeat schedule/dispatch same subject/template/IST date returns `duplicate`, 0 extra inbox/FCM/log rows.
- Interpolation fallbacks: missing `firstName`/`favoriteCaptainName`/other variables never leak `undefined`/`{{...}}`.
- 2-consecutive-skip auto-mute: feedback day1+day2 mutes template until day2+7d; dispatch suppresses `auto_muted`; resumes at exact expiry.
- SMS guardrails: promo/milestone/discount templates hard-blocked even when FCM fails + config enables SMS; critical OTP/safety/active-ride/scheduled≤15m falls back when no token or FCM fails; >15m/other/FCM delivered blocked; daily cap 2 and monthly budget block; raw phone never logged.
- Token cleanup: `RewardsPushService` prunes invalid FCM tokens and reports `prunedTokens`; FCM transport treats `UNREGISTERED`/`InvalidArgument` as invalid token.
- Repeat/reverse prefill + in-15m quick schedule + Mon–Fri expansion covered in Phase 1 rules specs; schedule/last-route APIs covered Phase 2 specs.

## 9. Customer app surfaces (Phase 5)

See `docs/rides/CUSTOMER-APP-ENGAGEMENT.md` for 1-tap Rebook / Return Trip / In-15-mins schedule, 5-dot discount stamp card, unified `/inbox`, interactive push action feedback mapping, canonical `/notifications/preferences` topic switches, and realtime `inbox.updated` invalidation in `car-rental-mobile`.

## 10. Captain app surfaces (Phase 6)

See `docs/rides/CAPTAIN-APP-ENGAGEMENT.md` for captain unified inbox merged with legacy rider alerts, inline Go Online/View Progress actions, push action feedback mapping, canonical `/notifications/preferences` topic switches, realtime `inbox.updated` invalidation, and Go Online auto-shift handoff in `car-rental-captain`.

## 11. Admin PWA surfaces (Phase 7)

See `docs/rides/ADMIN-ENGAGEMENT-CONSOLE.md` for the admin console at `/admin/rides/engagement` (permission `notifications.manage`): per-template enable/channel-policy controls with hard-block SMS disclosure, summary guardrail/delivery metrics, by-template action/conversion metrics and daily channel series from `GET/PATCH /admin/engagement/templates[/:templateId]` and `GET /admin/engagement/metrics`.

## 12. Rollout, enablement order & verification (Phase 8)

Full rollout runbook, env/flag matrix, rollback, monitoring and consolidated QA evidence: **`docs/rides/ENGAGEMENT-ROLLOUT-AND-QA.md`**.

### Defaults and enablement order
1. Keep `ENGAGEMENT_PUSHES_ENABLED=false` and `ENGAGEMENT_SMS_FALLBACK_ENABLED=false` in shared/production env (as in `.env.example`; ADR-0007 documents both flags). Inbox persistence, feedback APIs, preferences and admin template/metrics endpoints remain available regardless of send flags.
2. Run the rides migrations/index manifest so the six engagement collections/indexes exist; verify `GET /api/v1/health` and authenticated admin `GET /api/v1/admin/engagement/templates`.
3. Configure per-tenant template enable/channel policy in the admin PWA `/admin/rides/engagement`; leave SMS fallback off for all engagement templates (hard-blocked by policy even if misconfigured).
4. Enable `ENGAGEMENT_PUSHES_ENABLED=true` in staging/local first and watch admin metrics: cap hits, quiet-hour blocks, auto-muted blocks, pruned invalid tokens and by-template open/booking rates. Scheduler ticks are unref'd and no-op while disabled.
5. Keep `ENGAGEMENT_SMS_FALLBACK_ENABLED=false` until critical-event SMS providers and strict daily cap/monthly budget (`ENGAGEMENT_SMS_DAILY_CAP` default 2, `ENGAGEMENT_SMS_MONTHLY_BUDGET_CAP_PAISE` default 50000, `ENGAGEMENT_SMS_COST_PAISE` default 25) are signed off. Critical-only SMS (OTP/safety/active ride/scheduled pickup <=15m) is the only allowed fallback; raw phones/OTP are never logged/stored (hashes only).
6. Roll out mobile/captain builds (Phase 5/6) before enabling sends so push categories, action feedback and topic preferences are live on devices.

### Verification gates
- Backend: `npx tsc --noEmit`, `npm run build`, `npm run lint`, targeted engagement/rewards/push/scheduler Jest suites, rides + main OpenAPI contract checks, load smoke, live health/401 checks.
- Customer app (`car-rental-mobile`): typecheck, lint, unit tests, expo-doctor, Android Hermes bundle string verification.
- Captain app (`car-rental-captain`): typecheck, lint, unit tests (44), expo-doctor (20/20), Android Hermes bundle string verification.
- Admin PWA (`car-rental-frontend`): `npx tsc --noEmit`, changed-file ESLint, Vitest full suite (72 files / 347 tests), production build.

### Remaining external/staging gates
- Real-device/store FCM background action-button E2E and OS permission prompts for both mobile apps.
- Real-tenant interactive browser walkthrough and RBAC/session sign-off for the admin engagement console (mocked-API Playwright `e2e/ui-rides-engagement.spec.ts` is green).
- Live SMS/WhatsApp provider credentials, DLT templates and cost/budget approval.
- Human UAT sign-off and staged pilot ramp per `docs/rides/PILOT-LAUNCH-AND-STAGED-RAMP.md` and `docs/rides/HUMAN-UAT-SIGNOFF.md`.

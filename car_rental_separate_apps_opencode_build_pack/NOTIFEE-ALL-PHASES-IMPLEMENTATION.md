# Notifee Enterprise & Smart Engagement — All Phases Implementation

Last updated: 2026-12-26

Complete summary of **Phases 1–6** implemented across `car-rental-mobile` (Customer), `car-rental-captain` (Pilot), `wheelhouse-shared`, and `car-rental-backend`.

---

## Custom Ringtones & Android Channels (`_v3`)

5 copyright-free synthesized `.wav` tones generated into both:
- `car-rental-mobile/assets/sounds/`
- `car-rental-captain/assets/sounds/`

Auto-copied into `android/app/src/main/res/raw/` on every prebuild/APK build by:
- `car-rental-mobile/plugins/ride-alerts/index.js`
- `car-rental-captain/plugins/ride-alerts/index.js`

| Android Channel ID | Sound Name (no `.wav`) | Importance | Vibration | DND Bypass | Used For |
|---|---|---|---|---|---|
| `ride_alerts_v3` | `kwiqdo_ride_alert` | HIGH | Yes (`[250,450,250,450]`) | Yes | Offers, ride status, scheduled alerts |
| `chat_messages_v3` | `kwiqdo_chat_pop` | HIGH | Yes (`[150,300]`) | No | Customer ↔ Pilot chat + inline reply |
| `parcels_v3` | `kwiqdo_arrived` | HIGH | Yes (`[200,350]`) | No | Parcel milestones & OTP delivery |
| `sos_critical_v3` | `kwiqdo_urgent_sos` | HIGH | Yes (`[300,500,300,500]`) | Yes | Arrival call, urgent ride offers, SOS |
| `promos_v3` | `kwiqdo_chime` | HIGH | Yes (`[120,240]`) | No | Rewards, pass, surge, bonuses, nudges |
| `system_v3` | `kwiqdo_chime` | HIGH | Yes (`[120,240]`) | No | Receipts, payouts, KYC, disputes |
| `system_default_v3` | `default` | HIGH | Yes (`[150,300]`) | No | Default OS fallback comparison |

Old base and `_v2` channel IDs are deleted automatically inside `ensureRichPushChannels()`.

---

## In-App Notifee Style Labs (Manual UI Testing)

- **Customer**: **Profile → Notification Test Lab → `Notifee` tab**
  - `car-rental-mobile/src/components/notifications/NotifeeStyleLab.tsx`
  - `car-rental-mobile/src/app/settings/notification-lab.tsx`
- **Pilot**: **Profile → Notifications → `Open Notifee Style Lab`**
  - `car-rental-captain/src/components/notifications/NotifeeStyleLab.tsx`
  - `car-rental-captain/src/app/settings/notifee-lab.tsx`
  - `car-rental-captain/src/app/settings/notifications.tsx`

Includes:
- Real **Kwiqdo logo** + 3D utility icons (`largeIcon`, circular crop)
- **Advanced presets**: Looping Offer (`loopSound` + `30s` timeout), Smart PIN Card (bold HTML PIN + 3 actions), Auto-Expiring Surge / Flash Deal (`15s` TTL), Hands-Free Voice Offer TTS (`expo-speech`, Pilot only)
- **Standard presets**: `fullscreen`, `actions`, `countdown`, `progress` (`ongoing`), `indeterminate`, `milestones`, `text`, `big_text`, `image` (bundled artwork), `broken image fallback`, `messaging` (inline Quick Reply), `inbox`, and **Live In-Place Update (20% → 60% → 100%)**
- **7 Channel Sound Check chips** (`v3` custom + `Default fallback`)
- **4s delay toggle** (lock-screen test), **`Fix Sound`** channel reset button, permission/Channels shortcut, Clear All button

---

## Phase 1 — Core Reliability & Background/Killed Fixes

Files updated:
- `car-rental-mobile/src/lib/richPushRenderer.ts`
- `car-rental-captain/src/lib/richPushRenderer.ts`
- `car-rental-mobile/src/app/_layout.tsx`
- `car-rental-captain/src/app/_layout.tsx`

What was added:
- `registerRichPushBackgroundHandler()` — registers `notifee.onBackgroundEvent(...)` to handle `dismiss`, background inline reply logging, and cancel-on-tap for non-ongoing notifications.
- `registerRichPushEventHandler()` — checks `notifee.getInitialNotification()` on cold start (killed app) + listens for foreground `PRESS` and `ACTION_PRESS` events.
- Startup calls in both `_layout.tsx`: `registerRichPushBackgroundHandler()` and `void ensureRichPushChannels()` at module load, and `registerRichPushEventHandler(safeNavigate)` inside `NotificationRouter`.
- Verified backend `car-rental-backend/src/push/firebase-push.provider.ts` already sends **data-only** Android FCM with `priority: 'high'` for `high`/`critical` events and `richPayload` cap `3000` bytes.

---

## Phase 2 — Default Mapping for All 86 Existing Events

Files added/updated:
- `wheelhouse-shared/notifications/event-style-map.ts`
- `car-rental-backend/src/push/notification-dispatch.service.ts`
- `car-rental-backend/src/notifications/event-style-map.spec.ts`

Coverage:
- **51 Customer events** (`CUSTOMER_EVENT_STYLE_MAP`)
- **35 Pilot events** (`CAPTAIN_EVENT_STYLE_MAP`)
- Helpers: `getDefaultEventStyleRule(eventKey, audience)` and `getDefaultRichPushConfig(eventKey, audience)`.
- Wired into `notification-dispatch.service.ts`: uses default rule whenever `input.data.pushConfig` is absent (Superadmin template still overrides) and forwards `meta` hints (`channelOverride`, `loopSound`, `timeoutAfterMs`, `ongoing`, `collapseGroup`).

---

## Phase 3 — Smart Engagement Engine & Anti-Spam Guardrails

Files added:
- `car-rental-backend/src/notifications/smart-engagement.rules.ts`
- `car-rental-backend/src/notifications/smart-copy-pool.ts`
- `car-rental-backend/src/notifications/smart-engagement.spec.ts`

Guardrails (`evaluateSmartPushEligibility`):
- Opt-out check (`opted_out`)
- Active ride suppression (`active_ride`)
- Overnight quiet hours `22:00–07:00` (`quiet_hours`)
- Max **2** smart/playful pushes per day (`daily_cap`)
- Min **3-hour** cooldown (`cooldown`)
- **3 consecutive ignores → 7-day pause** (`fatigue_backoff`)

Copy pool (`pickSmartCopy`):
- 12 smart topics (6 Customer + 6 Pilot) with rotating playful lines, no-repeat filtering, and `{placeholder}` interpolation.

---

## Phase 4 — Activity, Habit & Proximity Triggers (Customer)

Files added:
- `car-rental-backend/src/notifications/customer-smart-triggers.ts`
- `car-rental-backend/src/notifications/customer-smart-triggers.spec.ts`

Triggers (`evaluateCustomerSmartTriggers`):
1. `customer.habit_route` — `>= 3` trips within `±45m` of usual hour (`big_text`, `Book Now` / `Later`)
2. `customer.proximity_place` — `<= 0.8 km` from saved/frequent place (**strictly requires `locationPermissionGranted`**)
3. `customer.incomplete_booking` — `>= 2` fare checks within `20m` (`timeoutAfterMs: 1800000`)
4. `customer.weather_surge` — rain or demand spike early tip
5. `customer.daily_digest` — `inbox` rides/spend/savings summary (`20:00–21:15`)
6. `customer.playful_checkin` — idle `2–5` days during `11:00–19:00`

---

## Phase 5 — Real-Time Earnings, Bonus & Priority Triggers (Pilot)

Files added:
- `car-rental-backend/src/notifications/pilot-smart-triggers.ts`
- `car-rental-backend/src/notifications/pilot-smart-triggers.spec.ts`

Triggers (`evaluatePilotSmartTriggers`):
1. `pilot.high_priority_nearby` — `fare >= ₹300` or `surge >= 1.25x` within `3 km` (**urgent**, bypasses playful daily cap & quiet hours; `fullscreen` + `loopSound: true` + `timeoutAfterMs: 30000` + `speakText` TTS)
2. `pilot.zone_busy` — offline Pilot surge zone alert (`surge >= 1.2`, `timeoutAfterMs: 1200000`)
3. `pilot.bonus_progress` — `1–2` trips left to unlock bonus (`progress` bar)
4. `pilot.parcel_peak` — afternoon lull parcel batch (`14:00–17:00`)
5. `pilot.daily_digest` — `inbox` shift summary (`21:00–21:55`)
6. `pilot.playful_readiness` — offline Pilot within `±45m` of usual login hour

---

## Phase 6 — Custom APK Rebuild, Observability & A/B Tuning

Files added:
- `car-rental-backend/src/notifications/smart-rollout.rules.ts`
- `car-rental-backend/src/notifications/smart-rollout.rules.spec.ts`

Helpers:
- `evaluateSmartRollout()` — deterministic `0..99` bucket (`internal → 10% → 50% → 100%`) + `control` vs `treatment` A/B variant.
- `evaluateSmartTriggerHealth()` — computes `openRate`, `actionRate`, `conversionRate`, `optOutRate`, returning `healthy` / `warning` (`>= 1%` opt-out) / `pause_recommended` (`>= 2%` opt-out with `>= 20` deliveries).

---

## Verification Results

Backend Jest tests (`6/6 suites, 18/18 tests passed`):
```powershell
cd car-rental-backend
npx jest src/notifications/event-style-map.spec.ts src/notifications/fcm-rich-payload.spec.ts src/notifications/smart-engagement.spec.ts src/notifications/customer-smart-triggers.spec.ts src/notifications/pilot-smart-triggers.spec.ts src/notifications/smart-rollout.rules.spec.ts
```

Mobile TypeScript checks (both exited `0`):
```powershell
cd car-rental-mobile && npx tsc --noEmit
cd car-rental-captain && npx tsc --noEmit
```

Expo plugin validation (both passed):
```powershell
node -c car-rental-captain/plugins/ride-alerts/index.js
node -c car-rental-mobile/plugins/ride-alerts/index.js
```

---

## Next Steps (Release & Live Sound Test)

1. Add `PUSH_RICH_ENABLED=true` to `car-rental-backend/.env` (and staging/production env).
2. Rebuild both dev APKs once so `assets/sounds/*.wav` bundle into `android/app/src/main/res/raw/`:
   ```powershell
   # Pilot dev APK
   cd car-rental-captain
   eas build --platform android --profile development

   # Customer dev APK
   cd car-rental-mobile
   eas build --platform android --profile development
   ```
3. Install both fresh APKs and connect to Metro (`8081` Pilot, `8082` Customer).
4. Open Notifee Lab → confirm header shows **`7 v3 channels · 7 with sound`**.
5. Test all 5 custom `.wav` ringtones + `Default fallback`, all advanced presets, and locked/killed-screen delivery & action buttons.
6. Wire cron/worker jobs to pass live Mongo snapshots into `evaluateCustomerSmartTriggers()` and `evaluatePilotSmartTriggers()`, gated by `evaluateSmartRollout()`.

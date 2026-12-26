# Captain App — Engagement, Unified Inbox, Push Actions & Preferences (Phase 6)

Date: 23 Dec 2026
Status: **IMPLEMENTED + VERIFIED** in `car-rental-captain` (Expo / React Native captain app). Reuses Phase 1–4 backend APIs unchanged; no backend routes or schema changes.

## What was added

### Unified inbox + legacy notification merge
- Rewrote `src/app/inbox.tsx` to use the canonical unified inbox `GET /notifications/inbox?page&limit` (infinite pagination, `unreadCount`/`total`, per-item `POST /notifications/inbox/:id/read`, `POST /notifications/inbox/read-all`) and merge existing legacy `/rider/notifications` payout/KYC/system rows so no existing captain updates disappear.
- Unified rows show category/template label, unread state, body, deep-link route, and inline action chips from payload `data.actions` (e.g. **Go Online**, **View Progress**). Tapping a row marks it read, records `opened` feedback for engagement items, and routes via the captain deep-link resolver.
- Action chips map to `POST /engagement/feedback` (`opened`/`snoozed_15m`/`skipped`) and navigate specially:
  - **Go Online** → `/(tabs)/home?goOnline=1` (home auto-triggers the existing online shift mutation once, after permission/location flow, then clears the param).
  - **View Progress** → `/milestones`.
  - **Later** → no navigation (`snoozed_15m`), **Skip Today** → no navigation (`skipped`).
- Mark-all calls both unified and legacy read-all endpoints; mark-one chooses the correct endpoint by row source.
- Home Inbox tile shows unread count badge (unified unread + legacy unread), refreshes every 60s, and is invalidated by realtime `inbox.updated`.

### Captain push actions & deep links
- Extended `src/lib/pushPolicy.ts` allow-list with `captain.` events and deep-link/event routing:
  - `captain.morning_kickoff`, `captain.slab_nudge` → `/(tabs)/home`
  - `captain.afternoon_parcels` → `/job-history`
  - `captain.milestone_nudge` → `/milestones`
  - `captain.free_day_expiry` → `/rewards/free-day`
  - `wheelhouse-captain://home`, `wheelhouse-captain://jobs`, `wheelhouse-captain://rewards`, `wheelhouse-captain://rewards/free-day` preserved; `inbox.updated` → `/inbox`.
- `src/lib/push.ts` registers Expo category `CAPTAIN_SLAB_NUDGE` (Go Online / View Progress), attaches `categoryIdentifier` from payload `actionCategory` to foreground local notifications, and handles notification responses:
  - records `POST /engagement/feedback` using payload `templateId` + `dedupeKey` when present;
  - `GO_ONLINE` routes to `/(tabs)/home?goOnline=1`, `VIEW_PROGRESS` routes to `/milestones`, `LATER`/`SKIP_TODAY` stay in-app, default tap routes via deep link.
- `src/lib/engagement-view.ts` holds pure action plans, feedback-target parsing, action-list parsing, action-category validation and `captainActionRoute` (tested).
- `src/lib/engagement.ts` wraps unified inbox/read/feedback API calls.

### Engagement topic preferences
- `src/lib/notification-prefs-rules.ts`: added `commuteReminders`, `offersAndSavings`, `milestoneAlerts` (default `true`), top-level/`topics` coercion, and `notificationTopicForEvent` foreground gating:
  - `captain.morning_kickoff` / `captain.afternoon_parcels` (and commute/scheduled/favourite-captain events) → `commuteReminders`
  - `discount.` / `pass.` / `offers.` → `offersAndSavings`
  - `captain.slab_nudge` / `captain.milestone_nudge` / `captain.free_day_expiry` / `milestone.` / `commission.` / `free_day.` / `loyalty.` / `tier.` → `milestoneAlerts`
- `src/lib/notificationPrefs.ts`: switched to canonical `GET/PATCH /notifications/preferences`; `saveNotificationPreferences` accepts topic patches, merges and persists local cache.
- `src/app/settings/notifications.tsx`: added **Ride suggestions & engagement** card with Commute reminders, Offers & savings, Milestone alerts switches (with hard 22:00–07:00 IST quiet-hours disclosure), alongside existing categories, quiet hours, voice alerts and test controls.

### Realtime & existing rewards v3 surfaces
- `src/lib/rewardsSync.ts`: added `inbox.updated` realtime event; captain query keys include `captain-inbox`, `captain-inbox-unread`; `rewardQueryKeysForEvent('inbox.updated', 'captain')` invalidates them.
- Existing captain rewards v3 surfaces remain aligned: server-driven marginal commission slabs (`1-10 15%`, `11-15 12%`, `16+ 10%`), milestone tabs (400 monthly / 1,300 quarterly / 2,500 half-year / 5,000 annual), free-day wallet/activation/expiry, loyalty card, voice alerts and earnings/statement flows.

## Verification (23 Dec 2026)

- `npm run typecheck`: clean.
- `npm run lint`: clean (0 errors/warnings).
- `npm test` (`node --test src/**/*.test.mjs`): **44 tests passed** (new `engagement-view.test.mjs` 2; extended `pushPolicy.test.mjs`, `notification-prefs-rules.test.mjs`, `rewardsSync.test.mjs`).
- `npx expo-doctor`: **20/20 checks passed**.
- `npm run bundle:android`: successful Hermes export; bundle verified to contain `Captain Inbox`, `Ride suggestions & engagement`, `engagement/feedback`, `notifications/inbox`, `goOnline=1`, `Milestone alerts`.
- Backend live check: `/api/v1/health` 200; captain endpoints `/api/v1/rider/notifications`, `/api/v1/notifications/inbox`, `/api/v1/notifications/preferences`, `/api/v1/engagement/feedback` reachable (401 unauthenticated).
- Real device/store FCM background action-button E2E, OS permission prompts and native store builds remain staging/device gates.

## Files

- `src/lib/engagement-view.ts` + `.test.mjs`
- `src/lib/engagement.ts`
- `src/lib/pushPolicy.ts` + `.test.mjs`
- `src/lib/push.ts`
- `src/lib/notification-prefs-rules.ts` + `.test.mjs`
- `src/lib/notificationPrefs.ts`
- `src/lib/rewardsSync.ts` + `.test.mjs`
- `src/app/inbox.tsx`
- `src/app/(tabs)/home.tsx`
- `src/app/settings/notifications.tsx`

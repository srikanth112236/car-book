# Customer App — Engagement, Rebook, Inbox & Preferences (Phase 5)

Date: 23 Dec 2026
Status: **IMPLEMENTED + VERIFIED** in `car-rental-mobile` (Expo / React Native customer app). Backend Phase 1–4 APIs reused unchanged; no new backend routes or schema changes.

## What was added

### 1-Tap Rebook, Return Trip & In-15-mins quick schedule
- **API client (`src/lib/engagement.ts`)**: `GET /portal/rides/last-route`, `POST /portal/rides/schedule` (Idempotency-Key per request), plus inbox/feedback helpers.
- **Pure helpers (`src/lib/engagement-view.ts`)**:
  - `buildRebookSummary` / `buildRebookConfirmParams` for same-route (`last`) and swapped return-route (`reverse`) prefill, matching `ride/confirm.tsx` params.
  - `quickScheduleAt` (`now + 15m`), `buildScheduleRidePayload` for the `/portal/rides/schedule` contract (pickup/drop/vehicleType/scheduledAt).
  - `vehicleLabelForClass` for all 10 ride vehicle classes.
- **Home (`src/app/(tabs)/home.tsx`)**:
  - "Rebook your last ride" card from `GET /portal/rides/last-route` showing pickup → drop, vehicle label and server-estimated fare, with **Rebook** and **Return trip** buttons routing to `/book?repeat=last|reverse`.
  - **5-dot monthly discount stamp card** (`DiscountStampRow`) driven by server snapshot (`completedRides`, `passActive`) — No Pass stamps 1/3/5, Pass every ride; states discounted/completed/next/upcoming.
- **`/book` screen (`src/app/book.tsx`)**:
  - Loads last route; Same route / Return trip toggle; server-driven summary; **Continue to fare** opens existing confirm flow with prefilled route/vehicle.
  - **In 15 mins** calls `POST /portal/rides/schedule` with a server-validated future timestamp and shows the scheduled ride confirmation / link to tracking. Handles `schedule=15m` deep-link intent from push actions.
  - Handles empty/no-route and error states; links to multi-stop & schedule.
- **History & receipt shortcuts**: completed rows in `My Rides` (`BookingsScreen`) have **Rebook this ride** using the row's route/vehicle (falls back to `/book` when coordinates are unavailable); receipt screen has **Rebook this route**; Profile menu adds **Rebook a Ride**.
- Confirm screen accepts additive `vehicleType` alias and invalidates last-route/history queries after booking.

### Daily interactive push actions
- **Push policy (`src/lib/pushPolicy.ts`)**:
  - Allow-list extended with `commute.`, `discount.`, `favorite_captain.`, `inbox.` events.
  - Customer deep-link routing supports `wheelhouse://book?repeat=last|reverse`, `schedule=15m`, `captainId`, `wheelhouse://ride/scheduled`, `wheelhouse://pass`, `wheelhouse://rewards|savings`, `wheelhouse://invite?code=...`, `wheelhouse://notification-preferences`, `wheelhouse://inbox`, plus template events (`commute.morning/evening`, `discount.reminder`, `pass.upsell`, `ride.scheduled_reminder`, `favorite_captain.nearby`).
- **Push handler (`src/lib/push.ts`)**:
  - Registers Expo notification categories matching backend `ENGAGEMENT_NOTIFICATION_CATEGORIES` (`COMMUTE_SUGGESTION`: Book Now / In 15 mins / Skip Today; `FAVORITE_CAPTAIN`: Request Ride / Later; `CAPTAIN_SLAB_NUDGE`: Go Online / View Progress) and attaches `categoryIdentifier` to foreground-scheduled notifications from payload `actionCategory`.
  - Notification responses map to backend `POST /engagement/feedback` actions (`BOOK_NOW`/`REQUEST_RIDE` → `booked`, `IN_15_MINS`/`LATER` → `snoozed_15m`, `SKIP_TODAY` → `skipped`, default/open → `opened`) using payload `templateId` + `dedupeKey`; `Skip Today` suppresses navigation, `In 15 mins` appends `schedule=15m` to the book deep link, and other actions route through the deep-link resolver.
  - Note: remote background action-button rendering still depends on the native notification payload carrying the category (Android FCM/APNs); foreground local notifications and tap/open/skip/snooze handling are wired, and backend `data.actionCategory`/`actions` are preserved for future native wiring.

### Unified in-app inbox
- **`/inbox` screen (`src/app/inbox.tsx`)**:
  - `GET /notifications/inbox?page&limit` infinite pagination, pull-to-refresh, unread/total header, mark-all-read (`POST /notifications/inbox/read-all`), per-item read (`POST /notifications/inbox/:id/read`), loading/error/empty states.
  - Tapping an item marks it read, records `opened` feedback for engagement items when template/dedupe data exists, and routes through the customer deep-link resolver.
  - Inline action chips from `data.actions` (Book Now / In 15 mins / Skip Today / Request Ride / Later) submit the corresponding feedback action and navigate (or stay for Skip/Later).
  - Realtime `inbox.updated` hint invalidates inbox/unread query keys via the shared rewards subject-room client (`rewardsSync` now includes `inbox.updated`, `customer-inbox`, `customer-inbox-unread`, `customer-last-route`).
- **Home** bell button with unread badge (`GET /notifications/inbox?page=1&limit=1`), Profile menu **Inbox** entry, and push foreground refresh/inbox query invalidation.

### Engagement topic preferences
- **`notification-prefs-rules.ts`**: added `commuteReminders`, `offersAndSavings`, `milestoneAlerts` (default `true`), top-level or `topics` coercion, and `notificationTopicForEvent` gating in `shouldDisplayPushForEvent` (commute/scheduled/favourite-captain, discount/pass, milestone/loyalty/tier events).
- **`notificationPrefs.ts`**: switched sync to canonical `GET/PATCH /notifications/preferences`; `saveNotificationPreferences` accepts topic patches and merges/persists local cache.
- **`/settings/notifications`**: new "Ride suggestions & engagement" card with three switches (Commute reminders, Offers & savings, Milestone alerts) plus existing categories, quiet hours, and notification-health controls; copy states engagement pushes never send 22:00–07:00 IST.

## Verification (23 Dec 2026)

- `npm run typecheck` (`tsc --noEmit`): clean.
- `npm run lint` (`expo lint`): clean (0 errors/warnings).
- `npm test` (`node --test src/lib/*.test.mjs`): **33 tests passed** (new `engagement-view.test.mjs` 4; extended `pushPolicy.test.mjs`, `notification-prefs-rules.test.mjs`, `rewardsSync.test.mjs`).
- `npx expo-doctor`: **20/20 checks passed**.
- `npm run bundle:android` (`expo export --platform android`): successful Hermes bundle; verified bundle contains `Rebook your last ride`, `Monthly discount stamps`, `Commute reminders`, `Ride suggestions & engagement`, `Inbox`, `engagement/feedback`, `notifications/inbox`.
- Backend live check: `/api/v1/health` 200; customer routes `/api/v1/notifications/inbox`, `/api/v1/notifications/preferences`, `/api/v1/engagement/feedback`, `/api/v1/portal/rides/last-route`, `/api/v1/portal/rides/schedule` reachable (401 unauthenticated).
- Manual/device E2E with real FCM/APNs background action buttons, OS permission prompts and store builds remains a device/staging gate (no device or store release in this repo).

## Files

- `src/lib/engagement-view.ts` + `.test.mjs`
- `src/lib/engagement.ts`
- `src/lib/pushPolicy.ts` + `.test.mjs`
- `src/lib/push.ts`
- `src/lib/notification-prefs-rules.ts` + `.test.mjs`
- `src/lib/notificationPrefs.ts`
- `src/lib/rewardsSync.ts` + `.test.mjs`
- `src/components/engagement/DiscountStampRow.tsx`
- `src/app/book.tsx`, `src/app/inbox.tsx`
- `src/app/(tabs)/home.tsx`, `src/app/rewards.tsx`, `src/app/settings/notifications.tsx`
- `src/screens/BookingsScreen.tsx`, `src/screens/ProfileScreen.tsx`
- `src/app/ride/confirm.tsx`, `src/app/ride/receipt/[rideId].tsx`

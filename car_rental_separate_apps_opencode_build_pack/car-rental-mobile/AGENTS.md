This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## Project Architecture & Enforced Engineering Standards

Full compatible library list and scale blueprint live in `MOBILE-STACK-AND-ARCHITECTURE.md`. Every change in `car-rental-mobile` must obey these rules:

### 1. API Boundary (Customer / Passenger App Only)
- Use `/api/v1/portal/rides/*`, `/api/v1/public/rides/*`, `/api/v1/portal/pass/*`, `/api/v1/push/devices`, `/api/v1/notifications/*`, `/api/v1/auth/*`.
- **NEVER** call `/api/v1/rider/rides/*` — in backend terminology, `rider` means the **driver/captain**.
- Every `POST`/`PATCH`/`DELETE` ride mutation MUST include a UUID v4 `Idempotency-Key` reused across retries of the same user intent.
- All money is **integer paise** (`INR`, `en-IN` formatting). Never compute fares, taxes, cancellation fees, or eligibility client-side.

### 2. Design System & Visual Quality
- Use centralized design tokens (`src/theme/tokens.ts`) for colors, spacing, radii, typography, elevation, and z-index. No random hex codes or magic pixel sizes in screens.
- Support light/dark surfaces cleanly and safe-area insets on notched/gesture devices (`react-native-safe-area-context`).
- Avoid generic AI/template UI (no purple/blue gradients, no fake data, no placeholder names, no fabricated driver markers or ETAs). If data is approximate or unavailable, label it explicitly from server flags.
- Respect `src/features/rides-customer/` behavioral parity for business rules, never port `src/features/rider/` (driver UI).

### 3. Accessibility (Mandatory)
- Every interactive control must have a touch target ≥ **44×44 pt** (48×48 dp on Android), `accessibilityRole`, and meaningful `accessibilityLabel` (plus `accessibilityHint` where action is non-obvious).
- Support Dynamic Type / font scaling up to **200%** without clipping or overlapping text.
- Meet **WCAG AA contrast** (≥ 4.5:1 body text, ≥ 3:1 large text/icons/badges).
- Announce live ride state transitions (`driver_assigned`, `arrived_pickup`, `in_progress`, `payment_pending`, `completed`, `cancelled`) via `AccessibilityInfo.announceForAccessibility`.
- Never convey status by color alone — pair color with icon + text label.
- Respect OS reduced-motion setting (`useReducedMotion` in Reanimated).

### 4. Animations & 60/120fps Discipline
- Use `react-native-reanimated` + `react-native-gesture-handler` for interactive motion, bottom sheets (`@gorhom/bottom-sheet`), and UI transitions.
- Animate **`transform` and `opacity` only** on the UI thread — never animate `width`, `height`, `top`, `left`, or layout properties in loops.
- Keep Lottie assets under 50 KB each.
- For `react-native-maps` driver markers: use `Marker.Animated` (`AnimatedRegion`) or ref-based coordinate lerp with `tracksViewChanges={false}` on static custom icons so Android never re-snapshots bitmaps every frame. Never bind a Reanimated `SharedValue` directly to `<Marker coordinate>`. Keep GPS ticks isolated inside memoized `<DriverMarker />` so parent screens and bottom sheets never re-render.

### 5. State Discipline (No Global State Bloat)
- **Server state** (rides, quotes, payments, receipts, passes, inbox, preferences): **TanStack Query ONLY**. Do not mirror server DTOs into Zustand or React Context.
- **Ephemeral UI state**: local `useState` first; small scoped **Zustand** store only when shared across routes (e.g., popup banner queue, pending deep link).
- **Auth tokens & OTPs**: `expo-secure-store` ONLY. Pickup and drop OTP keys (`ride_otp:{rideId}:{stage}`) must be cleared on consumption, terminal state, cancel, and logout. Never log, serialize to analytics, or put OTPs in push payloads, URLs, or navigation params.
- **Never** create a single monolithic global Context wrapping the app for rapidly changing data.

### 6. Realtime, Offline & Scale (8,000+ Captains / 30,000+ Rides/Day)
- Subscribe to **at most 1 active ride room** (`ride:{rideId}`) on Socket.IO `/rides`. Disconnect when no active ride and app is backgrounded.
- Never fetch or plot nearby idle drivers on the Home screen before assignment.
- Enforce monotonic `seq` ordering **strictly for persisted lifecycle events** (`driver_assigned`, `arrived_pickup`, `otp_verified`, `in_progress`, `payment_pending`, `completed`): ignore `seq ≤ lastAppliedSeq`; on lifecycle gap or app resume, refetch `GET /portal/rides/:id` (server snapshot wins). Treat `driver:location` as fire-and-forget ephemeral frames — never trigger a `seq`-gap refetch on a dropped GPS tick.
- Fallback polling runs **only** while foregrounded + active ride + socket disconnected (3–4 s + jitter, exponential backoff up to 15 s, honor `Retry-After`).
- Use `FlashList` for all unbounded/paged lists (trips, search suggestions, chat, inbox).
- Use single-flight token refresh on 401 bursts so parallel requests never trigger refresh stampedes.
- Throttle customer active-ride location pings (5 s moving / 30 s stationary heartbeat); drop accuracy > 100 m, stale > 30 s, or mock locations; stop immediately on terminal status.

### 7. Notifications & Privacy
- Validate push payloads against a client-side event/tier allow-list (`T4` full-screen only for critical ride moments like `driver_arrived`, `cancelled_by_driver`, `safety.sos_update`).
- **Single Android push router (current implementation):** `expo-notifications` is the single presenter for foreground/display/channels/permissions, while `@react-native-firebase/messaging` supplies the FCM token (`src/lib/push.ts`) and token refresh. `src/lib/pushPolicy.ts` validates push payloads against an event allow-list and maps taps to routes. A dedicated native Kotlin `FirebaseMessagingService` for data-only full-screen ride alerts is **not yet implemented** (tracked for Phase 5). Do not add a competing notification presenter without removing this one.
- Foreground suppress rule: if the active ride screen is visible, show the in-app sheet and suppress duplicate system notification.
- Never display pickup OTP, drop OTP, raw phone number, or full home address on lock-screen notifications.
- Android 14+ `USE_FULL_SCREEN_INTENT` is best-effort with heads-up fallback; iOS uses Time-Sensitive alerts + Live Activities (never promise arbitrary full-screen lock takeover on iOS).

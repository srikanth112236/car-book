# WheelHouse Rider Mobile — Stack, Libraries & Scale Architecture

> Target: **Expo SDK 58** (`expo ~58.1.3`), **React Native 0.88.2**, **React 19.3.0**, **TypeScript 6.x**, **Expo Router (`src/app/`)**.
> Scale target: **8,000+ concurrent captains**, **30,000+ completed rides/day**.
> Scope: **Customer / Passenger native app** (do not call `/api/v1/rider/rides/*`, which is driver-only).

## 1. Golden Install Rule

Always install packages through Expo so versions match SDK 58 and React Native 0.88:

```bash
npx expo install <package>
npx expo install --fix
npx expo-doctor
```

Do not hand-pin native package versions in `package.json`. After adding any native module, rebuild the dev client (`npx expo run:android|ios` or `eas build --profile development`).

---

## 2. Compatible Library Stack (One Source of Truth)

### Already Installed
| Package | Purpose |
|---|---|
| `expo`, `expo-router`, `expo-constants`, `expo-linking`, `expo-status-bar` | App runtime, file-based routing, deep links |
| `expo-location`, `expo-task-manager` | Foreground/background location & tasks |
| `react-native-safe-area-context`, `react-native-screens` | Safe area insets, native navigation stack |
| `react-native-webview` | Legacy `/rider-native` wrapper (keep isolated until deprecated) |

### UI, Styling & Design System
| Library | Install | Why / Notes |
|---|---|---|
| `nativewind` + `tailwindcss` | `npx expo install nativewind` (verify SDK 58 compat) **OR** plain `StyleSheet` + typed theme tokens | Recommended: start with **typed design tokens (`src/theme/tokens.ts`) + `StyleSheet`** (zero Babel overhead, fast Hermes startup, strict design-system fidelity). Add `nativewind` only if team prefers utility classes. |
| `@gorhom/bottom-sheet` | `npx expo install @gorhom/bottom-sheet` | Rapido/Uber-style draggable quote, driver card, and active-ride sheets. Requires Reanimated + Gesture Handler. |
| `lucide-react-native` + `react-native-svg` | `npx expo install react-native-svg lucide-react-native` | Crisp tree-shakeable icon set matching web frontend (`lucide-react`). |
| `expo-image` | `npx expo install expo-image` | Cached, fast avatar/vehicle/map-thumbnail rendering with blurhash placeholders and low memory footprint. |
| `expo-haptics` | `npx expo install expo-haptics` | Tactile feedback on booking confirm, driver assigned, driver arrived, SOS press. |
| `expo-font` | `npx expo install expo-font` | Load bundled UI font (`Plus Jakarta Sans` / `Inter` / `Noto Sans Devanagari` for Hindi) with zero layout shift. |
| `expo-splash-screen` | `npx expo install expo-splash-screen` | Controlled cold-start splash until session + active-ride check resolves. |

> Avoid heavy monolithic UI kits (e.g., NativeBase, React Native Elements, Paper) for a consumer ride app — they bloat bundle size and fight custom brand tokens.

### Animations & Gestures
| Library | Install | Why / Notes |
|---|---|---|
| `react-native-reanimated` | `npx expo install react-native-reanimated` | 60–120fps UI-thread animations (marker interpolation, sheet physics, pulse rings, OTP reveal). Always animate `transform` and `opacity` only. |
| `react-native-gesture-handler` | `npx expo install react-native-gesture-handler` | Native pan/swipe/tap handling for bottom sheets, swipe-to-confirm SOS/cancel, dismissible banners. |
| `lottie-react-native` | `npx expo install lottie-react-native` | Lightweight vector animations (searching radar, payment success check, empty states). Keep JSON assets < 50 KB each. |
| `react-native-keyboard-controller` | `npx expo install react-native-keyboard-controller` | Smooth 1:1 keyboard transitions on phone/OTP login, address search, and ride chat (optional P1). |

### Maps & Location
| Library | Install | Why / Notes |
|---|---|---|
| `react-native-maps` (Google/Apple) **OR** `@maplibre/maplibre-react-native` | `npx expo install react-native-maps` | Decision D1: Google Maps gives best Indian address/road parity; MapLibre avoids per-map-load cost. Keep behind `src/features/map/MapViewAdapter.tsx` so provider stays swappable. |
| `expo-location` | Installed | L0 one-shot pickup, L1 active-ride foreground stream, L2 opt-in background safety sharing. |

### Server State, Client State & Persistence (No Global State Bloat)
| Library | Install | Why / Notes |
|---|---|---|
| `@tanstack/react-query` | `npx expo install @tanstack/react-query` | **Single source of truth for ALL server state** (quotes, active ride, trip history, receipts, pass, notifications, preferences). Replaces global Redux/Context caches. |
| `zustand` | `npx expo install zustand` | **Tiny ephemeral UI state only** (in-app alert banner queue, map sheet snap index, pending deep link). Never duplicate server DTOs in Zustand. |
| `expo-secure-store` | `npx expo install expo-secure-store` | Access/refresh tokens, `ride_otp:{rideId}:pickup`, `ride_otp:{rideId}:drop`. Never store OTPs/tokens in AsyncStorage. |
| `react-native-mmkv` | `npx expo install react-native-mmkv` | Fast synchronous cache for non-secret prefs (locale, `lastSeq`, saved/recent places, theme). Falls back cleanly if dev build unavailable; avoid `@react-native-async-storage/async-storage` on hot paths. |
| `@react-native-community/netinfo` | `npx expo install @react-native-community/netinfo` | Online/offline detection, socket reconnect trigger, offline banner, mutation queue gating. |

### Realtime, Networking & Validation
| Library | Install | Why / Notes |
|---|---|---|
| `socket.io-client` | `npx expo install socket.io-client` | Connects to `/rides` namespace with bearer token in `auth` handshake, `ride:subscribe { rideId, lastSeq }`, heartbeat, replay. |
| `zod` | `npx expo install zod` | Validate API responses, push payloads, and deep-link params at boundaries. |
| `react-hook-form` + `@hookform/resolvers` | `npx expo install react-hook-form @hookform/resolvers` | Phone/OTP login, profile setup, saved place notes, dispute form (matches web frontend). |
| `expo-crypto` | `npx expo install expo-crypto` | `Crypto.randomUUID()` for `Idempotency-Key` headers and install-scoped `deviceId`. |

### Lists & Performance
| Library | Install | Why / Notes |
|---|---|---|
| `@shopify/flash-list` | `npx expo install @shopify/flash-list` | Recycled virtualized lists for trip history, autocomplete suggestions, chat messages, notification inbox. |

### Notifications, Deep Links & Platform Capabilities
| Library | Install | Why / Notes |
|---|---|---|
| `expo-notifications` | `npx expo install expo-notifications` | Permissions, local notifications, channels, tap listeners, badge count. |
| Custom Expo Config Plugin + Kotlin/Swift native module | Internal (`plugins/ride-alerts`) | Required for **Android** direct FCM v1 `FirebaseMessagingService`, T4 `USE_FULL_SCREEN_INTENT`, ongoing Foreground Service notification; and **iOS** ActivityKit Live Activity + Dynamic Island widget extension. |
| `expo-screen-capture` | `npx expo install expo-screen-capture` | Optional `FLAG_SECURE` / screen-capture protection while viewing pickup or drop OTP modal. |
| `expo-local-authentication` | `npx expo install expo-local-authentication` | Optional biometric app lock (P1). |

### Localisation, Accessibility & Media
| Library | Install | Why / Notes |
|---|---|---|
| `expo-localization` + `i18next` + `react-i18next` | `npx expo install expo-localization i18next react-i18next` | English + Hindi at launch; `en-IN` INR paise formatting via `Intl.NumberFormat`. |
| `expo-sharing` / RN `Share` | `npx expo install expo-sharing` | Share trip tracking link and ride receipt PDF/image. |
| `expo-clipboard` | `npx expo install expo-clipboard` | One-tap copy of booking ID or share link (never copy raw OTP automatically without user tap). |

### Observability & Testing
| Library | Install | Why / Notes |
|---|---|---|
| `@sentry/react-native` | `npx expo install @sentry/react-native` | Crash-free tracking (≥ 99.5%), ANR monitoring, source maps, strict PII/OTP/token scrubbing (`beforeSend`). |
| `jest-expo` + `@testing-library/react-native` | `npx expo install --dev jest-expo @testing-library/react-native` | Unit + component tests (seq replay, OTP lifecycle, alert queue, fare formatting). |
| Maestro (CLI, external) | — | E2E flows on Android emulator + iOS simulator. |

---

## 3. State Management Rules (Zero Global State Bloat)

| Data Type | Where It Lives | Never Put In |
|---|---|---|
| Rides, quotes, payments, receipts, passes, inbox, prefs | **TanStack Query** | Zustand, React Context |
| Active ride live snapshot + `seq` | **TanStack Query cache** updated by `RidesRealtimeClient` (server snapshot wins) | Redux / giant global store |
| Auth session (in-memory access token) | Narrow `SessionContext` + `expo-secure-store` (refresh token) | AsyncStorage, logs |
| Pickup & drop OTPs | `expo-secure-store` keyed by `ride_otp:{rideId}:{stage}` | Zustand, Query cache persisted to disk, logs, analytics |
| Ephemeral UI state (active popup banner, sheet snap, selected tab) | Local `useState` first; tiny **Zustand slice** only if shared across routes | Root Context wrapping whole app |
| High-frequency driver marker GPS / ETA ticks | `useRef` + Reanimated `SharedValue` directly inside map marker component | Parent screen `useState` or global store |

---

## 4. Known Technical Risks & Mitigations (SDK 58 / RN 0.88 New Architecture)

1. **`react-native-mmkv` on RN 0.88 TurboModule/JSI:** Expo Go is already off the table due to custom native push code. Compile MMKV inside your very first EAS `development` build in Sprint 0 to verify New Architecture compatibility early.
2. **Driver marker animation in `react-native-maps` (Google Maps):** Do not bind a Reanimated `SharedValue` directly to `<Marker coordinate>`. Use `Marker.Animated` + `AnimatedRegion` (or smooth JS-timed lerp on a ref) and always set `tracksViewChanges={false}` on static custom icons so Android does not re-snapshot bitmaps every frame (prevents 20fps jank & OOM crashes). Test on a 6 GB mid-range Android device early.
3. **`lastSeq` vs ephemeral GPS frames:** Track `lastAppliedSeq` **strictly for persisted lifecycle events** (`driver_assigned`, `arrived_pickup`, `otp_verified`, `in_progress`, `payment_pending`, `completed`). Treat `driver:location` frames as fire-and-forget ephemeral ticks — never trigger a `seq`-gap snapshot refetch on a dropped GPS frame.
4. **Android push coexistence (`FirebaseMessagingService` + `expo-notifications`):** Define a **single router**: let the custom Kotlin `FirebaseMessagingService` own **all data-only FCM v1 ride alerts** (full-screen intent, ongoing foreground notification, voice chime). Use `expo-notifications` only for permission checks, channel metadata, badge count, and local notification helpers — never register competing push-display handlers.

---

## 5. WheelHouse Commercial & Domain Rules (Mobile Alignment)

- **No client-side fare/fee math:** Render server quote line items directly — tapered distance slabs, **₹3 customer platform fee**, **₹99/month WheelHouse Pass** (₹0 fee up to 40 rides/month), and GST/taxes. Keep **Rentals & Commercial** listings separate from the fast ride-hailing flow.
- **Dynamic Company QR & verified online status:** Checkout/payment screen renders `bookingId`-bound dynamic company QR and webhook-confirmed status (`"WheelHouse: ₹X Received ✓"`), highlighting online payment perks (pass benefits, dispute protection, and `≤40 km` coverage where applicable). Never mark a payment paid optimistically.
- **Strict OTP lifecycle:** Store `ride_otp:{rideId}:pickup` and `ride_otp:{rideId}:drop` in `expo-secure-store`. Clear pickup OTP immediately on `in_progress`; clear drop OTP on `payment_pending`/`completed`/cancel/logout. Wire single-tap reissue to `POST /portal/rides/:id/otp/reissue`.

---

## 6. One-Shot Install List (All Packages for First Production Build)

Installing these **once** before creating your first EAS `development` build avoids repeated native rebuilds while developing screens.

### A. Core Native & Runtime (triggers native build)
```bash
npx expo install \
  @react-native-firebase/app \
  @react-native-firebase/messaging \
  react-native-razorpay \
  react-native-reanimated \
  react-native-gesture-handler \
  react-native-maps \
  react-native-svg \
  react-native-mmkv \
  react-native-keyboard-controller \
  lottie-react-native \
  @shopify/flash-list \
  @react-native-community/netinfo \
  expo-notifications \
  expo-updates \
  expo-secure-store \
  expo-image \
  expo-haptics \
  expo-font \
  expo-splash-screen \
  expo-crypto \
  expo-localization \
  expo-screen-capture \
  expo-local-authentication \
  expo-sharing \
  expo-clipboard \
  @sentry/react-native
```

> **Captain App (`car-rental-captain`) additions:** also include `expo-camera` and `expo-image-picker` for KYC documents, liveness selfie, and delivery handover proof photos.
> **Backend (`car-rental-backend`) status:** WebSocket packages (`@nestjs/websockets`, `@nestjs/platform-socket.io`, `@socket.io/redis-adapter`, `socket.io`, `ioredis`, `bullmq`) are **already installed**. Add `firebase-admin` (`npm install firebase-admin`) for FCM v1 sending.

### B. Pure JS / TS Libraries (no native rebuild needed — OTA safe)
```bash
npx expo install \
  @tanstack/react-query \
  zustand \
  @gorhom/bottom-sheet \
  lucide-react-native \
  socket.io-client \
  zod \
  react-hook-form \
  @hookform/resolvers \
  i18next \
  react-i18next
```

### C. Dev / Test Dependencies
```bash
npx expo install --dev jest-expo @testing-library/react-native
```

### D. Verify & Build Once
```bash
npx expo install --fix
npx expo-doctor
npx tsc --noEmit
npx expo lint
# Build reusable dev client containing ALL native modules above:
npx eas-cli@latest build --profile development --platform android
npx eas-cli@latest build --profile development --platform ios
```

> Future JS-only UI, copy, animation, and bug fixes ship via `eas update` without rebuilding the native binary, as long as no new native module is added.

---

## 7. Architecture for 8,000+ Captains & 30,000+ Rides/Day

At **8k+ concurrent captains** and **30k+ rides/day** (peak ~20–40 bookings/min, thousands of location ticks/sec server-side):

### Mobile Client Responsibilities
1. **Subscribe to exactly 1 room:** `ride:{activeRideId}` on Socket.IO `/rides`. Disconnect socket when no active ride and app is backgrounded (push handles wake-up).
2. **Never poll driver fleet nearby:** Before assignment, do **not** render or request live captain positions on the Home map (prevents hot-path read storms and supply leakage).
3. **Throttle & isolate map updates:** Batch incoming coordinate frames to ≤ 4 updates/sec; animate via Reanimated `SharedValue` inside a memoized `<DriverMarker />` so the bottom sheet and timeline never re-render on GPS ticks.
4. **Coalesced fallback polling:** Only poll `GET /portal/rides/:id` when socket is disconnected AND app is foregrounded (3–4 s interval with jitter ±15%, exponential backoff up to 15 s on error, honor `Retry-After`).
5. **Single-flight auth refresh & Idempotency-Key:** On 401 burst, queue requests behind **one** refresh promise. Every POST mutation (book, cancel, payment, SOS, rate, dispute, OTP reissue) sends a UUID v4 `Idempotency-Key` reused across retries of the same intent.
6. **Sequence dedupe & snapshot-wins:** Ignore `seq ≤ lastAppliedSeq`. On gap (`seq > lastAppliedSeq + 1`) or cold resume, refetch snapshot once and drop stale events.
7. **Location upload discipline:** Customer L1 pings every 5 s or ≥ 10 m moved (30 s stationary heartbeat); drop client-side if accuracy > 100 m, stale > 30 s, or mock flagged. Stop immediately on terminal status.
8. **Notification dedupe & TTL:** Drop duplicate `notificationId`, stale `eventSeq`, or expired `expiresAt`. Never spam backend retries on 4xx.
9. **List virtualization:** Always use `FlashList` for trip history, autocomplete, chat, and inbox — never `.map()` inside `ScrollView` for unbounded server lists.
10. **Strict bundle & startup hygiene:** Lazy routes, `expo-image` caching, no heavy animation libraries on cold-start path, target **< 2.5 s cold start** on mid-range Android (6 GB RAM).

### Backend Alignment Checklist (For Scale)
- Ephemeral driver GPS fan-out via **Redis Pub/Sub** (do not write every 3 s GPS tick to MongoDB `rides.events`).
- `rides.events` + Redis Streams consumer group `rides-push-notify` for async push delivery with retry + DLQ + invalid-token pruning.
- Rate limits on `/public/rides/quote`, `/public/rides/serviceability`, `/portal/rides/:id/otp/reissue`, `/portal/rides/:id/sos`, `/portal/rides/:id/chat`.
- Cursor pagination on `GET /portal/rides` and `GET /notifications`.
- Fast active-ride endpoint (`GET /portal/rides?status=active` indexed on `{ companyId, customerId, status }`).

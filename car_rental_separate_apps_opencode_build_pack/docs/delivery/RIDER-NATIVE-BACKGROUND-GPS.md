# Rider Native App & Background GPS (Chunk 8.5)

Date: 20 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` Section 8.4, Section 16 Track 8 row 8.5, D12 (PWA-first)

Status: **BLOCKED - client foundations + native wrapper scaffold landed locally; external store/native/device closure pending.** A React Native/Expo WebView wrapper scaffold now exists in `car-rental-mobile`, but no native project build, signing key, store listing, review, real-device background tracking evidence or store approval exists yet. Track 8 is not complete.

## 1. What landed (client code foundation)

Track 8.5 adds the platform-neutral rider GPS layer on the existing PWA frontend; the backend location ingestion/validation/heartbeat/adaptive throttle from `docs/delivery/RIDER-LOCATION.md` is unchanged (no route, DTO, schema, migration or env changes).

| File | Responsibility |
|---|---|
| `car-rental-frontend/src/features/rider/lib/rider-gps-policy.ts` | Pure GPS policy: capability/disclosure per runtime (`pwa` vs native `android`/`ios`), permission normalization (`granted/denied/restricted/prompt/unsupported`), adaptive schedule mirrored from backend (`active` 2-4s / 10 m, `idle` 15-30s / 50 m using server `nextPingAfterSec` hints), fix validation (lat/lng/accuracy/heading/speed/battery bounds), movement-vs-heartbeat send decision, ping payload builder (monotonic `seq`, real fix timestamp, optional heading/speed/battery/jobId/deviceId/appVersion/mock flag), retry backoff helper, status view builder. |
| `car-rental-frontend/src/features/rider/lib/native-background-gps.ts` | Injectable native container bridge contract (`window.WheelHouseNative` / `globalThis.WheelHouseNative`), bridge detection (requires `platform` + all mandatory methods; invalid objects are ignored so the app stays an honest PWA), native foreground/background permission read/request, browser permission read (`navigator.permissions` with geolocation detection fallback), and `RiderGpsTracker` (real `navigator.geolocation.watchPosition` in PWA mode; bridge `startBackgroundLocation` / `addLocationListener` / `stopBackgroundLocation` in native mode). |
| `car-rental-frontend/src/features/rider/components/RiderGpsStatusPanel.tsx` | Shift-page panel showing runtime badge, honest disclosure, permission states + "Check GPS permission", and explicit "Start live GPS" / "Stop live GPS" controls (signed-in rider only; start disabled while shift offline; nothing auto-starts). Displays tracker status, sent ping count, last ping time and server `nextPingAfterSec` hint; pauses browser watch on `visibilitychange`; stops tracker on unmount. |
| `car-rental-frontend/src/features/rider/pages/RiderShiftPage.tsx` | Mounts `RiderGpsStatusPanel` with rider token and shift status (`ONLINE`/`BUSY`/`IDLE` = online, `BUSY` = active job). |
| `car-rental-frontend/src/features/rider/lib/rider-gps.test.ts` | 11 unit/SSR tests using injected bridge / `watchPosition` / permission readers only; no real device/network/store calls. |
| `car-rental-frontend/e2e/ui-delivery-rider-app.spec.ts` | Shift tour asserts the GPS panel is visible, labels PWA foreground-only runtime/disclosure/limitation, and enables Start live GPS once the rider goes online. |

### Behavior contract

- **PWA mode (current shipped app, D12):** browser geolocation is foreground-only. `foregroundOnly: true`, `backgroundTrackingSupported: false`, disclosure states that browsers throttle/suspend location when the tab is hidden or the screen is locked. When `visibilityState === 'hidden'`, the tracker clears `watchPosition`, sets status `paused` with reason `PWA_FOREGROUND_ONLY`, and refuses fixes until visible again (then restarts the watch if still started). No service-worker or hidden-tab background GPS is claimed.
- **Native container mode (future wrapper):** if a Capacitor/React-Native/WebView wrapper injects a valid `WheelHouseNative` bridge with `platform: 'android' | 'ios'`, the tracker requests foreground + background location permission, refuses to start without both (`BACKGROUND_LOCATION_PERMISSION_DENIED`), starts the OS background location service with the adaptive interval/distance filter, and sends only fixes delivered by the bridge listener. `stop()` unsubscribes and stops the service; shift offline pauses/stops the service and coming back online restarts it.
- **No fabricated fixes:** every ping comes from a real `watchPosition` callback or native bridge listener; invalid fixes return `INVALID_FIX`; geolocation/permission/bridge failures surface as denied/paused/error states with no ping sent.
- **Server-aligned throttle:** first fix sends immediately; later fixes send only when moved ≥ `distanceFilterM` after the minimum 1.5 s send gap, or when the schedule heartbeat interval elapses; server `nextPingAfterSec` acks update the schedule within active 2-4 s / idle 15-30 s clamps.
- **Device signals:** battery level and mock-location flag are read from the native bridge when available; PWA mode uses whatever the real geolocation position supplies (browser speed converted m/s → km/h) and never invents a battery or mock flag.
- **Accessibility/UI:** native buttons with `data-testid`s (`rider-gps-status-panel`, `rider-gps-disclosure`, `rider-gps-pwa-limitation`, `rider-gps-permission-check`, `rider-gps-permission-label`, `rider-gps-start`, `rider-gps-stop`, `rider-gps-tracker-status`, `rider-gps-offline-hint`, `rider-gps-notice`, `rider-gps-error` with `role="alert"`); no native `<select>`/date inputs; follows the rider PWA visual language.
- **Privacy:** the panel never displays coordinates, raw device identifiers or tokens; only status/count/time/permission labels. Pings reuse the existing rider `/rider/location` API route from `docs/delivery/RIDER-LOCATION.md`.

## 2. Native wrapper requirements still to build (not in repo)

When a native wrapper is chosen, it must provide this bridge contract (Track 8.5 owner work):

```ts
interface WheelHouseNativeBridge {
  readonly platform: 'android' | 'ios';
  readonly appVersion: string;
  getLocationPermission(): Promise<'granted' | 'denied' | 'restricted' | 'prompt' | 'when_in_use' | ...>;
  requestLocationPermission(): Promise<...>;
  getBackgroundLocationPermission?(): Promise<...>;
  requestBackgroundLocationPermission?(): Promise<...>;
  startBackgroundLocation(options: { intervalMs: number; distanceFilterM: number }): Promise<{ started: boolean; reason?: string }>;
  stopBackgroundLocation(): Promise<void>;
  addLocationListener(listener: (fix: Record<string, any>) => void): () => void;
  getBatteryLevel?(): Promise<number | undefined>;
  isMockLocationEnabled?(): Promise<boolean>;
  openAppSettings?(): Promise<void>;
}
```

- **Android:** runtime `ACCESS_FINE_LOCATION`/`ACCESS_COARSE_LOCATION`, `ACCESS_BACKGROUND_LOCATION` ("Allow all the time"), `POST_NOTIFICATIONS`; foreground service with persistent notification (`foregroundServiceType="location"`) started only while online with permission granted; Doze/battery-optimization guidance; Play Console background-location declaration + demo video review. Mock-location and battery signals come from the OS.
- **iOS:** `NSLocationWhenInUseUsageDescription`, `NSLocationAlwaysAndWhenInUseUsageDescription`; `UIBackgroundModes: location`; background location only while online; App Store review justification for continuous location during active delivery shifts; battery/mock signals as available from the OS.
- **Build/release:** native project scaffold (e.g. Capacitor), app IDs/bundle IDs, signing keys/certificates/profiles in the secret store, store listings, privacy/data-safety forms, versioning/CI build pipeline, internal/closed testing tracks, store review submission and approval evidence.
- **Bridge security:** bridge must only be injected by the app's own WebView/container (no arbitrary remote pages), validate origins/URLs, and never expose raw tokens to native logs.

## 3. Env / contract / migration impact

- **No new backend env vars, routes, DTOs or collections** (OpenAPI stays **123 routes / 107 paths / 150 schemas**; manifest stays **39 collections / 114 indexes / 153 ops**; rollback OK).
- No service worker or manifest changes in this chunk; `public/manifest-rider.webmanifest` remains the PWA manifest. Native wrapper config (permissions, foreground service, background modes, signing) lives with the future native project, not in backend env.
- Client-only files under `car-rental-frontend/src/features/rider/**`; existing `/rider/location` contract and backend adaptive throttle rules are reused unchanged.
- Evidence reference convention (future): native track approval + store review evidence must be recorded through owner sign-off docs; no readiness script or fabricated approval ref was added in 8.5.

## 4. Verification (Chunk 8.5 code foundation)

- Frontend `npx tsc --noEmit`: exit 0.
- Frontend `npx vitest run src/features/rider`: **4 files / 26 tests passed** (new `rider-gps.test.ts` **11 tests**: capability/labels, adaptive schedule/clamps/hidden-PWA pause, fix validation + send decision, bridge detection, native permission read/request matrix, PWA tracker watch/visibility/throttle/stop, denied start, native bridge tracking with battery+mock+offline pause/resume, missing background permission + failed start, browser permission reader, honest SSR panel states).
- Full frontend `npm test -- --run`: **50 files / 237 tests passed** (baseline was 49/226; +1 file / +11 tests).
- Delivery Playwright desktop-chrome `npm run test:e2e:delivery`: **24/24 tests passed across 11 specs** in 3.1m (includes updated `ui-delivery-rider-app.spec.ts` shift tour assertions: panel visible, PWA foreground-only runtime/disclosure/limitation, Start live GPS enabled once online).
- Static quality gate `node scripts/quality-gate.mjs static --no-report`: **3/3 gates green**, **12/12 static checks**; backend ESLint 0 errors / 9674 warnings, frontend ESLint 0 errors / 2506 warnings.
- Backend unaffected: no backend source/test/package changes in 8.5; prior verified baseline delivery Jest **58 suites / 592 tests**, build/tsc/eslint pass, OpenAPI **123/107/150**, manifest **39/114/153**, readiness scripts non-prod okay / production exit 1.

All tests use injected geolocation/bridge/permission stubs and SSR markup only; no physical-device background tracking, store build, signing or store approval has been performed or is claimed.

## 5. Still blocked (external, cannot be faked)

- Google Play Console and Apple Developer/App Store Connect accounts, tax/banking agreements, app IDs/bundle IDs; native project scaffold, build/signing credentials/certificates and CI release pipeline.
- Background location permission justification/review: Play Console declaration + review, App Store review notes; `ACCESS_BACKGROUND_LOCATION` / Always permission UX approval.
- Store review submission and approval evidence; internal/closed testing tracks with real rider devices.
- Real-device background tracking test evidence: Android foreground-service and iOS background-location fixes over a live shift, battery/Doze/OS-kill behavior, battery/mock-location signal accuracy, push-triggered reopen, reconnect/sequence behavior with the real backend, and on-call/privacy/DPDP approval (Track 8.6/8.7).

## 6. Honest limitations

- Current shipped rider app is still the PWA; it cannot offer reliable background GPS while hidden/locked. Riders must keep the job screen open while en route.
- This chunk provides the tested bridge contract and tracker so the native wrapper can plug in without rewriting app logic; it does not create or ship a native binary or store listing.
- No readiness/sign-off command is added for native store evidence; store/legal approval remains manual owner sign-off under Track 8.5/8.6/8.7.

## 7. Native wrapper scaffold landed locally (20 Dec 2026) — not device/store tested

The existing `car_rental_separate_apps_opencode_build_pack/car-rental-mobile` Expo app now includes a rider native
container route `/rider-native` hosting the rider PWA in a locked-down WebView with the `WheelHouseNative` bridge:

| File | Purpose |
|---|---|
| `car-rental-mobile/src/rider/locationTask.ts` | `expo-location` + `expo-task-manager` background location task (`wheelhouse-rider-background-location`): Android foreground-service notification (`foregroundServiceType: location` via plugin), iOS background location indicator/activity type, fixes include lat/lng/accuracy/heading/speed/timestamp/`mockLocationFlagged` from OS; permission read/request helpers; real stop/start/listener helpers. Optional battery is omitted (no fabrication). |
| `car-rental-mobile/src/rider/bridgePolicy.ts` | Pure security helpers: `parseRiderWebUrl` (HTTPS; HTTP only for localhost/127.0.0.1/10.0.2.2 dev hosts, no credentials), same-origin navigation allowlist, bridge message validation, background option clamping, generated `WheelHouseNative` injection script and safe native->web event injection. |
| `car-rental-mobile/src/screens/RiderNativeScreen.tsx` | Loads configured `EXPO_PUBLIC_RIDER_WEB_URL` (rider PWA `/rider`); blocks navigation outside the configured origin; handles `bridge-call` methods (`getLocationPermission`, `requestLocationPermission`, `getBackgroundLocationPermission`, `requestBackgroundLocationPermission`, `startBackgroundLocation`, `stopBackgroundLocation`, `subscribeLocation`) and `bridge-unsubscribe`; sends validated results/location fixes to the web page; cleans up listeners/task on unmount; shows honest "not configured" screen when URL is missing. |
| `car-rental-mobile/src/app/rider-native.tsx`, `src/app/_layout.tsx`, `src/screens/LoginScreen.tsx`, `ProfileScreen.tsx` | Route + task module import at app root + "Open rider app" links from login/profile. |
| `car-rental-mobile/app.json` | `expo-location` config plugin with iOS permission descriptions + `isIosBackgroundLocationEnabled`, Android `ACCESS_BACKGROUND_LOCATION` + foreground-service location enabled. |
| `car-rental-mobile/src/rider/bridgePolicy.test.mjs`, `.env.example`, `README.md`, `package.json` | 5 Node unit tests (no device/store) covering URL/origin allowlist, message validation, clamping, and simulated WebView bridge call/listener round-trip; env/readme docs; `npm test` script. |

Verification (local only): `npx tsc --noEmit` exit 0; `node --test src/rider/bridgePolicy.test.mjs` **5/5 passed**;
mobile dependencies installed via `npx expo install expo-location expo-task-manager react-native-webview` (SDK 58 versions).

Still not done / not claimed: Android or iOS native build/emulator/device run, `expo prebuild` native projects, EAS
build/signing, store metadata/review/approval, Play background-location declaration, App Store review justification, and
any real-device background tracking evidence while locked/killed. `EXPO_PUBLIC_RIDER_WEB_URL` is not set to a live
production URL in the repo.

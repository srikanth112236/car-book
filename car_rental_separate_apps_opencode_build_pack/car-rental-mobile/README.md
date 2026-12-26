# WheelHouse Mobile (Expo / React Native)

Native companion to the car-booking platform. Consumes the same backend API as the web apps.

## What is implemented

- **Expo Router** navigation (`src/app/`): index redirect, login, tabs (Trips, Profile)
- **Engagement (Phase 5):** 1-tap Rebook / Return trip / In-15-mins schedule (`/book`), unified Inbox (`/inbox`), interactive push actions ? `/engagement/feedback`, and notification topic preferences (commute reminders, offers & savings, milestone alerts). See `../docs/rides/CUSTOMER-APP-ENGAGEMENT.md`.
- **Sign in** against `/auth/login` (email/mobile + password; company ID field appears for multi-workspace accounts)
- **Trips** list from `/bookings` with virtualized `FlatList`, memoized rows, pull-to-refresh and retry on error
- **Profile**: session details, configured API endpoint, sign out
- **Rider native wrapper (`/rider-native`)**: hosts the existing rider PWA (`/rider` route) in a locked-down
  `react-native-webview` WebView and injects the `WheelHouseNative` bridge backed by `expo-location` +
  `expo-task-manager` background location task. Navigation is restricted to the configured rider origin; bridge
  messages are validated and optional battery/mock methods are omitted rather than fabricated. Reachable from Login
  and Profile ("Open rider app").
- Access token is kept in memory only (same posture as the web app; no token ever persisted)

## Rider native wrapper / background GPS

Set `EXPO_PUBLIC_RIDER_WEB_URL` (see `.env.example`) to the rider PWA URL:

```bash
# Android emulator -> local Vite rider app (http is only accepted for local dev hosts)
EXPO_PUBLIC_RIDER_WEB_URL=http://10.0.2.2:5185/rider
# Release: HTTPS only
EXPO_PUBLIC_RIDER_WEB_URL=https://rider.example.com/rider
```

`app.json` configures `expo-location` plugin permissions: iOS when-in-use + always descriptions and
`UIBackgroundModes: location`; Android `ACCESS_BACKGROUND_LOCATION` + foreground service location permissions/notification.
`src/rider/locationTask.ts` defines the background location task and exposes permission/start/stop/listener helpers;
`src/rider/bridgePolicy.ts` has the copyable `WheelHouseNative` bridge script and origin/message validation;
`src/screens/RiderNativeScreen.tsx` wires the WebView to the task and rejects other origins.

Honest limits: no Android/iOS native build, signing, store listing, review, background-location permission approval or
real-device background tracking test exists in this repo. Local tests cover bridge policy/script and typecheck only.

```bash
npm test                    # node --test on bridgePolicy.test.mjs (5 tests, no device/store)
npm run typecheck           # tsc --noEmit
```

## Run it

```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-mobile
npm install
npx expo start          # scan the QR with Expo Go
npm run android         # or an Android emulator/device
npm run ios             # macOS only (or Expo Go)
```

Point the app at your API before launching:

```bash
# .env or shell (Expo inlines EXPO_PUBLIC_* at bundle time)
EXPO_PUBLIC_API_URL=http://192.168.1.5:4100/api/v1   # physical device -> LAN IP
EXPO_PUBLIC_API_URL=http://10.0.2.2:4100/api/v1      # Android emulator -> host
EXPO_PUBLIC_API_URL=http://localhost:4100/api/v1     # iOS simulator / web
```

## Verified gates (run in this repo)

```bash
npx tsc --noEmit            # typecheck
npx expo lint              # eslint-config-expo (flat config)
npx expo export --platform android   # production Hermes bundle (~2.5 MB)
npx expo-doctor            # 20/20 checks
```

Store releases use EAS: `npx eas-cli build` / `npx eas-cli submit` (requires an Expo account and app-store credentials).

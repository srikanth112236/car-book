# WheelHouse Captain App — Agent Engineering Rules

This is the **separate Captain / Driver** Expo SDK 58 / React Native 0.88.2 app (`car-rental-captain`).
Always run `npx expo install <pkg>` (never pin native versions manually), `npx tsc --noEmit`, `npx expo lint`, and `npx expo-doctor` before claiming done.

## Hard API Boundary (Captain Only)
- **ALLOWED:** `/api/v1/auth/*`, `/api/v1/rider/me`, `/api/v1/rider/availability/*`, `/api/v1/rider/kyc/*`, `/api/v1/rider/documents/*`, `/api/v1/rider/vehicles/*`, `/api/v1/rider/rides/*`, `/api/v1/rider/jobs/*`, `/api/v1/rider/earnings/*`, `/api/v1/rider/plans/*`, `/api/v1/push/devices`, `/api/v1/notifications/*`.
- **FORBIDDEN:** `/api/v1/portal/rides/*` (customer-only namespace — enforced by ESLint + typed API client).
- Every mutating POST/PATCH/DELETE MUST send a UUID v4 `Idempotency-Key`.

## Design, Accessibility, Animation & Scale Standards
- Pull tokens from `../wheelhouse-shared/theme/tokens.ts` (brand: **WheelHouse**, Emerald Mobility `#005D42`).
- Minimum touch target **48×48 pt**, WCAG AA contrast, Dynamic Type up to 200%, TalkBack labels on all controls.
- Animate `transform`/`opacity` only via Reanimated; use `Marker.Animated` (`AnimatedRegion`) + `tracksViewChanges={false}` on `react-native-maps`.
- **State discipline:** TanStack Query owns all server state. Tiny Zustand slices for ephemeral UI only. `expo-secure-store` for tokens only.
- **Realtime:** `lastAppliedSeq` strictly for persisted lifecycle events; `driver:location` frames are ephemeral fire-and-forget.
- **Scale (8,000+ captains / 30,000+ rides/day):** `FlashList` for lists, throttled GPS upload (3–5 s moving, mock flagged), single-flight 401 refresh.
- **Single Android push router (current implementation):** `expo-notifications` is the single presenter for foreground/display/channels/permissions, while `@react-native-firebase/messaging` supplies the FCM token (`src/lib/push.ts`) and token refresh. `src/lib/pushPolicy.ts` validates push payloads against an event allow-list and maps taps to routes. A dedicated native Kotlin `FirebaseMessagingService` for data-only full-screen ride/delivery offer alerts is **not yet implemented** (tracked for Phase 5). Do not add a competing notification presenter without removing this one.

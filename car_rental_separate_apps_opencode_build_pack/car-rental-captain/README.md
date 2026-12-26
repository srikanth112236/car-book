# WheelHouse Captain (Expo / React Native)

Captain / driver mobile app for rides + parcel delivery. Separate app from the
customer app (`car-rental-mobile`) and the captain web PWA (`car-rental-frontend`).

- Expo SDK 58, React Native 0.88, React 19, TypeScript strict, Expo Router (`src/app/`)
- API boundary: `/api/v1/rider/*`, `/api/v1/auth/*`, `/api/v1/push/devices`, `/api/v1/notifications/*`, `/api/v1/engagement/feedback`
- Design tokens: `../wheelhouse-shared/theme/tokens.ts` (Emerald Mobility, `#005D42`)
- **Engagement (Phase 6):** unified inbox merged with legacy rider alerts (`/inbox`), interactive push actions (`Go Online` / `View Progress`) posting `/engagement/feedback`, canonical `/notifications/preferences` with commute/offers/milestone topic switches, and `inbox.updated` realtime invalidation. See `../docs/rides/CAPTAIN-APP-ENGAGEMENT.md`.

## Setup

```bash
npm install
cp .env.example .env   # set EXPO_PUBLIC_API_URL / EXPO_PUBLIC_COMPANY_ID
npx expo start
```

`google-services.json` is required for Android FCM builds and is git-ignored.

## Quality gates

```bash
npx tsc --noEmit
npx expo lint
npx expo-doctor
npm test
```

## Notes

- Push notifications: FCM token registration (`src/lib/push.ts`) posts to
  `POST /api/v1/push/devices`; taps route through `src/lib/pushPolicy.ts`.
  `expo-notifications` is the single foreground presenter. A dedicated native
  Android full-screen service is not implemented yet.
- Background location: `src/lib/locationTask.ts` starts an Expo Location task
  while the captain is online and stops it on offline/logout.
- Crash reporting: optional Sentry via `EXPO_PUBLIC_SENTRY_DSN` (`src/lib/sentry.ts`).

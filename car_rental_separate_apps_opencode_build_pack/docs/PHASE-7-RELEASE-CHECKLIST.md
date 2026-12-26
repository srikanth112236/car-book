# WheelHouse Dual-App — Phase 7 Release & Scale Readiness Checklist

Generated after completing Phases 0A–7 across `car-rental-backend`, `car-rental-mobile`, and `car-rental-captain`.

## 1. iOS Parity (APNs Time-Sensitive & ActivityKit Live Activities)
- [x] `com.apple.developer.usernotifications.time-sensitive` entitlement added to both `car-rental-mobile/app.json` and `car-rental-captain/app.json`.
- [x] `NSSupportsLiveActivities: true` and `NSSupportsLiveActivitiesFrequentUpdates: true` added to `ios.infoPlist` in both apps.
- [x] `UIBackgroundModes: ["remote-notification", "location"]` configured for both apps.
- [ ] **External Xcode/macOS step**: Add SwiftUI `WidgetExtension` target for Dynamic Island / Lock Screen Live Activity UI (`ActivityAttributes` for Customer ETA/driver and Captain active trip) and sign with Apple Developer provisioning profile.
- [ ] **External credential**: Upload APNs `.p8` key + `GoogleService-Info.plist` for both bundle IDs (`com.wheelhouse.customer`, `com.wheelhouse.captain`) before TestFlight build.

## 2. Scale Check (8,000+ captains / 30,000+ rides/day)
- [x] **Socket room discipline**: `/rides` realtime client scopes subscriptions per `rideId`, ignores `lastSeq` on ephemeral `driver:location` GPS ticks, and falls back to jittered polling on disconnect.
- [x] **Push matrix & DLQ safety**: `src/rides/notifications/ride-notification-matrix.ts` enforces no OTP/phone/fare PII in lock-screen payloads, stale-event skipping via `STATUS_RANK`, deterministic `notificationId` dedupe, and unified delivery/parcel alerts.
- [x] **List virtualization**: `@shopify/flash-list` used for Captain Earnings append-only paise ledger and Completed & RTO parcel job history.
- [x] **Namespace isolation**: Customer app blocks `/rider/rides/*` at runtime; Captain app uses `/rider/*` only and never `/portal/rides/*`.
- [x] **Zero client financial math**: All fares, fees, GST receipts, slabs (15%/12%/10%), 40% online share, and dues caps come exclusively from server responses.
- [ ] **Staging load test required**: Execute k6/Socket.IO load test simulating 8,000 concurrent captains, 30,000 rides/day, Redis Pub/Sub GPS fan-out, and `rides-push-notify` Redis Stream consumer lag on staging infrastructure.
- [ ] **Device profiler required**: Verify cold start <2.5s, foreground battery ≤6%/h, crash-free ≥99.5%, ANR <0.3% on a 6 GB mid-range Android device.

## 3. Accessibility Pass
- [x] Minimum 48pt touch targets on all new Phase 4–7 buttons, OTP inputs, mode cards, and quick-action rows.
- [x] High-contrast WheelHouse Emerald Mobility tokens (`#005D42` primary on `#F6FBF5` surface, amber `#78350F`/`#B45309` for visually separated Parcel mode).
- [x] Explicit `accessibilityRole`, `accessibilityLabel`, and `accessibilityLiveRegion="polite"` on payment verified states and alerts.
- [x] `AccessibilityInfo.announceForAccessibility` for ride status transitions and captain verified QR payment chime.
- [ ] **Manual device audit**: Run TalkBack (Android), VoiceOver (iOS), 200% font-scaling layout check, and Reduced Motion check on physical builds before 100% rollout.

## 4. Store Compliance, Privacy & Staged Rollout
- [x] `eas.json` profiles ready for `development` (APK), `preview` (APK), and `production` (AAB) in both apps with EAS Update channels.
- [x] `runtimeVersion` policy set to `appVersion` in both `app.json` files.
- [x] **Kill switch**: `RIDES_PUSH_ENABLED` server flag disables push dispatch cleanly without app update.
- [x] **Staged rollout plan**: Internal testing → 5% → 20% → 100% with Sentry crash-free/ANR monitoring.
- [ ] **Play Store disclosures (manual upload)**:
  - `USE_FULL_SCREEN_INTENT` declaration + short video showing incoming ride offer / driver arrival over lock screen.
  - Foreground service (`location` / `dataSync`) & background location demo video for Captain active shift.
  - Play Data Safety form covering location, phone OTP, payment metadata, and camera (KYC/proof photos).
- [ ] **DPDP 2023 account deletion**: Verify end-to-end deletion request + PII purge + push-token revocation in staging before public launch.

## 5. External Credentials / Blocking Items Remaining (Honest List)
1. Firebase `google-services.json` (Android) and `GoogleService-Info.plist` (iOS) for both apps.
2. Apple Developer Account, APNs `.p8` key, and macOS/EAS credentials for TestFlight + ActivityKit Widget Extension.
3. Google Play Console service account for `eas submit --profile production`.
4. Live Razorpay Route linked-account KYC + dynamic UPI QR webhook secret in production env.
5. Signed object storage bucket credentials for Captain KYC & parcel proof photo uploads.
6. Redis + MongoDB production cluster sizing and k6 load test sign-off.

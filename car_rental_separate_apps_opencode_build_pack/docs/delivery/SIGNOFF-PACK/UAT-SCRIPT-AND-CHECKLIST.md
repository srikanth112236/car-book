# Pilot UAT Script & Checklist (Track 8.7)

Date: 20 Dec 2026
Status: **DRAFT / UNEXECUTED BY HUMANS — script and checklist only. All human UAT statuses are PENDING.**
`DELIVERY_UAT_SIGN_OFF_REF` / `PILOT_SIGNOFF_REF` must stay empty until named business owners execute the scenarios
against the target environment, attach evidence and sign. Automated local Playwright coverage is referenced below to
help testers, but automated pass is **not** a substitute for human UAT sign-off.

## 1. Preconditions

- Target environment URL(s), backend/frontend build version/commit: ____________________
- Test accounts/seed tenant/city/zone/rider IDs (no real customer PII): ____________________
- Payment/KYC/maps/push/OTP mode under test (dev sandbox vs live): ____________________ (expected: dev/sandbox only
  unless live credentials and approvals exist)
- Devices/browsers: Chrome desktop + Android Chrome PWA + iOS Safari/installed PWA; real devices listed: ____________________
- Evidence folder (screenshots/video/logs, no secrets/OTP/document numbers/PII): ____________________

## 2. Scenario checklist (mark PASS/FAIL/BLOCKED; attach evidence ref)

| ID | Area | Steps (tester) | Expected result | Automated reference | Status | Evidence / defect id |
|---|---|---|---|---|---|---|
| UAT-01 | Customer booking | Open `/delivery`, pin pickup/drop in serviceable city, add parcel details, accept prohibited-items attestation, view quote (distance/ETA/insurance disclosure), book with available payment option | Quote is clear and labelled approximate/live correctly; insurance says not active unless policy bound; booking created with tracking link; no fake payment success | Realtime E2E `delivery-realtime-booking.spec.ts`, `delivery-realtime-multicity.spec.ts`; `delivery-realtime-flow.spec.ts` | PENDING | |
| UAT-02 | Tracking | Open public tracking link; observe timeline/status/map; check Google Maps embed/link on route with verified geo; check fallback/reconnect banner when network toggled | Live updates or polling fallback; stale/approximate labels honest; map link opens Google Maps; no fabricated route/rider position | `delivery-realtime-flow.spec.ts`, `ui-delivery-tracking-fallback.spec.ts`, `ui-delivery-tracking-stepper.spec.ts` | PENDING | |
| UAT-03 | Rider onboarding & manual-entry KYC (non-prod) | Sign in as onboarding rider (pending KYC); open Documents; try invalid Aadhaar/PAN/DL/RC numbers; submit valid numbers; observe provider label; check admin rider detail | Invalid formats refused client+server; valid manual-entry docs accepted; UI/admin shows `manual-entry-kyc` (non-production only); rider auto-activates only in dev/manual-entry mode; production would fail closed | `delivery-realtime-kyc-manual.spec.ts` (real browser); backend `rider-profile.spec.ts`, `manual-entry-kyc.spec.ts` | PENDING | |
| UAT-04 | Rider shift & GPS | Go online/offline; check GPS panel disclosure; check permission states; start/stop live GPS in PWA; on native wrapper device check background permission/location while screen locked if native build available | PWA explicitly says foreground only and pauses when hidden; native bridge requests foreground+background and sends real fixes only; nothing fabricates location; offline blocks start | `ui-delivery-rider-app.spec.ts`, `ui-delivery-rider-app` shift tour, `rider-gps.test.ts`; native wrapper unit tests | PENDING | |
| UAT-05 | Offer & accept | Admin dispatches/redispatch job; rider receives offer in app/realtime/inbox; accept offer; competing rider gets already-taken response | Single winner; no double assignment; loser sees clean message; offer TTL/expiry respected; inbox row visible | `delivery-realtime-flow.spec.ts`, `delivery-realtime-rider-admin.spec.ts`, `delivery-realtime-actions-negative.spec.ts` | PENDING | |
| UAT-06 | Pickup handover (dev OTP) | Rider arrives pickup, records proof photo/signature as required, customer reads OTP disclosed by dev mode (test env only) or configured channel; verify wrong OTP lockout; complete pickup | Wrong OTP rejected/attempt-limited; correct OTP single-use; proof stored privately; dev OTP code visible only in non-production; no OTP in logs | `delivery-realtime-flow.spec.ts`; `handover-otp.spec.ts`; dev mode doc in `PUSH-MESSAGING-DLT.md`/`HANDOVER-OTP-SERVICE.md` | PENDING | |
| UAT-07 | Drop handover & delivery proof | Arrive drop, complete proof + OTP/signature, mark delivered; check customer receipt/proof/timeline; admin ops board updates | Delivered only after valid proof; receipt shows verified proofs; timeline/status realtime or polling; no proof skipped | `delivery-realtime-flow.spec.ts` | PENDING | |
| UAT-08 | Rider earnings/ledger/payout destination | View earnings/ledger; update payout destination (bank/UPI); confirm masked display; admin finance views payout batch | Sensitive destination never returned raw in admin/rider/logs; ledger append-only; payout batch respects provider mode/fail-closed | Rider/admin E2E `delivery-realtime-rider-admin.spec.ts`; backend finance specs | PENDING | |
| UAT-09 | Notifications & browser push | Rider enrolls browser for push; grant Notification permission; inspect disclosure/status; admin dispatches offer; verify notification/inbox; click notification opens inbox/job | Device stored with active push subscription; SW receives/shows notifications; expired notifications dropped; inbox durable; failure fallback still inbox/realtime; no fake real-provider delivery claim | `delivery-realtime-push.spec.ts` (real SW + device POST + backend inbox; PushManager mocked in automation); `rider-push.test.ts` | PENDING | |
| UAT-10 | OTP dev mode & fail-closed | Confirm non-prod env uses dev OTP code; test wrong/expired/used code; confirm production config rejects dev providers | Dev OTP works only outside production; expired/reused/wrong codes rejected; production readiness script exits non-zero until live provider configured | `handover-otp.spec.ts`, `delivery-rider-auth.spec.ts`; `verify:delivery-messaging` | PENDING | |
| UAT-11 | Maps/address fallback | Search/pin addresses and inspect route preview/fallback; disable network to map embed; confirm labels/links | Serviceability uses backend verified distance/ETA; approximate clearly labelled; Google embed failure does not block booking/tracking; no live Google key assumed | `google-maps.test.ts`; `DeliveryTrackingMap`/MarketplaceMap rendering; `ui-delivery-tracking-fallback.spec.ts` | PENDING | |
| UAT-12 | Admin ops & exceptions | Admin views live board, reassigns/cancels appropriately, handles dispute/failed job/prohibited item, checks audit trail | Authorized actions only (RBAC/tenant), audit entries recorded, no cross-tenant data visible | `delivery-realtime-rider-admin.spec.ts`, `delivery-realtime-actions-negative.spec.ts`, security Jest | PENDING | |
| UAT-13 | Support/fallback/safety | Trigger SOS/selfie/location fallback, support chat/call fallback, OTP login rate limit/cooldown | Safety/support paths usable; rate limits/cooldowns behave; no bypass of auth/OTP | `ui-delivery-rider-app.spec.ts`, backend rate-limit specs | PENDING | |
| UAT-14 | Mobile native wrapper | With `EXPO_PUBLIC_RIDER_WEB_URL` set, open mobile app -> "Open rider app"; verify PWA loads in WebView, external origin blocked, permission prompts, background task while locked (real device only if build available) | Configured origin loads; other origins blocked; bridge injected; permission denial handled honestly; no store build/approval claimed | Mobile `bridgePolicy.test.mjs` (5 tests) + `tsc`; device test PENDING because no signed build/store approval | PENDING | |

## 3. Defect log (tester to fill)

| Defect id | Scenario | Severity | Description / repro | Owner | Status | Fix commit / retest ref |
|---|---|---|---|---|---|---|
| | | | | | | |

## 4. UAT exit criteria

- [ ] All P0/P1 scenarios PASS with evidence; P2 defects have accepted workaround/owner/date; no open P0.
- [ ] Business owner confirms customer/rider wording, pricing/GST disclosure, insurance wording, prohibited items and support handoff.
- [ ] Support/Ops sign off training and escalation; safety/SOS and refund/dispute flows verified.
- [ ] Evidence stored in approved location (no raw PII/OTP/document numbers/secrets in screenshots/logs/recordings).
- [ ] Production readiness commands and signed launch checklist (`SIGNED-LAUNCH-CHECKLIST-TEMPLATE.md`) completed separately.

## 5. UAT Sign-off (PENDING — NOT SIGNED)

| Role | Name | Signature | Date | Reference / evidence |
|---|---|---|---|---|
| Business/UAT owner | ____________________ | ____________________ | __________ | ____________________ |
| Ops lead | ____________________ | ____________________ | __________ | ____________________ |
| Support lead | ____________________ | ____________________ | __________ | ____________________ |
| CTO/Engineering witness | ____________________ | ____________________ | __________ | ____________________ |

Status: **PENDING — HUMAN UAT NOT EXECUTED / NOT SIGNED**

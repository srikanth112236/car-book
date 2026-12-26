# Engagement System — Docs, Contracts, QA & Rollout (Phase 8)

Date: 23 Dec 2026
Status: **Phase 8 documentation, contract verification, QA evidence and rollout runbook complete** for the 1-Tap Rebook / daily interactive push / in-app inbox / SMS fallback + Rewards v3 roadmap (Phases 1–8). No new HTTP route, DTO, schema or OpenAPI change was made in Phases 5–8; all remaining items are external/staging gates listed under OPEN.

## 1. Delivered surfaces (Phases 1–8)

| Phase | Scope | Implementation | Doc |
| --- | --- | --- | --- |
| 1–3 | Collections/indexes/schemas, pure rules, engagement APIs, channel router, scheduler, outbox hooks | `car-rental-backend` | `ENGAGEMENT-PUSHES.md` |
| 4 | Rewards v3 alignment (₹60 floor, 1-10/11-15/16+ commission slabs, 100/400/1300/2500/5000 milestones, ₹199/₹399 discount caps, referral vehicle tiers) | backend + shared rules | `REWARDS-V3-ALIGNMENT.md` |
| 5 | Customer app: 1-tap Rebook/Return/In-15-mins, 5-dot stamps, unified `/inbox`, push actions, topic prefs, realtime invalidation | `car-rental-mobile` | `CUSTOMER-APP-ENGAGEMENT.md` |
| 6 | Captain app: unified inbox merged with legacy rider alerts, Go Online/View Progress actions, push categories/deep links, topic prefs, realtime invalidation | `car-rental-captain` | `CAPTAIN-APP-ENGAGEMENT.md` |
| 7 | Admin PWA: `/admin/rides/engagement` template controls, guardrail/delivery metrics, conversion table, daily series | `car-rental-frontend` | `ADMIN-ENGAGEMENT-CONSOLE.md` |
| 8 | Docs, contracts, QA evidence and rollout runbook | docs + verification gates | this document |

## 2. Contracts (verified)

- Rides contract generation: `npm run openapi:rides` -> **139 routes / 123 paths / 209 schemas** (`docs/rides/openapi-rides.json`).
- Main OpenAPI generation + contract check: `npm run openapi:contract` -> **1,134 paths**, **17 critical routes verified**.
- Rides migration manifest plan: **43 collections / 172 indexes / 215 ops**, including the six engagement collections:
  - `engagement_push_logs` (unique dedupe key, subject/date and template/sent indexes)
  - `engagement_mute_rules` (unique company/subject/template + mutedUntil index)
  - `engagement_template_configs` (unique company/template + company/enabled index)
  - `in_app_notifications` (unique notificationId + company/subject/created and read indexes)
  - `ride_recurring_schedules` (unique scheduleId + company/customer/created and active/next indexes)
  - `sms_fallback_logs` (unique dedupe key + subject/date and company/month indexes)
- Canonical endpoints unchanged from Phase 2/3:
  - `GET /api/v1/portal/rides/last-route`
  - `POST /api/v1/portal/rides/schedule` (alias `POST /api/v1/rides/schedule`)
  - `GET/PATCH /api/v1/notifications/preferences`
  - `POST /api/v1/engagement/feedback`
  - `GET /api/v1/notifications/inbox`, `POST /api/v1/notifications/inbox/:id/read`, `POST /api/v1/notifications/inbox/read-all`
  - `GET/PATCH /api/v1/admin/engagement/templates[/:templateId]`, `GET /api/v1/admin/engagement/metrics`
- Admin console permission: existing `notifications.manage` (frontend route permission `ridesEngagement`); no new `rides.*` permission was added in Phase 7.
- Phases 5–7 are frontend/docs-only relative to the backend HTTP contract; generated OpenAPI files were re-verified with no contract drift.

## 3. Feature flags and environment

| Env var | Default | Behaviour / bounds |
| --- | --- | --- |
| `ENGAGEMENT_PUSHES_ENABLED` | `false` | Master switch for engagement scheduler + channel router; when false scheduler ticks no-op and engagement dispatch is skipped. Inbox/feedback/preferences/admin APIs stay available. |
| `ENGAGEMENT_SMS_FALLBACK_ENABLED` | `false` | Enables critical-only SMS fallback after FCM token missing/failure; engagement/promo/discount/milestone templates are hard-blocked from SMS/WhatsApp even if enabled. |
| `ENGAGEMENT_SCHEDULER_TICK_INTERVAL_MS` | `60000` | Scheduler tick interval. |
| `ENGAGEMENT_SCHEDULER_WINDOW_MINUTES` | `5` | Time-based template window. |
| `ENGAGEMENT_DAILY_PUSH_CAP` | unset (hard cap 2) | Optional lower cap; clamped to max **2** per user per IST day. |
| `ENGAGEMENT_SMS_DAILY_CAP` | `2` | Critical SMS attempts per subject per IST day. |
| `ENGAGEMENT_SMS_MONTHLY_BUDGET_CAP_PAISE` | `50000` | Tenant monthly SMS budget cap in paise. |
| `ENGAGEMENT_SMS_COST_PAISE` | `25` | Estimated cost per SMS attempt for budget accounting. |
| `RIDES_LOYALTY_STREAKS_ENABLED` | `false` | Loyalty streaks feature flag (Phase 4 alignment). |
| `REFERRAL_MONTHLY_BUDGET_CAP_PAISE` | `0` | Optional absolute referral monthly cap (`0` = derive from 10% projected net profit). |

Guardrails enforced by backend rules (not UI-only): max **2** engagement pushes/user/IST day; zero sends **22:00–07:00 IST**; topic opt-in (`commuteReminders`, `offersAndSavings`, `milestoneAlerts`); active auto-mute; dedupe `{subjectId}:{templateId}:{istDate}`; 2 consecutive IST-day `Skip Today` taps auto-mute that template for 7 days; SMS/WhatsApp hard block for engagement/promo/discount/milestone templates; critical-only SMS fallback with daily cap and monthly budget; raw phone/OTP never logged/stored (hashes only).

Local `.env` enables `ENGAGEMENT_PUSHES_ENABLED=true` and `ENGAGEMENT_SMS_FALLBACK_ENABLED=true` with dev providers; `.env.example` keeps both **false**; ADR-0007 documents both flags and optional knobs.

## 4. Rollout runbook

### 4.1 Pre-enable checklist
1. Apply rides migrations/indexes: `npm run rides:migrate:plan`, `npm run rides:migrate:up`, `npm run rides:migrate:verify` (verify six engagement collections exist).
2. Verify backend health and auth gates: `GET /api/v1/health` 200; engagement endpoints return 401 unauthenticated; admin endpoints require `notifications.manage`.
3. Confirm role sync on existing tenants so admins hold `notifications.manage`; verify admin PWA `/admin/rides/engagement` loads templates and metrics.
4. Ship customer/captain mobile builds first (Phase 5/6) so notification categories, action feedback, deep links and topic preferences are live on devices.
5. In `/admin/rides/engagement`, review the 11 templates and leave per-tenant enabled state/channel policy as intended; leave SMS fallback recorded off.

### 4.2 Staged enablement order
1. **Staging/local:** set `ENGAGEMENT_PUSHES_ENABLED=true` with `ENGAGEMENT_SMS_FALLBACK_ENABLED=false`. Watch scheduler logs and admin metrics for cap hits, quiet-hour blocks, auto-muted blocks, pruned invalid tokens and by-template open/booking rates.
2. **Pilot tenants:** enable per-tenant templates through the admin console; verify inbox rows (`in_app_notifications`), `inbox.updated` realtime hints, read/read-all and feedback logging (`engagement_push_logs`).
3. **Critical SMS only after sign-off:** keep `ENGAGEMENT_SMS_FALLBACK_ENABLED=false` until live provider credentials, DLT templates, cost/budget approval and daily/monthly caps are signed off. Only OTP/safety/active-ride/scheduled-pickup ≤15m may fall back; engagement templates remain hard-blocked.
4. **Pilot ramp:** follow `PILOT-LAUNCH-AND-STAGED-RAMP.md` and `HUMAN-UAT-SIGNOFF.md` for zone/tier ramp and role sign-off.

### 4.3 Rollback / kill switches
- **Immediate stop of engagement sends:** set `ENGAGEMENT_PUSHES_ENABLED=false` (scheduler no-ops; router skips engagement dispatch). Inbox history, read state, feedback and preferences are preserved.
- **Immediate stop of SMS fallback:** set `ENGAGEMENT_SMS_FALLBACK_ENABLED=false`.
- **Per-template stop:** disable the template for the tenant in `/admin/rides/engagement` (audited `rides.engagement.template_updated`).
- **Broader rides stop:** use existing `RIDES_ENABLED=false` / zone config kill switches (ADR-0007).
- No destructive migration/rollback is required for disable; engagement collections are additive.

### 4.4 Monitoring and on-call
- Admin console `/admin/rides/engagement`: `inAppCount`, `fcmCount`, `smsCount`, `smsBlockedByPolicyCount`, `prunedTokensCount`, `capHits`, `quietHoursBlocks`, `mutedBlocks`, `dailySendCount`, `byTemplate[]` (`openRatePct`, `bookingRatePct`), `daily[]` channel series.
- Backend metrics: `engagement_push_total`, `engagement_push_pruned_tokens_total`; audit actions `rides.engagement.push_dispatched`, `rides.engagement.feedback_recorded`, `rides.engagement.template_updated`.
- Collections for triage: `engagement_push_logs` (status/channel/reason/actionTaken), `sms_fallback_logs` (status/reason/cost/phoneHash only), `engagement_mute_rules` (auto-mute windows).
- Escalation/SLO references: `OBSERVABILITY-SLO-AND-ONCALL.md`, `OFFLINE-RECONNECT-AND-PUSH.md`.

## 5. QA verification evidence (23 Dec 2026)

### Backend (`car-rental-backend`)
| Gate | Result |
| --- | --- |
| Typecheck / build | `npx tsc --noEmit` clean; `npm run build` green |
| Lint | targeted `npx eslint "src/rides/engagement/**/*.ts" "src/push/**/*.ts" "src/rides/contracts/ride-engagement.dto.ts" --quiet` clean |
| Targeted Jest | `src/rides/engagement src/rides/contracts src/push src/delivery/rewards src/delivery/notifications` -> **42 suites / 247 tests passed** |
| OpenAPI contracts | `npm run openapi:rides` -> **139 routes / 123 paths / 209 schemas**; `npm run openapi:contract` -> **1,134 paths**, **17 critical routes verified** |
| Migration plan | `npm run rides:migrate:plan` -> **43 collections / 172 indexes / 215 ops** (all six engagement collections present) |
| Load smoke | `npm run load:smoke` -> **659 requests, 100% HTTP 200, p95 238.67 ms, p99 465.4 ms, 0 errors** (threshold p95 1500 ms / error rate 1%) |
| Live checks | backend 4100 `/api/v1/health` 200; inbox/preferences/admin templates/metrics/portal routes 401 unauthenticated; `POST /engagement/feedback` and `POST /notifications/inbox/read-all` 401 unauthenticated; frontend 5173, captain Expo 8082, customer Expo 8083 HTTP 200 |

### Customer app (`car-rental-mobile`, Phase 5)
- Typecheck/lint clean; **33 tests passed**; `expo-doctor` **20/20**; Android Hermes bundle exported and verified to contain Rebook/stamps/inbox/preferences/feedback strings.

### Captain app (`car-rental-captain`, Phase 6)
- Typecheck/lint clean; **44 tests passed**; `expo-doctor` **20/20**; Android Hermes bundle exported and verified to contain Captain Inbox/engagement feedback/preferences/goOnline strings.

### Admin PWA (`car-rental-frontend`, Phase 7)
- `npx tsc --noEmit` clean; changed-file ESLint **0 errors / 0 warnings**.
- Full Vitest **72 files / 347 tests passed** (includes new rides-engagement API 2 + view helper 3).
- Playwright `e2e/ui-rides-engagement.spec.ts` desktop Chrome **1 passed** (guardrails, metrics, changed-only PATCH, tenant scope query).
- `npm run build` green; live admin endpoints return expected 401 unauthenticated.

### Docs
- `ENGAGEMENT-PUSHES.md` (Phases 1–3 + §9–§12), `CUSTOMER-APP-ENGAGEMENT.md`, `CAPTAIN-APP-ENGAGEMENT.md`, `ADMIN-ENGAGEMENT-CONSOLE.md`, `REWARDS-V3-ALIGNMENT.md`, `ENGAGEMENT-ROLLOUT-AND-QA.md` (this doc), `API-CONTRACTS.md` §21, `RBAC-AND-FLAGS.md`, ADR-0007, `P0-QA-MATRIX.md`.

## 6. OPEN external/staging gates

- Real-device/store FCM background action-button E2E and OS permission prompts for customer and captain apps.
- Real-tenant interactive browser walkthrough + RBAC/session sign-off for `/admin/rides/engagement` (mocked-API Playwright is green).
- Live SMS/WhatsApp provider credentials, DLT templates, cost/budget approval and staging delivery verification.
- Human UAT sign-off, real pilot supply, and external legal/DPDP/DPIA/finance/state approvals per `PILOT-LAUNCH-AND-STAGED-RAMP.md`, `HUMAN-UAT-SIGNOFF.md`, `SECURITY-LEGAL-GATE-AND-DPIA.md`.
- Staging soak/chaos and deployed verification for the broader rides platform remain tracked in their respective Phase 8 docs; engagement load smoke above is local only.

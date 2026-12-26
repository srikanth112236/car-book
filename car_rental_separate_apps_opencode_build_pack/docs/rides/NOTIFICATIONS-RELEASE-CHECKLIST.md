# Notification Push Pipeline — Phase 7 Verification & Release Checklist

Date: 24 Dec 2026
Status: **Local/static verification and release tooling complete; release candidate gate PASSES on local checks. Production-ready remains NO until all required external gates are supplied with evidence refs.**

Scope: `car-rental-backend`, `car-rental-captain`, `car-rental-mobile`, `docs/rides`.
Pipeline reference: `docs/rides/NOTIFICATIONS-PUSH-PIPELINE.md` (Phases 1–6) and
`docs/rides/NOTIFICATION-EVENT-CATALOG.md` (86 frozen events).

## 1. Release artifact summary

- **Backend**: unified `NotificationDispatchService` + FCM HTTP v1 provider, transactional producers,
  ride/offer/cadence dispatchers, daily/cadence scheduler (8 cadence events), unified inbox/preferences/
  feedback APIs, admin engagement/notification-ops endpoints, health/metrics/SLO integration, additive
  `ix_notification_deliveries_created` index, ops report CLI + release verification CLI.
- **Customer app (`car-rental-mobile`)**: shared `pushPolicy.ts` (byte-identical to captain),
  background FCM handler with MAX importance channel `wheelhouse-customer-alerts`, foreground channel
  alignment, unified `/notifications/*` inbox/preferences, `inbox.updated` query invalidation.
- **Captain app (`car-rental-captain`)**: matching background handler/channel
  `wheelhouse-captain-alerts`, unified inbox, unified preferences (incl. privacy purpose prefs),
  `captain-inbox-unread` invalidation, no legacy `/rider/notifications*` calls.
- **Admin ops without a new permission**: existing `notifications.manage` governs
  `/api/v1/admin/engagement/notifications/{health,deliveries,rollout}`.
- **Rollout flags** (env-only, no destructive migration/rollback):
  `RIDES_PUSH_ENABLED`, `ENGAGEMENT_PUSHES_ENABLED`, `NOTIFICATION_DAILY_PUSHES_ENABLED`
  (fallback to engagement flag), `ENGAGEMENT_SMS_FALLBACK_ENABLED` (critical-only; keep OFF until sign-off).

## 2. Automated verification commands

Run from `car_rental_separate_apps_opencode_build_pack`:

| Gate | Command | Expected |
| --- | --- | --- |
| Release verification CLI (local gate) | `cd car-rental-backend; npm run notifications:verify` | exit 0; all 9 required local checks PASS; external gates OPEN; `productionReady:false` without evidence |
| Release verification CLI (JSON evidence) | `npm run notifications:verify -- --json` | same + evidence under `backups/notifications-release-verification-*.json` |
| Backend typecheck/build | `npx tsc --noEmit; npm run build` | clean/green |
| Backend targeted notification suites | `npx jest src/push src/rides/engagement src/rides/notifications src/health src/rides/zones/rides-schema-index-sync.spec.ts src/rides/schemas/rides-index-manifest.spec.ts --runInBand --silent` | all notification/ops/schema suites green; only known pre-existing `engagement-push.rules.spec.ts` / `engagement-push-scheduler.service.spec.ts` captain→pilot copy expectations may fail |
| OpenAPI contract | `npm run openapi:contract` | 17 critical routes verified; generation succeeds |
| Ops delivery report CLI | `npm run notifications:obs -- --company=<tenant> --json` | exit 0/1 per delivery alerts; evidence under `backups/` |
| Customer app | `cd car-rental-mobile; npx tsc --noEmit; npm test` | tsc clean; 46/46 tests pass |
| Captain app | `cd car-rental-captain; npx tsc --noEmit; npm test` | tsc clean; 59/60 tests (known pre-existing `kyc-view.test.mjs` pilot/captain copy mismatch) |
| Deployed probes (staging) | `cd car-rental-backend; node scripts/notifications-release-verification.js --base-url=https://<staging-api> --environment=staging --metrics-token=$env:METRICS_TOKEN --admin-token=$env:NOTIFICATIONS_VERIFY_ADMIN_TOKEN --json` | live probes PASS; `deployedEnvironmentVerified:true` |
| Deployed production gate | `node scripts/notifications-release-verification.js --base-url=https://<prod-api> --environment=production --metrics-token=... --admin-token=... --external-evidence=backups/notifications-external-gates.json --require-live --require-external` | exit 0 only when local checks + live probes + all required external evidence gates pass |

Local fixture probing (`--local-fixture` with `http://127.0.0.1:<port>`) is only a tool self-test and
always reports `deployedEnvironmentVerified:false`; never count it as deployed verification.

## 3. Local verification evidence (24 Dec 2026)

- Backend `npx tsc --noEmit` clean; `npm run build` green; targeted ESLint on changed backend files clean.
- Release rules spec `src/push/notification-release.rules.spec.ts`: **4/4 tests passed**.
- Notification/ops/schema targeted suite set (`src/push src/rides/engagement src/rides/notifications
  src/health src/rides/zones/rides-schema-index-sync.spec.ts src/rides/schemas/rides-index-manifest.spec.ts`):
  **24 suites passed / 2 failed, 191 tests passed / 2 failed** — the only failures are the known
  pre-existing copy expectations in `engagement-push.rules.spec.ts` and
  `engagement-push-scheduler.service.spec.ts` (captain→pilot wording, unrelated to this feature).
- `npm run openapi:contract`: green (17 critical routes verified).
- `npm run notifications:verify`: **local gate PASS** (9/9 local checks), external gates open,
  `productionReady:false` until evidence supplied.
- **Local fixture live-probe smoke**: temporary local HTTP fixture (not committed) returned synthetic
  `/health`, `/health/ready`, `/health/slo` with `notifications`, `/health/metrics` with notification
  series, 401 admin denials and authenticated admin shapes. CLI with `--local-fixture` exited 0 with
  `live.ok=true` (`required=7/7`, `optional=3/3`), `deployedEnvironmentVerified=false`,
  `localFixtureOnly=true`, and no tokens appeared in stdout/evidence. Without `--local-fixture`
  localhost/HTTP was rejected (`BASE_URL_INSECURE`, `BASE_URL_LOCAL_NOT_ALLOWED`, exit 1). External
  evidence parsing was smoke-tested with a temporary synthetic 9-gate fixture file (exit 0 with
  `--require-external`, `productionReady:true` only in that fixture context; file not committed and not
  real evidence). **Local fixture runs are not deployed-environment verification.**
- Customer app `car-rental-mobile`: `npx tsc --noEmit` clean; `npm test` **46/46 passed**.
- Captain app `car-rental-captain`: `npx tsc --noEmit` clean; `npm test` **59/60 passed** (known
  pre-existing `kyc-view.test.mjs` expects "captain" while copy says "pilot"; not touched).
- Local ops report CLI (`npm run notifications:obs -- --company=comp_demo_seed01`): exit 0, wrote
  evidence JSON, reported healthy delivery aggregation and rollout degraded with open warnings
  (zero active devices, SMS fallback enabled flag). No sends were performed.

## 4. Release checklist

Legend: `[x]` verified locally; `[ ]` must be completed on staging/production or with external evidence.

### 4.1 Pre-flight (repository & contracts)

- [x] Frozen catalog: 86 events (51 customer / 35 captain), validation problems 0.
- [x] App `pushPolicy.ts` byte-identical; parity/preference rules test files present in both apps.
- [x] Both apps register background FCM handlers at boot, use MAX importance alert channels and single
      `expo-notifications` presenter; foreground display uses the same channel.
- [x] Both apps use unified `/notifications/*` inbox/preferences; no legacy `/rider/notifications*` or
      legacy notification-preference endpoints remain in app source; `inbox.updated` invalidation present.
- [x] Backend wiring: unified dispatch/FCM/ride dispatcher/daily scheduler/observability service present;
      admin ops routes use `notifications.manage`; health metrics/SLO hooks present.
- [x] `notification_deliveries` schema + manifest include the four indexes including
      `ix_notification_deliveries_created`; schema sync/manifest tests pass.
- [x] Required env keys documented in `.env.example`; push/engagement/SMS flags default `false`.
- [x] Docs present (pipeline, catalog, this checklist, API contracts, RBAC/flags) and ops/verify CLIs +
      npm scripts present.
- [x] Backend typecheck/build, OpenAPI contract, targeted Jest suites green (known unrelated failures excluded).
- [x] Customer app typecheck + tests; captain app typecheck + tests (known copy test).
- [ ] Apply additive index migration on target environment:
      `npm run rides:migrate:plan` → `npm run rides:migrate:up` → `npm run rides:migrate:verify`; verify
      `notification_deliveries` exists with `ix_notification_deliveries_created`.

### 4.2 External production gates (must have satisfied=true + evidenceRef in external evidence file)

| Gate id | Required | What to verify / evidence |
| --- | --- | --- |
| `fcm_live_credentials` | yes | Deployed rollout endpoint `fcm.pushState=ready` on every pod; FCM service account/credentials configured via deployment secrets; `/health/metrics` contains notification series; no secret values in evidence. |
| `android_device_e2e` | yes | Native dev/prod Android build on real device: permission/token registration; data-only payload displays once via app channel; foreground/background; tap deep link; action buttons/feedback; inbox/unread refresh; no duplicate system notification. |
| `ios_device_e2e` | yes | iPhone TestFlight/dev build: APNs permission, foreground/background alert, interruption/category actions, tap deep link, token registration/inbox refresh. |
| `preferences_quiet_hours_e2e` | yes | Customer/captain topic + category push/in-app toggles; quiet hours block non-critical push; critical payment reminder bypasses quiet hours; muted push still writes inbox; prefs persist. |
| `staging_rollout_drill` | yes | `inbox_only` → `transactional_push` → `full_cadence` using flags; verify rollout endpoint checks/stage; rollback via flags with inbox/logs/preferences preserved. |
| `deployed_observability_alerts` | yes | Prometheus scrape of notification metrics; alert rules/runbooks wired to tickets/paging; admin ops endpoints 401/403 unauthenticated and tenant/superadmin-scoped authorized access verified. |
| `sms_fallback_provider_signoff` | only if `ENGAGEMENT_SMS_FALLBACK_ENABLED=true` | Live provider credentials, DLT/templates, daily cap/monthly budget approval, critical-only fallback evidence. Keep flag false otherwise. |
| `privacy_legal_signoff` | yes | DPDP/privacy review of categories/topics/purpose consent, token handling, delivery-log retention and admin support access. |
| `oncall_release_signoff` | yes | Staffed on-call rota, alert escalation refs, release owner/support/finance approval and rollback authority recorded. |
| `admin_pwa_ops_panels` | optional | Admin PWA panels over `/admin/engagement/notifications/*` (Phase 6 backend + CLI already operate without them). |

External evidence file format (`--external-evidence=backups/notifications-external-gates.json`):

```json
{
  "gates": {
    "fcm_live_credentials": {
      "satisfied": true,
      "evidenceRef": "backups/notifications-deployed-probes-2026-12-24.json#fcm"
    },
    "android_device_e2e": {
      "satisfied": true,
      "evidenceRef": "backups/android-notification-e2e-2026-12-24.md"
    }
  }
}
```

Rules enforced by the verifier: every required gate needs `satisfied:true` and a non-empty
`evidenceRef`; unknown/duplicate gate ids fail; `sms_fallback_provider_signoff` is required only when
`ENGAGEMENT_SMS_FALLBACK_ENABLED` is truthy; optional gates do not block; `productionReady` stays
`false` while any required gate is open. Never invent sign-offs, contacts or live probe results.

### 4.3 Staged rollout order

1. **Staging migrations + flags off**: deploy backend/apps, apply migration, run
   `npm run notifications:verify -- --base-url=https://<staging> --environment=staging ...` (live probes
   must pass), keep `RIDES_PUSH_ENABLED=false` (inbox-only).
2. **Transactional push**: configure FCM credentials on all pods; set `RIDES_PUSH_ENABLED=true`;
   verify rollout `status` no longer `blocked`, delivery health stays healthy, FCM push sent counts > 0
   on real Customer/Captain devices (transactional events: ride/offer/payment/safety).
3. **Full cadence**: after app builds with background handlers are live, set
   `ENGAGEMENT_PUSHES_ENABLED=true` (daily cadence follows unless explicitly disabled); verify
   quiet-hours/topic opt-outs, cadence dedupe and daily caps. Keep SMS fallback OFF unless gate evidence
   supplied.
4. **Production**: repeat probes with production URL/environment, attach all external gate evidence,
   run with `--require-live --require-external` and archive the exit-0 evidence JSON.

### 4.4 Rollback / kill switches

- Stop all push (force inbox-only): set `RIDES_PUSH_ENABLED=false`; inbox rows, preferences and
  delivery logs continue. No destructive rollback or data deletion needed.
- Stop engagement/cadence: set `ENGAGEMENT_PUSHES_ENABLED=false` (or
  `NOTIFICATION_DAILY_PUSHES_ENABLED=false` for daily cadence only).
- Stop SMS fallback: set `ENGAGEMENT_SMS_FALLBACK_ENABLED=false`.
- Legacy unrelated kill switches (`RIDES_ENABLED`, zone config) remain as documented elsewhere.
- Rollback must preserve append-only `notification_deliveries` and `auditlogs` evidence.

### 4.5 Post-release monitoring

- `GET /api/v1/health/slo` → `notifications.overallStatus`, alerts, rates; `GET /api/v1/health/metrics`
  → `car_rental_notification_*` series.
- `GET /api/v1/admin/engagement/notifications/health` + `/deliveries` + `/rollout` for tenant support
  and rollout checks; `npm run notifications:obs` for archived evidence.
- Runbooks: `notification-delivery-health`, `notification-provider-unavailable`,
  `notification-inbox-failures`, `notification-critical-event-failure`, `notification-observability`,
  `notification-rollout-preflight` (see `NOTIFICATIONS-PUSH-PIPELINE.md` §2.5).

### 4.6 Release sign-off

| Role | Name | Decision | Evidence ref / date |
| --- | --- | --- | --- |
| Release owner |  |  |  |
| Engineering on-call |  |  |  |
| Support lead |  |  |  |
| Finance (if SMS fallback enabled) |  |  |  |
| Privacy/legal |  |  |  |

**Known pre-existing unrelated failures (not fixed by this feature, must not be misreported as
notification failures):** backend `engagement-push.rules.spec.ts` and
`engagement-push-scheduler.service.spec.ts` expect "captain" copy while catalog/rules say "pilot";
captain app `kyc-view.test.mjs` has the same pilot/captain copy mismatch. Backend full-suite and
frontend full-suite evidence is tracked in their respective QA docs.

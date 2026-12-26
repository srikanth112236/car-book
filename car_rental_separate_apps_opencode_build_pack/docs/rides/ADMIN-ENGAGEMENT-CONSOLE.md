# Admin PWA — Engagement Push Console (Phase 7)

Date: 23 Dec 2026
Status: **IMPLEMENTED + VERIFIED** in `car-rental-frontend` (admin PWA). Frontend-only; reuses Phase 2 admin engagement APIs with no backend route, DTO, schema or OpenAPI change.

## What was added

### Route & navigation
- New admin route **`/admin/rides/engagement`** (nav item **Engagement pushes**, permission `notifications.manage` via `ROUTE_PERMISSIONS.ridesEngagement`). Lazy-loaded page in `src/features/rides-admin/pages/RidesEngagementPage.tsx`.
- Tenant-scoped by default (JWT company); platform superadmin can optionally enter a `companyId` scope, which is passed as `GET /api/v1/admin/engagement/metrics?companyId=...`.

### Template controls
- Loads all 11 engagement templates via `GET /api/v1/admin/engagement/templates` and renders each template's ID, audience, topic, category, notification/action category, enabled state, channel policy and recorded SMS-fallback flag.
- Per-row editing sends only changed fields through `PATCH /api/v1/admin/engagement/templates/:templateId`:
  - `enabled` checkbox
  - `channelPolicy` select (`in_app_fcm`, `fcm_only`, `sms_fallback_allowed`)
  - `smsFallbackEnabled` is displayed honestly as **recorded** state with explicit disclosure that engagement/promo/discount/milestone templates are hard-blocked from SMS/WhatsApp fallback by policy; toggling it does not enable SMS for engagement templates.
- Policy banner restates the hard guardrails: max **2** engagement pushes/user/IST day, zero sends **22:00–07:00 IST**, topic opt-in required, 2 consecutive IST-day **Skip Today** taps auto-mute a template for 7 days, and engagement templates are hard-blocked from SMS/WhatsApp.

### Metrics
- Summary cards from `GET /api/v1/admin/engagement/metrics`: in-app sends, FCM sends, SMS fallback sends, SMS blocked by policy, pruned invalid tokens, daily cap hits, quiet-hour blocks, auto-muted blocks, sends today (IST) and configured/enabled template counts.
- **By template** table: sends, in-app/FCM/SMS split, opened/booked/snoozed/skipped/dismissed action feedback, open rate % and booking rate % (clamped 0–100).
- **Daily channel series** table sorted newest IST date first: sends, in-app, FCM, SMS.
- Refresh button reloads templates + metrics; errors surface API error code/message; saves show a status notice and refresh metrics.

### Pure helpers / API wrapper
- `src/features/rides-admin/api/rides-engagement.api.ts`: typed `EngagementTemplateConfig`, `EngagementMetrics`, `ridesEngagementApi.listTemplates/updateTemplate/metrics`, `validateEngagementTemplatePatch`, `buildEngagementMetricsQuery`.
- `src/features/rides-admin/lib/rides-engagement-view.ts`: topic/audience/category/channel labels, hard-block disclosure, percent/count formatting and changed-only patch builder.

## Verification (23 Dec 2026)

- `npx tsc --noEmit`: clean.
- ESLint on all new/modified files: 0 errors / 0 warnings.
- Targeted Vitest: new `rides-engagement.api.test.ts` (2) + `rides-engagement-view.test.ts` (3); all `src/features/rides-admin` + `src/app` tests **11 files / 34 tests passed**.
- Full frontend Vitest: **72 files / 347 tests passed**.
- Playwright (`e2e/ui-rides-engagement.spec.ts`, desktop Chrome, mocked admin API): **1 passed** — renders guardrails, metric cards, template rows/hard-block disclosure and metrics tables; edits enabled + channel policy and asserts changed-only PATCH `{ enabled: false, channelPolicy: 'fcm_only' }`; applies tenant scope and asserts `companyId` metrics query.
- `npm run build`: green (Vite production build + service-worker manifest generated).
- Live backend check: `/api/v1/health` 200; `/api/v1/admin/engagement/templates` and `/api/v1/admin/engagement/metrics` reachable and return 401 unauthenticated (auth + `notifications.manage` enforced).

## OPEN / notes

- Real-tenant interactive browser walkthrough and RBAC/session sign-off remain staging/UAT gates (mocked-API Playwright coverage is green).
- Native device FCM background action-button E2E, live provider credentials and external legal/finance approvals remain staging/production gates (see `docs/rides/ENGAGEMENT-PUSHES.md` rollout section).

## Files

- `src/features/rides-admin/api/rides-engagement.api.ts` + `.test.ts`
- `src/features/rides-admin/lib/rides-engagement-view.ts` + `.test.ts`
- `src/features/rides-admin/pages/RidesEngagementPage.tsx`
- `src/app/route-permissions.ts`
- `src/app/router.tsx`
- `src/app/nav.ts`
- `e2e/ui-rides-engagement.spec.ts`

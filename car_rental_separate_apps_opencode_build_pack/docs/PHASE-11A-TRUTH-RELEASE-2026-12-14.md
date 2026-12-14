# Phase 11A — truth, self-profile and release hygiene

Date: 14 Dec 2026

Closes I1–I7 from `docs/PENDING-INTERNAL-BACKLOG-2026-12-14.md`.

## What changed

### I1 — self profile is server truth

- `PATCH /api/v1/users/me` (`UpdateSelfDto`) allows only name, phone, avatar,
  designation, department and notification preferences.
- Role, branch, company, status and platform-identity fields are absent from the
  DTO and rejected by the global `forbidNonWhitelisted` pipe.
- `users.notificationPreferences` added to the user schema.
- Frontend `ProfilePage` no longer writes profile data to localStorage and no
  longer invents driver/admin fallbacks (fake names, phone numbers, licence and
  Aadhaar values removed).
- Driver document/self edits call the API first and show an error on failure;
  Aadhaar is masked and batta/UPI are read-only because operations/payroll own
  them.

### I2 — catalogue refresh on every catalogue write

- `FinanceService.createOffer` / `setOfferStatus` await a scoped catalogue
  rebuild; content plan/CaaS writes await theirs too.
- Read-after-write is now deterministic. `api-catalogue` no longer calls
  `/catalogue/rebuild` manually.

### I3 — real notification preferences

- User preferences: in-app, email, SMS, WhatsApp, push, marketing, daily digest.
- `NotificationsService` skips a user-targeted channel when that user opted out
  (`in-app` remains available; digest opt-out applies only to
  `approval.digest`).
- Approval reminder and digest emails now carry `userId` so the preference is
  enforceable.
- Profile UI saves the toggles and explains that security/billing notices are
  always sent.

### I4 — trial copy from config

- New `useTrialConfig()` + `normalizeTrialConfig()` reads `/saas/trial-config`.
- Billing page and onboarding wizard render duration/fee from the platform
  config; no hardcoded `₹11` / `7-Day` trial copy remains.

### I5 — one live register

- `docs/PENDING-INTERNAL-BACKLOG-2026-12-14.md` is the current internal list.
- 20 Nov registers are marked historical; `REMAINING-CAVEATS` no longer claims
  offline Retry/Discard is missing.

### I6 — release tag and rollback

- `docs/RELEASE-ROLLBACK.md` records the tag, commit and rollback command.
- Annotated tag `v0.1.0-pilot` after the full green run.

### I7 — admin catalogue inactive view

- `GET /api/v1/catalogue?active=all` is honoured only for platform superadmins;
  tenant callers still get active rows only.
- SuperAdmin Catalogue has an “Include inactive” toggle.

## Verification

| Check | Result |
|---|---|
| Backend build | green |
| Backend lint | green (0 errors) |
| Backend unit | **64 suites / 278 tests** |
| Frontend typecheck | green |
| Frontend build | green |
| Frontend unit | **13 files / 45 tests** |
| Targeted API e2e (`api-catalogue`, `api-profile`) | **4/4** |
| Full desktop Playwright | **139/139** |
| OpenAPI | regenerated, **599 paths** |

Notable new tests:
- `users.service.spec.ts` — self-update whitelist, rejected privilege fields,
  empty payload.
- `notifications-preferences.spec.ts` — per-channel opt-out, digest opt-out,
  in-app fallback.
- `finance-offers.spec.ts` — rebuild after create/status, write survives a
  rebuild failure.
- `catalogue-projection.spec.ts` — `active=all` filter.
- `api-profile.spec.ts` — persistence + escalation rejection.
- `useTrialConfig.test.ts` — config normalisation.

## Remaining

Phase B (M12 customer success) is next; see
`docs/PHASE-11-INTERNAL-CLOSURE-PLAN.md`.

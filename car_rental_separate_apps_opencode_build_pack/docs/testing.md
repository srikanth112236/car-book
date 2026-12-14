# Automated testing

## Backend unit and integration tests

```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend
npm test -- --runInBand
```

Current coverage includes:

- Pricing and rate cards
- Booking lifecycle
- Financial and payment guards
- Fleet compliance and asset classes
- Tenant, role and branch isolation
- Notifications and channel configuration
- Audit chain verification and content/link failures
- Expense approval policy and self-approval rules

## Frontend unit tests

```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-frontend
npm test -- --run
```

Current coverage includes:

- Permission helpers
- Currency and date formatting
- Report configuration
- Offline queue media counting and keys
- Upload error classification

## End-to-end tests

```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-frontend
npx playwright test
```

Critical Phase 9 coverage:

- Approval inbox counts, paging and filters
- Approval search
- Audit date filters
- CSV export
- Full audit-chain verification
- Signed manifest creation
- Chunked upload session creation and abort
- Expense create policy and owner override
- Approval inbox UI
- Audit filters and full-check UI
- Saved-on-device queue page
- Mobile approval detail sheet
- Mobile audit filters
- Mobile queue overflow check
- Accessibility smoke: named controls, image alt text and keyboard close
- Approval reminders, escalation and digest endpoints
- Decided history grouped by month
- Web Push configuration and subscription validation
- Offline queue merge and Blob media helpers
- Fleet paper register create/revision/history/delete and RBAC
- Compact vehicle feature catalogue

```bash
npx playwright test e2e/api-phase9.spec.ts e2e/api-phase6-reminders.spec.ts e2e/api-offline-phase11.spec.ts e2e/api-documents-phase11.spec.ts e2e/ui-phase9.spec.ts e2e/ui-fleet-phase11.spec.ts e2e/a11y-phase10.spec.ts --project=desktop-chrome
npx playwright test e2e/ui-mobile-phase10.spec.ts --project=mobile-chrome
```

The Playwright config builds the production frontend and serves it on port 5174. The API is expected on port 4100.

## CI

`.github/workflows/ci.yml` runs:

1. Backend install, build and all Jest tests.
2. Frontend install, TypeScript, Vitest and production build.
3. A MongoDB-backed end-to-end job:
   - Builds and seeds the backend
   - Starts the backend on port 4100
   - Installs Playwright Chrome
   - Runs the Phase 9 API and UI smoke tests
   - Uploads the Playwright report and backend log on failure

CI requires no external services beyond the MongoDB service container.

## Rules

- New approval policy changes need a Jest test.
- New audit or queue logic needs a unit test.
- New critical workflow needs a Playwright API test.
- A production build must pass before a pull request is mergeable.

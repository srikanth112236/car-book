# Phase 17 — API, outbox, webhooks and integrations

Date: 20 Nov 2026

## Implemented

### API keys and scopes

- API keys remain hashed at rest and company-scoped
- Added explicit scopes:
  - `read`
  - `bookings:read/write`
  - `vehicles:read/write`
  - `customers:read/write`
  - `invoices:read/write`
  - `payments:read/write`
  - `reports:read`
- Wildcard API-key scope is rejected
- API-key guard now maps scopes to server permissions instead of the old invalid `<scope>.view` mapping
- Added API-key usage telemetry:
  - Usage count
  - Last used time
  - Last path
  - Last method
  - Last IP
- Tenant Integrations page lets the tenant choose scopes and inspect usage

### Outbox, dead-letter and replay

- Retained persistent outbox with retry/backoff and dead-lettering
- Replay now resets attempt count
- Added:
  - `GET /outbox?status=...`
  - `GET /outbox/stats`
  - `POST /outbox/replay-dead`
  - `GET /outbox/webhook/:id/deliveries`
- Outbox page now shows pending/failed/dead/published counts and oldest dead event
- Added status filter and bulk dead-letter replay

### Webhooks

- Existing signed HTTPS webhooks retained
- Webhook delivery history is now available per webhook from event delivery results
- Tenant Integrations page shows delivery history with delivered/failed state
- Existing HMAC signature and test-delivery flow retained

### Provider gates

- Added `GET /integrations/providers`
- Provider readiness is reported for:
  - In-app
  - Email
  - SMS
  - WhatsApp
  - Push
- Tenant Integrations page shows configured/not-configured state and provider name
- Delivery remains gated by provider credentials; no silent provider fallback is claimed

### Contract and API surface

- Existing OpenAPI generator and critical-route contract test retained
- Contract currently verifies 17 critical routes across 510 generated paths
- API-key-authenticated external surface remains scoped to the company via synthetic tenant context

## Honest boundaries

These remain external or operational:

- Meta app review and production WhatsApp credentials
- Email/SMS/push provider account provisioning and sender verification
- Live webhook delivery SLA under provider rate limits
- API-key rotation/grace-period UI beyond revoke-and-recreate
- Full OpenAPI generated SDK publishing pipeline
- 10× outbox/webhook load and dead-letter recovery testing

## Files

- `src/settings/schemas/tenant-api-key.schema.ts`
- `src/settings/integrations.service.ts`
- `src/settings/settings.controller.ts`
- `src/common/guards/api-key.guard.ts`
- `src/common/outbox/outbox.service.ts`
- `src/common/outbox/outbox.controller.ts`
- `car-rental-frontend/src/features/settings/pages/TenantIntegrationsPage.tsx`
- `car-rental-frontend/src/features/settings/pages/OutboxPage.tsx`
- `openapi.json` regenerated

## Verification

- Backend build: green.
- Backend tests: **22 suites / 95 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI contract: **510 paths**, **17 critical routes verified**.

## Phase 17 exit

Code-side complete. Tenants can create scoped API keys with usage visibility, inspect provider gates, manage signed webhooks and see delivery history, and inspect/replay outbox and dead-letter events. Provider credentials, Meta review, live delivery load and SDK publishing remain external.

## Notes

Phase 8 was open when this report was written; its later code-side baseline is `PHASE-8-DRIVER-SAFETY-2026-11-20.md`.

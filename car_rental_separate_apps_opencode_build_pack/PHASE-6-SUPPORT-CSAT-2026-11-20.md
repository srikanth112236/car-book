# Phase 6 — Support, CSAT and knowledge operations

Date: 20 Nov 2026

## Implemented

### Ticket 360

New `GET /superadmin/support-tickets/:id/360` and a full Support Engineer 360 panel:

- Ticket, tenant and plan context
- Tenant lifecycle status and plan name
- First-response and resolution SLA due times, hours left and breach state
- Escalation level, current tier, next tier and full escalation ladder
- Related incidents / recent tickets for the same tenant
- Recent audit changes, with PII-bearing before/after payloads removed
- PII-redacted tenant admin email and phone
- KB suggestions matched from the ticket subject

### Knowledge insertion

- New `GET /superadmin/knowledge-base/search`
- Support workspace searches KB by title, body, tags or category
- One-click **Insert into reply** copies the article into the support reply composer
- Support Engineers can now explicitly access and maintain the platform KB through the central policy

### CSAT

- New `GET /superadmin/support-csat`
- CSAT queue shows:
  - Resolved tickets awaiting tenant feedback
  - Recent ratings and comments
  - Response count, pending count, average score and low-score count
  - Rating distribution
- Fixed tenant-admin authorization for `POST /superadmin/support-tickets/:id/csat`
- Existing tenant support page can now submit CSAT without being blocked by the platform guard

### Escalation ladder

- Existing 1–3 escalation levels retained
- Ticket 360 displays:
  - Tier 1 — Support
  - Tier 2 — Support Lead
  - Tier 3 — Engineering
  - Tier 4 — Platform Incident
- Escalation reason, actor and timestamp remain persisted

### Support redaction and PII-safe diagnostics

- New `POST /superadmin/support-tickets/:id/redact`
- Redacts email, phone, PAN and Aadhaar patterns from the ticket description and comments
- Records `redactedAt`, `redactedBy` and `redactionReason` on the ticket
- Audit entry stores lengths and reason, not the original PII text
- Ticket 360 masks tenant admin email and phone
- Diagnostics return counts/configuration only and now expose an explicit PII-safety block
- Diagnostics display plan name/code instead of exposing raw identifiers

### Access policy

Added explicit `SuperAdminGuard` entries for:

- Ticket 360
- CSAT queue
- KB search
- KB list/upsert
- Ticket escalation
- Ticket redaction
- Tenant CSAT submission

Support Engineers remain limited to assigned tenants. Tenant Admins can submit CSAT for their own resolved tickets. Billing Managers cannot access support surfaces.

## Honest boundaries

These remain external and are not claimed as fixed:

- Email/WhatsApp/SMS delivery of CSAT surveys and ticket updates
- CSAT response collection outside the authenticated tenant portal
- External KB ingestion or third-party helpdesk sync
- Production PII/DPDP legal sign-off and retention policy
- Human UAT with real support and tenant accounts

## Files

- `src/superadmin/superadmin.service.ts`
- `src/superadmin/superadmin.controller.ts`
- `src/superadmin/schemas/support-ticket.schema.ts`
- `src/common/guards/superadmin.guard.ts`
- `src/common/guards/superadmin.guard.spec.ts`
- `car-rental-frontend/src/features/support/SupportWorkspacePage.tsx`
- `car-rental-frontend/src/features/support/SupportDiagnosticsPage.tsx`
- `openapi.json` regenerated

## Verification

- Backend build: green.
- Backend tests: **22 suites / 94 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI contract: **460 paths**, **17 critical routes verified**.

## Phase 6 exit

Code-side complete. Ticket → KB → reply → CSAT now exists in one support workspace. Remaining acceptance is staging UAT with an assigned Support Engineer and a Tenant Admin submitting CSAT.

## Next

Phase 7 — Partner lifecycle and commission statements.

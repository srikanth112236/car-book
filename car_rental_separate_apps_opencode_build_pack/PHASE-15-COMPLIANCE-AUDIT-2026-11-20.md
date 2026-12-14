# Phase 15 — Compliance, safety and audit evidence

Date: 20 Nov 2026

## Implemented

### Compliance enforcement

- Confirmed dispatch remains blocked by compliance:
  - Vehicle document template, missing documents and expired documents are evaluated before booking/assignment
  - Driver qualification, licence, badge, medical and police verification are evaluated before assignment
- Existing templates, document ledger, renewal tasks and qualification matrix retained
- Renewal task generation and escalation retained
- Compliance summary exposes blocked/expiring/compliant counts by class

### Incident SLA and insurance claims

- Existing incident SLA timers, breach detection, escalation, tow assignment and resolution retained
- Existing insurance claim lifecycle retained
- Both are now included in the audit-pack evidence payload

### Audit-pack evidence

- Audit pack generation now includes:
  - Vehicles and compliance status
  - Compliance documents and versions
  - Required-document templates
  - Renewal tasks
  - Incidents
  - Insurance claims
  - Media evidence metadata
  - Audit hash-chain verification
  - Retention metadata
- Each pack is persisted as a `complianceauditpacks` record
- Pack payload is hashed with SHA-256
- Pack hash is signed with HMAC
- Pack records retain generation actor, time, branch and seven-year retention date
- Added:
  - `GET /compliance/audit-packs`
  - `GET /compliance/audit-packs/:id`
  - `POST /compliance/audit-packs/:id/legal-hold`
- Signature validity is returned on pack retrieval
- Legal hold is application-enforced and audit-logged
- Compliance Center shows the audit evidence vault with retention and legal-hold controls

### Media/AV evidence

- Upload metadata now records:
  - SHA-256 checksum
  - AV status (`pending`, `clean`, `rejected`, `not_scanned`)
  - AV engine and checked time
  - Legal hold
  - Retention until
- Added `PATCH /uploads/:id/evidence` for recording AV/legal-hold/retention outcomes
- Existing magic-byte validation remains
- Audit pack includes media evidence metadata rather than embedding binaries

### WORM and retention boundary

Implemented code-side:

- Append-only audit hash chain
- Immutable-in-application sealed audit pack hash and HMAC signature
- Seven-year retention timestamp
- Application-level legal hold and audit entry

These are not a substitute for external WORM/object-lock storage, which remains pending.

## Honest boundaries

These remain external or operational:

- S3/Blob Object Lock or equivalent immutable WORM storage
- Real antivirus/malware scanning engine
- Legal/DPDP retention schedule approval
- Government e-invoice/IRN and insurer integrations
- Penetration test and auditor walkthrough
- Production-scale audit-pack generation and download testing

## Files

- `src/fleet/fleet-compliance.service.ts`
- `src/fleet/fleet.controller.ts`
- `src/fleet/fleet.module.ts`
- `src/fleet/schemas/compliance-audit-pack.schema.ts`
- `src/fleet/fleet-compliance.spec.ts`
- `src/uploads/schemas/upload.schema.ts`
- `src/uploads/uploads.service.ts`
- `src/uploads/uploads.controller.ts`
- `car-rental-frontend/src/features/fleet/pages/ComplianceCenterPage.tsx`
- `openapi.json` regenerated

## Verification

- Backend build: green.
- Backend tests: **22 suites / 95 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI contract: **499 paths**, **17 critical routes verified**.

## Phase 15 exit

Code-side complete. Dispatch is blocked by expired/missing asset and driver compliance, incident/claims evidence is included in a sealed audit pack, packs have reproducible hashes/signatures and retention/legal-hold controls, and media evidence records checksums and AV status. External WORM storage, AV engine and legal sign-off remain pending.

## Notes

Phase 8 was open when this report was written; its later code-side baseline is `PHASE-8-DRIVER-SAFETY-2026-11-20.md`.

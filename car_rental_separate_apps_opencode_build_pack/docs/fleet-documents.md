# Fleet paper register

`/admin/documents` is the single register for vehicle and driver papers.

## What it shows

- every current vehicle paper: registration, insurance, pollution, fitness,
  permits, tax, speed governor, GPS device and imported legacy papers;
- every current driver paper: licence, badge, medical fitness, police
  verification, Aadhaar and imported legacy papers;
- file attachment, paper number, issuer, validity dates, review status and
  version;
- expired, expiring, pending and rejected filters.

The page is intentionally dense: one search box, two filters and a compact row
per paper. It does not use summary card grids.

## Versioning and audit

- Adding a paper creates version 1.
- Editing a paper creates a new version and marks the previous version
  `superseded`. Earlier versions remain available from **History**.
- Removing a paper soft-deletes the current version with a written reason. The
  current version disappears from compliance checks; history is retained.
- Every create, revision and removal writes an audit entry. Each version stores
  an immutable hash of its identity and validity fields.
- The register syncs the current paper back into the vehicle or driver record so
  existing vehicle/driver pages and dispatch checks stay consistent.
- Deleting a driver licence/badge/medical/police paper clears the matching
  driver profile fields. The document version remains in the register history.

## Access

- Viewing the register requires `vehicle.documents`.
- Vehicle paper writes require `vehicles.manage`.
- Driver paper writes require `drivers.manage`.
- Driver papers are hidden from users who cannot view drivers.

The default Branch Manager and Fleet Manager roles include
`vehicle.documents`; tenant owners have full access.

## Upload and OCR placeholder

The add/edit form supports a PDF, JPG, PNG or WebP up to 10 MB through the
existing private upload endpoint.

OCR is **not enabled yet**. The UI says so and keeps number, issuer and dates
manual. Each imported or newly saved paper stores:

```text
metadata.ocrStatus = "not_run"
```

A future OCR layer can prefill the same form and set a reviewed status without
changing the register contract. No OCR result is fabricated today.

## Legacy import

Existing embedded vehicle/driver documents and `compliance` objects are imported
once into the register:

```bash
npm run migrate:fleet-documents
```

Optional tenant scope:

```bash
COMPANY_ID=comp_demo_seed01 npm run migrate:fleet-documents
```

The script is idempotent. It skips a document type when a current compliance
document already exists for that asset, and marks imported rows with a
`metadata.legacyKey`. Imported rows start as **Pending review** because the old
records did not carry a verifier.

## API

- `GET /api/v1/compliance/assets`
- `GET /api/v1/compliance/documents`
- `GET /api/v1/compliance/documents?includeHistory=true`
- `POST /api/v1/compliance/documents`
- `PATCH /api/v1/compliance/documents/:id`
- `DELETE /api/v1/compliance/documents/:id`

## Tests

- `e2e/api-documents-phase11.spec.ts`
- `e2e/ui-fleet-phase11.spec.ts`

# Automated destructive privacy retention deletion

Date: 15 Dec 2026

Closes the M8 follow-up **Automated destructive privacy retention deletion —
needs owner sign-off** from `docs/PENDING-INTERNAL-BACKLOG-2026-12-14.md`.

The previous slice recorded daily retention dry-run reports only. This slice adds
an explicit, audited, revocable tenant-owner sign-off and lets the daily
scheduler delete expired media automatically once that sign-off is active.

## Behaviour

- **Owner sign-off is a standing policy**, not a per-item click:
  - Only a tenant administrator (`isTenantAdmin` / `TENANT_ADMIN`) can approve
    or revoke. `settings.manage` alone is not sufficient.
  - Approval requires typing `DELETE` in the confirmation field.
  - Approval records approver, timestamp, optional note and an expiry date
    (default **90 days**, `PRIVACY_RETENTION_APPROVAL_DAYS`, clamped 1-365).
  - Revocation takes effect immediately; expired approvals are treated as
    unapproved.
- **Daily scheduler:** `privacy-retention` reads the policy for each tenant.
  - No active sign-off: records a dry-run report (no deletion).
  - Active sign-off: permanently deletes expired, non-legal-hold media objects
    and their upload metadata rows, then records an executed run.
- **Legal holds are always excluded** at query level
  (`legalHold: { $ne: true }`), so held evidence never enters the delete set.
- **Bounded sweeps:** at most `PRIVACY_RETENTION_MAX_DELETE` items per run
  (default 500, clamped 1-5000). Remaining items are reported and picked up by
  the next daily run.
- **Storage and metadata:** each object is removed through `StorageProvider`
  (Azure Blob or local) before its `uploads` row is deleted. Statutory financial
  records are not touched; only media past its configured `retentionUntil`.
- **Audit trail:** `privacy.retention.approved`, `privacy.retention.revoked` and
  `privacy.retention.executed` audit actions are written, including candidate
  count, legal-hold skips, deleted items and bytes.

## API (`/api/v1/privacy`, `settings.manage`)

- `GET /privacy/retention/policy` - current sign-off, approver, expiry, last run
  and limits.
- `POST /privacy/retention/approve` - owner sign-off; body
  `{ confirmation: "DELETE", notes?: string }`.
- `POST /privacy/retention/revoke` - immediate revocation.
- `POST /privacy/retention/run` - dry run by default; `{ dryRun: false }`
  executes destructive deletion and is rejected with `400` unless an active
  owner sign-off exists.
- `GET /privacy/retention/preview` and `GET /privacy/retention/runs` unchanged,
  now also expose deleted/remaining counts for executed runs.

## UI

`/admin/privacy` adds **Owner sign-off for destructive deletion**:

- status badge, approver, expiry, total deleted and revocation;
- `DELETE` confirmation input plus optional note;
- once approved, a **Delete N expired item(s) now** action with browser
  confirmation, alongside a note that the scheduler runs the same sweep daily;
- recent runs distinguish **Dry run** from **Executed** and show deleted items.

## Verification

| Check | Result |
|---|---|
| Backend privacy unit | `privacy.service.spec.ts` 9/9 |
| Backend full unit | **86 suites / 387 tests** |
| API e2e `api-privacy` | owner denial, sign-off, destructive delete, upload removed, revoke |
| UI e2e `ui-privacy` | sign-off panel renders with confirmation input |
| Frontend typecheck / build | green |

## Safety and caveats

- Approval is intentionally tenant-scoped. Platform operators cannot sign off
  on a tenant's behalf through this endpoint.
- Deletion is irreversible for the stored object; the `uploads` metadata row is
  also removed. The retention run report and audit entries preserve the
  item/byte counts and approver.
- There is no per-item restore. Backup/restore policy remains the recovery path
  and is documented in `docs/BACKUP-RESTORE.md`.
- Live Azure Blob lifecycle/WORM integration and provider-level immutable
  retention remain external infrastructure work.

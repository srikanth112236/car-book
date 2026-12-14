# Audit operations

## Filtered history

The tenant audit page supports:

- Search across actions, records and business values
- Area filter
- Person filter
- From / to date range
- Pagination

These filters are also available on the API:

```
GET /api/v1/audit-logs?search=&entity=&actorId=&from=&to=&page=&limit=
```

## CSV export

```
GET /api/v1/audit-logs/export?search=&entity=&actorId=&from=&to=
```

The export includes the event time, actor, action, entity, before/after values and the current and legacy hashes. It is capped at 50,000 rows per request.

## Full-chain verification

```
POST /api/v1/audit-logs/verify
GET  /api/v1/audit-logs/verify/status
```

`POST /verify` walks the complete hashed audit chain, not just the latest page, and stores the result in `audit_chain_checks`.

The scheduler runs the same check for every tenant once a day. Failures are logged.

The read-only CLI verifier remains available:

```bash
cd car-rental-backend
node scripts/verify-audit-chain.js
node scripts/verify-audit-chain.js --company=comp_demo_seed01
```

## Integrity manifest

```
POST /api/v1/audit-logs/manifests
GET  /api/v1/audit-logs/manifests/latest
```

The manifest contains:

- Company and date range
- Row count
- First and last chain hash
- First and last event time
- SHA-256 digest of the manifest payload
- HMAC-SHA256 signature

The signing key is `AUDIT_MANIFEST_SECRET`; the existing media signing secret is used as a development fallback. Manifests are stored in `audit_manifests`.

For stronger evidence retention, export manifests to WORM storage or an external evidence system.

## Search backfill

Historical rows were given a `searchText` value so business values can be searched:

```bash
npm run backfill:audit-search -- --apply
```

This does not change any audit hashes.

## Current limitation

Daily verification failures are logged but do not yet send an owner notification or email. That remains part of the notification/escalation work.

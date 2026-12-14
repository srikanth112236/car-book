# Backup, restore & disaster recovery

## Daily backups

`scripts/backup-mongo.js` wraps `mongodump` and applies a 30-archive retention
policy (override with `BACKUP_RETENTION`).

```bash
MONGODB_URI="mongodb+srv://..." BACKUP_DIR=/var/backups/mongo node scripts/backup-mongo.js
```

Schedule it from your platform (Render Cron Job, GitHub Actions scheduled
workflow, or a host cron):

```cron
15 2 * * * cd /srv/app && MONGODB_URI="$MONGODB_URI" node scripts/backup-mongo.js
```

If you use MongoDB Atlas, also enable **Cloud Backup** on the cluster and keep
the Atlas snapshot schedule as the primary recovery mechanism. The script is the
portable, self-hosted fallback.

## Restore drill (run quarterly)

Use the provider-native drill. It runs `mongodump` and restores the archive into
an isolated scratch database, so the source database is never overwritten:

```bash
# Local or staging cluster; uses MONGODB_URI
npm run verify:provider-restore
```

The drill verifies every collection count, every index name, key business
collections and the latest booking. It drops the scratch database and removes
the archive by default. Use `KEEP_SCRATCH=1` or `KEEP_ARCHIVE=1` only when
investigating a failure.

For an Atlas acceptance run, point `MONGODB_URI` at the staging cluster, run the
same command, then set `BACKUP_PROVIDER_REF` to the resulting
`backups/provider-restore-<timestamp>.json`. The production gate validates that
the file is a passing E5 evidence file.

If the MongoDB Database Tools are installed outside PATH, set
`MONGODUMP_PATH` / `MONGORESTORE_PATH` or `MONGO_TOOLS_DIR`.

1. Restore into a **staging** database first.
2. Verify tenant counts, latest booking, latest payment and a private media file.
3. Record the restore duration and any errors in the incident log.
4. Never run `--drop` against production without a fresh backup.

## Files / private media

In production, private media lives in Azure Blob Storage under the `private/`
prefix. Enable blob versioning and lifecycle rules on the storage account, and
include blob inventory/restore evidence in the disaster-recovery drill. In local
development, media lives under `UPLOAD_DIR` and must be backed up with the host.
A database-only restore without the media store leaves KYC/contract links broken.

## Recovery objectives (recommended)

| Metric | Target |
|---|---|
| RPO (max data loss) | 24 hours (Atlas continuous backup: minutes) |
| RTO (time to restore) | 2 hours for a single-tenant restore |
| Drill frequency | Quarterly |

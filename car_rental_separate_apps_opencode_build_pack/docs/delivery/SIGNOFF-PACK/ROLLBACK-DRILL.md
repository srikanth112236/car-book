# Rollback Runbook & Local Rollback Drill (Track 8.7)

Date: 20 Dec 2026
Status: **LOCAL ROLLBACK CHECKS PASSED; production/staging rollback rehearsal still PENDING.**
`DELIVERY_ROLLBACK_REHEARSAL_REF` must remain empty until a real staging/production-like rollback drill (feature flag
off, application tag rollback, schema rollback, data verification) is executed with evidence and owner sign-off.

## 1. Rollback levers (use least invasive first)

1. **Feature/config flag off** — e.g. `DELIVERY_ENABLED=false` / disable COD or specific provider/feature env flags,
   rotate/clear bad provider credentials so adapters fail closed, or put dispatch/payments in maintenance mode per
   incident runbook. Restart/reload affected instances; verify health and that realtime clients fall back/poll honestly.
2. **Application rollback** — redeploy last known-good tag/commit (`git fetch --tags; git checkout <known-good-tag>`,
   `npm ci && npm run build`, restart/redeploy); for backend/frontend deploy previous build artifacts/release. Verify
   migration compatibility (old code must tolerate newer additive fields; additive-only migrations expected).
3. **Schema/data rollback** — only with DBA/IC approval and backups: stop writes, restore snapshot/PITR to new DB/bucket,
   verify counts/invariants (ledger, one active assignment/job, outbox), then controlled cutover. Never run destructive
   migration without verified backup and rollback plan; use `scripts/delivery-migrations.js` manifest rollback actions.
4. **Provider rollback** — revert provider selection to previous validated provider config; if live provider unavailable,
   fail closed (do not silently switch production to dev/manual-entry KYC; manual review-only requires explicit approval).

## 2. Rollback decision triggers

- Error/latency SLO breach or new critical regression correlated with deploy/config change.
- Payment/ledger/assignment invariant violation or security/tenant-isolation incident.
- Provider webhook signature/format incompatibility or migration mismatch.
- Real-time/messaging breaking change unable to be hot-fixed safely within incident target.

## 3. Local drill executed 20 Dec 2026 (LOCAL ONLY)

### 3.1 Backup/restore + simulated failed-migration rollback

Command (from `car-rental-backend`; script sources `.env` `MONGODB_URI` database `car-rental` as source, writes an
isolated scratch DB and drops it unless `KEEP_REHEARSAL=1`):

```bash
REHEARSAL_DB_PREFIX=localdrill EVIDENCE_DIR=backups/local-drills-20261220 node scripts/rehearse-backup-restore.js
```

Actual output summary:

- Source database: `car-rental`; scratch DB `car_rental_localdrill_2026_12_20T09_07_31_402Z`.
- First restore verified: **152 collections, 97,359 documents**, all expected indexes present (`firstVerification.ok: true`).
- Simulated failed migration inserted a probe row into scratch only (`simulateFailureProbe: 1`).
- Scratch DB dropped and restored again from source: rollback restore verified **152 collections, 97,359 documents** (`rollbackVerification.ok: true`).
- Scratch DB dropped after evidence capture; source DB was never modified.
- Evidence JSON: `car-rental-backend/backups/local-drills-20261220/rehearsal-2026-12-20T09-07-31-402Z.json` (ignored by git).

Scope/limits: local MongoDB copy/restore of dev database only; no managed-provider snapshot/PITR, no private media/Blob
restore, no DNS/traffic cutover, no measured RPO/RTO sign-off, no production data.

### 3.2 Schema manifest rollback check

```bash
node scripts/delivery-migrations.js rollback-check
```

Actual result: **`Rollback check OK: all 153 migration ops declare a matching rollback action.`** (exit 0; 39
collections / 114 indexes manifest unchanged). This proves every declared migration op has a rollback action in the
manifest — it does not apply/down-migrate real staging data.

### 3.3 Application config fail-closed checks (local readiness scripts)

- Backend `NODE_ENV=production` with no live credentials keeps delivery providers/launch gates blocked (exit 1 via
  readiness scripts); dev adapters/manual-entry KYC are not selected in production.
- Local dev mode can run with dev providers/manual-entry KYC only outside production; see `LOCAL-DRILLS-EVIDENCE-2026-12-20.md`.

## 4. Staging/production rollback rehearsal script (to execute before launch)

- [ ] Pick release N and N-1 tags/artifacts; document commits/config flags.
- [ ] Deploy N to staging; seed synthetic data; run smoke (booking, accept, OTP/proof, tracking, inbox, admin).
- [ ] Trigger incident: flip feature flag off (verify affected feature disabled truthfully, other flows still work),
      then redeploy N-1 (verify health/version and smoke).
- [ ] Simulate bad additive migration + apply rollback action in staging scratch DB; verify manifest/collections/indexes.
- [ ] If feasible, restore staging DB/private media from backup into isolated environment and verify; measure actual times.
- [ ] Verify realtime clients reconnect/fallback, outbox/DLQ drains without duplicate side effects, reconciliation passes.
- [ ] Record timeline, issues, actual RPO/RTO, evidence links; sign off and set `DELIVERY_ROLLBACK_REHEARSAL_REF`.

## 5. Evidence register (PENDING)

| Item | Owner | Status | Reference/location |
|---|---|---|---|
| Local backup/restore + simulated rollback drill | Platform (local) | DONE (local only) | `docs/delivery/SIGNOFF-PACK/LOCAL-DRILLS-EVIDENCE-2026-12-20.md` |
| Local schema manifest rollback-check | Backend | DONE (local only) | 153/153 ops rollback check OK |
| Staging feature-flag-off drill | Release owner + Ops | PENDING | |
| Staging application tag rollback drill | Release owner | PENDING | |
| Staging schema rollback drill with data verification | DBA/Platform | PENDING | |
| Managed provider restore + private media restore drill | Platform + Security | PENDING | |
| Post-drill report and owner sign-off | Release owner + CTO | PENDING | |

## 6. Sign-off block (PENDING)

- Release owner: ____________________  Signature: ____________________  Date: __________
- DBA/Platform owner: ____________________  Signature: ____________________  Date: __________
- CTO/IC witness: ____________________  Signature: ____________________  Date: __________
- Status: **PENDING — local checks only; staging/production rehearsal not signed**

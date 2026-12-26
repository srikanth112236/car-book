# HA / DR Plan — Working Draft (Track 8.7)

Date: 20 Dec 2026
Status: **DRAFT / UNAPPROVED — proposed topology and targets only. No production HA/DR environment, failover drill,
provider failover evidence or RPO/RTO approval exists.** `DELIVERY_HA_DR_PLAN_REF` must remain empty until this plan is
reviewed, targets are approved and a real drill is executed and attached.

## 1. Scope

Components in the delivery platform path:

- Backend API (NestJS, Node process) serving `/api/v1/*`, webhooks `/webhook/*`, Socket.IO realtime gateway.
- MongoDB primary store (delivery jobs/riders/offers/assignments/ledger/audit/outbox + existing platform collections).
- Redis + BullMQ queues/schedulers (outbox, notifications, maintenance jobs, retries).
- Private media storage for proof photos/signatures/KYC files (local/private store or Azure Blob per deployment).
- Realtime/WebSocket fan-out (single instance in local dev; production needs shared adapter/load balancer).
- External providers: payment gateway, KYC, maps/routing/geocoding, push (Web Push/FCM/APNs), OTP/SMS/WhatsApp,
  object storage. Current code fails closed when live providers are unavailable/misconfigured.

## 2. Proposed production topology (owner/architect to confirm)

| Layer | Proposed | HA mechanism | Failure behavior |
|---|---|---|---|
| Edge/CDN/TLS | Managed CDN/WAF + HTTPS termination | Provider multi-AZ | Static PWA/service worker; API 5xx/offline banner |
| API instances | ≥2 stateless Node instances across zones behind load balancer, sticky sessions only if required | Health checks + rolling restart | LB routes to healthy replica; Socket.IO reconnect/resume |
| Realtime | Shared Redis adapter + sticky LB, or managed realtime service | Redis pub/sub; reconnect + polling fallback already in client | Clients fall back to polling/resume per `REALTIME-RESUME-FALLBACK.md` |
| MongoDB | Managed replica set (≥3 members, multi-AZ) with backups/PITR as available | Automatic primary election | Fail closed writes during election; retry with idempotency keys |
| Redis/BullMQ | Managed Redis with persistence/replica (or Sentinel/Cluster) | Failover + idempotent jobs | Outbox/retry drains after recovery; no fake sends |
| Private media | Versioned/geo-redundant private object storage + lifecycle/retention | Provider redundancy + backup inventory | Existing proof uploads remain readable; new uploads surface error |
| Secrets | Managed secret store with rotation + restricted access | Break-glass procedure | Missing/placeholder secrets fail closed |

## 3. Proposed recovery objectives (NOT YET APPROVED)

| Metric | Proposed target | Approval status |
|---|---|---|
| RPO (data loss tolerance) | ≤ 15 minutes for MongoDB/PITR where available; ≤ 24h for daily backup fallback | PENDING owner + Finance/Compliance approval |
| RTO (service restoration) | ≤ 60 minutes for API/tracking; ≤ 4 hours for full restore incl. media if regional loss | PENDING owner approval |
| Backup retention | Daily full + PITR/oplog where available + monthly archive; private media inventory/lifecycle | PENDING Legal/DPDP retention alignment |

## 4. Backup & restore procedure (tooling exists locally)

1. MongoDB: `npm run backup:mongo` (`scripts/backup-mongo.js`) or managed provider snapshot/PITR; export manifest with
   database name, timestamp, collection/index counts and checksum. Store in restricted backup location separate from prod.
2. Private media: capture provider inventory/blob manifest with checksums and retention tags; confirm restore tooling.
3. Restore rehearsal: restore into an isolated scratch DB/bucket (never overwrite prod):
   - local script: `node scripts/rehearse-backup-restore.js` (see `ROLLBACK-DRILL.md` / `LOCAL-DRILLS-EVIDENCE-2026-12-20.md`);
   - provider drill: `npm run verify:provider-restore` with real provider evidence refs.
4. Verify: collection/doc/index counts, key business invariants (one active assignment/job, ledger balances, outbox
   drain), sign in as admin/rider/customer, read a delivered job + proof media, run one new booking/accept smoke.
5. Record start/end time, restored backup timestamp, actual RPO/RTO achieved, variance/opens and evidence location.
6. Rotate/restrict restored scratch credentials, drop scratch DB/bucket after evidence capture.

## 5. Failover / incident runbook (draft)

1. **Detect**: synthetic health checks, API 5xx/latency alerts, Mongo/Redis alarms, provider error-rate alerts, queue
   backlog/dead-letter alerts, realtime disconnect alerts, on-call paging.
2. **Declare**: on-call triages severity; incident commander declares P1/P2; open incident channel and timeline log.
3. **Contain**: stop bleeding via feature flags/maintenance mode; disable unsafe provider (fail closed) rather than fake
   success; pause dispatch mutations if data integrity is at risk.
4. **API failover**: remove unhealthy instance from LB, roll or replace; verify health, idempotent booking/accept and
   webhook processing; watch duplicate side effects.
5. **MongoDB failover**: confirm primary election and replica set health; verify writes/ledger/outbox; if data corruption,
   freeze writes and execute restore to new DB with controlled cutover and audit of lost interval (RPO gap).
6. **Redis/BullMQ failover**: confirm connectivity/replica promotion; verify workers connected and queue latency; let
   outbox maintenance replay due rows (idempotent); confirm no duplicate notifications/payouts.
7. **Provider outage**: follow provider-specific runbook (payment webhook retries, KYC recheck, push/OTP fallback via
   SMS/WhatsApp when configured, maps fallback policy per `MAPS-ROUTING-GEOCODING-PROVIDERS.md`); all failures remain
   explicit to users/ops; never bypass payment/KYC/OTP checks.
8. **Recover/verify**: run smoke + reconciliation, drain DLQ, confirm realtime reconnection, confirm proof media reads,
   confirm metrics/SLOs back to baseline.
9. **Close**: incident report, root cause, corrective actions/owners, update runbooks, preserve audit/log evidence and
   privacy-safe timeline.

## 6. Evidence checklist (all blank / pending)

| Evidence item | Owner | Status | Reference/location |
|---|---|---|---|
| HA topology diagram + approved RPO/RTO | CTO/Platform | PENDING | |
| Live failover test (API replica loss, Mongo election, Redis failover, realtime) | Platform + Ops | PENDING | |
| Provider fail-closed/outage drill in staging with real accounts | Platform + Providers | PENDING | |
| Provider MongoDB/PITR restore drill + private media restore inventory | Platform + Security | PENDING | |
| Monitoring/alert routing + on-call acknowledgement evidence | Ops | PENDING | |
| Backup encryption/key management + retention/DPDP sign-off | Security + Legal | PENDING | |
| Post-drill report with actual RPO/RTO and corrective actions | Platform + IC | PENDING | |

## 7. Local-only validation already performed

The local backup/restore rehearsal (copy collections/indexes to scratch DB, simulate failed migration, drop and restore,
verify) and rollback check passed on the local development machine. See `LOCAL-DRILLS-EVIDENCE-2026-12-20.md`. This is
not a production HA/DR failover test and does not approve RPO/RTO or close `DELIVERY_HA_DR_PLAN_REF` /
`DELIVERY_BACKUP_RESTORE_REHEARSAL_REF`.

## 8. Sign-off block (PENDING)

- CTO / Platform owner: ____________________  Signature: ____________________  Date: __________
- Ops lead: ____________________  Signature: ____________________  Date: __________
- Security/DPO (backup encryption/retention): ____________________  Signature: ____________________  Date: __________
- Status: **PENDING — DRAFT UNAPPROVED**

# DR runbook — Azure production

Targets: **RPO 5 minutes**, **RTO 1 hour** for the API and database; 99.95% monthly availability.

## Backups

- MongoDB Atlas: continuous backup + daily snapshot; PITR enabled; retention 7–30 days based on plan.
- Cosmos DB (if used): continuous backup (7/30 days) and periodic restore drills.
- Blob: soft delete, versioning and immutability for contracts; lifecycle to cool/archive.
- Key Vault: soft delete + purge protection; export/escrow recovery procedure.
- Container images: immutable tags in ACR; retain the last 10 production images.

## Restore drill (quarterly)

1. Create a scratch resource group in the paired region.
2. Restore the latest Atlas/Cosmos snapshot to a new cluster.
3. Deploy the last tagged container image with the restored connection string.
4. Run `/api/v1/health/ready`, smoke login, booking create, payment webhook replay and invoice read.
5. Verify row counts for bookings/payments/invoices and a sample audit trail.
6. Record RTO/RPO and destroy the scratch group.

## Regional failover

1. Declare incident and freeze deploys.
2. Promote the paired-region database (Atlas/Cosmos failover).
3. Update the Container App secret `mongodb-uri` to the promoted cluster.
4. Scale the paired-region Container App to production replica count.
5. Switch Front Door origin group to the paired-region app (or DNS if Front Door is unavailable).
6. Verify health, queue depth, payment webhook processing and invoice reads.
7. Keep the old region read-only until reconciliation is complete.

## Queue recovery

- Service Bus/BullMQ dead-letter queues: inspect, replay after fixing the consumer, then purge.
- Notification/webhook delivery: retry with exponential backoff; never block the request path.
- Payment webhooks: replay from the persisted `saas-webhook-events` table after signature verification.

## Incident checklist

- [ ] Impact and tenant scope identified
- [ ] Status page / customer communication sent
- [ ] Deploys frozen
- [ ] Error budget/SLO alert acknowledged
- [ ] Data integrity check (bookings ↔ payments ↔ invoices)
- [ ] Recovery verified
- [ ] Postmortem within 48 hours

/**
 * Single registry of recurring maintenance jobs.
 *
 * Both the in-process scheduler and the durable BullMQ scheduler read from
 * this list. Startup parity compares the two so a production deploy can never
 * silently drop a job again.
 */
export interface MaintenanceJob {
  name: string;
  every: number;
  description: string;
}

export const MAINTENANCE_JOBS: MaintenanceJob[] = [
  { name: 'notification-recovery', every: 60_000, description: 'Requeue pending notifications' },
  { name: 'notification-retention', every: 24 * 3600_000, description: 'Prune old delivered/failed notification rows' },
  { name: 'outbox', every: 30_000, description: 'Deliver tenant webhooks from the outbox' },
  { name: 'catalogue-rebuild', every: 600_000, description: 'Rebuild the unified product catalogue projection' },
  { name: 'finance-reconcile', every: 24 * 3600_000, description: 'Daily booking/payment/invoice reconciliation' },
  { name: 'renewal-tasks', every: 24 * 3600_000, description: 'Compliance renewal task generation and escalation' },
  { name: 'recurring-materialize', every: 24 * 3600_000, description: 'Materialise due recurring bookings' },
  { name: 'incident-sla', every: 15 * 60_000, description: 'Escalate breached vehicle incidents' },
  { name: 'tenant-lifecycle', every: 15 * 60_000, description: 'Trial/expiry lifecycle enforcement' },
  { name: 'no-show', every: 15 * 60_000, description: 'Mark overdue pre-ride bookings as No Show' },
  { name: 'document-expiry', every: 6 * 3600_000, description: 'Document and driver renewal alerts' },
  { name: 'abandoned-bookings', every: 5 * 60_000, description: 'Cancel unpaid guest bookings and release assets' },
  { name: 'asset-reconcile', every: 10 * 60_000, description: 'Release/reconcile booking assets and statuses' },
  { name: 'pilot-reconcile', every: 24 * 3600_000, description: 'Daily pilot bookings/assets/slots reconciliation' },
  { name: 'revenue-snapshot', every: 24 * 3600_000, description: 'Upsert the platform revenue snapshot' },
  { name: 'customer-health', every: 24 * 3600_000, description: 'Recompute customer health scores and daily snapshots' },
  { name: 'contract-renewals', every: 24 * 3600_000, description: 'Record enterprise contract renewal reminders and expire ended contracts' },
  { name: 'privacy-retention', every: 24 * 3600_000, description: 'Run daily privacy retention sweeps (destructive only with owner sign-off)' },
  { name: 'meta-lead-retry', every: 15 * 60_000, description: 'Retry pending/unmapped Meta lead webhook events' },
  { name: 'maintenance-preventive', every: 24 * 3600_000, description: 'Generate preventive maintenance work orders for due plans' },
  { name: 'tenant-usage-snapshot', every: 24 * 3600_000, description: 'Snapshot tenant usage and cost governance metrics' },
  { name: 'audit-verify', every: 24 * 3600_000, description: 'Verify every tenant audit hash chain' },
  { name: 'approval-reminders', every: 3600_000, description: 'Overdue approval reminders and escalation' },
  { name: 'approval-digest', every: 24 * 3600_000, description: 'Daily approvals digest' },
  { name: 'booking-reminders', every: 15 * 60_000, description: 'Upcoming booking reminders to customers, drivers and staff' },
  { name: 'invoice-overdue', every: 6 * 3600_000, description: 'Overdue invoice balance reminders' },
  { name: 'subscription-renewals', every: 6 * 3600_000, description: 'CaaS subscription renewal due reminders' },
  { name: 'rewards-expiring', every: 24 * 3600_000, description: 'Reward points expiry reminders' },
  { name: 'delivery-rider-reminders', every: 6 * 3600_000, description: 'Delivery rider document and subscription expiry reminders (D-30/D-7/D-1, D-3/D-1/D0)' },
  { name: 'delivery-proof-cleanup', every: 6 * 3600_000, description: 'Purge orphaned unlinked proof media files after orphan TTL' },
  { name: 'delivery-dispute-sla', every: 15 * 60_000, description: 'Escalate delivery disputes past SLA deadline (audit + admin notification)' },
  { name: 'delivery-outbox-replay', every: 15 * 60_000, description: 'Replay cooldown-eligible dead delivery/tenant outbox events for redelivery' },
  { name: 'delivery-payout-reconcile', every: 60 * 60_000, description: 'Reconcile rider payout batches against the append-only ledger per tenant' },
  { name: 'delivery-cod-reconcile', every: 60 * 60_000, description: 'Reconcile COD collections against remittances per tenant when COD is enabled' },
  { name: 'delivery-kyc-maintenance', every: 15 * 60_000, description: 'Flag delivery manual-review KYC SLA breaches and recheck due/expiring documents' },
  { name: 'captain-kyc-cleanup', every: 24 * 3600_000, description: 'Purge expired unverified/abandoned pilot KYC records (TTL cleanup)' },
];

export const MAINTENANCE_JOB_NAMES = MAINTENANCE_JOBS.map((job) => job.name);

export function missingMaintenanceJobs(registered: string[]): string[] {
  const present = new Set(registered.filter(Boolean));
  return MAINTENANCE_JOB_NAMES.filter((name) => !present.has(name));
}

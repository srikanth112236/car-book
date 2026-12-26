import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, Optional } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { withNamedLock } from '../utils/named-lock.util';
import { NotificationsService } from '../../notifications/notifications.service';
import { TasksService } from '../../notifications/tasks.service';
import { SaasTenantBillingService } from '../../saas-billing/saas-tenant-billing.service';
import { BookingsService } from '../../bookings/bookings.service';
import { QueueService } from '../queue/queue.service';
import { OutboxService } from '../outbox/outbox.service';
import { FinanceService } from '../../finance/finance.service';
import { AuthUser } from '../decorators/current-user.decorator';
import { FleetComplianceService } from '../../fleet/fleet-compliance.service';
import { RecurringBookingService } from '../../bookings/recurring-booking.service';
import { SuperadminService } from '../../superadmin/superadmin.service';
import { AuditLogService } from '../audit/audit-log.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { MAINTENANCE_JOBS } from './maintenance-jobs';
import { PilotReconciliationService } from '../../pilot/pilot-reconciliation.service';
import { CatalogueProjectionService } from '../../catalogue/catalogue-projection.service';
import { CustomerSuccessService } from '../../crm/customer-success.service';
import { PrivacyService } from '../../privacy/privacy.service';
import { MetaWebhookService } from '../../meta-webhook/meta-webhook.service';
import { FleetOpsService } from '../../fleet/fleet-ops.service';
import { EventsService } from '../../events/events.service';
import { DeliveryRiderReminderService } from '../../delivery/notifications/delivery-rider-reminder.service';
import { DeliveryProofService } from '../../delivery/proof/delivery-proof.service';
import { DeliveryDisputeService } from '../../delivery/disputes/delivery-dispute.service';
import { DeliveryReconciliationService } from '../../delivery/reconciliation/delivery-reconciliation.service';
import { DeliveryKycService } from '../../delivery/kyc/delivery-kyc.service';
import { CaptainKycCleanupService } from '../../captain-kyc/captain-kyc-cleanup.service';

/**
 * Lightweight in-process scheduler.
 *
 * The project intentionally has no external job runner (no Redis/BullMQ
 * guarantee in self-hosted installs), so we run the two idempotent
 * maintenance jobs that matter for correctness:
 *
 *  1. notification queue recovery  — every 60s
 *  2. tenant trial/expiry sweep   — every 15 min
 *
 * Both operations are idempotent and safe to run concurrently with requests.
 * `.unref()` keeps the event loop free for tests and graceful shutdown.
 */
@Injectable()
export class SchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SchedulerService.name);
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    private readonly notifications: NotificationsService,
    private readonly billing: SaasTenantBillingService,
    private readonly tasks: TasksService,
    private readonly bookings: BookingsService,
    private readonly queue: QueueService,
    private readonly outbox: OutboxService,
    private readonly finance: FinanceService,
    private readonly compliance: FleetComplianceService,
    private readonly recurring: RecurringBookingService,
    private readonly superadmin: SuperadminService,
    private readonly auditLog: AuditLogService,
    private readonly approvals: ApprovalsService,
    private readonly pilot: PilotReconciliationService,
    private readonly catalogue: CatalogueProjectionService,
    private readonly customerSuccess: CustomerSuccessService,
    private readonly privacy: PrivacyService,
    private readonly metaWebhook: MetaWebhookService,
    private readonly fleetOps: FleetOpsService,
    @Optional() @InjectConnection() private readonly conn?: Connection,
    @Optional() private readonly events?: EventsService,
    @Optional() private readonly riderReminders?: DeliveryRiderReminderService,
    @Optional() private readonly proofService?: DeliveryProofService,
    @Optional() private readonly disputeService?: DeliveryDisputeService,
    @Optional() private readonly deliveryReconciliation?: DeliveryReconciliationService,
    @Optional() private readonly deliveryKyc?: DeliveryKycService,
    @Optional() private readonly captainKycCleanup?: CaptainKycCleanupService,
  ) {}

  async onApplicationBootstrap() {
    let names = MAINTENANCE_JOBS.map((job) => job.name);
    if (this.queue.enabled) {
      const parity = await this.queue.verifySchedulerParity();
      if (parity.missing.length) {
        this.logger.error(
          `BullMQ scheduler parity is incomplete; running in-process fallback for: ${parity.missing.join(', ')}`,
        );
        names = parity.missing;
      } else {
        this.logger.log('BullMQ owns recurring maintenance jobs; in-process scheduler is inactive');
        return;
      }
    }
    for (const job of MAINTENANCE_JOBS) {
      if (!names.includes(job.name)) continue;
      this.timers.push(
        setInterval(() => void this.runJob(job.name), job.every).unref(),
      );
    }
    this.logger.log(`In-process maintenance scheduler started for ${names.length} job(s)`);
  }

  onModuleDestroy() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  private async locked(name: string, ttlMs: number, fn: () => Promise<void>) {
    if (!this.conn) {
      await fn();
      return;
    }
    try {
      await withNamedLock(this.conn, name, fn, { ttlMs, waitMs: 500 });
    } catch (e: any) {
      if (e?.status !== 409 && !String(e?.message || '').includes('already running')) {
        this.logger.warn(`${name} lock failed: ${e?.message ?? e}`);
      }
    }
  }

  private async recoverNotifications() {
    if (this.running) return;
    this.running = true;
    try {
      await this.locked('notifications.recover', 55_000, async () => {
        const count = await this.notifications.requeuePending();
        if (count > 0) this.logger.log(`Requeued ${count} pending notification(s)`);
      });
    } catch (e: any) {
      this.logger.warn(`Notification recovery failed: ${e?.message ?? e}`);
    } finally {
      this.running = false;
    }
  }

  private async pruneNotifications() {
    try {
      await this.locked('notifications.retention', 23 * 3600_000, async () => {
        const result = await this.notifications.pruneOldNotifications();
        if (result.deleted > 0) {
          this.logger.log(
            `Notification retention pruned ${result.deleted} row(s) older than ${result.retentionDays} day(s)`,
          );
        }
      });
    } catch (e: any) {
      this.logger.warn(`Notification retention failed: ${e?.message ?? e}`);
    }
  }

  private async processOutbox() {
    try {
      await this.locked('outbox.process', 25_000, async () => {
        const result = await this.outbox.processBatch(50);
        if (result.failed > 0) this.logger.warn(`Outbox: ${result.published} published, ${result.failed} failed`);
      });
    } catch (e: any) {
      this.logger.warn(`Outbox processing failed: ${e?.message ?? e}`);
    }
  }

  private async rebuildCatalogue() {
    try {
      await this.locked('platform.catalogue_rebuild', 9 * 60_000, async () => {
        const result = await this.catalogue.rebuild();
        if (result?.pruned) this.logger.log(`Catalogue projection rebuilt (${result.projected} items, ${result.pruned} pruned)`);
      });
    } catch (e: any) {
      this.logger.warn(`Catalogue rebuild failed: ${e?.message ?? e}`);
    }
  }

  private async reconcileDaily() {
    if (!this.conn) return;
    try {
      await this.locked('finance.reconcile_daily', 23 * 3600_000, async () => {
        const date = new Date(Date.now() - 86400000);
        const companies: string[] = await this.conn!.db.collection('tenants').distinct('companyId');
        for (const companyId of companies.filter(Boolean)) {
          const user: AuthUser = {
            sub: 'scheduler',
            email: 'scheduler@system.local',
            companyId,
            branchIds: [],
            allBranches: true,
            roleIds: [],
            permissions: [],
          };
          const result = await this.finance.bookingReconciliation(user, date.toISOString());
          await this.conn!.db.collection('reconciliationruns').insertOne({
            companyId,
            date: result.date,
            totals: result.totals,
            exceptions: result.exceptions,
            createdAt: new Date(),
          });
        }
      });
    } catch (e: any) {
      this.logger.warn(`Daily reconciliation failed: ${e?.message ?? e}`);
    }
  }

  private async companyIds(): Promise<string[]> {
    if (!this.conn) return [];
    const ids: string[] = await this.conn.db.collection('tenants').distinct('companyId');
    return ids.filter(Boolean);
  }

  private async scanRenewalTasks() {
    try {
      await this.locked('compliance.renewal_tasks', 23 * 3600_000, async () => {
        for (const companyId of await this.companyIds()) {
          await this.compliance.generateRenewalTasksForCompany(companyId, 30);
          const user = {
            sub: 'scheduler', email: 'scheduler@system.local', companyId,
            branchIds: [], allBranches: true, roleIds: [], permissions: [],
          } as AuthUser;
          await this.compliance.escalateOverdueRenewalTasks(user);
        }
      });
    } catch (e: any) {
      this.logger.warn(`Renewal task sweep failed: ${e?.message ?? e}`);
    }
  }

  private async materializeRecurring() {
    try {
      await this.locked('bookings.recurring_materialize', 23 * 3600_000, async () => {
        for (const companyId of await this.companyIds()) {
          const result = await this.recurring.materializeDue(companyId);
          if (result.conflicts.length) {
            this.logger.warn(`Recurring bookings: ${result.conflicts.length} conflict(s) for ${companyId}`);
          }
        }
      });
    } catch (e: any) {
      this.logger.warn(`Recurring materialisation failed: ${e?.message ?? e}`);
    }
  }

  private async scanIncidentSla() {
    if (!this.conn) return;
    try {
      await this.locked('fleet.incident_sla', 14 * 60_000, async () => {
        const now = new Date();
        const filter = {
          status: { $in: ['Open', 'Dispatched'] },
          slaDueAt: { $lt: now },
          slaBreached: { $ne: true },
        };
        const due = await this.conn!.db
          .collection('vehicleincidents')
          .find(filter)
          .limit(200)
          .toArray();
        const result = await this.conn!.db.collection('vehicleincidents').updateMany(filter, {
          $set: { slaBreached: true, escalatedAt: now, status: 'Dispatched' },
        });
        for (const incident of due) {
          if (!incident.companyId) continue;
          this.events?.publish(
            'incident.sla_breached',
            String(incident.companyId),
            {
              incidentId: String(incident._id),
              ticketNumber: incident.ticketNumber,
              vehicleId: incident.vehicleId ? String(incident.vehicleId) : undefined,
              driverId: incident.driverId ? String(incident.driverId) : undefined,
              bookingId: incident.bookingId ? String(incident.bookingId) : undefined,
              branchId: incident.branchId ? String(incident.branchId) : undefined,
              location: incident.location,
              summary: `Incident ${incident.ticketNumber || String(incident._id)} breached its response SLA.`,
            },
            `incident-sla:${String(incident._id)}`,
          );
        }
        if (result.modifiedCount > 0) {
          this.logger.warn(`Incident SLA sweep escalated ${result.modifiedCount} incident(s)`);
        }
      });
    } catch (e: any) {
      this.logger.warn(`Incident SLA sweep failed: ${e?.message ?? e}`);
    }
  }

  private async enforceLifecycles() {
    try {
      await this.locked('billing.lifecycle', 14 * 60_000, async () => {
        const result = await this.billing.enforceAllTenantLifecycles();
        if (result.failed > 0) {
          this.logger.warn(`Tenant lifecycle sweep: ${result.checked} checked, ${result.failed} failed`);
        }
      });
    } catch (e: any) {
      this.logger.warn(`Tenant lifecycle sweep failed: ${e?.message ?? e}`);
    }
  }

  private async markNoShows() {
    try {
      await this.locked('bookings.no_show', 14 * 60_000, async () => {
        const changed = await this.bookings.markOverdueNoShows();
        if (changed > 0) this.logger.log(`No-show sweep: ${changed} booking(s) marked`);
      });
    } catch (e: any) {
      this.logger.warn(`No-show sweep failed: ${e?.message ?? e}`);
    }
  }

  private async sweepAbandonedBookings() {
    try {
      await this.locked('bookings.abandoned_guest', 4 * 60_000, async () => {
        const changed = await this.bookings.sweepAbandonedBookings(
          Number(process.env.GUEST_PAYMENT_TTL_MINUTES || 30),
        );
        if (changed > 0) this.logger.log(`Abandoned guest sweep: ${changed} booking(s) cancelled`);
      });
    } catch (e: any) {
      this.logger.warn(`Abandoned guest sweep failed: ${e?.message ?? e}`);
    }
  }

  private async reconcileAssets() {
    try {
      await this.locked('bookings.asset_reconcile', 9 * 60_000, async () => {
        const result = await this.bookings.reconcileAssets();
        if (result.results?.some((row: any) => row.terminalReleased || row.allocationsBackfilled || row.driversRepaired)) {
          this.logger.log(
            `Asset reconciliation: ${result.companies} tenant(s), ${result.results.reduce((n: number, row: any) => n + row.terminalReleased, 0)} terminal, ${result.results.reduce((n: number, row: any) => n + row.allocationsBackfilled, 0)} backfilled`,
          );
        }
      });
    } catch (e: any) {
      this.logger.warn(`Asset reconciliation failed: ${e?.message ?? e}`);
    }
  }

  private async reconcilePilot() {
    if (!this.conn) return;
    try {
      await this.locked('pilot.reconcile_daily', 23 * 3600_000, async () => {
        const companyIds: string[] = await this.conn!.db
          .collection('tenants')
          .distinct('companyId', { status: { $in: ['trial_active', 'active', 'past_due'] } });
        for (const companyId of companyIds.filter(Boolean)) {
          const report: any = await this.pilot.reconcile(companyId, 'scheduler');
          if (!report?.passed) {
            this.logger.warn(
              `Pilot reconciliation failed for ${companyId}: ${JSON.stringify(report?.metrics ?? {})}`,
            );
          }
        }
      });
    } catch (e: any) {
      this.logger.warn(`Pilot reconciliation failed: ${e?.message ?? e}`);
    }
  }

  /** Entry point used by the durable BullMQ scheduler when Redis is enabled. */
  async runJob(name: string): Promise<any> {
    switch (name) {
      case 'notification-recovery':
        return this.recoverNotifications();
      case 'notification-retention':
        return this.pruneNotifications();
      case 'outbox':
        return this.processOutbox();
      case 'catalogue-rebuild':
        return this.rebuildCatalogue();
      case 'finance-reconcile':
        return this.reconcileDaily();
      case 'renewal-tasks':
        return this.scanRenewalTasks();
      case 'recurring-materialize':
        return this.materializeRecurring();
      case 'incident-sla':
        return this.scanIncidentSla();
      case 'tenant-lifecycle':
        return this.enforceLifecycles();
      case 'no-show':
        return this.markNoShows();
      case 'document-expiry':
        return this.scanDocumentExpiries();
      case 'abandoned-bookings':
        return this.sweepAbandonedBookings();
      case 'asset-reconcile':
        return this.reconcileAssets();
      case 'pilot-reconcile':
        return this.reconcilePilot();
      case 'revenue-snapshot':
        return this.snapshotRevenue();
      case 'customer-health':
        return this.recomputeCustomerHealth();
      case 'contract-renewals':
        return this.remindContractRenewals();
      case 'privacy-retention':
        return this.runPrivacyRetention();
      case 'meta-lead-retry':
        return this.retryMetaLeadEvents();
      case 'maintenance-preventive':
        return this.generatePreventiveWorkOrders();
      case 'tenant-usage-snapshot':
        return this.snapshotTenantUsage();
      case 'audit-verify':
        return this.verifyAuditChains();
      case 'approval-reminders':
        return this.sendApprovalReminders();
      case 'approval-digest':
        return this.sendApprovalDigest();
      case 'booking-reminders':
        return this.runBookingReminders();
      case 'invoice-overdue':
        return this.runInvoiceOverdue();
      case 'subscription-renewals':
        return this.runSubscriptionRenewals();
      case 'rewards-expiring':
        return this.runRewardsExpiring();
      case 'delivery-rider-reminders':
        return this.runDeliveryRiderReminders();
      case 'delivery-proof-cleanup':
        return this.runDeliveryProofCleanup();
      case 'delivery-dispute-sla':
        return this.runDeliveryDisputeSla();
      case 'delivery-outbox-replay':
        return this.runDeliveryOutboxReplay();
      case 'delivery-payout-reconcile':
        return this.runDeliveryPayoutReconciliation();
      case 'delivery-cod-reconcile':
        return this.runDeliveryCodReconciliation();
      case 'delivery-kyc-maintenance':
        return this.runDeliveryKycMaintenance();
      case 'captain-kyc-cleanup':
        return this.runCaptainKycCleanup();
      default:
        throw new Error(`Unknown maintenance job: ${name}`);
    }
  }

  private async runDeliveryOutboxReplay() {
    if (!this.deliveryReconciliation) return;
    try {
      await this.locked('delivery.outbox_replay', 14 * 60_000, async () => {
        const result = await this.deliveryReconciliation!.runOutboxReplay();
        if (result.replayed > 0) {
          this.logger.log(
            `Delivery outbox replay requeued ${result.replayed} dead event(s) across ${result.companies} tenant(s)`,
          );
        }
        if (result.errors > 0) {
          this.logger.warn(`Delivery outbox replay had ${result.errors} tenant error(s)`);
        }
      });
    } catch (e: any) {
      this.logger.warn(`Delivery outbox replay failed: ${e?.message ?? e}`);
    }
  }

  private async runDeliveryPayoutReconciliation() {
    if (!this.deliveryReconciliation) return;
    try {
      await this.locked('delivery.payout_reconcile', 55 * 60_000, async () => {
        const result = await this.deliveryReconciliation!.runPayoutReconciliation();
        if (result.mismatchCount > 0) {
          this.logger.warn(
            `Delivery payout reconciliation mismatches: ${result.mismatchCount} across ${result.mismatchBatches}/${result.batches} batch(es)`,
          );
        } else if (result.errors > 0) {
          this.logger.warn(
            `Delivery payout reconciliation errors: ${result.errors} of ${result.companies} tenant(s)`,
          );
        }
      });
    } catch (e: any) {
      this.logger.warn(`Delivery payout reconciliation failed: ${e?.message ?? e}`);
    }
  }

  private async runDeliveryCodReconciliation() {
    if (!this.deliveryReconciliation) return;
    try {
      await this.locked('delivery.cod_reconcile', 55 * 60_000, async () => {
        const result = await this.deliveryReconciliation!.runCodReconciliation();
        if (result.skipped) return;
        if (result.mismatchCount > 0) {
          this.logger.warn(
            `Delivery COD reconciliation mismatches: ${result.mismatchCount} (collections ${result.collectionMismatches}, remittances ${result.remittanceMismatches})`,
          );
        } else if (result.errors > 0) {
          this.logger.warn(
            `Delivery COD reconciliation errors: ${result.errors} of ${result.companies} tenant(s)`,
          );
        }
      });
    } catch (e: any) {
      this.logger.warn(`Delivery COD reconciliation failed: ${e?.message ?? e}`);
    }
  }

  private async runDeliveryKycMaintenance() {
    if (!this.deliveryKyc) return;
    try {
      await this.locked('delivery.kyc_maintenance', 14 * 60_000, async () => {
        const result = await this.deliveryKyc!.runMaintenance();
        if (
          result.manualReviewBreached > 0 ||
          result.rechecked > 0 ||
          result.failed > 0
        ) {
          this.logger.log(
            `Delivery KYC maintenance: reviewDue=${result.manualReviewDue} reviewBreached=${result.manualReviewBreached} recheck=${result.rechecked}/${result.recheckScanned} failed=${result.failed}`,
          );
        }
      });
    } catch (e: any) {
      this.logger.warn(`Delivery KYC maintenance failed: ${e?.message ?? e}`);
    }
  }

  private async runCaptainKycCleanup() {
    if (!this.captainKycCleanup) return undefined;
    let result: any;
    try {
      await this.locked('captain_kyc.cleanup', 23 * 3600_000, async () => {
        result = await this.captainKycCleanup!.cleanupExpiredUnverifiedKyc();
      });
    } catch (e: any) {
      this.logger.warn(`Pilot KYC TTL cleanup failed: ${e?.message ?? e}`);
    }
    return result;
  }

  private async runDeliveryDisputeSla() {
    if (!this.disputeService) return;
    try {
      await this.locked('delivery.dispute_sla', 14 * 60_000, async () => {
        const result = await this.disputeService!.sweepBreachedSla();
        if (result.breached > 0) {
          this.logger.warn(
            `Delivery dispute SLA sweep escalated ${result.breached} dispute(s) (${result.escalated} admin notification(s))`,
          );
        }
      });
    } catch (e: any) {
      this.logger.warn(`Delivery dispute SLA sweep failed: ${e?.message ?? e}`);
    }
  }

  private async runDeliveryProofCleanup() {
    if (!this.proofService) return;
    try {
      await this.locked('delivery.proof_cleanup', 5 * 3600_000, async () => {
        const result = await this.proofService!.cleanupOrphanedMedia();
        if (result.deleted > 0 || result.failed > 0) {
          this.logger.log(
            `Delivery proof cleanup: ${result.deleted} deleted, ${result.filesDeleted} file(s), ${result.failed} failed (scanned ${result.scanned})`,
          );
        }
      });
    } catch (e: any) {
      this.logger.warn(`Delivery proof cleanup failed: ${e?.message ?? e}`);
    }
  }

  private async runDeliveryRiderReminders() {
    if (!this.riderReminders) return;
    try {
      await this.locked('delivery.rider_reminders', 5 * 3600_000, async () => {
        const result = await this.riderReminders.run();
        if (result.dispatched > 0 || result.duplicates > 0) {
          this.logger.log(
            `Delivery rider reminders: ${result.documentNotifications} document, ${result.subscriptionNotifications} subscription, ${result.expiredNotifications} expired dispatched (${result.duplicates} duplicate)`,
          );
        }
      });
    } catch (e: any) {
      this.logger.warn(`Delivery rider reminders failed: ${e?.message ?? e}`);
    }
  }

  private async runBookingReminders() {
    try {
      await this.locked('notifications.booking_reminders', 14 * 60_000, async () => {
        const result = await this.tasks.runGlobalBookingReminders();
        if (result.notified) {
          this.logger.log(`Booking reminders: ${result.notified} scheduled booking(s)`);
        }
      });
    } catch (e: any) {
      this.logger.warn(`Booking reminder sweep failed: ${e?.message ?? e}`);
    }
  }

  private async runInvoiceOverdue() {
    try {
      await this.locked('notifications.invoice_overdue', 6 * 3600_000, async () => {
        const result = await this.tasks.runGlobalInvoicesOverdue();
        if (result.notified) {
          this.logger.log(`Invoice overdue reminders: ${result.notified} invoice(s)`);
        }
      });
    } catch (e: any) {
      this.logger.warn(`Invoice overdue sweep failed: ${e?.message ?? e}`);
    }
  }

  private async runSubscriptionRenewals() {
    try {
      await this.locked('notifications.subscription_renewals', 6 * 3600_000, async () => {
        const result = await this.tasks.runGlobalSubscriptionRenewals();
        if (result.notified) {
          this.logger.log(`Subscription renewal reminders: ${result.notified} subscription(s)`);
        }
      });
    } catch (e: any) {
      this.logger.warn(`Subscription renewal sweep failed: ${e?.message ?? e}`);
    }
  }

  private async runRewardsExpiring() {
    try {
      await this.locked('notifications.rewards_expiring', 23 * 3600_000, async () => {
        const result = await this.tasks.runGlobalRewardsExpiring();
        if (result.notified) {
          this.logger.log(`Reward expiry reminders: ${result.notified} customer(s)`);
        }
      });
    } catch (e: any) {
      this.logger.warn(`Reward expiry sweep failed: ${e?.message ?? e}`);
    }
  }

  private async scanDocumentExpiries() {
    try {
      const result = await this.tasks.runGlobalDocumentExpiry();
      if (result.notified > 0) {
        this.logger.log(`Document expiry sweep: ${result.notified} alert(s)`);
      }
    } catch (e: any) {
      this.logger.warn(`Document expiry sweep failed: ${e?.message ?? e}`);
    }
  }

  private async recomputeCustomerHealth() {
    if (!this.conn) return;
    await this.locked('customers.health_recompute', 23 * 3600_000, async () => {
      for (const companyId of await this.companyIds()) {
        const result = await this.customerSuccess.recomputeCompany(companyId);
        if (result.customers) {
          this.logger.log(
            `Customer health recomputed for ${companyId}: ${result.customers} customers (${result.atRisk} at-risk, ${result.churned} churned)`,
          );
        }
      }
    }).catch((e) => this.logger.warn(`Customer health recompute failed: ${e?.message ?? e}`));
  }

  private async remindContractRenewals() {
    await this.locked('platform.contract_renewals', 23 * 3600_000, async () => {
      const result = await this.superadmin.runContractRenewalReminders();
      if (result.reminders || result.expired) {
        this.logger.log(
          `Contract renewals: ${result.reminders} reminder(s), ${result.expired} expired`,
        );
      }
    }).catch((e) => this.logger.warn(`Contract renewal sweep failed: ${e?.message ?? e}`));
  }

  private async runPrivacyRetention() {
    await this.locked('platform.privacy_retention', 23 * 3600_000, async () => {
      for (const companyId of await this.companyIds()) {
        const result = await this.privacy.runRetentionForCompany(companyId);
        if (result.deleted) {
          this.logger.log(
            `Privacy retention deleted ${result.deleted} item(s) for ${companyId} under owner sign-off`,
          );
        } else if (result.preview?.total) {
          this.logger.log(
            `Privacy retention dry-run for ${companyId}: ${result.preview.total} item(s), ${result.preview.legalHoldSkipped} legal-hold skipped`,
          );
        }
      }
    }).catch((e) => this.logger.warn(`Privacy retention sweep failed: ${e?.message ?? e}`));
  }

  private async retryMetaLeadEvents() {
    await this.locked('meta.leads_retry', 14 * 60_000, async () => {
      const result = await this.metaWebhook.retryPendingAllCompanies();
      if (result.created > 0) {
        this.logger.log(`Meta lead retry created ${result.created} lead(s) of ${result.retried} event(s)`);
      }
    }).catch((e) => this.logger.warn(`Meta lead retry failed: ${e?.message ?? e}`));
  }

  private async generatePreventiveWorkOrders() {
    await this.locked('fleet.preventive_maintenance', 23 * 3600_000, async () => {
      for (const companyId of await this.companyIds()) {
        const result = await this.fleetOps.generateDueWorkOrdersForCompany(companyId);
        if (result.generated) {
          this.logger.log(
            `Preventive maintenance for ${companyId}: ${result.generated} work order(s), ${result.skipped} skipped`,
          );
        }
      }
    }).catch((e) => this.logger.warn(`Preventive maintenance sweep failed: ${e?.message ?? e}`));
  }

  private async snapshotTenantUsage() {
    await this.locked('platform.tenant_usage_snapshot', 23 * 3600_000, async () => {
      const result = await this.superadmin.snapshotTenantUsage();
      if (result.snapshots) this.logger.log(`Tenant usage snapshots written: ${result.snapshots}`);
    }).catch((e) => this.logger.warn(`Tenant usage snapshot failed: ${e?.message ?? e}`));
  }

  private async snapshotRevenue() {    try {
      await this.locked('platform.revenue_snapshot', 23 * 3600_000, async () => {
        await this.superadmin.generateRevenueSnapshot(undefined, 'scheduler');
        this.logger.log('Revenue snapshot upserted');
      });
    } catch (e: any) {
      this.logger.warn(`Revenue snapshot failed: ${e?.message ?? e}`);
    }
  }

  private async sendApprovalReminders() {
    try {
      await this.locked('platform.approval_reminders', 30 * 60_000, async () => {
        const result = await this.approvals.sendOverdueReminders();
        if (result.notifications || result.emailNotifications) {
          this.logger.log(
            `Approval reminders: ${result.notifications} in-app, ${result.emailNotifications} email, ${result.escalated} escalated`,
          );
        }
      });
    } catch (e: any) {
      this.logger.warn(`Approval reminders failed: ${e?.message ?? e}`);
    }
  }

  private async sendApprovalDigest() {
    try {
      await this.locked('platform.approval_digest', 12 * 3600_000, async () => {
        const result = await this.approvals.sendApprovalDigest();
        if (result.digests || result.emailDigests) {
          this.logger.log(
            `Approval digest: ${result.digests} in-app, ${result.emailDigests} email`,
          );
        }
      });
    } catch (e: any) {
      this.logger.warn(`Approval digest failed: ${e?.message ?? e}`);
    }
  }

  private async verifyAuditChains() {
    try {
      await this.locked('platform.audit_chain_verify', 12 * 3600_000, async () => {
        const results = await this.auditLog.verifyAllCompanies();
        const failed = results.filter((row) => !row.valid);
        if (failed.length) {
          for (const row of failed) {
            this.logger.error(`Audit chain invalid for ${row.companyId} at ${row.brokenAt}`);
          }
        } else {
          this.logger.log(`Audit chains verified for ${results.length} tenant(s)`);
        }
      });
    } catch (e: any) {
      this.logger.warn(`Audit chain verification failed: ${e?.message ?? e}`);
    }
  }
}

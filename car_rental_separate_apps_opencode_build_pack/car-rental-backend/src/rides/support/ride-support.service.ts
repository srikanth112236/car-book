import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { MalwareScannerService } from '../../uploads/malware-scanner.service';
import { StorageProvider } from '../../uploads/storage.provider';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import {
  createDoc,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
} from '../rides/ride-store.utils';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import { isRideFeatureEnabled } from '../security/rides-feature-flags';
import {
  RIDE_SUPPORT_CATEGORIES,
  RIDE_SUPPORT_MAX_DESCRIPTION_LENGTH,
  RIDE_SUPPORT_MAX_EVENTS,
  RIDE_SUPPORT_MAX_MESSAGES,
  RIDE_SUPPORT_MAX_SUBJECT_LENGTH,
  RIDE_SUPPORT_OPEN_STATUSES,
  RIDE_SUPPORT_TERMINAL_STATUSES,
  applySupportPriorityChange,
  canTransitionSupportStatus,
  computeSupportSlaDueDates,
  computeSupportSlaSnapshot,
  evaluateSupportSlaBreach,
  normalizeSupportAttachmentInput,
  normalizeSupportCategory,
  normalizeSupportPriority,
  normalizeSupportStatus,
  pauseSupportSla,
  resolveRideSupportConfig,
  resumeSupportSla,
  validateSupportMessageInput,
  type NormalizedSupportAttachment,
  type RideSupportConfig,
  type RideSupportPriority,
  type RideSupportRequesterType,
  type RideSupportStatus,
} from './ride-support.rules';
import {
  RideSupportTicket,
  type RideSupportTicketDocument,
} from './schemas/ride-support-ticket.schema';

/**
 * Local Rides support SLA & ticketing service (P2.4).
 *
 * - Customer/captain tickets are requester-owned and tenant scoped; admins
 *   operate a tenant queue with assignment, status/priority updates, replies,
 *   escalation and metrics by tenant/category.
 * - SLA timers follow server priority targets; `waiting_on_customer` can pause
 *   the timer per policy and a requester response resumes timers by extending
 *   due dates by the paused duration.
 * - Every lifecycle transition appends a timeline event and audit log.
 * - Attachments are validated (MIME/ext/magic bytes/size/count), malware
 *   scanned, stored privately via StorageProvider and returned as signed
 *   expiring URLs. Base64 bytes are never persisted in Mongo.
 */

export const RIDE_SUPPORT_AUDIT_ACTIONS = {
  created: 'rides.support.ticket_created',
  requesterMessage: 'rides.support.requester_message',
  staffMessage: 'rides.support.staff_message',
  attachmentAdded: 'rides.support.attachment_added',
  firstResponse: 'rides.support.first_response',
  statusChanged: 'rides.support.status_changed',
  assigned: 'rides.support.assigned',
  priorityChanged: 'rides.support.priority_changed',
  escalated: 'rides.support.escalated',
  autoEscalated: 'rides.support.auto_escalated',
  resolution: 'rides.support.resolved',
  reopened: 'rides.support.reopened',
  closed: 'rides.support.closed',
  slaPaused: 'rides.support.sla_paused',
  slaResumed: 'rides.support.sla_resumed',
  slaBreached: 'rides.support.sla_breached',
} as const;

export interface RideSupportOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

interface SupportActor {
  type: 'customer' | 'rider' | 'support' | 'system';
  id?: string;
}

interface PlanEvent {
  type: string;
  actorType: string;
  actorId?: string;
  text?: string;
  fromStatus?: string;
  toStatus?: string;
  metadata?: Record<string, any>;
}

interface PlanAudit {
  action: string;
  actorId?: string;
  entity?: string;
  entityId?: string;
  after?: Record<string, any>;
}

interface PlanResult {
  set: Record<string, any>;
  events: PlanEvent[];
  audits: PlanAudit[];
}

const EMPTY_PLAN: PlanResult = { set: {}, events: [], audits: [] };

function clean(value: unknown, maxLength = 4000): string {
  return String(value ?? '').trim().slice(0, maxLength);
}

function intOr0(value: unknown): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function timeOf(value: unknown, fallback = 0): number {
  if (!value) return fallback;
  const date = value instanceof Date ? value : new Date(String(value));
  const ms = date.getTime();
  return Number.isFinite(ms) ? ms : fallback;
}

function randomId(prefix: string, now: Date): string {
  return `${prefix}_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
}

function round2(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

@Injectable()
export class RideSupportService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RideSupportService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @InjectModel(RideSupportTicket.name)
    private readonly tickets: Model<RideSupportTicketDocument>,
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    private readonly scanner: MalwareScannerService,
    private readonly storage: StorageProvider,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  onModuleInit(): void {
    if (this.timer) return;
    const intervalMs = resolveRideSupportConfig(process.env).tickIntervalMs;
    this.timer = setInterval(() => {
      void this.runSlaSweep(new Date(), process.env).catch((error: any) => {
        this.logger.warn(`support SLA sweep failed: ${error?.message ?? error}`);
      });
    }, intervalMs);
    (this.timer as any).unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async writeAudit(entry: Record<string, any>): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry as any);
    } catch {
      /* audit best-effort; lifecycle state still returns */
    }
  }

  private notFound(ticketId?: string): NotFoundException {
    return new NotFoundException({
      code: 'RIDE_SUPPORT_TICKET_NOT_FOUND',
      message: 'Support ticket not found',
      ...(ticketId ? { ticketId } : {}),
    });
  }

  private conflict(code: string, reasonCode: string, message: string, extra: Record<string, any> = {}) {
    return new ConflictException({ code, reasonCode, message, ...extra });
  }

  private invalid(reasonCode: string, message: string): BadRequestException {
    return new BadRequestException({ code: 'RIDE_SUPPORT_INVALID', reasonCode, message });
  }

  private customerScope(customer: RideCustomerPrincipal): { companyId: string; requesterId: string } {
    const companyId = clean(customer?.companyId);
    const requesterId = clean(customer?.customerId);
    if (!companyId || !requesterId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    return { companyId, requesterId };
  }

  private riderScope(rider: RideRiderPrincipal): { companyId: string; requesterId: string } {
    const companyId = clean((rider as any)?.companyId);
    const requesterId = clean((rider as any)?.riderId);
    if (!companyId || !requesterId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    return { companyId, requesterId };
  }

  private adminScope(user: AuthUser): { companyId: string; actorId: string } {
    const companyId = clean(user?.companyId);
    if (!companyId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    }
    const actorId = clean((user as any)?.sub || (user as any)?.email || user?.name || 'admin', 160) || 'admin';
    return { companyId, actorId };
  }

  private isPlatformMetricsUser(user: AuthUser): boolean {
    return (
      (user as any)?.isPlatformSuperAdmin === true ||
      String(user?.role ?? '').trim().toUpperCase() === 'SUPERADMIN'
    );
  }

  private attachmentDto(
    companyId: string,
    attachment: Record<string, any>,
    now: Date,
    config: RideSupportConfig,
  ): Record<string, any> {
    const fileRef = clean(attachment.fileRef, 400);
    let url: string | undefined;
    let urlExpiresAt: string | undefined;
    if (fileRef) {
      const expSec = Math.floor(now.getTime() / 1000) + config.attachmentUrlTtlSec;
      const storage: any = this.storage as any;
      if (typeof storage?.signedPrivateUrl === 'function') {
        try {
          url = String(storage.signedPrivateUrl(fileRef, expSec, companyId));
          urlExpiresAt = new Date(expSec * 1000).toISOString();
        } catch {
          url = undefined;
        }
      }
    }
    if (!url && attachment.url) url = String(attachment.url);
    return {
      attachmentId: String(attachment.attachmentId ?? ''),
      fileName: String(attachment.fileName ?? ''),
      mimeType: String(attachment.mimeType ?? ''),
      sizeBytes: Math.max(1, intOr0(attachment.sizeBytes)),
      sha256: String(attachment.sha256 ?? ''),
      scanStatus: String(attachment.scanStatus ?? 'clean'),
      uploadedByType: String(attachment.uploadedByType ?? 'customer'),
      uploadedAt: iso(attachment.uploadedAt) ?? now.toISOString(),
      ...(url ? { url } : {}),
      ...(urlExpiresAt ? { urlExpiresAt } : {}),
    };
  }

  private messageDto(
    companyId: string,
    message: Record<string, any>,
    now: Date,
    config: RideSupportConfig,
  ): Record<string, any> {
    return {
      messageId: String(message.messageId ?? ''),
      senderType: String(message.senderType ?? 'customer'),
      ...(message.senderId ? { senderId: String(message.senderId) } : {}),
      ...(message.text ? { text: String(message.text) } : {}),
      attachments: (Array.isArray(message.attachments) ? message.attachments : []).map(
        (attachment: any) => this.attachmentDto(companyId, attachment, now, config),
      ),
      createdAt: iso(message.createdAt) ?? now.toISOString(),
    };
  }

  private eventDto(event: Record<string, any>, now: Date): Record<string, any> {
    return {
      eventId: String(event.eventId ?? ''),
      type: String(event.type ?? 'status_changed'),
      actorType: String(event.actorType ?? 'system'),
      ...(event.actorId ? { actorId: String(event.actorId) } : {}),
      ...(event.text ? { text: String(event.text) } : {}),
      ...(event.fromStatus ? { fromStatus: String(event.fromStatus) } : {}),
      ...(event.toStatus ? { toStatus: String(event.toStatus) } : {}),
      ...(event.metadata && typeof event.metadata === 'object' ? { metadata: event.metadata } : {}),
      createdAt: iso(event.createdAt) ?? now.toISOString(),
    };
  }

  private countAttachments(row: Record<string, any>): number {
    const messages = Array.isArray(row?.messages) ? row.messages : [];
    return messages.reduce(
      (sum: number, message: any) =>
        sum + (Array.isArray(message?.attachments) ? message.attachments.length : 0),
      0,
    );
  }

  private toSummaryDto(
    row: Record<string, any>,
    now: Date,
    config: RideSupportConfig,
  ): Record<string, any> {
    const snapshot = computeSupportSlaSnapshot(row, now, config);
    const messages = Array.isArray(row.messages) ? row.messages : [];
    const lastMessage = messages.length ? messages[messages.length - 1] : null;
    return {
      ticketId: String(row.ticketId ?? ''),
      companyId: String(row.companyId ?? ''),
      requesterType: String(row.requesterType ?? 'customer'),
      requesterId: String(row.requesterId ?? ''),
      ...(row.customerId ? { customerId: String(row.customerId) } : {}),
      ...(row.riderId ? { riderId: String(row.riderId) } : {}),
      ...(row.rideId ? { rideId: String(row.rideId) } : {}),
      subject: String(row.subject ?? ''),
      category: String(row.category ?? 'other'),
      priority: String(row.priority ?? 'medium'),
      status: String(row.status ?? 'open'),
      ...(row.assignee ? { assignee: String(row.assignee) } : {}),
      ...(iso(row.assignedAt) ? { assignedAt: iso(row.assignedAt) } : {}),
      firstResponseDueAt: iso(row.firstResponseDueAt) ?? '',
      resolutionDueAt: iso(row.resolutionDueAt) ?? '',
      ...(snapshot.dueAt ? { slaDueAt: snapshot.dueAt } : {}),
      slaPaused: snapshot.paused,
      slaBreached: snapshot.breached,
      firstResponseBreached: snapshot.firstResponseBreached,
      resolutionBreached: snapshot.resolutionBreached,
      escalationLevel: Math.max(0, intOr0(row.escalationLevel)),
      reopenedCount: Math.max(0, intOr0(row.reopenedCount)),
      messageCount: messages.length,
      attachmentCount: this.countAttachments(row),
      ...(iso(lastMessage?.createdAt) ? { lastMessageAt: iso(lastMessage?.createdAt) } : {}),
      sla: {
        ...(snapshot.dueAt ? { dueAt: snapshot.dueAt } : {}),
        ...(snapshot.firstResponseDueAt ? { firstResponseDueAt: snapshot.firstResponseDueAt } : {}),
        ...(snapshot.resolutionDueAt ? { resolutionDueAt: snapshot.resolutionDueAt } : {}),
        ...(snapshot.firstRespondedAt ? { firstRespondedAt: snapshot.firstRespondedAt } : {}),
        ...(snapshot.resolvedAt ? { resolvedAt: snapshot.resolvedAt } : {}),
        paused: snapshot.paused,
        ...(snapshot.pausedAt ? { pausedAt: snapshot.pausedAt } : {}),
        pausedTotalMs: snapshot.pausedTotalMs,
        firstResponseBreached: snapshot.firstResponseBreached,
        resolutionBreached: snapshot.resolutionBreached,
        breached: snapshot.breached,
        state: snapshot.state,
        remainingMs: snapshot.remainingMs,
      },
      createdAt: iso(row.createdAt) ?? now.toISOString(),
      updatedAt: iso(row.updatedAt) ?? now.toISOString(),
    };
  }

  private toTicketDto(
    row: Record<string, any>,
    now: Date,
    config: RideSupportConfig,
  ): Record<string, any> {
    const summary = this.toSummaryDto(row, now, config);
    return {
      ...summary,
      description: String(row.description ?? ''),
      ...(iso(row.firstRespondedAt) ? { firstRespondedAt: iso(row.firstRespondedAt) } : {}),
      ...(iso(row.resolvedAt) ? { resolvedAt: iso(row.resolvedAt) } : {}),
      ...(iso(row.closedAt) ? { closedAt: iso(row.closedAt) } : {}),
      ...(iso(row.escalatedAt) ? { escalatedAt: iso(row.escalatedAt) } : {}),
      ...(row.escalatedBy ? { escalatedBy: String(row.escalatedBy) } : {}),
      ...(row.escalationReason ? { escalationReason: String(row.escalationReason) } : {}),
      ...(iso(row.slaPausedAt) ? { slaPausedAt: iso(row.slaPausedAt) } : {}),
      slaPausedTotalMs: Math.max(0, intOr0(row.slaPausedTotalMs)),
      messages: (Array.isArray(row.messages) ? row.messages : []).map((message: any) =>
        this.messageDto(String(row.companyId), message, now, config),
      ),
      events: (Array.isArray(row.events) ? row.events : []).map((event: any) =>
        this.eventDto(event, now),
      ),
    };
  }

  private async loadRideForRequester(
    companyId: string,
    requesterType: RideSupportRequesterType,
    requesterId: string,
    rideIdInput: string,
  ): Promise<any> {
    const rideId = clean(rideIdInput, 120);
    if (!rideId) throw this.invalid('INVALID_RIDE_ID', 'rideId must not be empty');
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({
        code: 'RIDE_SUPPORT_RIDE_NOT_FOUND',
        message: 'Linked ride not found for this account',
        rideId,
      });
    }
    const ownerId =
      requesterType === 'customer'
        ? clean(ride.customerId, 120)
        : clean((ride as any).assignment?.riderId ?? (ride as any).riderId, 120);
    if (!ownerId || ownerId !== requesterId) {
      throw new NotFoundException({
        code: 'RIDE_SUPPORT_RIDE_NOT_FOUND',
        message: 'Linked ride not found for this account',
        rideId,
      });
    }
    return ride;
  }

  private async prepareAttachments(
    raw: unknown,
    uploadedByType: 'customer' | 'rider' | 'support',
    companyId: string,
    config: RideSupportConfig,
    now: Date,
    existingTotal = 0,
  ): Promise<Record<string, any>[]> {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) {
      throw new BadRequestException({
        code: 'RIDE_SUPPORT_ATTACHMENT_INVALID',
        message: 'attachments must be an array',
      });
    }
    if (raw.length === 0) return [];
    if (raw.length > config.attachmentsPerMessage) {
      throw new BadRequestException({
        code: 'RIDE_SUPPORT_ATTACHMENT_LIMIT',
        reasonCode: 'TOO_MANY_ATTACHMENTS',
        message: `At most ${config.attachmentsPerMessage} attachments are allowed per message`,
        maxAttachments: config.attachmentsPerMessage,
      });
    }
    if (existingTotal + raw.length > config.maxTotalAttachments) {
      throw new BadRequestException({
        code: 'RIDE_SUPPORT_ATTACHMENT_LIMIT',
        reasonCode: 'TOTAL_ATTACHMENT_LIMIT',
        message: `At most ${config.maxTotalAttachments} attachments are allowed per ticket`,
        maxTotalAttachments: config.maxTotalAttachments,
      });
    }
    const normalized: NormalizedSupportAttachment[] = raw.map((item: any) =>
      normalizeSupportAttachmentInput(item, config.attachmentMaxBytes),
    );
    const storedRefs: string[] = [];
    const cleanup = async () => {
      for (const ref of storedRefs) {
        try {
          await this.storage.deleteFile(ref);
        } catch {
          /* best-effort cleanup */
        }
      }
    };
    const results: Record<string, any>[] = [];
    for (const item of normalized) {
      try {
        await this.scanner.assertClean(item.buffer, item.fileName, item.mimeType);
      } catch (error: any) {
        await cleanup();
        if (error instanceof ServiceUnavailableException) throw error;
        throw new BadRequestException({
          code: 'RIDE_SUPPORT_ATTACHMENT_REJECTED',
          reasonCode: 'MALWARE_SCAN_REJECTED',
          message: error?.message || 'Attachment rejected by malware scan',
          fileName: item.fileName,
        });
      }
      let stored: any;
      try {
        stored = await this.storage.savePrivate(
          item.buffer,
          item.fileName,
          item.mimeType,
          'support',
          config.attachmentUrlTtlSec,
          companyId,
        );
      } catch (error: any) {
        await cleanup();
        throw new ServiceUnavailableException({
          code: 'RIDE_SUPPORT_ATTACHMENT_STORAGE_FAILED',
          message: 'Attachment storage is unavailable; try again',
        });
      }
      if (stored?.fileRef) storedRefs.push(String(stored.fileRef));
      results.push({
        attachmentId: randomId('rsa', now),
        fileName: item.fileName,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
        scanStatus: 'clean',
        fileRef: String(stored?.fileRef ?? ''),
        url: stored?.url,
        uploadedByType,
        uploadedAt: now,
      });
    }
    return results;
  }

  private async cleanupAttachmentRefs(attachments: Record<string, any>[]): Promise<void> {
    for (const attachment of attachments ?? []) {
      if (!attachment?.fileRef) continue;
      try {
        await this.storage.deleteFile(String(attachment.fileRef));
      } catch {
        /* best-effort cleanup */
      }
    }
  }

  private eventDraft(
    type: string,
    actor: SupportActor,
    now: Date,
    extra: Partial<PlanEvent> = {},
  ): PlanEvent {
    return {
      type,
      actorType: actor.type,
      ...(actor.id ? { actorId: actor.id } : {}),
      ...extra,
    };
  }

  private materializeEvents(fresh: Record<string, any>, events: PlanEvent[], now: Date): Record<string, any>[] {
    const existing = Array.isArray(fresh.events) ? fresh.events : [];
    const added = (events ?? []).map((event) => ({
      eventId: randomId('rse', now),
      type: event.type,
      actorType: event.actorType,
      ...(event.actorId ? { actorId: event.actorId } : {}),
      ...(event.text ? { text: event.text } : {}),
      ...(event.fromStatus ? { fromStatus: event.fromStatus } : {}),
      ...(event.toStatus ? { toStatus: event.toStatus } : {}),
      ...(event.metadata ? { metadata: event.metadata } : {}),
      createdAt: now,
    }));
    return [...existing, ...added].slice(-RIDE_SUPPORT_MAX_EVENTS);
  }

  private mergePlan(base: PlanResult, next: PlanResult): PlanResult {
    return {
      set: { ...base.set, ...next.set },
      events: [...base.events, ...next.events],
      audits: [...base.audits, ...next.audits],
    };
  }

  private planStatusChange(
    fresh: Record<string, any>,
    nextStatus: RideSupportStatus,
    now: Date,
    config: RideSupportConfig,
    actor: SupportActor,
    working: Record<string, any> = fresh,
  ): PlanResult {
    const fromStatus = String(fresh.status ?? 'open') as RideSupportStatus;
    if (nextStatus === fromStatus) return { set: {}, events: [], audits: [] };
    if (!canTransitionSupportStatus(fromStatus, nextStatus)) {
      throw this.conflict(
        'RIDE_SUPPORT_INVALID_TRANSITION',
        'INVALID_STATUS_TRANSITION',
        `Cannot transition support ticket from ${fromStatus} to ${nextStatus}`,
        { ticketId: String(fresh.ticketId ?? ''), fromStatus, toStatus: nextStatus },
      );
    }
    const plan: PlanResult = { set: {}, events: [], audits: [] };
    const set = plan.set;
    set.status = nextStatus;

    // First support response (or resolution/queue action) stamps the first-response event.
    if (
      !fresh.firstRespondedAt &&
      actor.type === 'support' &&
      ['in_progress', 'waiting_on_customer', 'resolved', 'escalated'].includes(nextStatus)
    ) {
      const firstDue = timeOf(fresh.firstResponseDueAt, 0);
      const breached = Boolean(firstDue && now.getTime() > firstDue);
      set.firstRespondedAt = now;
      set.firstResponseBreached = breached || fresh.firstResponseBreached === true;
      plan.events.push(
        this.eventDraft('first_response', actor, now, {
          text: 'Support responded',
          metadata: { breached: Boolean(set.firstResponseBreached) },
        }),
      );
      plan.audits.push({
        action: RIDE_SUPPORT_AUDIT_ACTIONS.firstResponse,
        actorId: actor.id,
        entity: 'rides.support_ticket',
        entityId: String(fresh.ticketId ?? ''),
        after: { firstRespondedAt: now.toISOString(), firstResponseBreached: Boolean(set.firstResponseBreached) },
      });
    }

    // Pause/resume SLA per policy.
    if (nextStatus === 'waiting_on_customer' && working.slaPaused !== true) {
      const paused = pauseSupportSla(working, now, config);
      Object.assign(set, paused.patch);
      if (paused.paused) {
        plan.events.push(
          this.eventDraft('sla_paused', actor, now, {
            text: 'SLA timer paused while waiting on customer',
            metadata: { policy: config.pausePolicy },
          }),
        );
        plan.audits.push({
          action: RIDE_SUPPORT_AUDIT_ACTIONS.slaPaused,
          actorId: actor.id,
          entity: 'rides.support_ticket',
          entityId: String(fresh.ticketId ?? ''),
          after: { slaPaused: true, policy: config.pausePolicy, pausedAt: now.toISOString() },
        });
      }
    } else if (working.slaPaused === true && nextStatus !== 'waiting_on_customer') {
      const resumed = resumeSupportSla(working, now);
      if (resumed.resumed) {
        Object.assign(set, resumed.patch);
        plan.events.push(
          this.eventDraft('sla_resumed', actor, now, {
            text: 'SLA timer resumed',
            metadata: { pausedMs: resumed.pausedMs, reason: 'status_changed' },
          }),
        );
        plan.audits.push({
          action: RIDE_SUPPORT_AUDIT_ACTIONS.slaResumed,
          actorId: actor.id,
          entity: 'rides.support_ticket',
          entityId: String(fresh.ticketId ?? ''),
          after: { slaPaused: false, pausedMs: resumed.pausedMs },
        });
      }
    }

    const workingAfterSla = { ...working, ...set };
    if (fromStatus === 'resolved' && nextStatus !== 'closed') {
      // Reopened by requester or staff follow-up.
      const target = resolvePrioritySlaPatch(workingAfterSla, now, config);
      set.resolvedAt = null;
      set.reopenedCount = Math.max(0, intOr0(fresh.reopenedCount)) + 1;
      set.resolutionBreached = false;
      set.resolutionDueAt = target.resolutionDueAt;
      set.slaDueAt = target.resolutionDueAt;
      set.slaBreached = Boolean(set.firstResponseBreached ?? fresh.firstResponseBreached);
      plan.events.push(
        this.eventDraft('reopened', actor, now, {
          text: 'Ticket reopened',
          fromStatus: 'resolved',
          toStatus: nextStatus,
        }),
      );
      plan.audits.push({
        action: RIDE_SUPPORT_AUDIT_ACTIONS.reopened,
        actorId: actor.id,
        entity: 'rides.support_ticket',
        entityId: String(fresh.ticketId ?? ''),
        after: { status: nextStatus, reopenedCount: set.reopenedCount, resolutionDueAt: target.resolutionDueAt.toISOString() },
      });
    }

    if (nextStatus === 'resolved') {
      const effectiveResolutionDue = set.resolutionDueAt ?? workingAfterSla.resolutionDueAt;
      const resolutionBreached = Boolean(
        effectiveResolutionDue && now.getTime() > timeOf(effectiveResolutionDue, 0),
      );
      set.resolvedAt = set.resolvedAt ?? now;
      set.resolutionBreached = resolutionBreached || fresh.resolutionBreached === true;
      set.slaBreached =
        Boolean(set.firstResponseBreached ?? workingAfterSla.firstResponseBreached) ||
        Boolean(set.resolutionBreached);
      plan.events.push(
        this.eventDraft('resolution', actor, now, {
          text: 'Ticket resolved',
          metadata: { resolutionBreached: Boolean(set.resolutionBreached) },
        }),
      );
      plan.audits.push({
        action: RIDE_SUPPORT_AUDIT_ACTIONS.resolution,
        actorId: actor.id,
        entity: 'rides.support_ticket',
        entityId: String(fresh.ticketId ?? ''),
        after: { status: 'resolved', resolvedAt: now.toISOString(), resolutionBreached: Boolean(set.resolutionBreached) },
      });
    }

    if (nextStatus === 'closed') {
      set.closedAt = now;
      if (!workingAfterSla.resolvedAt && !set.resolvedAt) set.resolvedAt = now;
      plan.events.push(this.eventDraft('closed', actor, now, { text: 'Ticket closed' }));
      plan.audits.push({
        action: RIDE_SUPPORT_AUDIT_ACTIONS.closed,
        actorId: actor.id,
        entity: 'rides.support_ticket',
        entityId: String(fresh.ticketId ?? ''),
        after: { status: 'closed', closedAt: now.toISOString() },
      });
    }

    plan.events.push(
      this.eventDraft('status_changed', actor, now, {
        fromStatus,
        toStatus: nextStatus,
      }),
    );
    plan.audits.push({
      action: RIDE_SUPPORT_AUDIT_ACTIONS.statusChanged,
      actorId: actor.id,
      entity: 'rides.support_ticket',
      entityId: String(fresh.ticketId ?? ''),
      after: { fromStatus, toStatus: nextStatus },
    });
    return plan;
  }

  private async mutateTicket(
    ticketId: string,
    companyId: string,
    mutator: (
      fresh: Record<string, any>,
    ) => Promise<{ set: Record<string, any>; events?: PlanEvent[]; audits?: PlanAudit[] } | null>,
  ): Promise<{ row: Record<string, any>; mutated: boolean }> {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const fresh = await findOneLean(this.tickets, { ticketId, companyId });
      if (!fresh) throw this.notFound(ticketId);
      const plan = await mutator(fresh);
      if (!plan) return { row: fresh, mutated: false };
      const updated = await findOneAndUpdateLean(
        this.tickets,
        { ticketId, companyId, version: intOr0(fresh.version) },
        {
          $set: plan.set,
          $inc: { version: 1 },
        },
      );
      if (updated) {
        for (const audit of plan.audits ?? []) {
          await this.writeAudit({
            companyId,
            action: audit.action,
            actorId: audit.actorId,
            entity: audit.entity ?? 'rides.support_ticket',
            entityId: audit.entityId ?? ticketId,
            after: audit.after ?? {},
          });
        }
        return { row: updated, mutated: true };
      }
    }
    throw this.conflict(
      'RIDE_SUPPORT_CONCURRENT_UPDATE',
      'CONCURRENT_UPDATE',
      'Support ticket was updated concurrently; retry',
      { ticketId },
    );
  }

  // -------------------------------------------------------------------------
  // Requester (customer/rider) operations
  // -------------------------------------------------------------------------

  async createTicket(
    requesterType: RideSupportRequesterType,
    actor: RideCustomerPrincipal | RideRiderPrincipal,
    dto: Record<string, any> = {},
    options: RideSupportOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, requesterId } =
      requesterType === 'customer' ? this.customerScope(actor as RideCustomerPrincipal) : this.riderScope(actor as RideRiderPrincipal);
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideSupportConfig(env);
    const subject = clean(dto?.subject, RIDE_SUPPORT_MAX_SUBJECT_LENGTH);
    if (subject.length < 3) throw this.invalid('INVALID_SUBJECT', 'subject must be 3-140 characters');
    const description = clean(dto?.description, RIDE_SUPPORT_MAX_DESCRIPTION_LENGTH);
    if (!description) throw this.invalid('INVALID_DESCRIPTION', 'description is required');
    const category = normalizeSupportCategory(dto?.category ?? 'other');
    const priority = normalizeSupportPriority(dto?.priority, 'medium');
    const rideId = clean(dto?.rideId, 120) || undefined;
    if (rideId) {
      await this.loadRideForRequester(companyId, requesterType, requesterId, rideId);
    }
    const attachments = await this.prepareAttachments(
      dto?.attachments,
      requesterType,
      companyId,
      config,
      now,
      0,
    );
    const due = computeSupportSlaDueDates({ priority, now, config });
    const ticketId = randomId('rst', now);
    const messageId = randomId('rsm', now);
    const initialMessage = {
      messageId,
      senderType: requesterType,
      senderId: requesterId,
      text: description,
      attachments,
      createdAt: now,
    };
    const events = [
      {
        eventId: randomId('rse', now),
        type: 'created',
        actorType: requesterType,
        actorId: requesterId,
        text: 'Support ticket created',
        metadata: { category, priority, ...(rideId ? { rideId } : {}) },
        createdAt: now,
      },
    ];
    const doc: Record<string, any> = {
      ticketId,
      companyId,
      requesterType,
      requesterId,
      ...(requesterType === 'customer' ? { customerId: requesterId } : { riderId: requesterId }),
      ...(rideId ? { rideId } : {}),
      subject,
      description,
      category,
      priority,
      status: 'open',
      firstResponseDueAt: due.firstResponseDueAt,
      resolutionDueAt: due.resolutionDueAt,
      slaDueAt: due.slaDueAt,
      slaPaused: false,
      slaPausedTotalMs: 0,
      firstResponseBreached: false,
      resolutionBreached: false,
      slaBreached: false,
      escalationLevel: 0,
      reopenedCount: 0,
      messages: [initialMessage],
      events,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    let row: Record<string, any>;
    try {
      row = await createDoc(this.tickets, doc);
    } catch (error) {
      await this.cleanupAttachmentRefs(attachments);
      throw error;
    }
    await this.writeAudit({
      companyId,
      actorId: requesterId,
      action: RIDE_SUPPORT_AUDIT_ACTIONS.created,
      entity: 'rides.support_ticket',
      entityId: ticketId,
      after: {
        ticketId,
        requesterType,
        category,
        priority,
        ...(rideId ? { rideId } : {}),
        attachments: attachments.length,
        firstResponseDueAt: due.firstResponseDueAt.toISOString(),
        resolutionDueAt: due.resolutionDueAt.toISOString(),
      },
    });
    if (attachments.length) {
      await this.writeAudit({
        companyId,
        actorId: requesterId,
        action: RIDE_SUPPORT_AUDIT_ACTIONS.attachmentAdded,
        entity: 'rides.support_ticket',
        entityId: ticketId,
        after: {
          messageId,
          attachments: attachments.map((item) => ({
            attachmentId: item.attachmentId,
            fileName: item.fileName,
            mimeType: item.mimeType,
            sizeBytes: item.sizeBytes,
            sha256: item.sha256,
            scanStatus: item.scanStatus,
          })),
        },
      });
    }
    return this.toTicketDto(row, now, config);
  }

  async listMyTickets(
    requesterType: RideSupportRequesterType,
    actor: RideCustomerPrincipal | RideRiderPrincipal,
    query: Record<string, any> = {},
    options: RideSupportOptions = {},
  ): Promise<Record<string, any>[]> {
    const { companyId, requesterId } =
      requesterType === 'customer' ? this.customerScope(actor as RideCustomerPrincipal) : this.riderScope(actor as RideRiderPrincipal);
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideSupportConfig(env);
    const page = Math.max(1, Math.trunc(Number(query?.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(query?.limit) || 20)));
    const filter: Record<string, any> = { companyId, requesterType, requesterId };
    if (query?.status !== undefined && String(query.status).trim() !== '') {
      filter.status = normalizeSupportStatus(query.status);
    }
    if (query?.category !== undefined && String(query.category).trim() !== '') {
      filter.category = normalizeSupportCategory(query.category);
    }
    if (query?.rideId !== undefined && String(query.rideId).trim() !== '') {
      filter.rideId = clean(query.rideId, 120);
    }
    const rows = await findManyLean(this.tickets, filter, undefined, {
      sort: { createdAt: -1 },
      skip: (page - 1) * limit,
      limit,
    });
    return rows.map((row: any) => this.toSummaryDto(row, now, config));
  }

  async getMyTicket(
    requesterType: RideSupportRequesterType,
    actor: RideCustomerPrincipal | RideRiderPrincipal,
    ticketIdInput: string,
    options: RideSupportOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, requesterId } =
      requesterType === 'customer' ? this.customerScope(actor as RideCustomerPrincipal) : this.riderScope(actor as RideRiderPrincipal);
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideSupportConfig(env);
    const ticketId = clean(ticketIdInput, 120);
    if (!ticketId) throw this.notFound();
    const row = await findOneLean(this.tickets, {
      ticketId,
      companyId,
      requesterType,
      requesterId,
    });
    if (!row) throw this.notFound(ticketId);
    return this.toTicketDto(row, now, config);
  }

  async addMyMessage(
    requesterType: RideSupportRequesterType,
    actor: RideCustomerPrincipal | RideRiderPrincipal,
    ticketIdInput: string,
    dto: Record<string, any> = {},
    options: RideSupportOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, requesterId } =
      requesterType === 'customer' ? this.customerScope(actor as RideCustomerPrincipal) : this.riderScope(actor as RideRiderPrincipal);
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideSupportConfig(env);
    const ticketId = clean(ticketIdInput, 120);
    const existing = await findOneLean(this.tickets, {
      ticketId,
      companyId,
      requesterType,
      requesterId,
    });
    if (!existing) throw this.notFound(ticketId);
    if (existing.status === 'closed') {
      throw this.conflict(
        'RIDE_SUPPORT_TICKET_CLOSED',
        'TICKET_CLOSED',
        'Closed tickets cannot receive new messages',
        { ticketId },
      );
    }
    const attachments = await this.prepareAttachments(
      dto?.attachments,
      requesterType,
      companyId,
      config,
      now,
      this.countAttachments(existing),
    );
    let text: string | undefined;
    try {
      text = validateSupportMessageInput(dto?.text, attachments.length);
    } catch (error) {
      await this.cleanupAttachmentRefs(attachments);
      throw error;
    }
    const actorScope: SupportActor = { type: requesterType, id: requesterId };
    let result: { row: Record<string, any>; mutated: boolean };
    try {
      result = await this.mutateTicket(ticketId, companyId, async (fresh) => {
        if (fresh.status === 'closed') {
          throw this.conflict(
            'RIDE_SUPPORT_TICKET_CLOSED',
            'TICKET_CLOSED',
            'Closed tickets cannot receive new messages',
            { ticketId },
          );
        }
        const messageId = randomId('rsm', now);
        const message = {
          messageId,
          senderType: requesterType,
          senderId: requesterId,
          ...(text ? { text } : {}),
          attachments,
          createdAt: now,
        };
        let plan: PlanResult = { set: {}, events: [], audits: [] };
        if (fresh.status === 'waiting_on_customer') {
          plan = this.mergePlan(plan, this.planStatusChange(fresh, 'open', now, config, actorScope));
        } else if (fresh.status === 'resolved') {
          plan = this.mergePlan(plan, this.planStatusChange(fresh, 'open', now, config, actorScope));
        } else if (fresh.slaPaused === true) {
          const resumed = resumeSupportSla(fresh, now);
          if (resumed.resumed) {
            plan = this.mergePlan(plan, {
              set: { ...resumed.patch },
              events: [
                this.eventDraft('sla_resumed', actorScope, now, {
                  text: 'SLA timer resumed on requester response',
                  metadata: { pausedMs: resumed.pausedMs, reason: 'requester_response' },
                }),
              ],
              audits: [
                {
                  action: RIDE_SUPPORT_AUDIT_ACTIONS.slaResumed,
                  actorId: requesterId,
                  after: { slaPaused: false, pausedMs: resumed.pausedMs, reason: 'requester_response' },
                },
              ],
            });
          }
        }
        const messages = [...(Array.isArray(fresh.messages) ? fresh.messages : []), message].slice(
          -RIDE_SUPPORT_MAX_MESSAGES,
        );
        plan.events.push(
          this.eventDraft('requester_message', actorScope, now, {
            ...(text ? { text } : {}),
            metadata: { messageId, attachments: attachments.length },
          }),
        );
        plan.audits.push({
          action: RIDE_SUPPORT_AUDIT_ACTIONS.requesterMessage,
          actorId: requesterId,
          entity: 'rides.support_ticket',
          entityId: ticketId,
          after: {
            ticketId,
            messageId,
            attachments: attachments.length,
            status: plan.set.status ?? fresh.status,
            slaPaused: plan.set.slaPaused ?? fresh.slaPaused === true,
          },
        });
        if (attachments.length) {
          plan.audits.push({
            action: RIDE_SUPPORT_AUDIT_ACTIONS.attachmentAdded,
            actorId: requesterId,
            entity: 'rides.support_ticket',
            entityId: ticketId,
            after: {
              messageId,
              attachments: attachments.map((item) => ({
                attachmentId: item.attachmentId,
                fileName: item.fileName,
                mimeType: item.mimeType,
                sizeBytes: item.sizeBytes,
                sha256: item.sha256,
                scanStatus: item.scanStatus,
              })),
            },
          });
        }
        return {
          set: {
            ...plan.set,
            messages,
            events: this.materializeEvents(fresh, plan.events, now),
            updatedAt: now,
          },
          audits: plan.audits,
        };
      });
    } catch (error) {
      await this.cleanupAttachmentRefs(attachments);
      throw error;
    }
    return this.toTicketDto(result.row, now, config);
  }

  // -------------------------------------------------------------------------
  // Admin operations
  // -------------------------------------------------------------------------

  async listAdminTickets(
    user: AuthUser,
    query: Record<string, any> = {},
    options: RideSupportOptions = {},
  ): Promise<Record<string, any>[]> {
    const { companyId } = this.adminScope(user);
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideSupportConfig(env);
    const page = Math.max(1, Math.trunc(Number(query?.page) || 1));
    const limit = Math.min(100, Math.max(1, Math.trunc(Number(query?.limit) || 50)));
    const filter: Record<string, any> = { companyId };
    if (query?.status !== undefined && String(query.status).trim() !== '') {
      filter.status = normalizeSupportStatus(query.status);
    }
    if (query?.category !== undefined && String(query.category).trim() !== '') {
      filter.category = normalizeSupportCategory(query.category);
    }
    if (query?.priority !== undefined && String(query.priority).trim() !== '') {
      filter.priority = normalizeSupportPriority(query.priority);
    }
    if (query?.rideId !== undefined && String(query.rideId).trim() !== '') {
      filter.rideId = clean(query.rideId, 120);
    }
    if (query?.requesterType !== undefined && String(query.requesterType).trim() !== '') {
      const requesterType = String(query.requesterType).trim().toLowerCase();
      if (!['customer', 'rider'].includes(requesterType)) {
        throw this.invalid('INVALID_REQUESTER_TYPE', 'requesterType must be customer or rider');
      }
      filter.requesterType = requesterType;
    }
    if (query?.requesterId !== undefined && String(query.requesterId).trim() !== '') {
      filter.requesterId = clean(query.requesterId, 160);
    }
    if (query?.assignee !== undefined && String(query.assignee).trim() !== '') {
      const assignee = clean(query.assignee, 160);
      if (assignee.toLowerCase() === 'unassigned') {
        filter.$or = [{ assignee: { $exists: false } }, { assignee: null }, { assignee: '' }];
      } else {
        filter.assignee = assignee;
      }
    }
    if (query?.breached !== undefined && String(query.breached).trim() !== '') {
      const breached = ['1', 'true', 'yes', 'on'].includes(String(query.breached).trim().toLowerCase());
      filter.$or = breached
        ? [{ firstResponseBreached: true }, { resolutionBreached: true }]
        : [{ firstResponseBreached: false }, { resolutionBreached: false }];
    }
    const rows = await findManyLean(this.tickets, filter, undefined, {
      sort: { createdAt: -1 },
      skip: (page - 1) * limit,
      limit,
    });
    return rows.map((row: any) => this.toSummaryDto(row, now, config));
  }

  async getAdminTicket(
    user: AuthUser,
    ticketIdInput: string,
    options: RideSupportOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId } = this.adminScope(user);
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideSupportConfig(env);
    const ticketId = clean(ticketIdInput, 120);
    if (!ticketId) throw this.notFound();
    const row = await findOneLean(this.tickets, { ticketId, companyId });
    if (!row) throw this.notFound(ticketId);
    return this.toTicketDto(row, now, config);
  }

  async addStaffMessage(
    user: AuthUser,
    ticketIdInput: string,
    dto: Record<string, any> = {},
    options: RideSupportOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, actorId } = this.adminScope(user);
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideSupportConfig(env);
    const ticketId = clean(ticketIdInput, 120);
    const existing = await findOneLean(this.tickets, { ticketId, companyId });
    if (!existing) throw this.notFound(ticketId);
    if (existing.status === 'closed') {
      throw this.conflict(
        'RIDE_SUPPORT_TICKET_CLOSED',
        'TICKET_CLOSED',
        'Closed tickets cannot receive new messages',
        { ticketId },
      );
    }
    const attachments = await this.prepareAttachments(
      dto?.attachments,
      'support',
      companyId,
      config,
      now,
      this.countAttachments(existing),
    );
    let text: string | undefined;
    try {
      text = validateSupportMessageInput(dto?.text, attachments.length);
    } catch (error) {
      await this.cleanupAttachmentRefs(attachments);
      throw error;
    }
    const actorScope: SupportActor = { type: 'support', id: actorId };
    let result: { row: Record<string, any>; mutated: boolean };
    try {
      result = await this.mutateTicket(ticketId, companyId, async (fresh) => {
        if (fresh.status === 'closed') {
          throw this.conflict(
            'RIDE_SUPPORT_TICKET_CLOSED',
            'TICKET_CLOSED',
            'Closed tickets cannot receive new messages',
            { ticketId },
          );
        }
        const requestInfo = dto?.requestCustomerInfo === true;
        let targetStatus = fresh.status as RideSupportStatus;
        if (fresh.status === 'waiting_on_customer') {
          targetStatus = requestInfo ? 'waiting_on_customer' : 'in_progress';
        } else if (fresh.status === 'resolved') {
          targetStatus = 'in_progress';
        } else if (fresh.status === 'open' || fresh.status === 'escalated') {
          targetStatus = requestInfo ? 'waiting_on_customer' : 'in_progress';
        } else if (requestInfo && fresh.status === 'in_progress') {
          targetStatus = 'waiting_on_customer';
        }
        let plan: PlanResult = { set: {}, events: [], audits: [] };
        if (targetStatus !== fresh.status) {
          plan = this.mergePlan(
            plan,
            this.planStatusChange(fresh, targetStatus, now, config, actorScope),
          );
        }
        const messageId = randomId('rsm', now);
        const message = {
          messageId,
          senderType: 'support',
          senderId: actorId,
          ...(text ? { text } : {}),
          attachments,
          createdAt: now,
        };
        const messages = [...(Array.isArray(fresh.messages) ? fresh.messages : []), message].slice(
          -RIDE_SUPPORT_MAX_MESSAGES,
        );
        plan.events.push(
          this.eventDraft('staff_message', actorScope, now, {
            ...(text ? { text } : {}),
            metadata: { messageId, attachments: attachments.length, requestCustomerInfo: requestInfo },
          }),
        );
        plan.audits.push({
          action: RIDE_SUPPORT_AUDIT_ACTIONS.staffMessage,
          actorId,
          entity: 'rides.support_ticket',
          entityId: ticketId,
          after: {
            ticketId,
            messageId,
            attachments: attachments.length,
            status: plan.set.status ?? fresh.status,
            requestCustomerInfo: requestInfo,
          },
        });
        if (attachments.length) {
          plan.audits.push({
            action: RIDE_SUPPORT_AUDIT_ACTIONS.attachmentAdded,
            actorId,
            entity: 'rides.support_ticket',
            entityId: ticketId,
            after: {
              messageId,
              attachments: attachments.map((item) => ({
                attachmentId: item.attachmentId,
                fileName: item.fileName,
                mimeType: item.mimeType,
                sizeBytes: item.sizeBytes,
                sha256: item.sha256,
                scanStatus: item.scanStatus,
              })),
            },
          });
        }
        return {
          set: {
            ...plan.set,
            messages,
            events: this.materializeEvents(fresh, plan.events, now),
            updatedAt: now,
          },
          audits: plan.audits,
        };
      });
    } catch (error) {
      await this.cleanupAttachmentRefs(attachments);
      throw error;
    }
    return this.toTicketDto(result.row, now, config);
  }

  async updateTicket(
    user: AuthUser,
    ticketIdInput: string,
    dto: Record<string, any> = {},
    options: RideSupportOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, actorId } = this.adminScope(user);
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideSupportConfig(env);
    const ticketId = clean(ticketIdInput, 120);
    if (!ticketId) throw this.notFound();
    const hasAny =
      dto?.status !== undefined || dto?.priority !== undefined || dto?.assignee !== undefined;
    if (!hasAny) {
      return this.getAdminTicket(user, ticketId, options);
    }
    const actorScope: SupportActor = { type: 'support', id: actorId };
    const result = await this.mutateTicket(ticketId, companyId, async (fresh) => {
      if (fresh.status === 'closed' && dto?.status !== undefined && normalizeSupportStatus(dto.status) !== 'closed') {
        throw this.conflict(
          'RIDE_SUPPORT_INVALID_TRANSITION',
          'TICKET_CLOSED',
          'Closed tickets cannot be transitioned',
          { ticketId, fromStatus: 'closed' },
        );
      }
      let working: Record<string, any> = { ...fresh };
      let plan: PlanResult = { set: {}, events: [], audits: [] };

      if (dto?.assignee !== undefined) {
        const nextAssignee =
          dto.assignee === null || String(dto.assignee).trim() === ''
            ? null
            : clean(dto.assignee, 160);
        const currentAssignee = clean((working as any).assignee, 160) || null;
        if (nextAssignee !== currentAssignee) {
          working = {
            ...working,
            assignee: nextAssignee,
            assignedAt: nextAssignee ? now : null,
          };
          plan = this.mergePlan(plan, {
            set: {
              assignee: nextAssignee,
              assignedAt: nextAssignee ? now : null,
            },
            events: [
              this.eventDraft('assigned', actorScope, now, {
                text: nextAssignee ? `Assigned to ${nextAssignee}` : 'Unassigned',
                metadata: { assignee: nextAssignee },
              }),
            ],
            audits: [
              {
                action: RIDE_SUPPORT_AUDIT_ACTIONS.assigned,
                actorId,
                after: { assignee: nextAssignee, previousAssignee: currentAssignee },
              },
            ],
          });
        }
      }

      if (dto?.priority !== undefined) {
        const nextPriority = normalizeSupportPriority(dto.priority, fresh.priority as RideSupportPriority);
        if (nextPriority !== working.priority) {
          const patch = applySupportPriorityChange(working, nextPriority, now, config);
          working = { ...working, ...patch };
          plan = this.mergePlan(plan, {
            set: patch,
            events: [
              this.eventDraft('priority_changed', actorScope, now, {
                fromStatus: undefined,
                metadata: { fromPriority: fresh.priority, toPriority: nextPriority },
              }),
            ],
            audits: [
              {
                action: RIDE_SUPPORT_AUDIT_ACTIONS.priorityChanged,
                actorId,
                after: {
                  fromPriority: fresh.priority,
                  toPriority: nextPriority,
                  resolutionDueAt: patch.resolutionDueAt?.toISOString?.() ?? null,
                },
              },
            ],
          });
        }
      }

      if (dto?.status !== undefined) {
        const nextStatus = normalizeSupportStatus(dto.status);
        if (nextStatus !== working.status) {
          const statusPlan = this.planStatusChange(
            fresh,
            nextStatus,
            now,
            config,
            actorScope,
            working,
          );
          working = { ...working, ...statusPlan.set };
          plan = this.mergePlan(plan, statusPlan);
        }
      }

      if (Object.keys(plan.set).length === 0) return null;
      return {
        set: {
          ...plan.set,
          events: this.materializeEvents(fresh, plan.events, now),
          updatedAt: now,
        },
        audits: plan.audits,
      };
    });
    return this.toTicketDto(result.row, now, config);
  }

  async escalateTicket(
    user: AuthUser,
    ticketIdInput: string,
    dto: Record<string, any> = {},
    options: RideSupportOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, actorId } = this.adminScope(user);
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideSupportConfig(env);
    const ticketId = clean(ticketIdInput, 120);
    const reason = clean(dto?.reason, 1000);
    if (reason.length < 3) throw this.invalid('INVALID_ESCALATION_REASON', 'reason must be 3-1000 characters');
    const actorScope: SupportActor = { type: 'support', id: actorId };
    const result = await this.mutateTicket(ticketId, companyId, async (fresh) => {
      if (fresh.status === 'closed' || fresh.status === 'resolved') {
        throw this.conflict(
          'RIDE_SUPPORT_INVALID_TRANSITION',
          'TICKET_ALREADY_RESOLVED',
          'Resolved or closed tickets cannot be escalated',
          { ticketId, status: fresh.status },
        );
      }
      const level = Math.min(3, intOr0(fresh.escalationLevel) + 1);
      let working: Record<string, any> = { ...fresh };
      let plan: PlanResult = { set: {}, events: [], audits: [] };
      if (working.slaPaused === true) {
        const resumed = resumeSupportSla(working, now);
        if (resumed.resumed) {
          working = { ...working, ...resumed.patch };
          plan = this.mergePlan(plan, {
            set: resumed.patch,
            events: [
              this.eventDraft('sla_resumed', actorScope, now, {
                text: 'SLA timer resumed on escalation',
                metadata: { pausedMs: resumed.pausedMs, reason: 'escalated' },
              }),
            ],
            audits: [
              {
                action: RIDE_SUPPORT_AUDIT_ACTIONS.slaResumed,
                actorId,
                after: { slaPaused: false, pausedMs: resumed.pausedMs, reason: 'escalated' },
              },
            ],
          });
        }
      }
      if (working.status !== 'escalated') {
        const statusPlan = this.planStatusChange(
          fresh,
          'escalated',
          now,
          config,
          actorScope,
          working,
        );
        working = { ...working, ...statusPlan.set };
        plan = this.mergePlan(plan, statusPlan);
      }
      const set = {
        ...plan.set,
        escalationLevel: level,
        escalatedAt: now,
        escalatedBy: actorId,
        escalationReason: reason,
      };
      plan.events.push(
        this.eventDraft('escalated', actorScope, now, {
          text: `Escalated to level ${level}: ${reason}`,
          metadata: { level, reason },
        }),
      );
      plan.audits.push({
        action: RIDE_SUPPORT_AUDIT_ACTIONS.escalated,
        actorId,
        after: { level, reason, previousLevel: intOr0(fresh.escalationLevel) },
      });
      return {
        set: {
          ...set,
          events: this.materializeEvents(fresh, plan.events, now),
          updatedAt: now,
        },
        audits: plan.audits,
      };
    });
    return this.toTicketDto(result.row, now, config);
  }

  async getMetrics(
    user: AuthUser,
    query: Record<string, any> = {},
    options: RideSupportOptions = {},
  ): Promise<Record<string, any>> {
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const config = resolveRideSupportConfig(env);
    const isPlatform = this.isPlatformMetricsUser(user);
    const filter: Record<string, any> = {};
    if (isPlatform) {
      if (query?.companyId !== undefined && String(query.companyId).trim() !== '') {
        filter.companyId = clean(query.companyId, 120);
      }
    } else {
      filter.companyId = this.adminScope(user).companyId;
    }
    const rows = await findManyLean(this.tickets, filter, undefined, { limit: 100_000 });
    const computeStats = (items: Record<string, any>[]) => {
      let open = 0;
      let resolved = 0;
      let escalated = 0;
      let slaPaused = 0;
      let firstResponseBreaches = 0;
      let resolutionBreaches = 0;
      let slaBreaches = 0;
      const firstSamples: number[] = [];
      const resolutionSamples: number[] = [];
      for (const row of items) {
        const snapshot = computeSupportSlaSnapshot(row, now, config);
        const status = String(row.status ?? 'open');
        if (RIDE_SUPPORT_OPEN_STATUSES.includes(status as RideSupportStatus)) open += 1;
        if (RIDE_SUPPORT_TERMINAL_STATUSES.includes(status as RideSupportStatus)) resolved += 1;
        if (intOr0(row.escalationLevel) > 0 || status === 'escalated') escalated += 1;
        if (snapshot.paused) slaPaused += 1;
        if (snapshot.firstResponseBreached) firstResponseBreaches += 1;
        if (snapshot.resolutionBreached) resolutionBreaches += 1;
        if (snapshot.breached) slaBreaches += 1;
        if (row.firstRespondedAt && row.createdAt) {
          const mins =
            (timeOf(row.firstRespondedAt, 0) - timeOf(row.createdAt, 0)) / 60_000;
          if (mins >= 0 && Number.isFinite(mins)) firstSamples.push(mins);
        }
        if (row.resolvedAt && row.createdAt) {
          const mins = (timeOf(row.resolvedAt, 0) - timeOf(row.createdAt, 0)) / 60_000;
          if (mins >= 0 && Number.isFinite(mins)) resolutionSamples.push(mins);
        }
      }
      const avg = (samples: number[]) =>
        samples.length ? round2(samples.reduce((sum, value) => sum + value, 0) / samples.length) : 0;
      return {
        total: items.length,
        open,
        resolved,
        escalated,
        slaPaused,
        firstResponseBreaches,
        resolutionBreaches,
        slaBreaches,
        avgFirstResponseMins: avg(firstSamples),
        avgResolutionMins: avg(resolutionSamples),
      };
    };
    const totals = computeStats(rows);
    const byCategory = RIDE_SUPPORT_CATEGORIES.map((category) => {
      const stats = computeStats(rows.filter((row) => String(row.category) === category));
      return {
        category,
        total: stats.total,
        open: stats.open,
        resolved: stats.resolved,
        escalated: stats.escalated,
        breached: stats.slaBreaches,
        avgFirstResponseMins: stats.avgFirstResponseMins,
        avgResolutionMins: stats.avgResolutionMins,
      };
    });
    const tenants = [...new Set(rows.map((row) => String(row.companyId || 'unknown')))].sort();
    const byTenant = tenants.map((companyId) => {
      const stats = computeStats(rows.filter((row) => String(row.companyId || 'unknown') === companyId));
      return {
        companyId,
        total: stats.total,
        open: stats.open,
        resolved: stats.resolved,
        escalated: stats.escalated,
        breached: stats.slaBreaches,
        slaPaused: stats.slaPaused,
        avgFirstResponseMins: stats.avgFirstResponseMins,
        avgResolutionMins: stats.avgResolutionMins,
      };
    });
    return {
      generatedAt: now.toISOString(),
      totals: {
        total: totals.total,
        open: totals.open,
        resolved: totals.resolved,
        escalated: totals.escalated,
        slaPaused: totals.slaPaused,
        firstResponseBreaches: totals.firstResponseBreaches,
        resolutionBreaches: totals.resolutionBreaches,
        slaBreaches: totals.slaBreaches,
        avgFirstResponseMins: totals.avgFirstResponseMins,
        avgResolutionMins: totals.avgResolutionMins,
      },
      byCategory,
      byTenant,
    };
  }

  /**
   * Background SLA sweep: marks newly breached first-response/resolution
   * timers on non-paused open tickets and optionally auto-escalates once.
   */
  async runSlaSweep(
    nowInput: Date = new Date(),
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<{ scanned: number; breached: number; escalated: number }> {
    const now = nowInput instanceof Date && Number.isFinite(nowInput.getTime()) ? nowInput : new Date();
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.supportSla, env)) {
      return { scanned: 0, breached: 0, escalated: 0 };
    }
    const config = resolveRideSupportConfig(env);
    const rows = await findManyLean(
      this.tickets,
      { status: { $in: [...RIDE_SUPPORT_OPEN_STATUSES] } },
      undefined,
      { sort: { slaDueAt: 1 }, limit: 500 },
    );
    let breached = 0;
    let escalated = 0;
    for (const row of rows) {
      const initial = evaluateSupportSlaBreach(row, now);
      if (!initial.newlyFirst && !initial.newlyResolution) continue;
      try {
        const result = await this.mutateTicket(String(row.ticketId), String(row.companyId), async (fresh) => {
          if (RIDE_SUPPORT_TERMINAL_STATUSES.includes(String(fresh.status) as RideSupportStatus)) {
            return null;
          }
          const evaluation = evaluateSupportSlaBreach(fresh, now);
          if (!evaluation.newlyFirst && !evaluation.newlyResolution) return null;
          const snapshot = computeSupportSlaSnapshot(fresh, now, config);
          const actor: SupportActor = { type: 'system', id: 'support_sla_sweep' };
          const events: PlanEvent[] = [
            this.eventDraft('sla_breached', actor, now, {
              text: 'SLA breached',
              metadata: {
                firstResponseBreached: evaluation.firstResponseBreached,
                resolutionBreached: evaluation.resolutionBreached,
                dueAt: snapshot.dueAt,
              },
            }),
          ];
          const audits: PlanAudit[] = [
            {
              action: RIDE_SUPPORT_AUDIT_ACTIONS.slaBreached,
              actorId: 'support_sla_sweep',
              entity: 'rides.support_ticket',
              entityId: String(fresh.ticketId),
              after: {
                firstResponseBreached: evaluation.firstResponseBreached,
                resolutionBreached: evaluation.resolutionBreached,
                dueAt: snapshot.dueAt ?? null,
              },
            },
          ];
          const set: Record<string, any> = {
            firstResponseBreached: evaluation.firstResponseBreached,
            resolutionBreached: evaluation.resolutionBreached,
            slaBreached: evaluation.slaBreached,
          };
          const canAutoEscalate =
            config.autoEscalateOnBreach &&
            !fresh.autoEscalatedAt &&
            intOr0(fresh.escalationLevel) < 3 &&
            String(fresh.status) !== 'escalated';
          if (canAutoEscalate) {
            const level = Math.min(3, intOr0(fresh.escalationLevel) + 1);
            set.autoEscalatedAt = now;
            set.escalationLevel = level;
            set.escalatedAt = now;
            set.escalatedBy = 'support_sla_sweep';
            set.escalationReason = 'SLA breach auto-escalation';
            const previousStatus = String(fresh.status);
            if (previousStatus !== 'escalated') {
              set.status = 'escalated';
              events.push(
                this.eventDraft('status_changed', actor, now, {
                  fromStatus: previousStatus,
                  toStatus: 'escalated',
                }),
              );
            }
            events.push(
              this.eventDraft('escalated', actor, now, {
                text: `Auto-escalated to level ${level} after SLA breach`,
                metadata: { level, reason: 'SLA breach auto-escalation', auto: true },
              }),
            );
            audits.push({
              action: RIDE_SUPPORT_AUDIT_ACTIONS.autoEscalated,
              actorId: 'support_sla_sweep',
              entity: 'rides.support_ticket',
              entityId: String(fresh.ticketId),
              after: { level, previousLevel: intOr0(fresh.escalationLevel), reason: 'SLA breach auto-escalation' },
            });
            audits.push({
              action: RIDE_SUPPORT_AUDIT_ACTIONS.statusChanged,
              actorId: 'support_sla_sweep',
              entity: 'rides.support_ticket',
              entityId: String(fresh.ticketId),
              after: { fromStatus: previousStatus, toStatus: 'escalated' },
            });
          }
          return {
            set: {
              ...set,
              events: this.materializeEvents(fresh, events, now),
              updatedAt: now,
            },
            audits,
          };
        });
        if (result.mutated) {
          breached += 1;
          if (result.row.autoEscalatedAt && timeOf(result.row.autoEscalatedAt) === now.getTime()) {
            escalated += 1;
          }
        }
      } catch (error: any) {
        this.logger.warn(`support SLA sweep for ${row.ticketId} failed: ${error?.message ?? error}`);
      }
    }
    return { scanned: rows.length, breached, escalated };
  }
}

function resolvePrioritySlaPatch(
  working: Record<string, any>,
  now: Date,
  config: RideSupportConfig,
): { resolutionDueAt: Date } {
  const priority = normalizeSupportPriority(working?.priority, 'medium');
  const due = computeSupportSlaDueDates({ priority, now, config });
  return { resolutionDueAt: due.resolutionDueAt };
}

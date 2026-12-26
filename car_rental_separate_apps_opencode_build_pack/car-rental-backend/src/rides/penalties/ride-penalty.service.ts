import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RiderComplianceState } from '../compliance/schemas/rider-compliance-state.schema';
import { MobilityLedgerService } from '../finance/mobility-ledger.service';
import { normalizeRideCancellationPolicy } from '../rides/ride-cancel.rules';
import {
  createDoc,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
  toPlain,
  updateOneModel,
} from '../rides/ride-store.utils';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import {
  RIDE_PENALTY_POST_ACCEPT_STATUSES,
  RIDE_PENALTY_REASON_MAX_LENGTH,
  RIDE_PENALTY_REASON_MIN_LENGTH,
  RIDE_PENALTY_RESOLVE_NOTE_MAX_LENGTH,
  RIDE_PENALTY_RESOLVE_NOTE_MIN_LENGTH,
  computeRidePenaltyId,
  computeRidePenaltyKey,
  evaluateRideDriverPenalty,
  normalizeRidePenaltyDecision,
  normalizeRidePenaltyEvidenceRefs,
  normalizeRidePenaltyType,
  ridePenaltyAppealDeadline,
  type RidePenaltyDecision,
  type RidePenaltyType,
} from './ride-penalty.rules';
import { RidePenalty, type RidePenaltyDocument } from './schemas/ride-penalty.schema';

/**
 * Local Rides driver penalty + appeal workflow (Phase 6.3).
 *
 * - `applyForRideEvent` evaluates the zone `driverPenaltyPolicy` for a driver
 *   post-accept cancel (`post_accept_cancel`) or confirmed driver no-show
 *   (`no_show`), posts an append-only `penalty` ledger debit (idempotent per
 *   penalty id) and applies the configured compliance cooldown.
 * - Rider appeals: `GET /rider/rides/penalties`,
 *   `POST /rider/rides/penalties/{id}/appeal` (`applied -> appealed` within
 *   the policy appeal window).
 * - Admin resolution: `GET /admin/rides/penalties`,
 *   `POST /admin/rides/penalties/{id}/resolve` (`appealed -> upheld|waived`);
 *   waivers post an append-only reversal credit and release the penalty
 *   cooldown (never edits or deletes ledger entries).
 */

import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../../push/notification-dispatch.helper';

function clean(value: unknown, label: string, maxLength = 120): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BadRequestException(`${label} is required`);
  if (text.length > maxLength) throw new BadRequestException(`${label} must be ${maxLength} characters or fewer`);
  return text;
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function iso(value: unknown): string | undefined {
  const date = asDate(value);
  return date ? date.toISOString() : undefined;
}

function actorIdOf(user: AuthUser): string {
  return String((user as any)?.sub || (user as any)?.email || 'admin').trim() || 'admin';
}

function isDuplicateKey(error: any): boolean {
  return error?.code === 11000 || Boolean(error?.keyPattern);
}

export function toRidePenaltyDto(row: any): Record<string, any> {
  const src = toPlain(row) ?? {};
  const dto: Record<string, any> = {
    penaltyId: String(src.penaltyId ?? ''),
    riderId: String(src.riderId ?? ''),
    type: String(src.type ?? ''),
    status: String(src.status ?? 'applied'),
    amountPaise: Math.max(0, Math.trunc(Number(src.amountPaise) || 0)),
    currency: String(src.currency || 'INR'),
    ...(src.rideId ? { rideId: String(src.rideId) } : {}),
    ...(src.reasonCode ? { reasonCode: String(src.reasonCode) } : {}),
    ...(src.rideStatus ? { rideStatus: String(src.rideStatus) } : {}),
    ...(Number.isFinite(Number(src.cooldownMinutes)) && Number(src.cooldownMinutes) > 0
      ? { cooldownMinutes: Math.trunc(Number(src.cooldownMinutes)) }
      : {}),
    ...(iso(src.cooldownUntil) ? { cooldownUntil: iso(src.cooldownUntil) } : {}),
    ...(src.ledgerEntryId ? { ledgerEntryId: String(src.ledgerEntryId) } : {}),
    ...(src.reversalEntryId ? { reversalEntryId: String(src.reversalEntryId) } : {}),
    ...(Array.isArray(src.evidenceRefs) && src.evidenceRefs.length
      ? { evidenceRefs: src.evidenceRefs.map((entry: any) => String(entry)) }
      : {}),
    ...(src.policySnapshot && typeof src.policySnapshot === 'object'
      ? { policySnapshot: { ...src.policySnapshot } }
      : {}),
    ...(iso(src.appealDeadlineAt) ? { appealDeadlineAt: iso(src.appealDeadlineAt) } : {}),
    ...(src.appealReason ? { appealReason: String(src.appealReason) } : {}),
    ...(Array.isArray(src.appealEvidenceRefs) && src.appealEvidenceRefs.length
      ? { appealEvidenceRefs: src.appealEvidenceRefs.map((entry: any) => String(entry)) }
      : {}),
    ...(iso(src.appealSubmittedAt) ? { appealSubmittedAt: iso(src.appealSubmittedAt) } : {}),
    ...(src.appealDecision ? { appealDecision: String(src.appealDecision) } : {}),
    ...(iso(src.appealResolvedAt) ? { appealResolvedAt: iso(src.appealResolvedAt) } : {}),
    ...(src.appealResolvedBy ? { appealResolvedBy: String(src.appealResolvedBy) } : {}),
    ...(src.appealResolutionNote ? { appealResolutionNote: String(src.appealResolutionNote) } : {}),
    ...(iso(src.upheldAt) ? { upheldAt: iso(src.upheldAt) } : {}),
    ...(iso(src.waivedAt) ? { waivedAt: iso(src.waivedAt) } : {}),
    ...(iso(src.createdAt) ? { createdAt: iso(src.createdAt) } : {}),
    ...(iso(src.updatedAt) ? { updatedAt: iso(src.updatedAt) } : {}),
  };
  return dto;
}

export interface ApplyRidePenaltyInput {
  companyId: string;
  riderId: string;
  rideId: string;
  type: RidePenaltyType | string;
  reasonCode?: string;
  rideStatus?: string;
  ridePolicy?: Record<string, any> | null;
  evidenceRefs?: string[];
  description?: string;
  actorId?: string;
  now?: Date;
}

export interface ApplyRidePenaltyResult {
  applied: boolean;
  replayed: boolean;
  evaluation: ReturnType<typeof evaluateRideDriverPenalty>;
  penalty: Record<string, any> | null;
}

@Injectable()
export class RidePenaltyService {
  constructor(
    @InjectModel(RidePenalty.name)
    private readonly penalties: Model<RidePenaltyDocument>,
    @InjectModel(RiderComplianceState.name)
    private readonly states: Model<any>,
    private readonly ledger: MobilityLedgerService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly notifications?: NotificationDispatchService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort in unit harness */
    }
  }

  private riderIdentity(rider: RideRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(rider?.companyId || '').trim();
    const riderId = String(rider?.riderId || '').trim();
    if (!companyId || !riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    return { companyId, riderId };
  }

  private async applyCooldown(
    companyId: string,
    riderId: string,
    cooldownUntil: Date,
    penaltyId: string,
    now: Date,
  ): Promise<void> {
    if (!this.states) return;
    const existing = await findOneLean(this.states, { companyId, riderId });
    const reason = `driver_penalty:${penaltyId}`;
    if (!existing) {
      try {
        await createDoc(this.states, {
          companyId,
          riderId,
          paymentPolicy: 'standard',
          rollingPaymentPolicy: 'standard',
          onlineSharePct: 0,
          rollingWindowRides: 0,
          recentPaymentModes: [],
          duesPaise: 0,
          payablePaise: 0,
          signedBalancePaise: 0,
          duesCaps: {},
          onlineOnlyOverride: false,
          blocked: false,
          cooldownUntil,
          cooldownStartedAt: now,
          cooldownReason: reason,
          version: 0,
          createdAt: now,
          updatedAt: now,
        });
        return;
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
      }
    }
    const existingUntil = asDate(existing?.cooldownUntil);
    const keepExisting = Boolean(existingUntil && existingUntil.getTime() >= cooldownUntil.getTime());
    const nextUntil = keepExisting ? existingUntil! : cooldownUntil;
    await updateOneModel(
      this.states,
      { companyId, riderId },
      {
        $set: {
          cooldownUntil: nextUntil,
          cooldownStartedAt: keepExisting ? existing?.cooldownStartedAt ?? now : now,
          cooldownReason: keepExisting ? existing?.cooldownReason ?? reason : reason,
          updatedAt: now,
        },
        $inc: { version: 1 },
      },
    );
  }

  private async releaseCooldownForPenalty(
    companyId: string,
    riderId: string,
    penaltyId: string,
    now: Date,
  ): Promise<boolean> {
    if (!this.states) return false;
    const existing = await findOneLean(this.states, { companyId, riderId });
    if (!existing) return false;
    const reason = `driver_penalty:${penaltyId}`;
    if (String(existing.cooldownReason ?? '') !== reason) return false;
    const until = asDate(existing.cooldownUntil);
    if (!until || until.getTime() <= now.getTime()) return false;
    await updateOneModel(
      this.states,
      { companyId, riderId },
      {
        $unset: { cooldownUntil: 1, cooldownStartedAt: 1, cooldownReason: 1 },
        $set: { updatedAt: now },
        $inc: { version: 1 },
      },
    );
    return true;
  }

  /**
   * Apply the zone driver-penalty policy for a driver post-accept cancel or
   * confirmed driver no-show. Idempotent per `(companyId, rideId, type)`:
   * replays return the existing penalty without a second ledger debit.
   */
  async applyForRideEvent(input: ApplyRidePenaltyInput): Promise<ApplyRidePenaltyResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('penalty apply input is required');
    }
    const companyId = clean(input.companyId, 'companyId');
    const riderId = clean(input.riderId, 'riderId');
    const rideId = clean(input.rideId, 'rideId');
    const type = normalizeRidePenaltyType(input.type);
    const now = normalizeNow(input.now);
    const policy = normalizeRideCancellationPolicy(input.ridePolicy ?? null);
    const evaluation = evaluateRideDriverPenalty({
      type,
      rideStatus: input.rideStatus,
      reasonCode: input.reasonCode,
      policy,
    });
    if (!evaluation.applicable) {
      return { applied: false, replayed: false, evaluation, penalty: null };
    }
    const penaltyId = computeRidePenaltyId({ companyId, riderId, rideId, type });
    const penaltyKey = computeRidePenaltyKey({ companyId, rideId, type });
    const existing = await findOneLean(this.penalties, {
      companyId,
      $or: [{ penaltyId }, { penaltyKey }],
    });
    if (existing) {
      return {
        applied: false,
        replayed: true,
        evaluation,
        penalty: toRidePenaltyDto(existing),
      };
    }
    const evidenceRefs = normalizeRidePenaltyEvidenceRefs(input.evidenceRefs);
    const cooldownUntil =
      evaluation.cooldownMinutes > 0
        ? new Date(now.getTime() + evaluation.cooldownMinutes * 60_000)
        : undefined;
    const appealDeadlineAt = ridePenaltyAppealDeadline(now, evaluation.appealWindowHours);
    const ledgerPosted = await this.ledger.postEntry({
      companyId,
      riderId,
      type: 'penalty',
      amountPaise: -evaluation.amountPaise,
      referenceType: 'penalty',
      referenceId: penaltyId,
      rideId,
      description:
        input.description ||
        (type === 'post_accept_cancel'
          ? `Driver post-accept cancellation penalty (${input.reasonCode || 'cancelled'})`
          : `Driver no-show penalty (${input.reasonCode || 'no_show'})`),
      occurredAt: now,
      createdBy: clean(input.actorId || 'system', 'actorId', 120),
      metadata: {
        penaltyId,
        penaltyType: type,
        rideId,
        ...(input.reasonCode ? { reasonCode: String(input.reasonCode).slice(0, 64) } : {}),
        ...(input.rideStatus ? { rideStatus: String(input.rideStatus) } : {}),
        cooldownMinutes: evaluation.cooldownMinutes,
      },
      now,
    });
    let created: any;
    try {
      created = await createDoc(this.penalties, {
        penaltyId,
        penaltyKey,
        companyId,
        riderId,
        rideId,
        type,
        status: 'applied',
        amountPaise: evaluation.amountPaise,
        currency: 'INR',
        ...(input.reasonCode ? { reasonCode: String(input.reasonCode).slice(0, 64) } : {}),
        ...(input.rideStatus ? { rideStatus: String(input.rideStatus) } : {}),
        evidenceRefs,
        policySnapshot: { driverPenaltyPolicy: { ...policy.driverPenaltyPolicy } },
        cooldownMinutes: evaluation.cooldownMinutes,
        ...(cooldownUntil ? { cooldownUntil } : {}),
        ledgerEntryId: ledgerPosted.entry.entryId,
        appealDeadlineAt,
        appealEvidenceRefs: [],
        createdBy: clean(input.actorId || 'system', 'actorId', 120),
        version: 0,
        createdAt: now,
        updatedAt: now,
      });
    } catch (error) {
      if (isDuplicateKey(error)) {
        const raced = await findOneLean(this.penalties, { companyId, penaltyId });
        if (raced) {
          return { applied: false, replayed: true, evaluation, penalty: toRidePenaltyDto(raced) };
        }
      }
      throw error;
    }
    if (cooldownUntil) {
      await this.applyCooldown(companyId, riderId, cooldownUntil, penaltyId, now);
    }
    const dto = toRidePenaltyDto(created);
    await this.writeAudit({
      companyId,
      actorId: clean(input.actorId || 'system', 'actorId', 120),
      action: 'rides.penalty.applied',
      entity: 'rides.penalty',
      entityId: penaltyId,
      after: {
        penaltyId,
        riderId,
        rideId,
        type,
        status: 'applied',
        amountPaise: evaluation.amountPaise,
        cooldownMinutes: evaluation.cooldownMinutes,
        ...(cooldownUntil ? { cooldownUntil: cooldownUntil.toISOString() } : {}),
        ledgerEntryId: ledgerPosted.entry.entryId,
        appealDeadlineAt: appealDeadlineAt.toISOString(),
        ...(input.reasonCode ? { reasonCode: String(input.reasonCode).slice(0, 64) } : {}),
      },
    });
    await dispatchNotificationBestEffort(this.notifications, {
      companyId,
      audience: 'captain',
      principalId: riderId,
      event: 'earnings.penalty',
      data: {
        penaltyId,
        entryId: String(ledgerPosted.entry.entryId),
        rideId,
        penaltyType: type,
        amountPaise: evaluation.amountPaise,
      },
      dedupeKey: `earnings:penalty:${penaltyId}`,
      now,
      env: process.env,
    });
    return { applied: true, replayed: false, evaluation, penalty: dto };
  }

  private parseListFilter(
    query: Record<string, any>,
    required: Record<string, any>,
    options: { allowRiderFilter?: boolean } = {},
  ): { filter: Record<string, any>; page: number; limit: number } {
    const page = Math.max(1, Math.trunc(Number(query?.page) || 1));
    const limit = Math.min(200, Math.max(1, Math.trunc(Number(query?.limit) || 20)));
    const filter: Record<string, any> = { ...required };
    if (query?.status !== undefined && String(query.status).trim() !== '') {
      filter.status = String(query.status).trim().toLowerCase();
    }
    if (query?.type !== undefined && String(query.type).trim() !== '') {
      filter.type = normalizeRidePenaltyType(query.type);
    }
    if (
      options.allowRiderFilter !== false &&
      query?.riderId !== undefined &&
      String(query.riderId).trim() !== ''
    ) {
      filter.riderId = String(query.riderId).trim();
    }
    if (query?.rideId !== undefined && String(query.rideId).trim() !== '') {
      filter.rideId = String(query.rideId).trim();
    }
    return { filter, page, limit };
  }

  /** Rider GET /rider/rides/penalties (own penalties only). */
  async listRiderPenalties(
    rider: RideRiderPrincipal,
    query: Record<string, any> = {},
  ): Promise<Record<string, any>[]> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const { filter, page, limit } = this.parseListFilter(
      query,
      { companyId, riderId },
      { allowRiderFilter: false },
    );
    const rows = await findManyLean(this.penalties, filter, undefined, {
      sort: { createdAt: -1 },
      skip: (page - 1) * limit,
      limit,
    });
    return rows.map((row) => toRidePenaltyDto(row));
  }

  /** Admin GET /admin/rides/penalties (tenant scoped, filterable). */
  async listAdminPenalties(
    user: AuthUser,
    query: Record<string, any> = {},
  ): Promise<Record<string, any>[]> {
    const companyId = String(user?.companyId || '').trim();
    if (!companyId) throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    const { filter, page, limit } = this.parseListFilter(query, { companyId });
    const rows = await findManyLean(this.penalties, filter, undefined, {
      sort: { createdAt: -1 },
      skip: (page - 1) * limit,
      limit,
    });
    return rows.map((row) => toRidePenaltyDto(row));
  }

  /** Rider POST /rider/rides/penalties/{id}/appeal (`applied -> appealed`). */
  async appealPenalty(
    rider: RideRiderPrincipal,
    penaltyIdInput: string,
    dto: Record<string, any>,
    options: { now?: Date } = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const penaltyId = clean(penaltyIdInput, 'penaltyId');
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException('appeal payload is required');
    }
    const reason = typeof dto.reason === 'string' ? dto.reason.trim() : '';
    if (
      reason.length < RIDE_PENALTY_REASON_MIN_LENGTH ||
      reason.length > RIDE_PENALTY_REASON_MAX_LENGTH
    ) {
      throw new BadRequestException(
        `reason is required (${RIDE_PENALTY_REASON_MIN_LENGTH}..${RIDE_PENALTY_REASON_MAX_LENGTH} characters)`,
      );
    }
    const evidenceRefs = normalizeRidePenaltyEvidenceRefs(dto.evidenceRefs);
    const now = normalizeNow(options.now);
    const row = await findOneLean(this.penalties, { companyId, penaltyId });
    if (!row) {
      throw new NotFoundException({
        code: 'RIDE_NOT_FOUND',
        reasonCode: 'PENALTY_NOT_FOUND',
        message: 'Penalty not found',
        penaltyId,
      });
    }
    if (String(row.riderId || '') !== riderId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'Penalty belongs to another rider',
        penaltyId,
      });
    }
    const status = String(row.status || 'applied').trim().toLowerCase();
    if (status === 'appealed') {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'PENALTY_APPEAL_ALREADY_FILED',
        message: 'Penalty appeal has already been filed',
        penaltyId,
      });
    }
    if (status === 'upheld' || status === 'waived') {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'PENALTY_APPEAL_ALREADY_RESOLVED',
        message: 'Penalty appeal has already been resolved',
        penaltyId,
        status,
      });
    }
    if (status !== 'applied') {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'PENALTY_NOT_APPEALABLE',
        message: `Penalty in status '${status}' cannot be appealed`,
        penaltyId,
        status,
      });
    }
    const deadline = asDate(row.appealDeadlineAt);
    if (deadline && now.getTime() > deadline.getTime()) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'PENALTY_APPEAL_WINDOW_EXPIRED',
        message: 'Penalty appeal window has expired',
        penaltyId,
        appealDeadlineAt: deadline.toISOString(),
      });
    }
    const updated = await findOneAndUpdateLean(
      this.penalties,
      {
        companyId,
        penaltyId,
        riderId,
        status: 'applied',
        version: Number.isFinite(Number(row.version)) ? Number(row.version) : 0,
      },
      {
        $set: {
          status: 'appealed',
          appealReason: reason,
          appealEvidenceRefs: evidenceRefs,
          appealSubmittedAt: now,
          updatedAt: now,
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updated) {
      const fresh = await findOneLean(this.penalties, { companyId, penaltyId });
      const freshStatus = String(fresh?.status || '').trim().toLowerCase();
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode:
          freshStatus === 'appealed'
            ? 'PENALTY_APPEAL_ALREADY_FILED'
            : freshStatus === 'upheld' || freshStatus === 'waived'
              ? 'PENALTY_APPEAL_ALREADY_RESOLVED'
              : 'PENALTY_NOT_APPEALABLE',
        message: 'Penalty changed before the appeal could be filed',
        penaltyId,
        ...(freshStatus ? { status: freshStatus } : {}),
      });
    }
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'rides.penalty.appealed',
      entity: 'rides.penalty',
      entityId: penaltyId,
      before: { status: 'applied', version: Number(row.version ?? 0) },
      after: {
        status: 'appealed',
        riderId,
        rideId: row.rideId ?? null,
        type: row.type ?? null,
        amountPaise: row.amountPaise ?? 0,
        reason,
        evidenceRefs: evidenceRefs.length,
        appealDeadlineAt: deadline ? deadline.toISOString() : null,
      },
    });
    return toRidePenaltyDto(updated);
  }

  /** Admin POST /admin/rides/penalties/{id}/resolve (`appealed -> upheld|waived`). */
  async resolvePenalty(
    user: AuthUser,
    penaltyIdInput: string,
    dto: Record<string, any>,
    options: { now?: Date } = {},
  ): Promise<Record<string, any>> {
    const companyId = String(user?.companyId || '').trim();
    if (!companyId) throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    const penaltyId = clean(penaltyIdInput, 'penaltyId');
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException('resolution payload is required');
    }
    const decision: RidePenaltyDecision = normalizeRidePenaltyDecision(dto.decision);
    const note = typeof dto.note === 'string' ? dto.note.trim() : '';
    if (
      note.length < RIDE_PENALTY_RESOLVE_NOTE_MIN_LENGTH ||
      note.length > RIDE_PENALTY_RESOLVE_NOTE_MAX_LENGTH
    ) {
      throw new BadRequestException(
        `note is required (${RIDE_PENALTY_RESOLVE_NOTE_MIN_LENGTH}..${RIDE_PENALTY_RESOLVE_NOTE_MAX_LENGTH} characters)`,
      );
    }
    const now = normalizeNow(options.now);
    const actorId = actorIdOf(user);
    const row = await findOneLean(this.penalties, { companyId, penaltyId });
    if (!row) {
      throw new NotFoundException({
        code: 'RIDE_NOT_FOUND',
        reasonCode: 'PENALTY_NOT_FOUND',
        message: 'Penalty not found',
        penaltyId,
      });
    }
    const status = String(row.status || '').trim().toLowerCase();
    if (status === 'upheld' || status === 'waived') {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'PENALTY_APPEAL_ALREADY_RESOLVED',
        message: 'Penalty appeal has already been resolved',
        penaltyId,
        status,
      });
    }
    if (status === 'applied') {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'PENALTY_NOT_APPEALED',
        message: 'Penalty has not been appealed',
        penaltyId,
      });
    }
    if (status !== 'appealed') {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'PENALTY_NOT_APPEALABLE',
        message: `Penalty in status '${status}' cannot be resolved`,
        penaltyId,
      });
    }
    const nextStatus = decision === 'uphold' ? 'upheld' : 'waived';
    const updated = await findOneAndUpdateLean(
      this.penalties,
      {
        companyId,
        penaltyId,
        status: 'appealed',
        version: Number.isFinite(Number(row.version)) ? Number(row.version) : 0,
      },
      {
        $set: {
          status: nextStatus,
          appealDecision: decision,
          appealResolvedAt: now,
          appealResolvedBy: actorId,
          appealResolutionNote: note,
          ...(decision === 'uphold' ? { upheldAt: now } : { waivedAt: now }),
          updatedAt: now,
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updated) {
      const fresh = await findOneLean(this.penalties, { companyId, penaltyId });
      const freshStatus = String(fresh?.status || '').trim().toLowerCase();
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode:
          freshStatus === 'upheld' || freshStatus === 'waived'
            ? 'PENALTY_APPEAL_ALREADY_RESOLVED'
            : freshStatus === 'applied'
              ? 'PENALTY_NOT_APPEALED'
              : 'PENALTY_NOT_APPEALABLE',
        message: 'Penalty changed before resolution completed',
        penaltyId,
        ...(freshStatus ? { status: freshStatus } : {}),
      });
    }
    let reversalEntryId: string | undefined;
    let cooldownReleased = false;
    if (decision === 'waive') {
      if (row.ledgerEntryId) {
        const reversed = await this.ledger.reverseEntry({
          companyId,
          entryId: String(row.ledgerEntryId),
          riderId: String(row.riderId),
          reason: `Penalty waived: ${note}`,
          actorId,
          now,
        });
        reversalEntryId = String(reversed.entry.entryId);
        await updateOneModel(
          this.penalties,
          { companyId, penaltyId },
          { $set: { reversalEntryId, updatedAt: now }, $inc: { version: 1 } },
        );
      }
      cooldownReleased = await this.releaseCooldownForPenalty(
        companyId,
        String(row.riderId),
        penaltyId,
        now,
      );
    }
    await this.writeAudit({
      companyId,
      actorId,
      action: 'rides.penalty.resolved',
      entity: 'rides.penalty',
      entityId: penaltyId,
      before: { status: 'appealed', version: Number(row.version ?? 0) },
      after: {
        status: nextStatus,
        decision,
        riderId: row.riderId,
        rideId: row.rideId ?? null,
        type: row.type ?? null,
        amountPaise: row.amountPaise ?? 0,
        note,
        ...(reversalEntryId ? { reversalEntryId } : {}),
        cooldownReleased,
      },
    });
    const fresh = (await findOneLean(this.penalties, { companyId, penaltyId })) ?? updated;
    return toRidePenaltyDto(fresh);
  }
}

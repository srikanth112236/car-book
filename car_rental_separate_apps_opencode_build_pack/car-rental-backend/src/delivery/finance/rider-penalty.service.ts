import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type { PageQueryDto } from '../contracts/common.dto';
import type { RiderPenaltyAppealDto } from '../contracts/rider.dto';
import type { RiderIncentiveCreateDto, RiderPenaltyCreateDto, RiderPenaltyResolveDto } from '../contracts/admin.dto';
import type { RiderLedgerEntryDto, RiderPenaltyDto } from '../contracts/response.dto';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import { Rider, RiderDocument } from '../riders/schemas/rider.schema';
import {
  RIDER_PENALTY_TYPES,
  canFilePenaltyAppeal,
  canResolvePenaltyAppeal,
  computePenaltyHoldUntil,
  maxDate,
  roundRiderMoney,
} from './rider-finance.rules';
import { RiderLedgerService } from './rider-ledger.service';
import { RiderPenalty, RiderPenaltyDocument } from './schemas/rider-penalty.schema';
import { DeliveryNotificationService } from '../notifications/delivery-notification.service';

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function cleanId(value: unknown, label: string): string {
  const id = String(value ?? '').trim();
  if (!id) throw new BadRequestException(`${label} is required`);
  return id;
}

function asDate(value: unknown): Date | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function iso(value: unknown): string | undefined {
  const date = asDate(value);
  return date ? date.toISOString() : undefined;
}

function normalizeEvidenceRefs(input: unknown): string[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new BadRequestException('evidenceRefs must be an array');
  const out: string[] = [];
  for (const raw of input) {
    const value = String(raw ?? '').trim();
    if (!value) continue;
    if (value.length > 300) throw new BadRequestException('Each evidenceRef must be at most 300 characters');
    if (!out.includes(value)) out.push(value);
    if (out.length > 10) throw new BadRequestException('At most 10 evidenceRefs are allowed');
  }
  return out;
}

/**
 * Rider penalties + appeal workflow (Chunk 5.9).
 *
 * Penalties are only created through the admin policy path and always post an
 * append-only ledger debit; riders can file a single appeal while `applied`;
 * admins resolve an `appealed` penalty by upholding it or waiving it, where a
 * waiver appends a reversing ledger credit (the original debit is never edited
 * or deleted) and releases matching penalty-hold/cooldown gates.
 */
@Injectable()
export class RiderPenaltyService {
  private readonly logger = new Logger(RiderPenaltyService.name);

  constructor(
    @InjectModel(RiderPenalty.name)
    private readonly penalties: Model<RiderPenaltyDocument>,
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    private readonly ledger: RiderLedgerService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly notifications?: DeliveryNotificationService,
  ) {}

  private companyId(user: AuthUser): string {
    const id = String(user?.companyId ?? '').trim();
    if (!id) throw new ForbiddenException('No company scope');
    return id;
  }

  private riderScope(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) throw new BadRequestException('Rider scope is required');
    return { companyId, riderId };
  }

  private async writeAudit(entry: Parameters<AuditLogService['write']>[0]): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch (error: any) {
      this.logger.warn(`rider penalty audit write failed: ${error?.message || error}`);
    }
  }

  private async notify(
    input: {
      companyId: string;
      event: string;
      notificationId: string;
      audience: 'rider' | 'admin';
      riderId?: string;
      title?: string;
      body?: string;
      payload: Record<string, any>;
      now?: Date;
    },
  ): Promise<void> {
    if (!this.notifications || typeof this.notifications.dispatch !== 'function') return;
    try {
      await this.notifications.dispatch(
        {
          companyId: input.companyId,
          event: input.event,
          notificationId: input.notificationId,
          recipient: {
            audience: input.audience,
            ...(input.riderId ? { riderId: input.riderId } : {}),
          },
          ...(input.title ? { title: input.title } : {}),
          ...(input.body ? { body: input.body } : {}),
          payload: input.payload,
          data: input.payload,
        },
        { ...(input.now ? { now: input.now } : {}) },
      );
    } catch (error: any) {
      this.logger.warn(`rider penalty notification failed: ${error?.message || error}`);
    }
  }

  private dto(row: any): RiderPenaltyDto {
    const cooldownUntil = asDate(row?.cooldownUntil ?? row?.penaltyHoldUntil);
    const amount = roundRiderMoney(Number(row?.amount) || 0);
    return {
      penaltyId: String(row?.penaltyId ?? ''),
      riderId: String(row?.riderId ?? ''),
      type: String(row?.type ?? ''),
      amount,
      status: String(row?.status ?? 'applied'),
      ...(row?.reason ? { reason: String(row.reason) } : {}),
      ...(Array.isArray(row?.evidenceRefs) && row.evidenceRefs.length
        ? { evidenceRefs: row.evidenceRefs.map(String) }
        : {}),
      ...(row?.cooldownMinutes !== undefined && row?.cooldownMinutes !== null
        ? { cooldownMinutes: Number(row.cooldownMinutes) }
        : {}),
      ...(cooldownUntil ? { cooldownUntil: cooldownUntil.toISOString() } : {}),
      ...(row?.appealReason ? { appealReason: String(row.appealReason) } : {}),
      ...(Array.isArray(row?.appealEvidenceRefs) && row.appealEvidenceRefs.length
        ? { appealEvidenceRefs: row.appealEvidenceRefs.map(String) }
        : {}),
      ...(iso(row?.appealSubmittedAt) ? { appealSubmittedAt: iso(row?.appealSubmittedAt) } : {}),
      ...(iso(row?.appealResolvedAt) ? { appealResolvedAt: iso(row?.appealResolvedAt) } : {}),
      ...(row?.appealResolvedBy ? { appealResolvedBy: String(row.appealResolvedBy) } : {}),
      ...(row?.appealResolutionNote ? { appealResolutionNote: String(row.appealResolutionNote) } : {}),
      ...(row?.ledgerEntryId ? { ledgerEntryId: String(row.ledgerEntryId) } : {}),
      ...(row?.reversalEntryId ? { reversalEntryId: String(row.reversalEntryId) } : {}),
      ...(iso(row?.createdAt) ? { createdAt: iso(row?.createdAt) } : {}),
      ...(iso(row?.updatedAt) ? { updatedAt: iso(row?.updatedAt) } : {}),
    };
  }

  /** Admin creates a policy penalty: validation, rider gates, ledger debit, audit. */
  async createPenalty(
    user: AuthUser,
    riderIdInput: string,
    dto: RiderPenaltyCreateDto,
    options: { now?: Date } = {},
  ): Promise<RiderPenaltyDto> {
    const companyId = this.companyId(user);
    const riderId = cleanId(riderIdInput, 'riderId');
    const rider = await this.ledger.requireRider(companyId, riderId);
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Penalty payload is required');
    const type = String(dto.type ?? '').trim();
    if (!(RIDER_PENALTY_TYPES as readonly string[]).includes(type)) {
      throw new BadRequestException(`type must be one of ${RIDER_PENALTY_TYPES.join(', ')}`);
    }
    const amount = roundRiderMoney(Number(dto.amount));
    if (!Number.isFinite(amount) || amount < 0 || amount > 100000) {
      throw new BadRequestException('amount must be between 0 and 100000');
    }
    const reason = String(dto.reason ?? '').trim();
    if (reason.length < 3 || reason.length > 500) {
      throw new BadRequestException('reason must be 3-500 characters');
    }
    const evidenceRefs = normalizeEvidenceRefs(dto.evidenceRefs);
    const cooldownRaw = dto.cooldownMinutes === undefined || dto.cooldownMinutes === null ? 0 : Number(dto.cooldownMinutes);
    if (!Number.isInteger(cooldownRaw) || cooldownRaw < 0 || cooldownRaw > 10080) {
      throw new BadRequestException('cooldownMinutes must be an integer between 0 and 10080');
    }
    const now = options.now instanceof Date ? options.now : new Date();
    const penaltyId = `pen_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
    const holdUntil = computePenaltyHoldUntil(now, cooldownRaw);
    const doc: Record<string, any> = {
      penaltyId,
      companyId,
      riderId,
      type,
      amount,
      reason,
      evidenceRefs,
      cooldownMinutes: cooldownRaw,
      status: 'applied',
      ...(holdUntil ? { cooldownUntil: holdUntil, penaltyHoldUntil: holdUntil } : {}),
      createdBy: user?.sub,
      createdAt: now,
      updatedAt: now,
    };
    await this.penalties.create(doc as any);
    const ledgerResult = await this.ledger.recordPenaltyDebit({
      companyId,
      riderId,
      penaltyId,
      amount,
      penaltyType: type,
      reason,
      actorId: user?.sub,
      now,
    });
    const ledgerEntryId = ledgerResult.entry?.entryId ? String(ledgerResult.entry.entryId) : undefined;
    if (ledgerEntryId) {
      doc.ledgerEntryId = ledgerEntryId;
      await this.penalties.updateOne(
        { companyId, penaltyId },
        { $set: { ledgerEntryId, updatedAt: now } },
      );
    }

    const set: Record<string, any> = {};
    if (holdUntil) {
      const prevCooldown = asDate(rider?.cooldownUntil);
      const prevHold = asDate(rider?.penaltyHoldUntil);
      const nextCooldown = maxDate(prevCooldown, holdUntil);
      const nextHold = maxDate(prevHold, holdUntil);
      if (nextCooldown) set.cooldownUntil = nextCooldown;
      if (nextHold) set.penaltyHoldUntil = nextHold;
    }
    const update: Record<string, any> = { $inc: { activeWarnings: 1 } };
    if (Object.keys(set).length) update.$set = set;
    await this.riders.updateOne({ companyId, riderId }, update);

    const out = this.dto(doc);
    await this.writeAudit({
      companyId,
      actorId: user?.sub,
      action: 'delivery.rider.penalty.created',
      entity: 'rider.penalty',
      entityId: penaltyId,
      after: {
        penaltyId,
        riderId,
        type,
        amount,
        cooldownMinutes: cooldownRaw,
        hasEvidence: evidenceRefs.length > 0,
        ledgerEntryId: ledgerEntryId ?? null,
      },
    });
    await this.notify({
      companyId,
      event: 'delivery.rider.penalty_created',
      notificationId: `penalty_created:${penaltyId}`,
      audience: 'rider',
      riderId,
      title: 'Penalty applied',
      body: `A penalty of INR ${amount} was applied to your account (${type}). You can appeal it from Earnings > Penalties.`,
      payload: {
        penaltyId,
        riderId,
        type,
        amount,
        cooldownMinutes: cooldownRaw,
        status: 'applied',
      },
      now,
    });
    return out;
  }

  /** Admin credits an incentive (zone/streak/peak/goodwill) through the append-only ledger. */
  async createIncentive(
    user: AuthUser,
    riderIdInput: string,
    dto: RiderIncentiveCreateDto,
    options: { now?: Date } = {},
  ): Promise<RiderLedgerEntryDto> {
    const companyId = this.companyId(user);
    const riderId = cleanId(riderIdInput, 'riderId');
    await this.ledger.requireRider(companyId, riderId);
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Incentive payload is required');
    const result = await this.ledger.recordIncentive({
      companyId,
      riderId,
      type: dto.type,
      amount: dto.amount,
      reason: dto.reason,
      referenceId: dto.referenceId,
      actorId: user?.sub,
      now: options.now,
    });
    const out = this.ledger.toDto(result.entry);
    if (result.created) {
      await this.writeAudit({
        companyId,
        actorId: user?.sub,
        action: 'delivery.rider.incentive.created',
        entity: 'rider.ledger',
        entityId: out.entryId,
        after: {
          entryId: out.entryId,
          riderId,
          incentiveType: dto.type,
          amount: out.amount,
          balanceAfter: out.balanceAfter,
        },
      });
    }
    return out;
  }

  async listAdminPenalties(user: AuthUser, riderIdInput: string): Promise<RiderPenaltyDto[]> {
    const companyId = this.companyId(user);
    const riderId = cleanId(riderIdInput, 'riderId');
    await this.ledger.requireRider(companyId, riderId);
    const rows: any[] = await this.penalties
      .find({ companyId, riderId })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    return (rows ?? []).map((row) => this.dto(row));
  }

  async listRiderPenalties(
    actor: DeliveryRiderPrincipal,
    query: PageQueryDto = {},
  ): Promise<RiderPenaltyDto[]> {
    const { companyId, riderId } = this.riderScope(actor);
    await this.ledger.requireRider(companyId, riderId);
    const page = Math.max(1, Number(query?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query?.limit) || 20));
    const rows: any[] = await this.penalties
      .find({ companyId, riderId })
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    return (rows ?? []).map((row) => this.dto(row));
  }

  /** Rider files one appeal against an `applied` penalty (own tenant/rider only). */
  async submitAppeal(
    actor: DeliveryRiderPrincipal,
    penaltyIdInput: string,
    dto: RiderPenaltyAppealDto,
    options: { now?: Date } = {},
  ): Promise<RiderPenaltyDto> {
    const { companyId, riderId } = this.riderScope(actor);
    const penaltyId = cleanId(penaltyIdInput, 'penaltyId');
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Appeal payload is required');
    const reason = String(dto.reason ?? '').trim();
    if (reason.length < 10 || reason.length > 500) {
      throw new BadRequestException('Appeal reason must be 10-500 characters');
    }
    const evidenceRefs = normalizeEvidenceRefs(dto.evidenceRefs);
    const existing = plain(
      await this.penalties.findOne({ companyId, riderId, penaltyId }).lean(),
    );
    if (!existing) {
      throw new NotFoundException({ code: 'PENALTY_NOT_FOUND', message: 'Rider penalty not found', penaltyId });
    }
    if (existing.status === 'appealed') {
      throw new ConflictException({
        code: 'PENALTY_APPEAL_ALREADY_FILED',
        message: 'An appeal has already been filed for this penalty',
        penaltyId,
        status: existing.status,
      });
    }
    if (!canFilePenaltyAppeal(existing.status)) {
      throw new ConflictException({
        code: 'PENALTY_NOT_APPEALABLE',
        message: `Penalty in status '${String(existing.status)}' cannot be appealed`,
        penaltyId,
        status: existing.status,
      });
    }
    const now = options.now instanceof Date ? options.now : new Date();
    const updated = plain(
      await this.penalties.findOneAndUpdate(
        { companyId, riderId, penaltyId, status: 'applied' },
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
      ),
    );
    if (!updated) {
      throw new ConflictException({
        code: 'PENALTY_APPEAL_ALREADY_FILED',
        message: 'Penalty appeal state changed concurrently; refresh and retry',
        penaltyId,
      });
    }
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'delivery.rider.penalty.appealed',
      entity: 'rider.penalty',
      entityId: penaltyId,
      before: { status: 'applied' },
      after: {
        status: 'appealed',
        penaltyId,
        riderId,
        type: existing.type,
        amount: Number(existing.amount) || 0,
        hasEvidence: evidenceRefs.length > 0,
      },
    });
    await this.notify({
      companyId,
      event: 'delivery.rider.penalty_appealed',
      notificationId: `penalty_appealed:${penaltyId}`,
      audience: 'admin',
      title: 'Penalty appeal filed',
      body: `Rider ${riderId} appealed penalty ${penaltyId} (${String(existing.type)}).`,
      payload: {
        penaltyId,
        riderId,
        type: existing.type,
        amount: Number(existing.amount) || 0,
        status: 'appealed',
      },
      now,
    });
    return this.dto(updated);
  }

  /** Admin resolves an `appealed` penalty: uphold, or waive + append reversal credit. */
  async resolveAppeal(
    user: AuthUser,
    riderIdInput: string,
    penaltyIdInput: string,
    dto: RiderPenaltyResolveDto,
    options: { now?: Date } = {},
  ): Promise<RiderPenaltyDto> {
    const companyId = this.companyId(user);
    const riderId = cleanId(riderIdInput, 'riderId');
    const penaltyId = cleanId(penaltyIdInput, 'penaltyId');
    await this.ledger.requireRider(companyId, riderId);
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Resolution payload is required');
    const decision = String(dto.decision ?? '').trim();
    if (decision !== 'uphold' && decision !== 'waive') {
      throw new BadRequestException("decision must be 'uphold' or 'waive'");
    }
    const note = String(dto.note ?? '').trim();
    if (note.length < 3 || note.length > 500) {
      throw new BadRequestException('note must be 3-500 characters');
    }
    const existing = plain(
      await this.penalties.findOne({ companyId, riderId, penaltyId }).lean(),
    );
    if (!existing) {
      throw new NotFoundException({ code: 'PENALTY_NOT_FOUND', message: 'Rider penalty not found', penaltyId });
    }
    if (!canResolvePenaltyAppeal(existing.status)) {
      const alreadyResolved = existing.status === 'upheld' || existing.status === 'waived';
      throw new ConflictException({
        code: alreadyResolved ? 'PENALTY_APPEAL_ALREADY_RESOLVED' : 'PENALTY_NOT_APPEALED',
        message: alreadyResolved
          ? `Penalty appeal is already resolved (${String(existing.status)})`
          : `Penalty in status '${String(existing.status)}' has no open appeal`,
        penaltyId,
        status: existing.status,
      });
    }
    const now = options.now instanceof Date ? options.now : new Date();
    const set: Record<string, any> = {
      status: decision === 'uphold' ? 'upheld' : 'waived',
      appealResolvedAt: now,
      appealResolvedBy: user?.sub,
      appealResolutionNote: note,
      updatedAt: now,
    };
    let reversalEntryId: string | undefined;
    if (decision === 'waive') {
      const reversal = await this.ledger.recordPenaltyReversal({
        companyId,
        riderId,
        penaltyId,
        amount: Number(existing.amount) || 0,
        reason: note,
        reversalOfEntryId: existing.ledgerEntryId,
        actorId: user?.sub,
        now,
      });
      reversalEntryId = reversal.entry?.entryId ? String(reversal.entry.entryId) : undefined;
      if (reversalEntryId) set.reversalEntryId = reversalEntryId;
    }
    const updated = plain(
      await this.penalties.findOneAndUpdate(
        { companyId, riderId, penaltyId, status: 'appealed' },
        { $set: set, $inc: { version: 1 } },
        { new: true },
      ),
    );
    if (!updated) {
      throw new ConflictException({
        code: 'PENALTY_APPEAL_ALREADY_RESOLVED',
        message: 'Penalty appeal state changed concurrently; refresh and retry',
        penaltyId,
      });
    }
    if (decision === 'waive') {
      const rider = await this.ledger.requireRider(companyId, riderId);
      const unset: Record<string, string> = {};
      const penaltyHold = asDate(existing.penaltyHoldUntil);
      const riderHold = asDate(rider?.penaltyHoldUntil);
      if (penaltyHold && (!riderHold || riderHold.getTime() <= penaltyHold.getTime())) {
        unset.penaltyHoldUntil = '';
      }
      const penaltyCooldown = asDate(existing.cooldownUntil);
      const riderCooldown = asDate(rider?.cooldownUntil);
      if (penaltyCooldown && (!riderCooldown || riderCooldown.getTime() <= penaltyCooldown.getTime())) {
        unset.cooldownUntil = '';
      }
      const warnings = Math.max(0, Number(rider?.activeWarnings ?? 0) - 1);
      const update: Record<string, any> = {
        $set: { activeWarnings: warnings, updatedAt: now },
      };
      if (Object.keys(unset).length) update.$unset = unset;
      await this.riders.updateOne({ companyId, riderId }, update);
    }
    await this.writeAudit({
      companyId,
      actorId: user?.sub,
      action: 'delivery.rider.penalty.resolved',
      entity: 'rider.penalty',
      entityId: penaltyId,
      before: { status: 'appealed' },
      after: {
        status: decision === 'uphold' ? 'upheld' : 'waived',
        penaltyId,
        riderId,
        decision,
        amount: Number(existing.amount) || 0,
        reversalEntryId: reversalEntryId ?? null,
      },
    });
    const finalStatus = decision === 'uphold' ? 'upheld' : 'waived';
    await this.notify({
      companyId,
      event: 'delivery.rider.penalty_resolved',
      notificationId: `penalty_resolved:${penaltyId}:${finalStatus}`,
      audience: 'rider',
      riderId,
      title: 'Penalty appeal resolved',
      body: `Your appeal for penalty ${penaltyId} was ${finalStatus}.`,
      payload: {
        penaltyId,
        riderId,
        decision,
        status: finalStatus,
        amount: Number(existing.amount) || 0,
        reversalEntryId: reversalEntryId ?? null,
      },
      now,
    });
    return this.dto(updated);
  }
}

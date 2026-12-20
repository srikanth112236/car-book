import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { resolveKycRecheckIntervalDays } from '../kyc/kyc.rules';
import type { AdminListQueryDto, SuspendRiderDto, VerifyRiderDto } from '../contracts/admin.dto';
import type { AdminRiderDetailDto, AdminRiderSummaryDto } from '../contracts/response.dto';
import {
  buildKycReviewUpdate,
  buildSuspendRiderUpdate,
  mapAdminRiderDetail,
  mapAdminRiderSummary,
  parseSuspendRiderInput,
  parseVerifyRiderInput,
} from './rider-admin.rules';
import { RiderDevice, RiderDeviceDocument } from './schemas/rider-device.schema';
import { RiderDocumentRecord, RiderDocumentRecordDocument } from './schemas/rider-document.schema';
import { Rider, RiderDocument } from './schemas/rider.schema';
import { RiderAvailability, RiderAvailabilityDocument } from './schemas/rider-availability.schema';
import { RiderSubscription, RiderSubscriptionDocument } from './schemas/rider-subscription.schema';
import { RiderVehicle, RiderVehicleDocument } from './schemas/rider-vehicle.schema';
import { RiderPenalty, RiderPenaltyDocument } from '../finance/schemas/rider-penalty.schema';

export interface RiderAdminOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function cleanId(value: unknown, label: string): string {
  const id = String(value ?? '').trim();
  if (!id) throw new BadRequestException(`${label} is required`);
  return id;
}

function escapeRegex(value: string): string {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Admin rider directory + KYC review/suspension controls (Chunk 7.2).
 *
 * Tenant-scoped reads return masked PII only (phone/doc numbers/devices),
 * include KYC/docs/vehicles/subscriptions/devices/penalties/performance and
 * keep raw phone, document numbers, device auth tokens and push subscriptions
 * out of responses. Mutations write audit entries with no raw PII.
 */
@Injectable()
export class RiderAdminService {
  constructor(
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    @InjectModel(RiderAvailability.name)
    private readonly availabilities: Model<RiderAvailabilityDocument>,
    @InjectModel(RiderDocumentRecord.name)
    private readonly documents: Model<RiderDocumentRecordDocument>,
    @InjectModel(RiderVehicle.name) private readonly vehicles: Model<RiderVehicleDocument>,
    @InjectModel(RiderSubscription.name)
    private readonly subscriptions: Model<RiderSubscriptionDocument>,
    @InjectModel(RiderDevice.name) private readonly devices: Model<RiderDeviceDocument>,
    @InjectModel(RiderPenalty.name) private readonly penalties: Model<RiderPenaltyDocument>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private companyId(user: AuthUser): string {
    const id = String(user?.companyId ?? '').trim();
    if (!id) throw new ForbiddenException('No company scope');
    return id;
  }

  private actorId(user: AuthUser): string | undefined {
    const id = (user as any)?.sub ?? (user as any)?.id ?? (user as any)?._id;
    return id ? String(id) : undefined;
  }

  private async writeAudit(entry: {
    companyId: string;
    actorId?: string;
    action: string;
    entity: string;
    entityId: string;
    before?: any;
    after?: any;
  }): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit is additive and must not undo committed admin action */
    }
  }

  private async findRider(companyId: string, riderId: string): Promise<any> {
    const rider = plain(await this.riders.findOne({ companyId, riderId }).lean());
    if (!rider) {
      throw new NotFoundException({
        code: 'RIDER_NOT_FOUND',
        message: 'Rider not found',
        riderId,
      });
    }
    return rider;
  }

  async listRiders(
    user: AuthUser,
    query: AdminListQueryDto = {},
  ): Promise<AdminRiderSummaryDto[]> {
    const companyId = this.companyId(user);
    const filter: Record<string, any> = { companyId };
    if (query?.status) filter.status = String(query.status).trim();
    if (query?.zoneId) filter.zoneIds = String(query.zoneId).trim();
    if (query?.q) {
      const rx = new RegExp(escapeRegex(String(query.q).trim().slice(0, 80)), 'i');
      filter.$or = [{ riderId: rx }, { fullName: rx }, { phone: rx }, { email: rx }];
    }
    if (query?.from || query?.to) {
      const range: Record<string, any> = {};
      if (query.from) range.$gte = new Date(query.from);
      if (query.to) range.$lte = new Date(query.to);
      filter.createdAt = range;
    }
    const page = Math.max(1, Number(query?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query?.limit) || 20));
    const rows: any[] = await this.riders
      .find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean();
    const riderIds = (rows ?? []).map((row) => String(row?.riderId ?? '')).filter(Boolean);
    const availabilityRows: any[] = riderIds.length
      ? (await this.availabilities.find({ companyId, riderId: { $in: riderIds } }).lean()) ?? []
      : [];
    const availabilityByRider = new Map<string, any>(
      availabilityRows.map((row): [string, any] => [String(row?.riderId ?? ''), row]),
    );
    return (rows ?? []).map((row) =>
      mapAdminRiderSummary(row, availabilityByRider.get(String(row?.riderId ?? '')) ?? null),
    );
  }

  async getRider(
    user: AuthUser,
    riderIdInput: string,
    options: RiderAdminOptions = {},
  ): Promise<AdminRiderDetailDto> {
    const companyId = this.companyId(user);
    const riderId = cleanId(riderIdInput, 'riderId');
    const rider = await this.findRider(companyId, riderId);
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const filter = { companyId, riderId };
    const [availability, documents, vehicles, subscriptions, devices, penalties] = await Promise.all([
      this.availabilities.findOne(filter).lean(),
      this.documents.find(filter).sort({ uploadedAt: -1 }).limit(200).lean(),
      this.vehicles.find(filter).sort({ vehicleId: 1 }).limit(200).lean(),
      this.subscriptions.find(filter).sort({ endsAt: -1 }).limit(100).lean(),
      this.devices.find(filter).sort({ lastSeenAt: -1 }).limit(100).lean(),
      this.penalties.find(filter).sort({ createdAt: -1 }).limit(100).lean(),
    ]);
    return mapAdminRiderDetail({
      rider,
      availability: plain(availability),
      documents: Array.isArray(documents) ? documents : [],
      vehicles: Array.isArray(vehicles) ? vehicles : [],
      subscriptions: Array.isArray(subscriptions) ? subscriptions : [],
      devices: Array.isArray(devices) ? devices : [],
      penalties: Array.isArray(penalties) ? penalties : [],
      now,
      env: options.env ?? process.env,
    });
  }

  async verifyRider(
    user: AuthUser,
    riderIdInput: string,
    dto: VerifyRiderDto,
    options: RiderAdminOptions = {},
  ): Promise<AdminRiderDetailDto> {
    const companyId = this.companyId(user);
    const riderId = cleanId(riderIdInput, 'riderId');
    const parsed = parseVerifyRiderInput(dto as any);
    if (!parsed.ok) {
      const errors = (parsed as { errors: string[] }).errors;
      throw new BadRequestException({
        code: 'RIDER_KYC_REVIEW_INVALID',
        message: errors.join('; '),
        errors,
      });
    }
    const rider = await this.findRider(companyId, riderId);
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const actorId = this.actorId(user);
    const update = buildKycReviewUpdate(rider, parsed.value.decision, parsed.value.note, now, actorId);
    let documentsUpdated = 0;
    if (update.documentStatus) {
      const recheckAt = new Date(
        now.getTime() + resolveKycRecheckIntervalDays(options.env ?? process.env) * 86_400_000,
      );
      const docUpdate =
        update.documentStatus === 'approved'
          ? {
              $set: { status: 'approved', verifiedAt: now, manualReview: false, recheckAt },
              $unset: {
                rejectionReason: 1,
                manualReviewDueAt: 1,
                manualReviewSlaBreachedAt: 1,
                lastRecheckError: 1,
              },
            }
          : {
              $set: { status: 'rejected', rejectionReason: parsed.value.note, manualReview: false },
              $unset: {
                manualReviewDueAt: 1,
                manualReviewSlaBreachedAt: 1,
                recheckAt: 1,
                lastRecheckError: 1,
              },
            };
      const result: any = await this.documents.updateMany(
        { companyId, riderId, status: 'pending' },
        docUpdate,
      );
      documentsUpdated = Number(result?.modifiedCount ?? result?.matchedCount ?? 0);
    }
    const updated = plain(
      await this.riders
        .findOneAndUpdate(
          { companyId, riderId },
          {
            $set: update.set,
            ...(Object.keys(update.unset).length ? { $unset: update.unset } : {}),
          },
          { new: true },
        )
        .lean(),
    );
    if (!updated) {
      throw new NotFoundException({ code: 'RIDER_NOT_FOUND', message: 'Rider not found', riderId });
    }
    await this.writeAudit({
      companyId,
      actorId,
      action: 'delivery.rider.kyc_reviewed',
      entity: 'rider',
      entityId: riderId,
      before: {
        status: rider.status,
        onboardingStatus: rider.onboardingStatus,
        kycStatus: rider.kycStatus,
      },
      after: {
        decision: parsed.value.decision,
        note: parsed.value.note,
        status: updated.status,
        onboardingStatus: updated.onboardingStatus,
        kycStatus: updated.kycStatus,
        documentsUpdated,
      },
    });
    return this.getRider(user, riderId, { now, env: options.env });
  }

  async suspendRider(
    user: AuthUser,
    riderIdInput: string,
    dto: SuspendRiderDto,
    options: RiderAdminOptions = {},
  ): Promise<AdminRiderDetailDto> {
    const companyId = this.companyId(user);
    const riderId = cleanId(riderIdInput, 'riderId');
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const parsed = parseSuspendRiderInput(dto as any, now);
    if (!parsed.ok) {
      const errors = (parsed as { errors: string[] }).errors;
      throw new BadRequestException({
        code: 'RIDER_SUSPEND_INVALID',
        message: errors.join('; '),
        errors,
      });
    }
    const rider = await this.findRider(companyId, riderId);
    const update = buildSuspendRiderUpdate(
      rider,
      parsed.value.suspended,
      parsed.value.reason,
      parsed.value.until,
      now,
    );
    const updated = plain(
      await this.riders
        .findOneAndUpdate(
          { companyId, riderId },
          {
            $set: update.set,
            ...(Object.keys(update.unset).length ? { $unset: update.unset } : {}),
          },
          { new: true },
        )
        .lean(),
    );
    if (!updated) {
      throw new NotFoundException({ code: 'RIDER_NOT_FOUND', message: 'Rider not found', riderId });
    }
    await this.writeAudit({
      companyId,
      actorId: this.actorId(user),
      action: parsed.value.suspended ? 'delivery.rider.suspended' : 'delivery.rider.reinstated',
      entity: 'rider',
      entityId: riderId,
      before: {
        status: rider.status,
        suspended: rider.suspended === true,
        onboardingStatus: rider.onboardingStatus,
        suspendedUntil: rider.suspendedUntil
          ? new Date(rider.suspendedUntil).toISOString()
          : null,
      },
      after: {
        status: updated.status,
        suspended: updated.suspended === true,
        onboardingStatus: updated.onboardingStatus,
        suspendedUntil: updated.suspendedUntil
          ? new Date(updated.suspendedUntil).toISOString()
          : null,
        reason: parsed.value.reason,
      },
    });
    return this.getRider(user, riderId, { now, env: options.env });
  }
}

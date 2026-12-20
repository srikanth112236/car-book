import {
  BadRequestException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { RiderDevice, RiderDeviceDocument } from '../riders/schemas/rider-device.schema';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';

export interface RiderDeviceRegisterInput {
  deviceId: string;
  platform: 'pwa' | 'android' | 'ios';
  pushSubscription?: string;
  appVersion?: string;
}

export interface RiderDeviceView {
  deviceId: string;
  platform: string;
  status: string;
  pushStatus: string;
  pushEnabled: boolean;
  appVersion?: string;
  lastSeenAt?: string;
  pushInvalidatedAt?: string;
  invalidReason?: string;
}

export interface RiderPushDevice {
  deviceId: string;
  riderId: string;
  companyId: string;
  platform: string;
  pushSubscription: string;
  appVersion?: string;
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function normalizePushSubscription(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const value = String(raw).trim();
  if (!value) return undefined;
  if (value.length > 600) throw new BadRequestException('pushSubscription must be at most 600 characters');
  return value;
}

/**
 * Device registration + push token store for delivery riders (Chunk 4.5).
 * `register` upserts active session per (riderId, deviceId); push tokens are
 * marked invalid/pruned on provider feedback without deleting the device row.
 */
@Injectable()
export class DeliveryDeviceService {
  constructor(
    @InjectModel(RiderDevice.name)
    private readonly devices: Model<RiderDeviceDocument>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private view(row: any): RiderDeviceView {
    return {
      deviceId: String(row.deviceId),
      platform: String(row.platform ?? 'pwa'),
      status: String(row.status ?? 'active'),
      pushStatus: String(row.pushStatus ?? 'none'),
      pushEnabled: String(row.status ?? 'active') === 'active' && String(row.pushStatus ?? '') === 'active' && Boolean(row.pushSubscription),
      ...(row.appVersion ? { appVersion: String(row.appVersion) } : {}),
      ...(row.lastSeenAt ? { lastSeenAt: new Date(row.lastSeenAt).toISOString() } : {}),
      ...(row.pushInvalidatedAt
        ? { pushInvalidatedAt: new Date(row.pushInvalidatedAt).toISOString() }
        : {}),
      ...(row.invalidReason ? { invalidReason: String(row.invalidReason) } : {}),
    };
  }

  async register(
    actor: DeliveryRiderPrincipal,
    input: RiderDeviceRegisterInput,
    options: { now?: Date } = {},
  ): Promise<RiderDeviceView> {
    const companyId = String(actor?.companyId || '').trim();
    const riderId = String(actor?.riderId || '').trim();
    if (!companyId || !riderId) throw new BadRequestException('Rider identity is required');
    const deviceId = String(input?.deviceId || '').trim();
    if (deviceId.length < 4 || deviceId.length > 120) {
      throw new BadRequestException('deviceId must be 4-120 characters');
    }
    const platform = String(input?.platform || '').trim();
    if (!['pwa', 'android', 'ios'].includes(platform)) {
      throw new BadRequestException('platform must be pwa, android or ios');
    }
    const pushSubscription = normalizePushSubscription(input?.pushSubscription);
    const appVersion = String(input?.appVersion ?? '').trim() || undefined;
    const now = options.now instanceof Date ? options.now : new Date();

    const setFields: Record<string, any> = {
      companyId,
      riderId,
      deviceId,
      platform,
      status: 'active',
      lastSeenAt: now,
      ...(appVersion ? { appVersion } : {}),
    };
    const unsetFields: Record<string, any> = {};
    if (pushSubscription !== undefined) {
      setFields.pushSubscription = pushSubscription;
      setFields.pushStatus = 'active';
      unsetFields.pushInvalidatedAt = 1;
      unsetFields.invalidReason = 1;
      unsetFields.revokedAt = 1;
    }
    const update: Record<string, any> = {
      $set: setFields,
      $setOnInsert: {
        ...(pushSubscription === undefined ? { pushStatus: 'none' } : {}),
      },
      ...(Object.keys(unsetFields).length ? { $unset: unsetFields } : {}),
    };
    let saved: any;
    try {
      saved = plain(
        await this.devices.findOneAndUpdate(
          { companyId, riderId, deviceId },
          update,
          { upsert: true, new: true, setDefaultsOnInsert: true },
        ),
      );
    } catch (error: any) {
      if (error?.code === 11000) {
        saved = plain(await this.devices.findOne({ companyId, riderId, deviceId }).lean());
      } else {
        throw error;
      }
    }
    if (!saved) {
      saved = plain(await this.devices.findOne({ companyId, riderId, deviceId }).lean());
    }
    if (this.audit) {
      try {
        await this.audit.write({
          companyId,
          actorId: riderId,
          action: 'delivery.rider.device_register',
          entity: 'rider.device',
          entityId: deviceId,
          after: {
            deviceId,
            platform,
            pushEnabled: pushSubscription !== undefined,
            appVersion: appVersion ?? null,
          },
        });
      } catch {
        /* audit additive */
      }
    }
    return this.view(saved ?? { ...setFields, pushStatus: pushSubscription ? 'active' : 'none' });
  }

  async listForRider(companyId: string, riderId: string): Promise<RiderDeviceView[]> {
    const rows: any[] = await this.devices
      .find({ companyId, riderId })
      .sort({ updatedAt: -1 })
      .lean();
    return (Array.isArray(rows) ? rows : []).map((row) => this.view(row));
  }

  async listActivePushDevices(
    companyId: string,
    riderId: string,
    deviceId?: string,
  ): Promise<RiderPushDevice[]> {
    const filter: Record<string, any> = {
      companyId,
      riderId,
      status: 'active',
      pushStatus: 'active',
      pushSubscription: { $exists: true, $nin: [null, ''] },
      ...(deviceId ? { deviceId } : {}),
    };
    const rows: any[] = await this.devices.find(filter).lean();
    return (Array.isArray(rows) ? rows : [])
      .filter((row) => typeof row.pushSubscription === 'string' && row.pushSubscription.trim())
      .map((row) => ({
        deviceId: String(row.deviceId),
        riderId: String(row.riderId),
        companyId: String(row.companyId),
        platform: String(row.platform ?? 'pwa'),
        pushSubscription: String(row.pushSubscription),
        ...(row.appVersion ? { appVersion: String(row.appVersion) } : {}),
      }));
  }

  async markPushInvalid(
    companyId: string,
    riderId: string,
    deviceId: string,
    reason = 'provider_invalid_token',
    options: { now?: Date } = {},
  ): Promise<boolean> {
    const now = options.now instanceof Date ? options.now : new Date();
    const result: any = await this.devices.updateOne(
      { companyId, riderId, deviceId },
      {
        $unset: { pushSubscription: 1 },
        $set: {
          pushStatus: 'invalid',
          pushInvalidatedAt: now,
          invalidReason: String(reason || 'provider_invalid_token').slice(0, 200),
        },
      },
    );
    const changed = Number(result?.modifiedCount ?? result?.matchedCount ?? 0) > 0;
    if (changed && this.audit) {
      try {
        await this.audit.write({
          companyId,
          actorId: 'system',
          action: 'delivery.rider.push_token_pruned',
          entity: 'rider.device',
          entityId: deviceId,
          after: { riderId, deviceId, pushStatus: 'invalid', reason },
        });
      } catch {
        /* audit additive */
      }
    }
    return changed;
  }

  async revoke(
    companyId: string,
    riderId: string,
    deviceId: string,
    reason = 'revoked',
    options: { now?: Date } = {},
  ): Promise<boolean> {
    const now = options.now instanceof Date ? options.now : new Date();
    const result: any = await this.devices.updateOne(
      { companyId, riderId, deviceId },
      {
        $unset: {
          pushSubscription: 1,
          refreshTokenHash: 1,
          refreshTokenExpiresAt: 1,
          refreshTokenIssuedAt: 1,
          refreshTokenRotatedAt: 1,
        },
        $set: {
          status: 'revoked',
          pushStatus: 'none',
          revokedAt: now,
          revocationReason: String(reason || 'revoked').slice(0, 200),
          invalidReason: String(reason || 'revoked').slice(0, 200),
        },
      },
    );
    return Number(result?.modifiedCount ?? result?.matchedCount ?? 0) > 0;
  }
}

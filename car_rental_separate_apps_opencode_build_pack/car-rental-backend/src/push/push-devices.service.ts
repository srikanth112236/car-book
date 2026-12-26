import {
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  PushDevice,
  type PushDevicePlatform,
  type PushDevicePrincipalType,
} from './schemas/push-device.schema';

export interface PushDevicePrincipal {
  companyId: string;
  principalType: PushDevicePrincipalType;
  principalId: string;
}

export interface RegisterPushDeviceInput {
  deviceId: string;
  platform: PushDevicePlatform;
  pushToken: string;
  appVersion?: string;
  buildNumber?: string;
  locale?: string;
  timezone?: string;
  notificationPermission?: 'granted' | 'denied' | 'undetermined';
  oem?: string;
  osVersion?: string;
  deviceModel?: string;
}

export interface UpdateLiveActivityInput {
  deviceId?: string;
  rideId: string;
  activityId: string;
  pushToken?: string;
  ended?: boolean;
}

const MAX_ACTIVE_DEVICES_PER_PRINCIPAL = 10;
const DEVICE_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

@Injectable()
export class PushDevicesService {
  private readonly logger = new Logger(PushDevicesService.name);

  constructor(
    @InjectModel(PushDevice.name)
    private readonly deviceModel: Model<PushDevice>,
  ) {}

  private validateDeviceId(raw: unknown): string {
    const deviceId = String(raw ?? '').trim();
    if (!DEVICE_ID_PATTERN.test(deviceId)) {
      throw new BadRequestException('deviceId must be 8-128 safe characters');
    }
    return deviceId;
  }

  private validatePushToken(raw: unknown, platform: PushDevicePlatform): string {
    const token = String(raw ?? '').trim();
    if (token.length < 16 || token.length > 4096 || /\s/.test(token)) {
      throw new BadRequestException(`Invalid ${platform} pushToken`);
    }
    return token;
  }

  async register(
    principal: PushDevicePrincipal,
    input: RegisterPushDeviceInput,
    now: Date = new Date(),
  ): Promise<{ ok: true; id: string; deviceId: string; created: boolean }> {
    const platform = String(input?.platform ?? '').trim().toLowerCase() as PushDevicePlatform;
    if (platform !== 'android' && platform !== 'ios') {
      throw new BadRequestException('platform must be android or ios');
    }
    const deviceId = this.validateDeviceId(input?.deviceId);
    const pushToken = this.validatePushToken(input?.pushToken, platform);

    // Reassign device if previously registered to another account on the same tenant.
    const existingOther = await this.deviceModel.findOne({
      companyId: principal.companyId,
      deviceId,
      $or: [
        { principalType: { $ne: principal.principalType } },
        { principalId: { $ne: principal.principalId } },
      ],
    });
    if (existingOther) {
      await this.deviceModel.deleteOne({ _id: existingOther._id });
    }

    const existing = await this.deviceModel.findOne({
      companyId: principal.companyId,
      principalType: principal.principalType,
      principalId: principal.principalId,
      deviceId,
    });

    const fields = {
      platform,
      pushToken,
      status: 'active' as const,
      appVersion: input.appVersion ? String(input.appVersion).slice(0, 64) : undefined,
      buildNumber: input.buildNumber ? String(input.buildNumber).slice(0, 64) : undefined,
      locale: input.locale ? String(input.locale).slice(0, 20) : undefined,
      timezone: input.timezone ? String(input.timezone).slice(0, 64) : undefined,
      notificationPermission: input.notificationPermission,
      oem: input.oem ? String(input.oem).slice(0, 64) : undefined,
      osVersion: input.osVersion ? String(input.osVersion).slice(0, 64) : undefined,
      deviceModel: input.deviceModel ? String(input.deviceModel).slice(0, 128) : undefined,
      lastSeenAt: now,
      lastRegisteredAt: now,
      invalidatedAt: undefined,
      invalidReason: undefined,
      revokedAt: undefined,
    };

    let created = false;
    let id = '';

    if (existing) {
      Object.assign(existing, fields);
      await existing.save();
      id = String(existing._id);
    } else {
      const doc = await this.deviceModel.create({
        companyId: principal.companyId,
        principalType: principal.principalType,
        principalId: principal.principalId,
        deviceId,
        liveActivities: [],
        ...fields,
      });
      created = true;
      id = String(doc._id);
    }

    await this.enforceDeviceCap(principal, now);
    this.logger.log(
      `push.device.${created ? 'registered' : 'updated'} principal=${principal.principalType} platform=${platform} deviceId=${deviceId}`,
    );
    return { ok: true, id, deviceId, created };
  }

  private async enforceDeviceCap(principal: PushDevicePrincipal, now: Date): Promise<void> {
    const active = await this.deviceModel
      .find({
        companyId: principal.companyId,
        principalType: principal.principalType,
        principalId: principal.principalId,
        status: 'active',
      })
      .sort({ lastSeenAt: -1 })
      .lean();

    if (active.length <= MAX_ACTIVE_DEVICES_PER_PRINCIPAL) return;
    const toRevokeIds = active
      .slice(MAX_ACTIVE_DEVICES_PER_PRINCIPAL)
      .map((row: any) => row._id);
    await this.deviceModel.updateMany(
      { _id: { $in: toRevokeIds } },
      { $set: { status: 'revoked', pushToken: '', liveActivities: [], revokedAt: now } },
    );
  }

  async revokeByDeviceId(
    principal: PushDevicePrincipal,
    rawDeviceId: string,
    now: Date = new Date(),
  ): Promise<{ ok: true }> {
    const deviceId = this.validateDeviceId(rawDeviceId);
    await this.deviceModel.updateOne(
      {
        companyId: principal.companyId,
        principalType: principal.principalType,
        principalId: principal.principalId,
        deviceId,
      },
      {
        $set: {
          status: 'revoked',
          pushToken: '',
          liveActivities: [],
          revokedAt: now,
        },
      },
    );
    this.logger.log(
      `push.device.revoked principal=${principal.principalType} deviceId=${deviceId}`,
    );
    return { ok: true };
  }

  async unregisterByToken(
    principal: PushDevicePrincipal,
    rawToken: string,
    now: Date = new Date(),
  ): Promise<{ ok: true }> {
    const pushToken = String(rawToken ?? '').trim();
    if (!pushToken) return { ok: true };
    await this.deviceModel.updateMany(
      {
        companyId: principal.companyId,
        principalType: principal.principalType,
        principalId: principal.principalId,
        pushToken,
      },
      {
        $set: {
          status: 'revoked',
          pushToken: '',
          liveActivities: [],
          revokedAt: now,
        },
      },
    );
    return { ok: true };
  }

  /** Erase all registered push devices for a principal (privacy deletion request). */
  async purgeForPrincipal(
    companyId: string,
    principalType: PushDevicePrincipalType,
    principalId: string,
  ): Promise<{ deleted: number }> {
    const result: any = await this.deviceModel.deleteMany({
      companyId,
      principalType,
      principalId,
    });
    return { deleted: Number(result?.deletedCount ?? 0) };
  }

  async updateLiveActivity(
    principal: PushDevicePrincipal,
    input: UpdateLiveActivityInput,
    now: Date = new Date(),
  ): Promise<{ ok: true }> {
    const rideId = String(input?.rideId ?? '').trim();
    const activityId = String(input?.activityId ?? '').trim();
    if (!rideId || !activityId) {
      throw new BadRequestException('rideId and activityId are required');
    }
    const filter: Record<string, any> = {
      companyId: principal.companyId,
      principalType: principal.principalType,
      principalId: principal.principalId,
      platform: 'ios',
      status: 'active',
    };
    if (input.deviceId) {
      filter.deviceId = this.validateDeviceId(input.deviceId);
    }
    const device = await this.deviceModel.findOne(filter).sort({ lastSeenAt: -1 });
    if (!device) return { ok: true };

    const remaining = (device.liveActivities || []).filter(
      (entry) => entry.rideId !== rideId && entry.activityId !== activityId,
    );
    if (!input.ended) {
      const pushToken = this.validatePushToken(input.pushToken, 'ios');
      remaining.push({ rideId, activityId, pushToken, updatedAt: now });
    }
    device.liveActivities = remaining;
    device.lastSeenAt = now;
    await device.save();
    return { ok: true };
  }

  async listActiveDevices(
    companyId: string,
    principalType: PushDevicePrincipalType,
    principalId: string,
  ): Promise<PushDevice[]> {
    return this.deviceModel
      .find({
        companyId,
        principalType,
        principalId,
        status: 'active',
        pushToken: { $ne: '' },
      })
      .lean() as unknown as Promise<PushDevice[]>;
  }

  async markInvalid(deviceDbId: string, reason: string, now: Date = new Date()): Promise<void> {
    await this.deviceModel.updateOne(
      { _id: deviceDbId },
      {
        $set: {
          status: 'invalid',
          pushToken: '',
          liveActivities: [],
          invalidatedAt: now,
          invalidReason: String(reason || 'INVALID_TOKEN').slice(0, 128),
        },
      },
    );
    this.logger.warn(`push.device.token_pruned id=${deviceDbId} reason=${reason}`);
  }
}

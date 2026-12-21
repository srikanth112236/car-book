import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { RidePreferencesUpdateDto } from '../contracts/ride.dto';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import { findOneAndUpdateLean, findOneLean } from '../rides/ride-store.utils';
import {
  RIDE_PREFERENCES_DISCLOSURE,
  defaultRidePreferences,
  normalizeRidePreferencesUpdate,
  type RidePreferenceFlags,
} from './ride-preferences.rules';
import {
  RideCustomerPreference,
  type RideCustomerPreferenceDocument,
} from './schemas/ride-customer-preference.schema';

export interface RidePreferencesOptions {
  now?: Date;
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

export function toRidePreferencesDto(row: any): Record<string, any> {
  const flags: RidePreferenceFlags = {
    quietRide: row?.quietRide === true,
    acPreferred: row?.acPreferred === true,
    extraLuggage: row?.extraLuggage === true,
    tags: (Array.isArray(row?.tags) ? [...row.tags].map(String) : []) as RidePreferenceFlags['tags'],
  };
  return {
    ...flags,
    disclosure: RIDE_PREFERENCES_DISCLOSURE,
    ...(iso(row?.updatedAt) ? { updatedAt: iso(row.updatedAt) } : {}),
  };
}

/**
 * Minimal customer ride preference profile (Phase 6.5). Values are stored for
 * later only and intentionally not consumed by quote/create/dispatch code.
 */
@Injectable()
export class RidePreferencesService {
  constructor(
    @InjectModel(RideCustomerPreference.name)
    private readonly preferences: Model<RideCustomerPreferenceDocument>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private scope(customer: RideCustomerPrincipal): { companyId: string; customerId: string } {
    const companyId = String(customer?.companyId || '').trim();
    const customerId = String(customer?.customerId || '').trim();
    if (!companyId || !customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    return { companyId, customerId };
  }

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit is best-effort */
    }
  }

  async getPreferences(customer: RideCustomerPrincipal): Promise<Record<string, any>> {
    const { companyId, customerId } = this.scope(customer);
    const row = await findOneLean(this.preferences, { companyId, customerId });
    return toRidePreferencesDto(row ?? { ...defaultRidePreferences() });
  }

  async updatePreferences(
    customer: RideCustomerPrincipal,
    dto: RidePreferencesUpdateDto | Record<string, any>,
    options: RidePreferencesOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, customerId } = this.scope(customer);
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const existing = await findOneLean(this.preferences, { companyId, customerId });
    const current: RidePreferenceFlags = existing
      ? {
          quietRide: existing.quietRide === true,
          acPreferred: existing.acPreferred === true,
          extraLuggage: existing.extraLuggage === true,
          tags: Array.isArray(existing.tags) ? existing.tags.map(String) : [],
        }
      : defaultRidePreferences();
    const next = normalizeRidePreferencesUpdate(current, dto as Record<string, any>);
    const updated = await findOneAndUpdateLean(
      this.preferences,
      { companyId, customerId },
      {
        $set: {
          ...next,
          updatedBy: customerId,
          updatedAt: now,
        },
        $setOnInsert: {
          companyId,
          customerId,
          createdAt: now,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    const row = updated ?? { companyId, customerId, ...next, updatedAt: now };
    await this.writeAudit({
      companyId,
      actorId: customerId,
      action: 'rides.preferences.updated',
      entity: 'rides.customer_preferences',
      entityId: customerId,
      ...(existing
        ? {
            before: {
              quietRide: existing.quietRide === true,
              acPreferred: existing.acPreferred === true,
              extraLuggage: existing.extraLuggage === true,
              tags: Array.isArray(existing.tags) ? [...existing.tags] : [],
            },
          }
        : {}),
      after: {
        quietRide: next.quietRide,
        acPreferred: next.acPreferred,
        extraLuggage: next.extraLuggage,
        tags: [...next.tags],
        appliedToMatching: false,
      },
    });
    return toRidePreferencesDto(row);
  }
}

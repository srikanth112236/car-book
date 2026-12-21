import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { RideZone } from '../zones/schemas/ride-zone.schema';
import { findManyLean } from '../rides/ride-store.utils';
import {
  resolveRideZoneLaunchReadiness,
  type RideZoneLaunchReadiness,
} from './ride-launch-gating.rules';

/**
 * Read-only admin launch-gate readiness view (Phase 5.6).
 *
 * Lists tenant zones with their stored launch config + effective readiness
 * (payment mode/feature blockers per current env). Never mutates config and
 * never enables a feature; config writes happen through the audited zone CRUD
 * (`rides.zones.manage`).
 */
@Injectable()
export class RideLaunchGatingService {
  constructor(
    @Optional() @InjectModel(RideZone.name) private readonly zones?: Model<any>,
  ) {}

  private adminCompanyId(user: AuthUser): string {
    const companyId = String(user?.companyId ?? '').trim();
    if (!companyId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'No company scope' });
    }
    return companyId;
  }

  async listZoneLaunchGates(
    user: AuthUser,
    options: { env?: NodeJS.ProcessEnv } = {},
  ): Promise<Array<Record<string, any>>> {
    const companyId = this.adminCompanyId(user);
    const env = options.env ?? process.env;
    if (!this.zones || typeof this.zones.find !== 'function') return [];
    const rows = await findManyLean(this.zones, { companyId }, undefined, {
      sort: { createdAt: -1 },
      limit: 500,
    });
    return (rows ?? []).map((zone: any) => {
      const readiness: RideZoneLaunchReadiness = resolveRideZoneLaunchReadiness(
        zone?.launchConfig,
        env,
      );
      return {
        zoneId: String(zone?.zoneId ?? ''),
        name: String(zone?.name ?? ''),
        city: String(zone?.city ?? ''),
        active: zone?.active !== false,
        production: readiness.production,
        configured: readiness.configured,
        enforced: readiness.enforced,
        launchMode: readiness.launchMode,
        cashAndPersonalQrEnabled: readiness.cashAndPersonalQrEnabled,
        settlementFeatures: { ...readiness.settlementFeatures },
        approvals: { ...readiness.approvals },
        approvalFieldsPresent: { ...readiness.approvalFieldsPresent },
        paymentModes: { ...readiness.paymentModes },
        features: { ...readiness.features },
        blockers: [...readiness.blockers],
        disclosure: readiness.disclosure,
      };
    });
  }
}

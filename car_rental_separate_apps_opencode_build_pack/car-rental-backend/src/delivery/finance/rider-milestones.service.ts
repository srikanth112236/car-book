import { BadRequestException, Injectable } from '@nestjs/common';
import type { PageQueryDto } from '../contracts/common.dto';
import type { RiderLedgerEntryDto, RiderMilestonesDto } from '../contracts/response.dto';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import { RiderLedgerService } from './rider-ledger.service';
import { buildRiderMilestones } from './rider-milestones.rules';
import { computeIstPeriodBoundaries } from './rider-finance.rules';

/**
 * Rider milestones + real incentive listing (Phase 3).
 *
 * Milestones are computed from the rider's real `completedJobs`/rating
 * counters plus real `job_earning` ledger entries since the IST week start.
 * Incentives are read only from append-only `type:'incentive'` ledger rows
 * (admin-credited via the existing finance admin endpoint); no synthetic
 * reward or automatic credit is generated here.
 */
@Injectable()
export class RiderMilestonesService {
  constructor(private readonly ledger: RiderLedgerService) {}

  private scope(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) {
      throw new BadRequestException('Rider scope is required');
    }
    return { companyId, riderId };
  }

  async getMilestones(
    actor: DeliveryRiderPrincipal,
    options: { now?: Date } = {},
  ): Promise<RiderMilestonesDto> {
    const { companyId, riderId } = this.scope(actor);
    const now = options.now instanceof Date ? options.now : new Date();
    const rider = await this.ledger.requireRider(companyId, riderId);
    const bounds = computeIstPeriodBoundaries(now);
    const entries = await this.ledger.getEntriesRaw(companyId, riderId, {
      from: bounds.weekStart,
      to: now,
    });
    const weeklyJobs = (Array.isArray(entries) ? entries : []).filter((entry) => {
      if (String(entry?.type) !== 'job_earning') return false;
      const raw = entry?.createdAt ?? entry?.occurredAt;
      const at = raw instanceof Date ? raw.getTime() : new Date(String(raw ?? '')).getTime();
      return Number.isFinite(at) && at >= bounds.weekStart.getTime() && at <= now.getTime();
    }).length;
    return buildRiderMilestones({
      completedJobs: rider?.completedJobs,
      weeklyJobs,
      rating: rider?.rating,
      ratingCount: rider?.ratingCount,
      now,
    });
  }

  async listIncentives(
    actor: DeliveryRiderPrincipal,
    query: PageQueryDto = {},
  ): Promise<RiderLedgerEntryDto[]> {
    this.scope(actor);
    return this.ledger.listIncentives(actor, query);
  }
}

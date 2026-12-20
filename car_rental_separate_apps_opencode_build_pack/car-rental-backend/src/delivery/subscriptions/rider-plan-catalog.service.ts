import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { RiderPlanDto } from '../contracts/rider.dto';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import { RiderPlan, RiderPlanDocument } from './schemas/rider-plan.schema';
import {
  compareRiderPlansForCatalog,
  isRiderPlanAvailableAt,
  toRiderPlanDto,
} from './rider-plan.rules';

export interface RiderPlanCatalogOptions {
  now?: Date;
}

/**
 * Rider-facing plan catalog (Chunk 5.5): only active tenant plans within their
 * activeFrom/activeTo window are listed; sorted deterministically by
 * durationType (daily -> weekly -> monthly), price, then code.
 */
@Injectable()
export class RiderPlanCatalogService {
  constructor(
    @InjectModel(RiderPlan.name) private readonly plans: Model<RiderPlanDocument>,
  ) {}

  async listPlans(
    actor: DeliveryRiderPrincipal,
    options: RiderPlanCatalogOptions = {},
  ): Promise<RiderPlanDto[]> {
    const companyId = String(actor?.companyId ?? '').trim();
    if (!companyId) throw new BadRequestException('Rider identity is required');
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime())
        ? options.now
        : new Date();
    const rows: any[] = (await this.plans.find({ companyId, active: true }).lean()) ?? [];
    return rows
      .filter((row) => isRiderPlanAvailableAt(row, now))
      .sort(compareRiderPlansForCatalog)
      .map((row) => toRiderPlanDto(row));
  }
}

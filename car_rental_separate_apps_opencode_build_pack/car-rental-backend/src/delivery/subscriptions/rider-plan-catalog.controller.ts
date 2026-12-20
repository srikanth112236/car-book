import {
  Controller,
  Get,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import {
  CurrentDeliveryRider,
  type DeliveryRiderPrincipal,
  RiderBearerGuard,
} from '../riders/rider-bearer.guard';
import { RiderPlanCatalogService } from './rider-plan-catalog.service';

/**
 * Rider plan catalog API (Chunk 5.5).
 *
 * GET /api/v1/rider/subscription/plans -> RiderPlanDto[]
 * Rider-namespace Bearer JWT only; returns active tenant plans only.
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider/subscription')
export class RiderPlanCatalogController {
  constructor(private readonly plans: RiderPlanCatalogService) {}

  @Get('plans')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  listPlans(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.plans.listPlans(rider);
  }
}

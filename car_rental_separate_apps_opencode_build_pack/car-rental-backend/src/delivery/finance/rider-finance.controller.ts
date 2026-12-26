import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { PageQueryDto } from '../contracts/common.dto';
import { RiderPenaltyAppealDto } from '../contracts/rider.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  CurrentDeliveryRider,
  RiderBearerGuard,
  type DeliveryRiderPrincipal,
} from '../riders/rider-bearer.guard';
import { RiderLedgerService } from './rider-ledger.service';
import { RiderPayoutService } from './rider-payout.service';
import { RiderPenaltyService } from './rider-penalty.service';
import { RiderMilestonesService } from './rider-milestones.service';

/**
 * Rider earnings / ledger / payouts / penalties + appeal APIs (Chunk 5.9).
 *
 * GET  /api/v1/rider/earnings/summary
 * GET  /api/v1/rider/ledger
 * GET  /api/v1/rider/payouts
 * GET  /api/v1/rider/penalties
 * POST /api/v1/rider/penalties/:id/appeal (Idempotency-Key required)
 *
 * Rider-namespace bearer only; every query is scoped to the token's
 * companyId + riderId.
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider')
export class RiderFinanceController {
  constructor(
    private readonly ledger: RiderLedgerService,
    private readonly payouts: RiderPayoutService,
    private readonly penalties: RiderPenaltyService,
    private readonly milestones: RiderMilestonesService,
  ) {}

  @Get('earnings/summary')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async earningsSummary(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.ledger.getEarningsSummary(rider);
  }

  @Get('ledger')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async listLedger(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Query() query: PageQueryDto,
  ) {
    return this.ledger.listEntries(rider, query);
  }

  @Get('milestones')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async getMilestones(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.milestones.getMilestones(rider);
  }

  @Get('incentives')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async listIncentives(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Query() query: PageQueryDto,
  ) {
    return this.milestones.listIncentives(rider, query);
  }

  @Get('payouts')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async listPayouts(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Query() query: PageQueryDto,
  ) {
    return this.payouts.listRiderPayouts(rider, query);
  }

  @Get('penalties')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async listPenalties(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Query() query: PageQueryDto,
  ) {
    return this.penalties.listRiderPenalties(rider, query);
  }

  @Post('penalties/:id/appeal')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async appealPenalty(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderPenaltyAppealDto,
  ) {
    return this.penalties.submitAppeal(rider, id, dto);
  }
}

import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { PageQueryDto } from '../contracts/common.dto';
import { DELIVERY_IDEMPOTENCY_KEY_PATTERN } from '../contracts/contract-headers';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  CurrentDeliveryRider,
  RiderBearerGuard,
  type DeliveryRiderPrincipal,
} from '../riders/rider-bearer.guard';
import { CommissionSlabService } from './commission-slab.service';
import { FreeDayCreditService } from './free-day-credit.service';
import { RiderRewardsSnapshotService } from './rider-rewards-snapshot.service';

const IDEMPOTENCY_RE = new RegExp(DELIVERY_IDEMPOTENCY_KEY_PATTERN);

/**
 * Captain runtime rewards APIs (Phase 2/3).
 *
 * - GET  /api/v1/rider/rewards                 -> full rewards snapshot (slabs, rules, targets, free days, grants)
 * - GET  /api/v1/rider/rewards/history         -> paginated grant history
 * - GET  /api/v1/rider/rewards/free-days       -> wallet (available/active/history/saved)
 * - POST /api/v1/rider/rewards/free-day/activate -> activate one credit for today IST (Idempotency-Key)
 * - GET  /api/v1/rider/commission/current      -> today's trip count, slab/rate, next threshold, free-day state
 *
 * Rider-namespace bearer only; all queries are scoped to the token's
 * companyId + riderId.
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider')
export class RiderRewardsController {
  constructor(
    private readonly freeDays: FreeDayCreditService,
    private readonly commission: CommissionSlabService,
    private readonly snapshot: RiderRewardsSnapshotService,
  ) {}

  private requireIdempotencyKey(key?: string): string {
    const value = String(key || '').trim();
    if (!value || !IDEMPOTENCY_RE.test(value)) {
      throw new BadRequestException(
        'Idempotency-Key header is required on mutations (8-128 chars: letters, digits, . _ : -)',
      );
    }
    return value;
  }

  @Get('rewards')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async rewardsSnapshot(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.snapshot.getSnapshot(rider);
  }

  @Get('rewards/history')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async rewardsHistory(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Query() query: PageQueryDto,
  ) {
    return this.snapshot.getHistory(rider, query);
  }

  @Get('rewards/free-days')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async freeDayWallet(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.freeDays.listWallet(rider);
  }

  @Post('rewards/free-day/activate')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async activateFreeDay(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.freeDays.activate(rider);
  }

  @Get('commission/current')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async currentCommission(@CurrentDeliveryRider() rider: DeliveryRiderPrincipal) {
    return this.commission.getCurrentCommission(rider);
  }
}

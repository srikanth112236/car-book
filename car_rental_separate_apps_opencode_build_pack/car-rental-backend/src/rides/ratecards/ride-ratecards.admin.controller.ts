import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideRateCardQueryDto, RideRateCardUpsertDto } from '../contracts/admin-ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RideRateCardsService } from './ride-ratecards.service';

/**
 * Local Rides admin rate-card API (Phase 1.2).
 * Routes: GET/POST /api/v1/admin/rides/rate-cards,
 *         GET/PATCH /api/v1/admin/rides/rate-cards/:id (?version=N optional).
 * Guarded by staff JWT + rides.ratecards.manage + RIDES_ENABLED; POST/PATCH
 * require Idempotency-Key. PATCH only changes lifecycle (effectiveFrom/To,
 * active); price changes use POST with rateCardId to create next version.
 */
@ApiTags('rides-admin')
@ApiBearerAuth()
@RequirePermissions('rides.ratecards.manage')
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('admin/rides/rate-cards')
export class RideRateCardsAdminController {
  constructor(private readonly rateCards: RideRateCardsService) {}

  @Get()
  listRateCards(@CurrentUser() user: AuthUser, @Query() query: RideRateCardQueryDto) {
    return this.rateCards.listRateCards(user, query);
  }

  @Post()
  @UseInterceptors(RideIdempotencyInterceptor)
  createRateCard(@CurrentUser() user: AuthUser, @Body() dto: RideRateCardUpsertDto) {
    return this.rateCards.createRateCard(user, dto);
  }

  @Get(':id')
  getRateCard(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query('version') version?: string) {
    return this.rateCards.getRateCard(user, id, version);
  }

  @Patch(':id')
  @UseInterceptors(RideIdempotencyInterceptor)
  updateRateCard(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RideRateCardUpsertDto,
    @Query('version') version?: string,
  ) {
    return this.rateCards.updateRateCard(user, id, dto, version);
  }
}

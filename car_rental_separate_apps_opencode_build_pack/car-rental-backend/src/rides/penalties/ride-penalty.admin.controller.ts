import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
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
import { RidePenaltyListQueryDto, RidePenaltyResolveDto } from '../contracts/rider-ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RidePenaltyService } from './ride-penalty.service';

/**
 * Local Rides admin driver penalty + appeal endpoints (Phase 6.3).
 *
 * GET  /api/v1/admin/rides/penalties             - tenant penalty/appeal queue
 * POST /api/v1/admin/rides/penalties/{id}/resolve - uphold or waive an appealed penalty
 *
 * Staff JWT + rides.compliance.manage + RIDES_ENABLED; resolution requires
 * Idempotency-Key and is audited (waive posts an append-only ledger reversal).
 */
@ApiTags('rides-admin')
@ApiBearerAuth()
@RequirePermissions('rides.compliance.manage')
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('admin/rides')
export class RidePenaltyAdminController {
  constructor(private readonly penalties: RidePenaltyService) {}

  @Get('penalties')
  list(@CurrentUser() user: AuthUser, @Query() query: RidePenaltyListQueryDto) {
    return this.penalties.listAdminPenalties(user, query as Record<string, any>);
  }

  @Post('penalties/:id/resolve')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  resolve(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RidePenaltyResolveDto,
  ) {
    return this.penalties.resolvePenalty(user, id, dto as Record<string, any>);
  }
}

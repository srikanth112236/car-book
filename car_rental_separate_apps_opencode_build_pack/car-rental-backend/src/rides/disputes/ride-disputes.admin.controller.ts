import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { PageQueryDto } from '../contracts/common.dto';
import { RideDisputeResolveDto } from '../contracts/ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideDisputeService } from './ride-dispute.service';

/**
 * Local Rides admin dispute queue/resolution (Phase 3.5).
 * GET   /api/v1/admin/rides/disputes       - list tenant disputes
 * PATCH /api/v1/admin/rides/disputes/:id   - resolve with reject/refund/adjust/close
 * Staff JWT + rides.disputes.manage + RIDES_ENABLED; PATCH idempotent/audited.
 */
@ApiTags('rides-admin')
@ApiBearerAuth()
@RequirePermissions('rides.disputes.manage')
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('admin/rides/disputes')
export class RideDisputesAdminController {
  constructor(private readonly disputes: RideDisputeService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: PageQueryDto & Record<string, any>) {
    return this.disputes.listDisputes(user, query);
  }

  @Patch(':id')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  resolve(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RideDisputeResolveDto,
  ) {
    return this.disputes.resolveDispute(user, id, dto);
  }
}

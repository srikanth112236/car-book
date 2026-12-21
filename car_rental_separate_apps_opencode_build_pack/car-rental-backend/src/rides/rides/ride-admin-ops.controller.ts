import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideReassignDto } from '../contracts/admin-ride.dto';
import { RideCancelRequestDto } from '../contracts/ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideCancelService } from './ride-cancel.service';
import { RideOpsService } from './ride-ops.service';

/**
 * Local Rides admin ops controller (Phase 2.4).
 * POST /api/v1/admin/rides/:id/reassign - manual reassign with lease revoke,
 * audit reason, optional direct target driver or queue re-wave.
 * Staff JWT + rides.ops.manage + RIDES_ENABLED; Idempotency-Key required.
 */
@ApiTags('rides-admin')
@ApiBearerAuth()
@RequirePermissions('rides.ops.manage')
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('admin/rides')
export class RideAdminOpsController {
  constructor(
    private readonly ops: RideOpsService,
    private readonly cancelService: RideCancelService,
  ) {}

  @Get('live')
  live(@CurrentUser() user: AuthUser) {
    return this.ops.liveOps(user);
  }

  @Post(':id/reassign')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  reassign(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RideReassignDto,
  ) {
    return this.ops.reassign(user, id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RideCancelRequestDto,
  ) {
    return this.cancelService.cancelByOps(user, id, dto);
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.ops.getRideDetail(user, id);
  }
}

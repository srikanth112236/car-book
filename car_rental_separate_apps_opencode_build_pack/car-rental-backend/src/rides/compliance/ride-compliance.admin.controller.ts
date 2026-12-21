import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RiderComplianceUpdateDto } from '../contracts/rider-ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideComplianceService } from './ride-compliance.service';

/**
 * Local Rides admin rider compliance API (Phase 3.4).
 * GET   /api/v1/admin/rides/riders/:riderId/compliance - policy, rolling ratio, caps, overrides, cooldown
 * PATCH /api/v1/admin/rides/riders/:riderId/compliance - audited overrides/cooldown (Idempotency-Key required)
 * Staff JWT + rides.compliance.manage + RIDES_ENABLED.
 */
@ApiTags('rides-admin')
@ApiBearerAuth()
@RequirePermissions('rides.compliance.manage')
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('admin/rides/riders')
export class RideComplianceAdminController {
  constructor(private readonly compliance: RideComplianceService) {}

  @Get(':riderId/compliance')
  getCompliance(@CurrentUser() user: AuthUser, @Param('riderId') riderId: string) {
    return this.compliance.getRiderCompliance(user, riderId);
  }

  @Patch(':riderId/compliance')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  updateCompliance(
    @CurrentUser() user: AuthUser,
    @Param('riderId') riderId: string,
    @Body() dto: RiderComplianceUpdateDto,
  ) {
    return this.compliance.updateRiderCompliance(user, riderId, dto);
  }
}

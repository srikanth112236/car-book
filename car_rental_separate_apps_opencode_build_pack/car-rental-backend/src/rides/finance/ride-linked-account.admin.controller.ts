import { Controller, Get, Param, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideLinkedAccountService } from './ride-linked-account.service';

/**
 * Local Rides admin rider linked-account status API (Phase 5.1).
 * GET /api/v1/admin/rides/riders/:riderId/linked-account - masked payout
 * destination + KYC status + fail-closed readiness blockers.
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
export class RideLinkedAccountAdminController {
  constructor(private readonly linkedAccounts: RideLinkedAccountService) {}

  @Get(':riderId/linked-account')
  getLinkedAccount(@CurrentUser() user: AuthUser, @Param('riderId') riderId: string) {
    return this.linkedAccounts.getAdminLinkedAccount(user, riderId);
  }
}

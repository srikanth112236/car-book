import { Controller, Get, Param, Query, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideCompanyRevenueService } from './ride-company-revenue.service';

/**
 * Local Rides admin company-revenue API.
 *
 * GET /api/v1/admin/rides/company-revenue          - company revenue ledger + period summary
 * GET /api/v1/admin/rides/company-revenue/:rideId  - company revenue row for one ride
 *
 * Staff JWT + rides.settlements.manage + RIDES_ENABLED; tenant-scoped.
 */
@ApiTags('rides-admin')
@ApiBearerAuth()
@RequirePermissions('rides.settlements.manage')
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('admin/rides/company-revenue')
export class RideCompanyRevenueAdminController {
  constructor(private readonly revenue: RideCompanyRevenueService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: Record<string, any>) {
    return this.revenue.listRevenue(user, query ?? {});
  }

  @Get(':rideId')
  entry(@CurrentUser() user: AuthUser, @Param('rideId') rideId: string) {
    return this.revenue.getEntryForCompany(user, rideId);
  }
}

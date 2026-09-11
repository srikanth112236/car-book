import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ReportsService } from './reports.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('reports')
@ApiBearerAuth()
@RequirePermissions('reports.view')
@Controller('reports')
export class ReportsController {
  constructor(private reports: ReportsService) {}

  @Get('bookings') bookings(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.bookingsReport(u, q);
  }
  @Get('revenue') revenue(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.revenueReport(u, q);
  }
  @Get('leads') leads(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.leadsReport(u, q);
  }
  @Get('lead-conversion') conversion(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.leadConversion(u, q);
  }
  @Get('fleet-utilization') fleet(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.fleetUtilization(u, q);
  }
  @Get('driver-performance') drivers(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.driverPerformance(u, q);
  }
  @Get('customers') customers(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.customersReport(u, q);
  }
  @RequireFeature('rewards')
  @Get('rewards') rewards(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.rewardsReport(u, q);
  }
  @RequireFeature('referrals')
  @Get('referrals') referrals(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.referralsReport(u, q);
  }
  @Get('followups-due') followups(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.followupsDue(u, q);
  }
}

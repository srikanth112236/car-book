import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ReportsService } from './reports.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('reports')
@ApiBearerAuth()
@RequirePermissions('reports.view')
@RequireFeature('crmBookings')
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
  @Get('vehicle-pnl') vehiclePnl(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.vehiclePnl(u, q);
  }
  @Get('financial-summary') financialSummary(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.financialSummary(u, q);
  }
  @Get('fleet-utilization') fleet(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.fleetUtilization(u, q);
  }
  @Get('gst-summary') gst(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.gstSummary(u, q);
  }
  @Get('gstr1') gstr1(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.gstr1Export(u, q);
  }
  @Get('asset-class-utilization') assetClasses(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.assetClassUtilization(u, q);
  }
  @Get('asset-class-utilisation') assetClassesAlias(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.assetClassUtilization(u, q);
  }
  @Get('branch-pnl') branchPnl(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.branchPnl(u, q);
  }
  @Get('compliance-expiry') complianceExpiry(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.complianceExpiry(u, q);
  }
  @Get('fuel-efficiency') fuelEfficiency(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.fuelEfficiencyReport(u, q);
  }
  @Get('maintenance-cost') maintenanceCost(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.maintenanceCost(u, q);
  }
  @Get('asset-360') asset360(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.asset360(u, q);
  }
  @Get('operator-360') operator360(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.operator360(u, q);
  }
  @Get('consolidated') consolidated(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.reports.consolidatedDashboard(u, q);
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

import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import {
  MarketplaceCapabilityGuard,
  RequireMarketplaceCapability,
} from '../../common/guards/marketplace-capability.guard';
import { MarketplaceEnterpriseService } from './marketplace-enterprise.service';

/** Enterprise marketplace reporting + CSV export (Phase 9). */
@ApiTags('marketplace')
@ApiBearerAuth()
@UseGuards(MarketplaceCapabilityGuard)
@Controller('marketplace/enterprise')
export class MarketplaceEnterpriseController {
  constructor(private readonly enterprise: MarketplaceEnterpriseService) {}

  @RequirePermissions('reports.view')
  @RequireMarketplaceCapability('marketplace.listings.view_all')
  @Get('overview')
  overview(@CurrentUser() u: AuthUser, @Query('companyId') companyId?: string) {
    return this.enterprise.overview(u, companyId);
  }

  @RequirePermissions('reports.view')
  @RequireMarketplaceCapability('marketplace.listings.view_all')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="marketplace-bookings.csv"')
  @Header('Cache-Control', 'no-store')
  @Get('bookings.csv')
  bookingsCsv(@CurrentUser() u: AuthUser, @Query('companyId') companyId?: string) {
    return this.enterprise.bookingsCsv(u, companyId);
  }
}

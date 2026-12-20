import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import {
  MarketplaceCapabilityGuard,
  RequireMarketplaceCapability,
} from '../../common/guards/marketplace-capability.guard';
import { MarketplaceListingsService } from './marketplace-listings.service';
import {
  BlockedDatesDto,
  CreateListingDto,
  ListingAvailabilityQueryDto,
  ModerateListingDto,
  UpdateListingDto,
} from '../dto/marketplace-listing.dto';

/**
 * Marketplace supply surface (Wave C). Literal routes are declared before
 * `:id` routes so "mine" / "review-queue" never resolve as a listing id.
 */
@ApiTags('marketplace')
@ApiBearerAuth()
@UseGuards(MarketplaceCapabilityGuard)
@Controller('marketplace/listings')
export class MarketplaceListingsController {
  constructor(private readonly listings: MarketplaceListingsService) {}

  // ---- seller --------------------------------------------------------------

  @RequirePermissions('marketplace.listings.manage')
  @RequireMarketplaceCapability('marketplace.listings.create')
  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateListingDto) {
    return this.listings.create(u, dto);
  }

  @RequirePermissions('marketplace.listings.view')
  @RequireMarketplaceCapability(['marketplace.listings.edit_own', 'marketplace.listings.view_all'])
  @Get('mine')
  mine(@CurrentUser() u: AuthUser, @Query('status') status?: string, @Query('assetClass') assetClass?: string) {
    return this.listings.listMine(u, { status, assetClass });
  }

  @RequirePermissions('marketplace.listings.manage')
  @RequireMarketplaceCapability('marketplace.listings.edit_own')
  @Patch(':id/blocked-dates')
  blockedDates(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: BlockedDatesDto) {
    return this.listings.updateBlockedDates(u, id, dto);
  }

  @RequirePermissions('marketplace.listings.manage')
  @RequireMarketplaceCapability('marketplace.listings.create')
  @Post(':id/submit')
  submit(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.listings.submit(u, id);
  }

  @RequirePermissions('marketplace.listings.manage')
  @RequireMarketplaceCapability('marketplace.listings.edit_own')
  @Post(':id/pause')
  pause(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.listings.pause(u, id);
  }

  @RequirePermissions('marketplace.listings.manage')
  @RequireMarketplaceCapability('marketplace.listings.edit_own')
  @Post(':id/resume')
  resume(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.listings.resume(u, id);
  }

  @RequirePermissions('marketplace.listings.manage')
  @RequireMarketplaceCapability('marketplace.listings.edit_own')
  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateListingDto) {
    return this.listings.update(u, id, dto);
  }

  @RequirePermissions('marketplace.listings.manage')
  @RequireMarketplaceCapability('marketplace.listings.edit_own')
  @Delete(':id')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.listings.remove(u, id);
  }

  // ---- moderation (admin) --------------------------------------------------

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.listings.moderate')
  @Get('review-queue')
  reviewQueue(@CurrentUser() u: AuthUser) {
    return this.listings.reviewQueue(u);
  }

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.listings.moderate')
  @Post(':id/moderate')
  moderate(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: ModerateListingDto) {
    return this.listings.moderate(u, id, dto.decision as any, dto.reason);
  }

  // ---- reads ---------------------------------------------------------------

  @RequirePermissions('marketplace.listings.view')
  @RequireMarketplaceCapability(['marketplace.listings.edit_own', 'marketplace.listings.view_all'])
  @Get(':id/availability')
  availability(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query() query: ListingAvailabilityQueryDto) {
    return this.listings.availability(u, id, query.from, query.to);
  }

  @RequirePermissions('marketplace.listings.view')
  @RequireMarketplaceCapability(['marketplace.listings.edit_own', 'marketplace.listings.view_all'])
  @Get(':id')
  getOne(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.listings.getOne(u, id);
  }
}

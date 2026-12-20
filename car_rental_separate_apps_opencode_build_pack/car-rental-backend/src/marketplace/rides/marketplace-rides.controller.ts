import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';
import { Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import {
  MarketplaceCapabilityGuard,
  RequireMarketplaceCapability,
} from '../../common/guards/marketplace-capability.guard';
import { MarketplaceRidesService } from './marketplace-rides.service';
import { MarketplaceBookingService } from '../bookings/marketplace-booking.service';
import {
  CreateOneWayRideDto,
  RideBookingDto,
  RidePublicQueryDto,
  UpdateOneWayRideDto,
} from '../dto/one-way-ride.dto';

/** Seller / moderator ride management (`/marketplace/rides`). */
@ApiTags('marketplace')
@ApiBearerAuth()
@UseGuards(MarketplaceCapabilityGuard)
@Controller('marketplace/rides')
export class MarketplaceRidesController {
  constructor(private readonly rides: MarketplaceRidesService) {}

  @RequirePermissions('marketplace.listings.manage')
  @RequireMarketplaceCapability('marketplace.listings.create')
  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateOneWayRideDto) {
    return this.rides.create(u, dto);
  }

  @RequirePermissions('marketplace.listings.view')
  @RequireMarketplaceCapability(['marketplace.listings.edit_own', 'marketplace.listings.view_all'])
  @Get('mine')
  mine(@CurrentUser() u: AuthUser) {
    return this.rides.listMine(u);
  }

  @RequirePermissions('marketplace.listings.manage')
  @RequireMarketplaceCapability('marketplace.listings.edit_own')
  @Post(':id/publish')
  publish(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.rides.publish(u, id);
  }

  @RequirePermissions('marketplace.listings.manage')
  @RequireMarketplaceCapability('marketplace.listings.edit_own')
  @Post(':id/pause')
  pause(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.rides.pause(u, id);
  }

  @RequirePermissions('marketplace.listings.manage')
  @RequireMarketplaceCapability('marketplace.listings.edit_own')
  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateOneWayRideDto) {
    return this.rides.update(u, id, dto);
  }

  @RequirePermissions('marketplace.listings.manage')
  @RequireMarketplaceCapability('marketplace.listings.edit_own')
  @Delete(':id')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.rides.remove(u, id);
  }
}

/** Public ride discovery + guest seat booking (`/public/marketplace/rides`). */
@ApiTags('marketplace')
@Controller('public/marketplace/rides')
export class MarketplaceRidesPublicController {
  constructor(
    private readonly rides: MarketplaceRidesService,
    private readonly bookings: MarketplaceBookingService,
  ) {}

  @Public()
  @Get()
  search(@Query() query: RidePublicQueryDto) {
    return this.rides.searchPublic(query);
  }

  @Public()
  @Get(':id')
  detail(@Param('id') id: string) {
    return this.rides.detailPublic(id);
  }

  @Public()
  @Throttle({ auth: { limit: 10, ttl: 60000 } })
  @Post(':id/book')
  book(@Param('id') id: string, @Body() dto: RideBookingDto) {
    return this.bookings.createRideBooking(id, dto);
  }
}

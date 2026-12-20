import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';
import { Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import {
  MarketplaceCapabilityGuard,
  RequireMarketplaceCapability,
} from '../../common/guards/marketplace-capability.guard';
import { MarketplacePoolService } from './marketplace-pool.service';

/** Public pooling surface: browse open pools for a listing and request a seat. */
@ApiTags('marketplace')
@Controller('public/marketplace/pools')
export class MarketplacePoolPublicController {
  constructor(private readonly pools: MarketplacePoolService) {}

  @Public()
  @Get()
  list(@Query('listingId') listingId: string) {
    return this.pools.listForListing(listingId || '');
  }

  @Public()
  @Throttle({ auth: { limit: 10, ttl: 60000 } })
  @Post(':id/join')
  join(@Param('id') id: string, @Body() body: Record<string, any>) {
    return this.pools.joinPool(id, body);
  }
}

/** Seller pooling console. */
@ApiTags('marketplace')
@ApiBearerAuth()
@UseGuards(MarketplaceCapabilityGuard)
@Controller('marketplace/pools')
export class MarketplacePoolController {
  constructor(private readonly pools: MarketplacePoolService) {}

  @RequirePermissions('marketplace.pools.manage')
  @RequireMarketplaceCapability('marketplace.bookings.accept')
  @Post()
  create(@CurrentUser() u: AuthUser, @Body() body: Record<string, any>) {
    return this.pools.createPool(u, body);
  }

  @RequirePermissions('marketplace.pools.view')
  @RequireMarketplaceCapability(['marketplace.bookings.view_own', 'marketplace.bookings.view_all'])
  @Get()
  mine(@CurrentUser() u: AuthUser) {
    return this.pools.listMine(u);
  }

  @RequirePermissions('marketplace.pools.view')
  @RequireMarketplaceCapability(['marketplace.bookings.view_own', 'marketplace.bookings.view_all'])
  @Get(':id/seats')
  seats(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.pools.vendorSeats(u, id);
  }

  @RequirePermissions('marketplace.pools.manage')
  @RequireMarketplaceCapability('marketplace.bookings.accept')
  @Post(':id/seats/:seatId/respond')
  respond(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Param('seatId') seatId: string,
    @Body() body: { decision?: string; reason?: string },
  ) {
    return this.pools.respondSeat(u, id, seatId, String(body?.decision || ''), body?.reason);
  }

  @RequirePermissions('marketplace.pools.manage')
  @RequireMarketplaceCapability('marketplace.bookings.accept')
  @Post(':id/status')
  status(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: { status?: string }) {
    return this.pools.setStatus(u, id, String(body?.status || ''));
  }
}

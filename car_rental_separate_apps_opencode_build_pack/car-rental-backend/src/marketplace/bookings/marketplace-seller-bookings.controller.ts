import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import {
  MarketplaceCapabilityGuard,
  RequireMarketplaceCapability,
} from '../../common/guards/marketplace-capability.guard';
import { MarketplaceBookingService } from './marketplace-booking.service';
import { MarketplaceMessagingService } from '../messaging/marketplace-messaging.service';
import { MarketplaceMessageDto } from '../dto/marketplace-catalog.dto';

/** Seller fulfilment inbox (Wave D6). */
@ApiTags('marketplace')
@ApiBearerAuth()
@UseGuards(MarketplaceCapabilityGuard)
@Controller('marketplace/seller-bookings')
export class MarketplaceSellerBookingsController {
  constructor(
    private readonly bookings: MarketplaceBookingService,
    private readonly messaging: MarketplaceMessagingService,
  ) {}

  @RequirePermissions('bookings.view')
  @RequireMarketplaceCapability(['marketplace.bookings.view_own', 'marketplace.bookings.view_all'])
  @Get()
  list(@CurrentUser() u: AuthUser, @Query('status') status?: string) {
    return this.bookings.sellerBookings(u, status);
  }

  @RequirePermissions('bookings.view')
  @RequireMarketplaceCapability(['marketplace.bookings.view_own', 'marketplace.bookings.view_all'])
  @Get(':id')
  detail(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.bookings.sellerBookingDetail(u, id);
  }

  @RequirePermissions('bookings.view')
  @RequireMarketplaceCapability('marketplace.chat')
  @Get(':id/messages')
  messages(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.messaging.sellerThread(u, id);
  }

  @RequirePermissions('bookings.edit')
  @RequireMarketplaceCapability('marketplace.chat')
  @Post(':id/messages')
  sendMessage(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: MarketplaceMessageDto) {
    return this.messaging.sellerSend(u, id, dto?.message);
  }

  @RequirePermissions('bookings.edit')
  @RequireMarketplaceCapability('marketplace.bookings.accept')
  @Post(':id/assign-driver')
  assignDriver(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: { driverId?: string }) {
    return this.bookings.assignDriver(u, id, String(body?.driverId || ''));
  }

  @RequirePermissions('bookings.edit')
  @RequireMarketplaceCapability('marketplace.bookings.accept')
  @Post(':id/confirm')
  confirm(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.bookings.sellerAction(u, id, 'confirm');
  }

  @RequirePermissions('bookings.edit')
  @RequireMarketplaceCapability('marketplace.bookings.accept')
  @Post(':id/decline')
  decline(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.bookings.sellerAction(u, id, 'decline', body?.reason);
  }

  @RequirePermissions('bookings.edit')
  @RequireMarketplaceCapability('marketplace.bookings.accept')
  @Post(':id/start')
  start(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.bookings.sellerAction(u, id, 'start');
  }

  @RequirePermissions('bookings.edit')
  @RequireMarketplaceCapability('marketplace.bookings.accept')
  @Post(':id/complete')
  complete(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.bookings.sellerAction(u, id, 'complete');
  }
}

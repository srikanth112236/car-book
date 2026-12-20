import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/auth.decorators';
import {
  roleHasMarketplaceCapability,
  type MarketplaceCapability,
} from '../../common/access/marketplace-capabilities';
import { RequireMarketplaceCapability } from '../../common/guards/marketplace-capability.guard';
import { PortalService } from '../../portal/portal.service';
import { MarketplaceBookingService } from './marketplace-booking.service';
import { MarketplaceMessagingService } from '../messaging/marketplace-messaging.service';
import { MarketplaceSavedSearchesService } from '../saved-searches/marketplace-saved-searches.service';
import {
  CancelMarketplaceBookingDto,
  CreateCustomerMarketplaceBookingDto,
  MarketplaceMessageDto,
} from '../dto/marketplace-catalog.dto';
import { CreateCustomerRideBookingDto } from '../dto/one-way-ride.dto';
import { CreateSavedSearchDto, UpdateSavedSearchDto } from '../dto/saved-search.dto';

/**
 * Customer-portal marketplace surface. Follows the portal pattern: routes are
 * @Public at the guard level but every handler re-validates the customer JWT
 * and tenant lifecycle via PortalService.assertPortalSession.
 */
@ApiTags('marketplace')
@Controller('portal/marketplace')
export class MarketplaceCustomerController {
  constructor(
    private readonly bookings: MarketplaceBookingService,
    private readonly messaging: MarketplaceMessagingService,
    private readonly savedSearches: MarketplaceSavedSearchesService,
    private readonly portal: PortalService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  private async portalUser(authHeader?: string, write = false, capability?: MarketplaceCapability) {
    if (!authHeader) throw new UnauthorizedException('Sign in to access the customer portal');
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) throw new UnauthorizedException('Sign in to access the customer portal');
    try {
      const payload = await this.jwt.verifyAsync(token, {
        secret: this.config.get<string>('app.jwtAccessSecret'),
      });
      await this.portal.assertPortalSession(payload, { write });
      if (capability && !roleHasMarketplaceCapability(payload.role || 'CUSTOMER', capability)) {
        throw new ForbiddenException(`Missing marketplace capability: ${capability}`);
      }
      return payload;
    } catch (err: any) {
      if (err instanceof UnauthorizedException || err instanceof ForbiddenException) throw err;
      throw new UnauthorizedException('Invalid or expired session');
    }
  }

  @Public()
  @RequireMarketplaceCapability('marketplace.bookings.view_own')
  @Get('bookings')
  mine(@Headers('authorization') authHeader?: string) {
    return this.portalUser(authHeader, false, 'marketplace.bookings.view_own').then((payload) =>
      this.bookings.myCustomerBookings(payload),
    );
  }

  @Public()
  @Throttle({ auth: { limit: 10, ttl: 60000 } })
  @RequireMarketplaceCapability('marketplace.book')
  @Post('bookings')
  create(@Headers('authorization') authHeader: string | undefined, @Body() dto: CreateCustomerMarketplaceBookingDto) {
    return this.portalUser(authHeader, true, 'marketplace.book').then((payload) =>
      this.bookings.createForCustomer(payload, dto),
    );
  }

  @Public()
  @Throttle({ auth: { limit: 10, ttl: 60000 } })
  @RequireMarketplaceCapability('marketplace.book')
  @Post('rides/:id/book')
  bookRide(
    @Headers('authorization') authHeader: string | undefined,
    @Param('id') id: string,
    @Body() dto: CreateCustomerRideBookingDto,
  ) {
    return this.portalUser(authHeader, true, 'marketplace.book').then((payload) =>
      this.bookings.createRideBookingForCustomer(payload, id, dto),
    );
  }

  @Public()
  @Throttle({ auth: { limit: 10, ttl: 60000 } })
  @RequireMarketplaceCapability('marketplace.book')
  @Post('bookings/:id/cancel')
  cancel(
    @Headers('authorization') authHeader: string | undefined,
    @Param('id') id: string,
    @Body() dto: CancelMarketplaceBookingDto,
  ) {
    return this.portalUser(authHeader, true, 'marketplace.book').then((payload) =>
      this.bookings.cancelForCustomer(payload, id, dto?.reason),
    );
  }

  @Public()
  @RequireMarketplaceCapability('marketplace.bookings.view_own')
  @Get('bookings/:id')
  detail(@Headers('authorization') authHeader: string | undefined, @Param('id') id: string) {
    return this.portalUser(authHeader, false, 'marketplace.bookings.view_own').then((payload) =>
      this.bookings.myCustomerBookingDetail(payload, id),
    );
  }

  @Public()
  @RequireMarketplaceCapability('marketplace.bookings.view_own')
  @Get('analytics')
  analytics(@Headers('authorization') authHeader: string | undefined) {
    return this.portalUser(authHeader, false, 'marketplace.bookings.view_own').then((payload) =>
      this.bookings.myCustomerAnalytics(payload),
    );
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @RequireMarketplaceCapability('marketplace.chat')
  @Get('bookings/:id/messages')
  messages(@Headers('authorization') authHeader: string | undefined, @Param('id') id: string) {
    return this.portalUser(authHeader, false, 'marketplace.chat').then((payload) =>
      this.messaging.customerThread(payload, id),
    );
  }

  @Public()
  @Throttle({ auth: { limit: 30, ttl: 60000 } })
  @RequireMarketplaceCapability('marketplace.chat')
  @Post('bookings/:id/messages')
  sendMessage(
    @Headers('authorization') authHeader: string | undefined,
    @Param('id') id: string,
    @Body() dto: MarketplaceMessageDto,
  ) {
    return this.portalUser(authHeader, true, 'marketplace.chat').then((payload) =>
      this.messaging.customerSend(payload, id, dto?.message),
    );
  }

  // ---- saved searches + new-listing alerts (Phase 7) ----------------------

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @RequireMarketplaceCapability('marketplace.alerts.manage')
  @Get('saved-searches')
  savedSearchList(@Headers('authorization') authHeader: string | undefined) {
    return this.portalUser(authHeader, false, 'marketplace.alerts.manage').then((payload) =>
      this.savedSearches.list(payload),
    );
  }

  @Public()
  @Throttle({ auth: { limit: 20, ttl: 60000 } })
  @RequireMarketplaceCapability('marketplace.alerts.manage')
  @Post('saved-searches')
  savedSearchCreate(
    @Headers('authorization') authHeader: string | undefined,
    @Body() dto: CreateSavedSearchDto,
  ) {
    return this.portalUser(authHeader, true, 'marketplace.alerts.manage').then((payload) =>
      this.savedSearches.create(payload, dto),
    );
  }

  @Public()
  @Throttle({ default: { limit: 40, ttl: 60000 } })
  @RequireMarketplaceCapability('marketplace.alerts.manage')
  @Patch('saved-searches/:id')
  savedSearchUpdate(
    @Headers('authorization') authHeader: string | undefined,
    @Param('id') id: string,
    @Body() dto: UpdateSavedSearchDto,
  ) {
    return this.portalUser(authHeader, true, 'marketplace.alerts.manage').then((payload) =>
      this.savedSearches.update(payload, id, dto),
    );
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @RequireMarketplaceCapability('marketplace.alerts.manage')
  @Delete('saved-searches/:id')
  savedSearchRemove(
    @Headers('authorization') authHeader: string | undefined,
    @Param('id') id: string,
  ) {
    return this.portalUser(authHeader, true, 'marketplace.alerts.manage').then((payload) =>
      this.savedSearches.remove(payload, id),
    );
  }
}

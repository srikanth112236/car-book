import { Body, Controller, Get, Header, Param, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/auth.decorators';
import { MarketplaceCatalogService } from './marketplace-catalog.service';
import {
  MarketplaceLocationsQueryDto,
  MarketplacePincodesQueryDto,
  MarketplaceQuoteDto,
  MarketplaceCatalogQueryDto,
  CreateMarketplaceBookingDto,
  LookupMarketplaceBookingDto,
  SendMarketplaceMessageDto,
  PublicCancelMarketplaceBookingDto,
} from '../dto/marketplace-catalog.dto';
import { MarketplaceBookingService } from '../bookings/marketplace-booking.service';
import { MarketplaceMessagingService } from '../messaging/marketplace-messaging.service';
import { MarketplaceStorefrontService } from '../storefront/marketplace-storefront.service';

/**
 * Public marketplace demand surface (Wave D). No auth: only live listings of
 * approved sellers are ever exposed, through a whitelisted projection.
 */
@ApiTags('marketplace')
@Controller('public/marketplace')
export class MarketplaceCatalogController {
  constructor(
    private readonly catalog: MarketplaceCatalogService,
    private readonly bookings: MarketplaceBookingService,
    private readonly messaging: MarketplaceMessagingService,
    private readonly storefront: MarketplaceStorefrontService,
  ) {}

  @Public()
  @Get('categories')
  categories() {
    return this.catalog.categories();
  }

  @Public()
  @Get('asset-specs')
  assetSpecs() {
    return this.catalog.assetSpecs();
  }

  @Public()
  @Get('facets')
  facets(@Query() query: MarketplaceCatalogQueryDto) {
    return this.catalog.facets(query);
  }

  @Public()
  @Get('segments')
  segments(@Query('companyId') companyId?: string) {
    return this.catalog.segments(companyId);
  }

  @Public()
  @Get('locations')
  locations(@Query() query: MarketplaceLocationsQueryDto) {
    return this.catalog.locations(query);
  }

  @Public()
  @Get('pincodes')
  pincodes(@Query() query: MarketplacePincodesQueryDto) {
    return this.catalog.pincodes(query);
  }

  @Public()
  @Get('suggest')
  suggest(@Query('q') q?: string, @Query('companyId') companyId?: string) {
    return this.catalog.suggest(q || '', companyId);
  }

  @Public()
  @Get('listings')
  list(@Query() query: MarketplaceCatalogQueryDto) {
    return this.catalog.list(query);
  }

  @Public()
  @Get('listings/:id')
  detail(@Param('id') id: string) {
    return this.catalog.detail(id);
  }

  @Public()
  @Get('storefront/:slug')
  storefrontInfo(@Param('slug') slug: string) {
    return this.storefront.resolve(slug);
  }

  @Public()
  @Header('Content-Type', 'application/xml; charset=utf-8')
  @Get('sitemap.xml')
  sitemap() {
    return this.storefront.sitemapXml();
  }

  @Public()
  @Throttle({ auth: { limit: 30, ttl: 60000 } })
  @Post('quote')
  quote(@Body() dto: MarketplaceQuoteDto) {
    return this.catalog.quote(dto);
  }

  @Public()
  @Throttle({ auth: { limit: 10, ttl: 60000 } })
  @Post('bookings')
  book(@Body() dto: CreateMarketplaceBookingDto) {
    return this.bookings.create(dto);
  }

  @Public()
  @Throttle({ auth: { limit: 20, ttl: 60000 } })
  @Post('bookings/lookup')
  lookupBooking(@Body() dto: LookupMarketplaceBookingDto) {
    return this.bookings.publicLookup(dto);
  }

  @Public()
  @Throttle({ auth: { limit: 60, ttl: 60000 } })
  @Post('bookings/messages/list')
  listMessages(@Body() dto: LookupMarketplaceBookingDto) {
    return this.messaging.publicThread(dto);
  }

  @Public()
  @Throttle({ auth: { limit: 30, ttl: 60000 } })
  @Post('bookings/messages/send')
  sendMessage(@Body() dto: SendMarketplaceMessageDto) {
    return this.messaging.publicSend(dto);
  }
}

import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthUser } from '../../common/decorators/current-user.decorator';
import { Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import {
  MarketplaceCapabilityGuard,
  RequireMarketplaceCapability,
} from '../../common/guards/marketplace-capability.guard';
import { MarketplaceTrustService } from './marketplace-trust.service';
import { MarketplaceBookingService } from '../bookings/marketplace-booking.service';
import { PublicCancelMarketplaceBookingDto } from '../dto/marketplace-catalog.dto';
import {
  DecideMarketplaceDisputeDto,
  MarketplaceReviewReplyDto,
  ModerateMarketplaceReviewDto,
  RaiseMarketplaceDisputeDto,
  RespondMarketplaceDisputeDto,
  SubmitMarketplaceReviewDto,
} from '../dto/marketplace-trust.dto';

/** Public review / dispute entry points (verified by booking number + phone). */
@ApiTags('marketplace')
@Controller('public/marketplace')
export class MarketplaceTrustPublicController {
  constructor(
    private readonly trust: MarketplaceTrustService,
    private readonly bookings: MarketplaceBookingService,
  ) {}

  @Public()
  @Throttle({ auth: { limit: 10, ttl: 60000 } })
  @Post('reviews')
  submitReview(@Body() dto: SubmitMarketplaceReviewDto) {
    return this.trust.submitPublicReview(dto);
  }

  @Public()
  @Throttle({ auth: { limit: 10, ttl: 60000 } })
  @Post('disputes')
  raiseDispute(@Body() dto: RaiseMarketplaceDisputeDto) {
    return this.trust.raisePublicDispute(dto);
  }

  @Public()
  @Throttle({ auth: { limit: 10, ttl: 60000 } })
  @Post('bookings/cancel')
  cancelPublicBooking(@Body() dto: PublicCancelMarketplaceBookingDto) {
    return this.bookings.cancelPublic(dto);
  }
}

/** Vendor + admin trust console. */
@ApiTags('marketplace')
@ApiBearerAuth()
@UseGuards(MarketplaceCapabilityGuard)
@Controller('marketplace/trust')
export class MarketplaceTrustController {
  constructor(private readonly trust: MarketplaceTrustService) {}

  // reviews
  @RequirePermissions('marketplace.disputes.view')
  @RequireMarketplaceCapability('marketplace.disputes.manage')
  @Get('reviews')
  reviews(@CurrentUser() u: AuthUser, @Query('status') status?: string) {
    return this.trust.listReviews(u, status);
  }

  @RequirePermissions('marketplace.disputes.view')
  @RequireMarketplaceCapability('marketplace.disputes.manage')
  @Post('reviews/:id/reply')
  reply(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: MarketplaceReviewReplyDto) {
    return this.trust.vendorReply(u, id, dto.reply);
  }

  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.disputes.manage')
  @Post('reviews/:id/moderate')
  moderate(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: ModerateMarketplaceReviewDto) {
    return this.trust.moderateReview(u, id, dto.decision as any, dto.reason);
  }

  // disputes
  @RequirePermissions('marketplace.disputes.view')
  @RequireMarketplaceCapability('marketplace.disputes.manage')
  @Get('disputes')
  disputes(@CurrentUser() u: AuthUser, @Query('status') status?: string) {
    return this.trust.listDisputes(u, status);
  }

  @RequirePermissions('marketplace.disputes.view')
  @RequireMarketplaceCapability('marketplace.disputes.manage')
  @Get('disputes/:id')
  dispute(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.trust.getDispute(u, id);
  }

  @RequirePermissions('marketplace.disputes.manage')
  @RequireMarketplaceCapability('marketplace.disputes.manage')
  @Post('disputes/:id/respond')
  respond(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: RespondMarketplaceDisputeDto) {
    return this.trust.vendorRespond(u, id, dto);
  }

  @RequirePermissions('marketplace.disputes.manage')
  @RequireMarketplaceCapability('marketplace.disputes.manage')
  @Post('disputes/:id/decide')
  decide(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: DecideMarketplaceDisputeDto) {
    return this.trust.decideDispute(u, id, dto);
  }

  // risk
  @RequirePermissions('marketplace.sellers.manage')
  @RequireMarketplaceCapability('marketplace.disputes.manage')
  @Get('risk')
  risk(@CurrentUser() u: AuthUser) {
    return this.trust.riskOverview(u);
  }
}

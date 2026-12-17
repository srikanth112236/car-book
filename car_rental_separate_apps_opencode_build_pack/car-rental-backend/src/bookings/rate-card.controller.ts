import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RateCardService } from './rate-card.service';
import { BookingTemplateService } from './booking-templates.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('rate-cards')
@ApiBearerAuth()
@RequireFeature('rateCardsAvailability')
@Controller()
export class RateCardController {
  constructor(
    private readonly rateCards: RateCardService,
    private readonly templates: BookingTemplateService,
  ) {}

  @RequirePermissions('quotes.view')
  @Get('rate-cards')
  list(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.rateCards.list(u, q);
  }

  @RequirePermissions('quotes.view')
  @Post('rate-cards/preview')
  preview(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.rateCards.preview(u, dto || {});
  }

  @RequirePermissions('settings.manage')
  @Post('rate-cards')
  create(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.rateCards.create(u, dto);
  }

  @RequirePermissions('settings.manage')
  @Patch('rate-cards/:id')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.rateCards.update(u, id, dto);
  }

  @RequirePermissions('settings.manage')
  @Delete('rate-cards/:id')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.rateCards.remove(u, id);
  }

  @RequirePermissions('bookings.view')
  @Get('booking-templates')
  listTemplates(@Query('assetClass') assetClass?: string) {
    return this.templates.list(assetClass);
  }
}

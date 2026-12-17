import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ServiceOfferingsService } from './service-offerings.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';

@ApiTags('service-offerings')
@ApiBearerAuth()
@Controller('service-offerings')
export class ServiceOfferingsController {
  constructor(private readonly offerings: ServiceOfferingsService) {}

  /** Any signed-in tenant user can read the catalogue (needed by booking flows). */
  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.offerings.list(u);
  }

  @RequirePermissions('settings.manage')
  @Post('trip-types')
  createTripType(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.offerings.createTripType(u, body);
  }

  @RequirePermissions('settings.manage')
  @Patch('trip-types/:code')
  updateTripType(@CurrentUser() u: AuthUser, @Param('code') code: string, @Body() body: any) {
    return this.offerings.updateTripType(u, code, body);
  }

  @RequirePermissions('settings.manage')
  @Delete('trip-types/:code')
  removeTripType(@CurrentUser() u: AuthUser, @Param('code') code: string) {
    return this.offerings.removeTripType(u, code);
  }

  @RequirePermissions('settings.manage')
  @Post('custom')
  createCustom(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.offerings.createCustom(u, body);
  }

  @RequirePermissions('settings.manage')
  @Delete('custom/:code')
  removeCustom(@CurrentUser() u: AuthUser, @Param('code') code: string) {
    return this.offerings.removeCustom(u, code);
  }

  @RequirePermissions('settings.manage')
  @Put()
  saveAll(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.offerings.saveAll(u, body);
  }

  @RequirePermissions('settings.manage')
  @Patch(':rentalModel')
  updateOne(@CurrentUser() u: AuthUser, @Param('rentalModel') rentalModel: string, @Body() body: any) {
    return this.offerings.updateOne(u, rentalModel, body);
  }
}

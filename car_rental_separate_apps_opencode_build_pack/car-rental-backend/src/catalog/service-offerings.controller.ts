import { Body, Controller, Get, Param, Patch, Put } from '@nestjs/common';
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

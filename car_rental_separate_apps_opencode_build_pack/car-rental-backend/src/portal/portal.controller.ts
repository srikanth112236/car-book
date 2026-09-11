import { Body, Controller, Get, Headers, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PortalService } from './portal.service';
import { Public } from '../common/decorators/auth.decorators';

@ApiTags('portal')
@Controller('public')
export class PortalController {
  constructor(private portal: PortalService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('track')
  track(
    @Body() dto: { phone: string; bookingNumber?: string; companyId?: string },
    @Headers('x-api-key') apiKey: string,
  ) {
    this.portal.checkApiKey(apiKey);
    return this.portal.track(dto);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Get('offers')
  offers(@Query('companyId') companyId?: string) {
    return this.portal.publicOffers(companyId);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Get('company')
  company(@Query('companyId') companyId?: string) {
    return this.portal.publicCompany(companyId);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('profile')
  updateProfile(
    @Body() dto: {
      phone: string;
      name?: string;
      email?: string;
      emergencyContact?: any;
      savedAddresses?: any[];
      corporateGst?: any;
      preferences?: any;
      savedKyc?: any;
      companyId?: string;
    },
    @Headers('x-api-key') apiKey: string,
  ) {
    this.portal.checkApiKey(apiKey);
    return this.portal.updateProfile(dto);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('handover')
  saveHandover(
    @Body() dto: {
      bookingId: string;
      type: 'kyc' | 'pickup' | 'return';
      kycData?: any;
      handoverData?: any;
      companyId?: string;
      customerId?: string;
    },
    @Headers('x-api-key') apiKey: string,
  ) {
    this.portal.checkApiKey(apiKey);
    return this.portal.saveHandover(dto);
  }
}

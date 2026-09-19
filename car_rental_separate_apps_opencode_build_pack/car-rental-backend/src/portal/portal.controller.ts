import { BadRequestException, Body, Controller, Get, Headers, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import { PortalService } from './portal.service';
import { Public } from '../common/decorators/auth.decorators';

@ApiTags('portal')
@Controller(['public', 'portal'])
export class PortalController {
  constructor(private portal: PortalService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('track')
  track(
    @Body() dto: { phone: string; bookingNumber?: string; companyId?: string },
    @Headers('x-api-key') apiKey?: string,
    @Headers('authorization') authHeader?: string,
  ) {
    if (!authHeader) {
      this.portal.checkApiKey(apiKey);
    }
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
      phone?: string;
      customerId?: string;
      name?: string;
      email?: string;
      emergencyContact?: any;
      savedAddresses?: any[];
      corporateGst?: any;
      preferences?: any;
      savedKyc?: any;
      companyId?: string;
    },
    @Headers('x-api-key') apiKey?: string,
    @Headers('authorization') authHeader?: string,
  ) {
    if (!authHeader) {
      this.portal.checkApiKey(apiKey);
    }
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
    @Headers('x-api-key') apiKey?: string,
    @Headers('authorization') authHeader?: string,
  ) {
    if (!authHeader) {
      this.portal.checkApiKey(apiKey);
    }
    return this.portal.saveHandover(dto);
  }

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('handover/video')
  @UseInterceptors(FileInterceptor('video', { limits: { fileSize: 50 * 1024 * 1024 } }))
  saveHandoverVideo(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: { bookingId?: string; type?: 'pickup' | 'return'; companyId?: string },
    @Headers('x-api-key') apiKey?: string,
    @Headers('authorization') authHeader?: string,
  ) {
    if (!authHeader) {
      this.portal.checkApiKey(apiKey);
    }
    return this.portal.saveHandoverVideo(dto, file);
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Post('kyc/upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 * 1024 * 1024 } }))
  uploadKycFile(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Headers('x-api-key') apiKey?: string,
    @Headers('authorization') authHeader?: string,
  ) {
    if (!authHeader) {
      this.portal.checkApiKey(apiKey);
    }
    return this.portal.uploadKycFile(file);
  }
}

import { Body, Controller, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { SuperadminService } from './superadmin.service';
import { Public } from '../common/decorators/auth.decorators';
import { TurnstileService } from '../common/security/turnstile.service';
import { PartnerApplicationDto } from './dto/partner-application.dto';

@ApiTags('public')
@Controller('public')
export class PartnerApplicationController {
  constructor(
    private readonly superadmin: SuperadminService,
    private readonly turnstile: TurnstileService,
  ) {}

  @Public()
  // Public write that sends email + notifications: keep it strictly limited.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('partner-apply')
  async apply(@Body() body: PartnerApplicationDto, @Req() req: any) {
    await this.turnstile.verify(body['cf-turnstile-response'], 'partner_apply', req?.ip);
    return this.superadmin.applyPartner(body);
  }
}

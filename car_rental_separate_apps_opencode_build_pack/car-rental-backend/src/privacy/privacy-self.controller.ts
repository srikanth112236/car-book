import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/auth.decorators';
import { PushDevicePrincipalGuard } from '../push/push-devices.controller';
import type { PushDevicePrincipal } from '../push/push-devices.service';
import { CreateDeletionRequestDto, WithdrawConsentDto } from './dto/privacy-self.dto';
import { PrivacySelfService } from './privacy-self.service';

/**
 * Self-service privacy endpoints for authenticated captains/customers:
 *
 * - POST /api/v1/privacy/consent/withdraw
 * - POST /api/v1/privacy/deletion-request
 * - GET  /api/v1/privacy/deletion-request/status
 *
 * Reuses PushDevicePrincipalGuard (captain/customer bearer namespace only;
 * staff tokens rejected) so subject/company always come from the token.
 */
@ApiTags('privacy')
@ApiBearerAuth()
@Public()
@UseGuards(PushDevicePrincipalGuard)
@Throttle({ default: { limit: 30, ttl: 60000 } })
@Controller('privacy')
export class PrivacySelfController {
  constructor(private readonly privacy: PrivacySelfService) {}

  @Post('consent/withdraw')
  @HttpCode(200)
  withdraw(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Body() dto: WithdrawConsentDto,
  ) {
    return this.privacy.withdrawConsent(req.pushPrincipal, dto);
  }

  @Post('deletion-request')
  @HttpCode(201)
  createDeletion(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Body() dto: CreateDeletionRequestDto,
  ) {
    return this.privacy.createDeletionRequest(req.pushPrincipal, dto);
  }

  @Get('deletion-request/status')
  deletionStatus(@Req() req: { pushPrincipal: PushDevicePrincipal }) {
    return this.privacy.getDeletionRequestStatus(req.pushPrincipal);
  }
}

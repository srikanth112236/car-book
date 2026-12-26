import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { PushDevicePrincipalGuard } from '../../push/push-devices.controller';
import type { PushDevicePrincipal } from '../../push/push-devices.service';
import { RideEngagementFeedbackRequestDto } from '../contracts/ride-engagement.dto';
import { RideEngagementService } from './ride-engagement.service';

/**
 * Engagement feedback endpoint (Phase 2).
 * POST /api/v1/engagement/feedback — customer or captain bearer.
 */
@ApiTags('engagement')
@ApiBearerAuth()
@Public()
@UseGuards(PushDevicePrincipalGuard)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('engagement')
export class EngagementFeedbackController {
  constructor(private readonly engagement: RideEngagementService) {}

  @Post('feedback')
  @HttpCode(200)
  record(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Body() dto: RideEngagementFeedbackRequestDto,
  ) {
    return this.engagement.recordFeedback(req.pushPrincipal, dto ?? {});
  }
}

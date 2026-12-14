import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AiService } from './ai.service';
import { Public } from '../common/decorators/auth.decorators';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';

@ApiTags('ai')
@RequireFeature('dispatchDriverDuty')
@Controller()
export class AiController {
  constructor(private ai: AiService) {}

  @ApiBearerAuth()
  @RequirePermissions('ai.use')
  @Get('ai/status')
  status() {
    return this.ai.status();
  }

  @ApiBearerAuth()
  @RequirePermissions('ai.use')
  @Post('ai/extract-lead')
  extract(@Body() b: { conversation: string }) {
    return this.ai.extractLead(b.conversation ?? '');
  }

  @ApiBearerAuth()
  @RequirePermissions('ai.use')
  @Post('ai/summarize')
  summarize(@Body() b: { text: string }) {
    return this.ai.summarize(b.text ?? '');
  }

  @ApiBearerAuth()
  @RequirePermissions('ai.use')
  @Post('ai/suggest-reply')
  suggest(@Body() b: { context: string }) {
    return this.ai.suggestReply(b.context ?? '');
  }

  @ApiBearerAuth()
  @RequirePermissions('ai.use')
  @RequireFeature('dispatchDriverDuty')
  @Post('ai/optimize-dispatch')
  optimizeDispatch(@CurrentUser() u: AuthUser) {
    return this.ai.optimizeDriverShiftAndRoutes(u.companyId);
  }

  @ApiBearerAuth()
  @RequirePermissions('ai.use')
  @Post('ai/apply-batch-dispatch')
  applyBatchDispatch(@CurrentUser() u: AuthUser, @Body() b: { assignments: Array<{ bookingId: string; driverId: string; vehicleId?: string }> }) {
    return this.ai.applyBatchDispatch(u.companyId, b.assignments || []);
  }

  // Optional future public endpoint: same API-key protection as public leads.
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('public/ai/extract-lead')
  publicExtract() {
    return { success: false, aiUnavailable: true, reason: 'Public AI extraction is disabled' };
  }
}


import { Body, Controller, Get, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { OnboardingService } from './onboarding.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';

@ApiTags('onboarding')
@ApiBearerAuth()
@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly onboarding: OnboardingService) {}

  @RequirePermissions('settings.manage')
  @Get('state')
  getState(@CurrentUser() u: AuthUser) {
    return this.onboarding.getState(u);
  }

  @RequirePermissions('settings.manage')
  @Patch('draft')
  saveDraft(
    @CurrentUser() u: AuthUser,
    @Body() body: { step?: number; data?: Record<string, any>; skipped?: boolean },
  ) {
    return this.onboarding.saveDraft(u, body);
  }

  @RequirePermissions('settings.manage')
  @Post('skip')
  skip(@CurrentUser() u: AuthUser) {
    return this.onboarding.skip(u);
  }

  @RequirePermissions('settings.manage')
  @Post('complete')
  complete(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.onboarding.complete(u, body);
  }

  @RequirePermissions('settings.manage')
  @Post('splash-seen')
  markSplashSeen(@CurrentUser() u: AuthUser) {
    return this.onboarding.markSplashSeen(u);
  }
}

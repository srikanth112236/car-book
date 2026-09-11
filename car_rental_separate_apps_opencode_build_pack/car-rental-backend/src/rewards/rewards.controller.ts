import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RewardsService } from './rewards.service';
import { AdjustPointsDto, ApplyReferralDto, EarnPointsDto, RedeemPointsDto } from './dto/rewards.dto';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('rewards')
@ApiBearerAuth()
@RequireFeature('rewards')
@Controller()
export class RewardsController {
  constructor(private rewards: RewardsService) {}

  @RequirePermissions('rewards.view')
  @Get('rewards/balance/:customerId')
  balance(@CurrentUser() u: AuthUser, @Param('customerId') customerId: string) {
    return this.rewards.balance(u.companyId, customerId);
  }

  @RequirePermissions('rewards.manage')
  @Post('rewards/earn')
  earn(@CurrentUser() u: AuthUser, @Body() dto: EarnPointsDto) {
    return this.rewards.earn(u, dto);
  }

  @RequirePermissions('rewards.manage')
  @Post('rewards/redeem')
  redeem(@CurrentUser() u: AuthUser, @Body() dto: RedeemPointsDto) {
    return this.rewards.redeem(u, dto);
  }

  @RequirePermissions('rewards.manage')
  @Post('rewards/adjust')
  adjust(@CurrentUser() u: AuthUser, @Body() dto: AdjustPointsDto) {
    return this.rewards.adjust(u, dto);
  }

  @RequirePermissions('rewards.manage')
  @Patch('rewards/config')
  rewardConfig(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.rewards.updateRewardConfig(u.companyId, body, u.sub);
  }

  @RequirePermissions('referrals.view')
  @RequireFeature('referrals')
  @Get('referrals')
  list(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.rewards.listReferrals(u.companyId, q);
  }

  @RequirePermissions('referrals.manage')
  @RequireFeature('referrals')
  @Post('referrals/apply')
  apply(@CurrentUser() u: AuthUser, @Body() dto: ApplyReferralDto) {
    return this.rewards.applyReferral(u.companyId, dto, u.sub);
  }

  @RequirePermissions('referrals.manage')
  @RequireFeature('referrals')
  @Post('referrals/:id/advance')
  advance(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { to: string; bookingId?: string }) {
    return this.rewards.advanceReferral(u, id, b.to, b.bookingId);
  }

  @RequirePermissions('referrals.manage')
  @RequireFeature('referrals')
  @Patch('referrals/config')
  referralConfig(@CurrentUser() u: AuthUser, @Body() body: any) {
    return this.rewards.updateReferralConfig(u.companyId, body, u.sub);
  }
}

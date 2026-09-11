import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { SettingsService } from './settings.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('settings')
@ApiBearerAuth()
@Controller()
export class SettingsController {
  constructor(private settings: SettingsService) {}

  @RequirePermissions('settings.manage')
  @Get('settings')
  get(@CurrentUser() u: AuthUser) {
    return this.settings.getSettings(u.companyId);
  }

  @RequirePermissions('settings.manage')
  @Patch('settings')
  update(@CurrentUser() u: AuthUser, @Body() body: Record<string, any>) {
    return this.settings.updateSettings(u.companyId, body);
  }

  @RequirePermissions('settings.manage')
  @Post('branches')
  createBranch(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.settings.createBranch(u.companyId, dto);
  }

  @SkipThrottle()
  @Get('branches')
  listBranches(@CurrentUser() u: AuthUser) {
    return this.settings.listBranches(u.companyId);
  }

  @RequirePermissions('settings.manage')
  @Patch('branches/:id')
  updateBranch(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: any) {
    return this.settings.updateBranch(u.companyId, id, dto, u.sub);
  }

  @RequirePermissions('settings.manage')
  @Delete('branches/:id')
  deleteBranch(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.settings.deleteBranch(u.companyId, id, u.sub);
  }

  // Developer-controlled: separate permission, never granted to normal admins
  @RequirePermissions('features.manage')
  @Get('feature-flags')
  flags(@CurrentUser() u: AuthUser) {
    return this.settings.getFlags(u.companyId);
  }

  @RequirePermissions('features.manage')
  @Post('feature-flags/:key')
  setFlag(
    @CurrentUser() u: AuthUser,
    @Param('key') key: string,
    @Body() b: { enabled: boolean; reason?: string },
  ) {
    return this.settings.setFlag(u.companyId, key, b.enabled, u.sub, b.reason);
  }
}

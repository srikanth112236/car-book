import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PrivacyService } from './privacy.service';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import {
  ApproveRetentionDeletionDto,
  CreatePrivacyRequestDto,
  RunRetentionDto,
  UpdatePrivacyRequestDto,
} from './dto/privacy.dto';

@ApiTags('privacy')
@ApiBearerAuth()
@Controller('privacy')
export class PrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @RequirePermissions('settings.manage')
  @Get('requests')
  list(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.privacy.list(u, q);
  }

  @RequirePermissions('settings.manage')
  @Get('requests/summary')
  summary(@CurrentUser() u: AuthUser) {
    return this.privacy.summary(u);
  }

  @RequirePermissions('settings.manage')
  @Post('requests')
  create(@CurrentUser() u: AuthUser, @Body() dto: CreatePrivacyRequestDto) {
    return this.privacy.create(u, dto);
  }

  @RequirePermissions('settings.manage')
  @Patch('requests/:id')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdatePrivacyRequestDto) {
    return this.privacy.update(u, id, dto);
  }

  @RequirePermissions('settings.manage')
  @Post('requests/:id/execute')
  execute(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.privacy.execute(u, id);
  }

  @RequirePermissions('settings.manage')
  @Get('retention/policy')
  retentionPolicy(@CurrentUser() u: AuthUser) {
    return this.privacy.retentionPolicy(u);
  }

  @RequirePermissions('settings.manage')
  @Post('retention/approve')
  approveRetention(@CurrentUser() u: AuthUser, @Body() dto: ApproveRetentionDeletionDto) {
    return this.privacy.approveRetentionDeletion(u, dto);
  }

  @RequirePermissions('settings.manage')
  @Post('retention/revoke')
  revokeRetention(@CurrentUser() u: AuthUser) {
    return this.privacy.revokeRetentionDeletion(u);
  }

  @RequirePermissions('settings.manage')
  @Get('retention/preview')
  retentionPreview(@CurrentUser() u: AuthUser) {
    return this.privacy.retentionPreview(u);
  }

  @RequirePermissions('settings.manage')
  @Post('retention/run')
  runRetention(@CurrentUser() u: AuthUser, @Body() dto: RunRetentionDto) {
    return this.privacy.runRetention(u, dto);
  }

  @RequirePermissions('settings.manage')
  @Get('retention/runs')
  retentionRuns(@CurrentUser() u: AuthUser) {
    return this.privacy.listRetentionRuns(u);
  }
}

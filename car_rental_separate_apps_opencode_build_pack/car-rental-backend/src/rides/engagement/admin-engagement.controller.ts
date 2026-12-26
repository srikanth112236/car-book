import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { EngagementTemplateConfigUpdateDto } from '../contracts/ride-engagement.dto';
import { RideEngagementService } from './ride-engagement.service';

/**
 * Admin engagement push template controls + channel/metrics overview (Phase 2).
 * GET   /api/v1/admin/engagement/templates
 * PATCH /api/v1/admin/engagement/templates/:templateId
 * GET   /api/v1/admin/engagement/metrics
 */
@ApiTags('engagement-admin')
@ApiBearerAuth()
@RequirePermissions('notifications.manage')
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('admin/engagement')
export class AdminEngagementController {
  constructor(private readonly engagement: RideEngagementService) {}

  @Get('templates')
  templates(@CurrentUser() user: AuthUser) {
    return this.engagement.listTemplateConfigs(String(user?.companyId ?? ''));
  }

  @Patch('templates/:templateId')
  @HttpCode(200)
  updateTemplate(
    @CurrentUser() user: AuthUser,
    @Param('templateId') templateId: string,
    @Body() dto: EngagementTemplateConfigUpdateDto,
  ) {
    return this.engagement.updateTemplateConfig(
      String(user?.companyId ?? ''),
      templateId,
      dto ?? {},
      { actorId: user?.sub || user?.email },
    );
  }

  @Get('metrics')
  metrics(@CurrentUser() user: AuthUser, @Query('companyId') companyId?: string) {
    const tenant = user?.isPlatformSuperAdmin ? undefined : String(user?.companyId ?? '');
    const scopeCompanyId = tenant || (companyId ? String(companyId).trim() : undefined);
    return this.engagement.getEngagementMetrics({ companyId: scopeCompanyId });
  }
}

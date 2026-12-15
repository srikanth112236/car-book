import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { NotificationTemplateService } from './notification-template.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';

@ApiTags('notifications')
@ApiBearerAuth()
@RequirePermissions('settings.manage')
@Controller('settings/notification-templates')
export class NotificationTemplatesController {
  constructor(private readonly templates: NotificationTemplateService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: Record<string, any>) {
    return this.templates.listForTenant(u, q || {});
  }

  @Put(':key')
  save(
    @CurrentUser() u: AuthUser,
    @Param('key') key: string,
    @Body() body: Record<string, any>,
  ) {
    return this.templates.saveTenantOverride(u, key, body || {});
  }

  @Post(':key/publish')
  publish(
    @CurrentUser() u: AuthUser,
    @Param('key') key: string,
    @Body() body: Record<string, any>,
  ) {
    return this.templates.publishTenantDraft(u, key, body || {});
  }

  @Post(':key/preview')
  preview(
    @CurrentUser() u: AuthUser,
    @Param('key') key: string,
    @Body() body: Record<string, any>,
  ) {
    return this.templates.previewTenantTemplate(u, key, body || {});
  }

  @Post(':key/test-send')
  testSend(
    @CurrentUser() u: AuthUser,
    @Param('key') key: string,
    @Body() body: Record<string, any>,
  ) {
    return this.templates.testSendTenantTemplate(u, key, body || {});
  }

  @Get(':key/versions')
  versions(
    @CurrentUser() u: AuthUser,
    @Param('key') key: string,
    @Query() q: Record<string, any>,
  ) {
    return this.templates.listTenantVersions(u, key, q || {});
  }

  @Delete(':key')
  reset(
    @CurrentUser() u: AuthUser,
    @Param('key') key: string,
    @Query() q: Record<string, any>,
  ) {
    return this.templates.resetTenantOverride(u, key, q || {});
  }
}

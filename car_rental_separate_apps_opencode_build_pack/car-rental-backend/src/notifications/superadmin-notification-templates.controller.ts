import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { NotificationTemplateService } from './notification-template.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { SuperAdminGuard } from '../common/guards/superadmin.guard';

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(SuperAdminGuard)
@Controller('superadmin/notification-templates')
export class SuperadminNotificationTemplatesController {
  constructor(private readonly templates: NotificationTemplateService) {}

  @Get('catalog')
  catalog() {
    return this.templates.listCatalog();
  }

  @Get()
  list(@Query() q: Record<string, any>) {
    return this.templates.listPlatform(q || {});
  }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() body: Record<string, any>) {
    return this.templates.createPlatformTemplate(u, body || {});
  }

  @Get(':id/versions')
  versions(@Param('id') id: string) {
    return this.templates.listPlatformVersions(id);
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.templates.getPlatformTemplate(id);
  }

  @Patch(':id')
  update(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.templates.updateTemplate(u, id, body || {}, 'platform');
  }

  @Post(':id/publish')
  publish(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.templates.publishTemplate(u, id, 'platform');
  }

  @Post(':id/preview')
  preview(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.templates.previewPlatformTemplate(u, id, body || {});
  }

  @Post(':id/test-send')
  testSend(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: Record<string, any>,
  ) {
    return this.templates.testSendPlatformTemplate(u, id, body || {});
  }

  @Post(':id/restore-default')
  restoreDefault(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.templates.restorePlatformDefault(u, id);
  }
}

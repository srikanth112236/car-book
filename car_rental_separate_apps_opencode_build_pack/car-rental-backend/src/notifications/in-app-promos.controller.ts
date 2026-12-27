import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SuperAdminGuard } from '../common/guards/superadmin.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { InAppPromosService } from './in-app-promos.service';
import type {
  InAppPromoEventType,
  InAppPromoTemplate,
  InAppPromoTrigger,
} from './schemas/in-app-promo.schema';

@ApiTags('in-app-promos')
@ApiBearerAuth()
@UseGuards(SuperAdminGuard)
@Controller('superadmin/in-app-promos')
export class SuperadminInAppPromosController {
  constructor(private readonly promos: InAppPromosService) {}

  @Post('seed')
  seed() {
    return this.promos.seedDefaults();
  }

  @Get('broadcast-logs')
  broadcastLogs(@Query('limit') limit?: string) {
    return this.promos.getBroadcastLogs(limit ? Number(limit) : 30);
  }

  @Get()
  list() {
    return this.promos.listTemplates();
  }

  @Post()
  create(@Body() body: Partial<InAppPromoTemplate>) {
    return this.promos.createTemplate(body || {});
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: Partial<InAppPromoTemplate>) {
    return this.promos.updateTemplate(id, body || {});
  }

  @Post(':id/duplicate')
  duplicate(@Param('id') id: string) {
    return this.promos.duplicateTemplate(id);
  }

  @Post(':id/toggle')
  toggle(@Param('id') id: string, @Body() body: { active?: boolean }) {
    return this.promos.toggleActive(id, body?.active);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.promos.deleteTemplate(id);
  }

  @Post(':id/broadcast')
  broadcast(
    @Param('id') id: string,
    @Body()
    body: {
      companyId?: string;
      dryRun?: boolean;
      durationMinutes?: number;
      delayMinutes?: number;
    },
  ) {
    return this.promos.broadcastLive(id, body || {});
  }
}

@ApiTags('in-app-promos')
@ApiBearerAuth()
@Controller('portal/in-app-promos')
export class PortalInAppPromosController {
  constructor(private readonly promos: InAppPromosService) {}

  @Get('active')
  active(
    @CurrentUser() user: AuthUser,
    @Query('trigger') trigger?: InAppPromoTrigger,
    @Query('segment') segment?: string,
    @Query('limit') limit?: string,
  ) {
    const userId = String(user?.customerId || user?.sub || '');
    if (!userId) throw new BadRequestException('User identity required');
    return this.promos.getActiveForUser({
      userId,
      trigger,
      segment,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Post(':id/event')
  recordEvent(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { eventType: InAppPromoEventType; meta?: Record<string, any> },
  ) {
    const userId = String(user?.customerId || user?.sub || '');
    if (!userId) throw new BadRequestException('User identity required');
    return this.promos.recordEvent({
      templateId: id,
      userId,
      companyId: user?.companyId,
      eventType: body.eventType,
      meta: body.meta,
    });
  }

  @Get('claims')
  claims(@CurrentUser() user: AuthUser) {
    const userId = String(user?.customerId || user?.sub || '');
    if (!userId) throw new BadRequestException('User identity required');
    return this.promos.listUserClaims(userId);
  }

  @Post(':id/claim')
  claim(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    const userId = String(user?.customerId || user?.sub || '');
    if (!userId) throw new BadRequestException('User identity required');
    return this.promos.claimReward({
      templateId: id,
      userId,
      companyId: user?.companyId,
    });
  }
}

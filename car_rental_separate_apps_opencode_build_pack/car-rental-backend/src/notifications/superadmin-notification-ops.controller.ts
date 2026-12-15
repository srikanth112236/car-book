import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SuperAdminGuard } from '../common/guards/superadmin.guard';
import { NotificationsService } from './notifications.service';

/**
 * Platform-wide read-only notification operations analytics plus safe
 * platform retry/prune controls. Tenant-scoped/scoped-list access lives in
 * NotificationsController (/notifications/ops/*).
 */
@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(SuperAdminGuard)
@Controller('superadmin/notifications')
export class SuperadminNotificationOpsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('analytics')
  analytics(@Query() q: Record<string, any>) {
    return this.notifications.platformOpsAnalytics(q || {});
  }

  @Get('deliveries')
  deliveries(@Query() q: Record<string, any>) {
    return this.notifications.superadminDeliveries(q || {});
  }

  @Post('prune')
  prune(@Body() body: { days?: number }) {
    return this.notifications
      .pruneOldNotifications(body?.days)
      .then((result) => ({ success: true, ...result }));
  }

  @Post(':id/retry')
  async retry(@Param('id') id: string) {
    const row: any = await this.notifications.findDeliveryForPlatform(id);
    if (!row) throw new BadRequestException('Notification not found');
    const retried = await this.notifications.retry(
      String(row._id),
      String(row.companyId),
    );
    if (!retried) throw new BadRequestException('Notification not found');
    return retried;
  }
}

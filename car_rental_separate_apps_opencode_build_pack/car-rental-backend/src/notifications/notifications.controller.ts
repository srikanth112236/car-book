import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { NotificationsService } from './notifications.service';
import { TasksService } from './tasks.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';

@ApiTags('notifications')
@ApiBearerAuth()
@RequirePermissions('notifications.view')
@Controller()
export class NotificationsController {
  constructor(
    private notifications: NotificationsService,
    private tasks: TasksService,
  ) {}

  @Get('notifications')
  list(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.notifications.list(u, q);
  }

  @Post('notifications/:id/read')
  readPost(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.notifications.markRead(u, id);
  }

  @Patch('notifications/:id/read')
  readPatch(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.notifications.markRead(u, id);
  }

  @Post('notifications/read-all')
  readAllPost(@CurrentUser() u: AuthUser) {
    return this.notifications.markAllRead(u);
  }

  @Patch('notifications/read-all')
  readAllPatch(@CurrentUser() u: AuthUser) {
    return this.notifications.markAllRead(u);
  }

  @Delete('notifications/clear-read')
  clearRead(@CurrentUser() u: AuthUser) {
    return this.notifications.clearRead(u);
  }

  @RequirePermissions('notifications.manage')
  @Post('notifications/:id/retry')
  retry(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.notifications.retry(id, u.companyId);
  }

  @RequirePermissions('notifications.manage')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('notifications/send')
  send(@CurrentUser() u: AuthUser, @Body() b: any) {
    if (!b?.title || !b?.body) {
      throw new BadRequestException('title and body are required');
    }
    return this.notifications.notify(u.companyId, {
      event: b.event ?? 'manual',
      channel: b.channel ?? 'in-app',
      userId: b.userId,
      customerId: b.customerId,
      to: b.to,
      title: String(b.title).slice(0, 200),
      body: String(b.body).slice(0, 1000),
      data: b.data,
    });
  }

  @RequirePermissions('notifications.manage')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('tasks/run/:name')
  runTask(@CurrentUser() u: AuthUser, @Param('name') name: string) {
    return this.tasks.run(u.companyId, name);
  }
}

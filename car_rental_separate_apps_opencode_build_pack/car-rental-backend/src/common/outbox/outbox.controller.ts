import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser, AuthUser } from '../decorators/current-user.decorator';
import { RequirePermissions } from '../decorators/auth.decorators';
import { OutboxService } from './outbox.service';

@Controller('outbox')
export class OutboxController {
  constructor(private readonly outbox: OutboxService) {}

  @RequirePermissions('settings.manage')
  @Get()
  list(@CurrentUser() u: AuthUser, @Query('limit') limit?: string, @Query('status') status?: string) {
    return this.outbox.list(u.companyId, Number(limit) || 100, status);
  }

  @RequirePermissions('settings.manage')
  @Get('stats')
  stats(@CurrentUser() u: AuthUser) {
    return this.outbox.stats(u.companyId);
  }

  @RequirePermissions('settings.manage')
  @Post('process')
  process() {
    return this.outbox.processBatch(50);
  }

  @RequirePermissions('settings.manage')
  @Post('replay-dead')
  replayDead(@CurrentUser() u: AuthUser, @Query('limit') limit?: string) {
    return this.outbox.replayAllDead(u.companyId, Number(limit) || 50);
  }

  @RequirePermissions('settings.manage')
  @Get('webhook/:id/deliveries')
  deliveries(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.outbox.deliveriesForWebhook(u.companyId, id);
  }

  @RequirePermissions('settings.manage')
  @Post(':id/replay')
  replay(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.outbox.replay(id, u.companyId);
  }
}

import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ApprovalsService } from './approvals.service';
import { CurrentUser, AuthUser } from '../decorators/current-user.decorator';
import { RequirePermissions } from '../decorators/auth.decorators';

@ApiTags('approvals')
@ApiBearerAuth()
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @RequirePermissions('settings.manage')
  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.approvals.list(u, q);
  }

  // The inbox is available to every team member who can decide at least one
  // approval type. The service returns only the kinds that user can act on.
  @Get('inbox')
  inbox(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.approvals.inbox(u, q);
  }

  @Get('inbox/count')
  async inboxCount(@CurrentUser() u: AuthUser) {
    return this.approvals.pendingCount(u);
  }

  @Post('inbox/bulk')
  bulk(
    @CurrentUser() u: AuthUser,
    @Body() body: { items?: Array<{ kind: string; id: string }>; approve?: boolean; note?: string },
  ) {
    return this.approvals.decideBulk(
      u,
      Array.isArray(body?.items) ? body.items : [],
      Boolean(body?.approve),
      body?.note,
    );
  }

  @Post('inbox/:kind/:id/approve')
  approveInbox(
    @CurrentUser() u: AuthUser,
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Body() b: { note?: string },
  ) {
    return this.approvals.decideInbox(u, kind, id, true, b?.note);
  }

  @Post('inbox/:kind/:id/reject')
  rejectInbox(
    @CurrentUser() u: AuthUser,
    @Param('kind') kind: string,
    @Param('id') id: string,
    @Body() b: { note?: string },
  ) {
    return this.approvals.decideInbox(u, kind, id, false, b?.note);
  }

  @RequirePermissions('settings.manage')
  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: any) {
    return this.approvals.create(u, dto);
  }

  @RequirePermissions('settings.manage')
  @Post('reminders/run')
  runReminders(@CurrentUser() u: AuthUser) {
    return this.approvals.sendOverdueReminders();
  }

  @RequirePermissions('settings.manage')
  @Post('digest/run')
  runDigest(@CurrentUser() u: AuthUser) {
    return this.approvals.sendApprovalDigest();
  }

  @RequirePermissions('settings.manage')
  @Post(':id/approve')
  approve(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { note?: string }) {
    return this.approvals.decide(u, id, true, b?.note);
  }

  @RequirePermissions('settings.manage')
  @Post(':id/reject')
  reject(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() b: { note?: string }) {
    return this.approvals.decide(u, id, false, b?.note);
  }
}

import { Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { PilotReconciliationService } from './pilot-reconciliation.service';

@ApiTags('pilot')
@ApiBearerAuth()
@RequirePermissions('reports.view')
@Controller('pilot')
export class PilotController {
  constructor(private readonly pilot: PilotReconciliationService) {}

  @Get('status')
  status(@CurrentUser() user: AuthUser) {
    return this.pilot.snapshot(user.companyId);
  }

  @Post('reconcile')
  reconcile(@CurrentUser() user: AuthUser) {
    return this.pilot.reconcile(user.companyId, user.sub);
  }

  @Get('reconciliation/latest')
  latest(@CurrentUser() user: AuthUser) {
    return this.pilot.latest(user.companyId);
  }

  @Get('reconciliation/history')
  history(@CurrentUser() user: AuthUser, @Query('limit') limit?: string) {
    return this.pilot.history(user.companyId, Number(limit) || 30);
  }
}

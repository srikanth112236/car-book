import { BadRequestException, Controller, Get, Post, Query } from '@nestjs/common';
import { CurrentUser, AuthUser } from '../decorators/current-user.decorator';
import { RequirePermissions } from '../decorators/auth.decorators';
import { AssetAllocationService } from './asset-allocation.service';
import { RequireFeature } from '../decorators/feature.decorator';

@RequireFeature('crmBookings')
@Controller('allocations')
export class AssetAllocationController {
  constructor(private readonly allocations: AssetAllocationService) {}

  @RequirePermissions('vehicles.view')
  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.allocations.list(u.companyId, q);
  }

  @RequirePermissions('vehicles.view')
  @Get('conflicts')
  conflicts(
    @CurrentUser() u: AuthUser,
    @Query('assetId') assetId: string,
    @Query('startAt') startAt: string,
    @Query('endAt') endAt: string,
  ) {
    const start = startAt ? new Date(startAt) : new Date(NaN);
    const end = endAt ? new Date(endAt) : new Date(NaN);
    if (!assetId || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
      throw new BadRequestException('assetId, valid startAt and endAt (endAt after startAt) are required');
    }
    return this.allocations.conflicts(u.companyId, assetId, start, end);
  }

  @RequirePermissions('vehicles.manage')
  @Post('backfill')
  backfill(@CurrentUser() u: AuthUser) {
    return this.allocations.backfill(u.companyId);
  }

  @RequirePermissions('vehicles.manage')
  @Post('reconcile')
  reconcile(@CurrentUser() u: AuthUser) {
    return this.allocations.reconcile(u.companyId);
  }
}

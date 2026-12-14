import { Controller, Get, Post, Query } from '@nestjs/common';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { CatalogueProjectionService } from './catalogue-projection.service';

@Controller('catalogue')
export class CatalogueController {
  constructor(private readonly catalogue: CatalogueProjectionService) {}

  @RequirePermissions('bookings.view')
  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: any) {
    return this.catalogue.list({ ...q, companyId: q.companyId || u.companyId });
  }

  @RequirePermissions('settings.manage')
  @Post('rebuild')
  rebuild(@CurrentUser() u: AuthUser) {
    return this.catalogue.rebuild(u.companyId);
  }
}

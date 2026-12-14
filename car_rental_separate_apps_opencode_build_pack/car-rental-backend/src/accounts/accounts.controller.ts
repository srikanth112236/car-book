import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AccountsService } from './accounts.service';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';

@ApiTags('accounts')
@ApiBearerAuth()
@Controller('accounts')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Get('mine')
  mine(@CurrentUser() u: AuthUser) {
    return this.accounts.listForUser(u);
  }

  @RequirePermissions('settings.manage')
  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() body: any) {
    return this.accounts.update(u, id, body);
  }

  @RequirePermissions('settings.manage')
  @Post(':id/backfill')
  backfill(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.accounts.backfill(u, id);
  }

  @Get(':id/members')
  members(@CurrentUser() u: AuthUser, @Param('id') id: string): Promise<any[]> {
    return this.accounts.members(u, id);
  }

  @Get(':id/consolidation')
  consolidate(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.accounts.consolidate(u, id);
  }
}

import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { CreateUserDto, UpdateSelfDto, UpdateUserDto } from './dto/user.dto';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { toPaged } from '../common/utils/scope.util';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private users: UsersService) {}

  @RequirePermissions('users.manage')
  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateUserDto) {
    return this.users.create(u, dto);
  }

  @RequirePermissions('users.view')
  @Get()
  async list(
    @CurrentUser() u: AuthUser,
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('role') role?: string,
  ) {
    const p = parseInt(page, 10) || 1;
    const l = Math.min(parseInt(limit, 10) || 20, 100);
    const [items, total] = await this.users.list(u, p, l, role);
    return toPaged(items, total, p, l);
  }

  @Get('sales-executives')
  async listSalesExecutives(@CurrentUser() u: AuthUser) {
    const hasAccess =
      u.isPlatformSuperAdmin ||
      u.permissions?.includes('*') ||
      u.permissions?.includes('leads.assign') ||
      u.permissions?.includes('leads.view') ||
      u.permissions?.includes('users.view');
    if (!hasAccess) {
      throw new ForbiddenException('Missing permission to view sales executives');
    }
    const list = await this.users.listSalesExecutives(u);
    return { success: true, data: list };
  }

  @RequirePermissions('users.view')
  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.users.get(u, id);
  }

  @Patch('me')
  updateSelf(@CurrentUser() u: AuthUser, @Body() dto: UpdateSelfDto) {
    return this.users.updateSelf(u, dto);
  }

  @Patch('me/active-branch')
  setActiveBranch(@CurrentUser() u: AuthUser, @Body() body: { branchId: string }) {
    return this.users.setActiveBranch(u, body.branchId);
  }

  @RequirePermissions('users.manage')
  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateUserDto) {
    return this.users.update(u, id, dto);
  }

  @RequirePermissions('users.manage')
  @Patch(':id/branch-roles')
  setBranchRoles(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { branchRoleIds: Record<string, string[]> },
  ) {
    return this.users.setBranchRoles(u, id, body?.branchRoleIds || {});
  }

  @RequirePermissions('users.manage')
  @Post(':id/invite/resend')
  resendInvite(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.users.resendInvite(u, id);
  }

  @RequirePermissions('users.manage')
  @Delete(':id/invite')
  revokeInvite(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.users.revokeInvite(u, id);
  }

  @RequirePermissions('users.manage')
  @Patch(':id/status')
  setStatus(
    @CurrentUser() u: AuthUser,
    @Param('id') id: string,
    @Body() body: { status: string; transferToUserId?: string },
  ) {
    return this.users.setStatus(u, id, body.status, body.transferToUserId);
  }

  @RequirePermissions('users.manage')
  @Post(':id/unlock')
  unlock(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.users.unlockUser(u, id);
  }
}

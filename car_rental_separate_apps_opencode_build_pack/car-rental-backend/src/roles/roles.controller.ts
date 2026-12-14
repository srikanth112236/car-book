import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RolesService } from './roles.service';
import { ALL_PERMISSIONS, CreateRoleDto, UpdateRoleDto } from './dto/role.dto';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';

@ApiTags('roles')
@ApiBearerAuth()
@Controller('roles')
export class RolesController {
  constructor(private roles: RolesService) {}

  @RequirePermissions('roles.manage')
  @Post()
  create(@CurrentUser() u: AuthUser, @Body() dto: CreateRoleDto) {
    return this.roles.create(u.companyId, dto, u.sub, u);
  }

  @RequirePermissions('roles.view')
  @Get()
  list(@CurrentUser() u: AuthUser) {
    return this.roles.list(u.companyId);
  }

  @RequirePermissions('roles.view')
  @Get('permissions/all')
  all() {
    return { success: true, data: ALL_PERMISSIONS };
  }

  @RequirePermissions('roles.manage')
  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: UpdateRoleDto) {
    return this.roles.update(u.companyId, id, dto, u.sub, u);
  }

  @RequirePermissions('roles.manage')
  @Delete(':id')
  remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    return this.roles.remove(u.companyId, id, u.sub);
  }
}

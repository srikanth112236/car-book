import { Body, Controller, Delete, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ExpensesService } from './expenses.service';
import { CreateExpenseDto, UpdateExpenseDto } from './dto/expense.dto';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/auth.decorators';
import { RequireFeature } from '../common/decorators/feature.decorator';

@ApiTags('expenses')
@ApiBearerAuth()
@RequireFeature('gstInvoices')
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  @RequirePermissions('payments.view')
  @Get()
  list(@CurrentUser() user: AuthUser, @Query() q: any) {
    return this.expenses.list(user, q);
  }

  @RequirePermissions('payments.view')
  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateExpenseDto) {
    return this.expenses.create(user, dto);
  }

  @RequirePermissions('payments.manage')
  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateExpenseDto) {
    return this.expenses.update(user, id, dto);
  }

  @RequirePermissions('payments.manage')
  @Patch(':id/approve')
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body?: { overrideReason?: string },
  ) {
    return this.expenses.approve(user, id, body?.overrideReason);
  }

  @RequirePermissions('payments.manage')
  @Patch(':id/decline')
  decline(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: { reason?: string },
  ) {
    return this.expenses.decline(user, id, body?.reason);
  }

  @RequirePermissions('payments.manage')
  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.expenses.remove(user, id);
  }
}

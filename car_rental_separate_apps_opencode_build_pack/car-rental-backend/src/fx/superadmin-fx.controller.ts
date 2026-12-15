import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { SuperAdminGuard } from '../common/guards/superadmin.guard';
import { CurrentUser, AuthUser } from '../common/decorators/current-user.decorator';
import { FxService } from './fx.service';
import { UpsertFxRateDto } from './dto/fx.dto';

@ApiTags('superadmin')
@ApiBearerAuth()
@UseGuards(SuperAdminGuard)
@Controller('superadmin/fx')
export class SuperadminFxController {
  constructor(private readonly fx: FxService) {}

  @Get('rates')
  rates(@Query('date') date?: string) {
    return this.fx.rateTable('INR', date);
  }

  @Get('history')
  history(@Query('limit') limit?: string) {
    return this.fx.history(Number(limit) || 100);
  }

  @Post('rates')
  upsert(@CurrentUser() user: AuthUser, @Body() dto: UpsertFxRateDto) {
    return this.fx.upsertRate(dto, user.sub);
  }
}

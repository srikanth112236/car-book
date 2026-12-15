import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../common/decorators/auth.decorators';
import { FxService } from './fx.service';
import { FX_PIVOT_CURRENCY } from './fx.constants';

@ApiTags('fx')
@Controller('fx')
export class FxController {
  constructor(private readonly fx: FxService) {}

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('currencies')
  currencies() {
    return this.fx.currencies();
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('rates')
  rates(@Query('base') base?: string, @Query('date') date?: string) {
    return this.fx.rateTable(base || FX_PIVOT_CURRENCY, date);
  }

  @Public()
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get('convert')
  async convert(
    @Query('amount') amount?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('date') date?: string,
  ) {
    const numeric = Number(amount);
    if (!Number.isFinite(numeric)) throw new BadRequestException('amount must be a number');
    if (!from || !to) throw new BadRequestException('from and to currencies are required');
    return this.fx.convert(numeric, from, to, date);
  }
}

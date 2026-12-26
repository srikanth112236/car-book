import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { PushDevicePrincipalGuard } from '../../push/push-devices.controller';
import type { PushDevicePrincipal } from '../../push/push-devices.service';
import type { RecurringRideStatus } from './schemas/recurring-ride.schema';
import { RecurringRidesService } from './recurring-rides.service';

@ApiTags('rides-recurring')
@ApiBearerAuth()
@Public()
@UseGuards(PushDevicePrincipalGuard)
@Throttle({ default: { limit: 60, ttl: 60000 } })
@Controller('rides/recurring')
export class RecurringRidesController {
  constructor(private readonly recurring: RecurringRidesService) {}

  @Get()
  list(@Req() req: { pushPrincipal: PushDevicePrincipal }) {
    return this.recurring.listCustomerPlans(req.pushPrincipal);
  }

  @Get('captain/upcoming')
  captainUpcoming(@Req() req: { pushPrincipal: PushDevicePrincipal }) {
    return this.recurring.listCaptainUpcoming(req.pushPrincipal);
  }

  @Post()
  @HttpCode(201)
  create(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Body() body: any,
  ) {
    return this.recurring.createPlan(req.pushPrincipal, body ?? {});
  }

  @Patch(':planId')
  @HttpCode(200)
  update(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Param('planId') planId: string,
    @Body()
    body: {
      status?: RecurringRideStatus;
      timeLocal?: string;
      daysOfWeek?: number[];
      preferredRiderId?: string;
      skipDateLocal?: string;
    },
  ) {
    return this.recurring.updatePlan(req.pushPrincipal, planId, body ?? {});
  }

  @Delete(':planId')
  @HttpCode(200)
  cancel(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Param('planId') planId: string,
  ) {
    return this.recurring.cancelPlan(req.pushPrincipal, planId);
  }
}

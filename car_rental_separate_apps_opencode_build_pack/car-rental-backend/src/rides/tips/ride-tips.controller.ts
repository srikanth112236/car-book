import { IsNumber, IsOptional, IsString } from 'class-validator';
import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { PushDevicePrincipalGuard } from '../../push/push-devices.controller';
import type { PushDevicePrincipal } from '../../push/push-devices.service';
import type { RideTipPaymentMode } from './schemas/ride-tip.schema';
import { RideTipsService } from './ride-tips.service';

class SubmitRideTipDto {
  @IsOptional()
  @IsString()
  riderId?: string;

  @IsOptional()
  @IsNumber()
  amountPaise?: number;

  @IsOptional()
  @IsString()
  paymentMode?: RideTipPaymentMode;

  @IsOptional()
  @IsString()
  idempotencyKey?: string;

  @IsOptional()
  @IsString()
  note?: string;
}

@ApiTags('rides-tips')
@ApiBearerAuth()
@Public()
@UseGuards(PushDevicePrincipalGuard)
@Throttle({ default: { limit: 60, ttl: 60000 } })
@Controller('rides')
export class RideTipsController {
  constructor(private readonly tips: RideTipsService) {}

  @Get('tips/captain/summary')
  captainSummary(@Req() req: { pushPrincipal: PushDevicePrincipal }) {
    return this.tips.getCaptainTipSummary(req.pushPrincipal);
  }

  @Get(':rideId/tip')
  getTip(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Param('rideId') rideId: string,
  ) {
    return this.tips.getTipForRide(req.pushPrincipal, rideId);
  }

  @Post(':rideId/tip')
  @HttpCode(200)
  submitTip(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Param('rideId') rideId: string,
    @Body() body: SubmitRideTipDto,
  ) {
    return this.tips.submitTip(req.pushPrincipal, rideId, body ?? {});
  }
}

import { Type } from 'class-transformer';
import {
  IsArray,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { PushDevicePrincipalGuard } from '../../push/push-devices.controller';
import type { PushDevicePrincipal } from '../../push/push-devices.service';
import type { RecurringRideStatus } from './schemas/recurring-ride.schema';
import { RecurringRidesService } from './recurring-rides.service';

class RecurringPointDto {
  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsNumber()
  lat?: number;

  @IsOptional()
  @IsNumber()
  lng?: number;
}

class CreateRecurringRideDto {
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => RecurringPointDto)
  pickup?: RecurringPointDto;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => RecurringPointDto)
  drop?: RecurringPointDto;

  @IsOptional()
  @IsString()
  vehicleClass?: string;

  @IsOptional()
  @IsArray()
  @IsNumber({}, { each: true })
  daysOfWeek?: number[];

  @IsOptional()
  @IsString()
  timeLocal?: string;

  @IsOptional()
  @IsString()
  timezone?: string;

  @IsOptional()
  @IsString()
  preferredRiderId?: string;

  @IsOptional()
  @IsString()
  paymentMode?: string;
}

class UpdateRecurringRideDto {
  @IsOptional()
  @IsString()
  status?: RecurringRideStatus;

  @IsOptional()
  @IsString()
  timeLocal?: string;

  @IsOptional()
  @IsArray()
  @IsNumber({}, { each: true })
  daysOfWeek?: number[];

  @IsOptional()
  @IsString()
  preferredRiderId?: string;

  @IsOptional()
  @IsString()
  skipDateLocal?: string;
}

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
    @Body() body: CreateRecurringRideDto,
  ) {
    return this.recurring.createPlan(req.pushPrincipal, body ?? {});
  }

  @Patch(':planId')
  @HttpCode(200)
  update(
    @Req() req: { pushPrincipal: PushDevicePrincipal },
    @Param('planId') planId: string,
    @Body() body: UpdateRecurringRideDto,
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

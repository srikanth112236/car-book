import { IsNumber, IsOptional } from 'class-validator';
import {
  Body,
  Controller,
  HttpCode,
  Patch,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { RiderAvailabilityActionDto } from '../contracts/rider.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  CurrentDeliveryRider,
  type DeliveryRiderPrincipal,
  RiderBearerGuard,
} from './rider-bearer.guard';
import { RiderAvailabilityService } from './rider-availability.service';

/**
 * Rider availability/shift state machine (Chunk 5.4).
 *
 * - POST /api/v1/rider/availability/online  -> 200 RiderAvailabilityStateDto
 * - POST /api/v1/rider/availability/offline -> 200 RiderAvailabilityStateDto
 * - POST /api/v1/rider/availability/pause   -> 200 RiderAvailabilityStateDto
 *
 * Rider-namespace Bearer JWT only; all three POSTs require Idempotency-Key.
 */
class UpdateRadarPreferencesDto {
  @IsOptional()
  @IsNumber()
  preferredPickupRadiusKm?: number;

  @IsOptional()
  @IsNumber()
  minTripKm?: number | null;

  @IsOptional()
  @IsNumber()
  maxTripKm?: number | null;
}

@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider')
export class RiderAvailabilityController {
  constructor(private readonly availability: RiderAvailabilityService) {}

  @Post('availability/online')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async goOnline(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: RiderAvailabilityActionDto,
  ) {
    return this.availability.goOnline(rider, dto);
  }

  @Post('availability/offline')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async goOffline(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: RiderAvailabilityActionDto,
  ) {
    return this.availability.goOffline(rider, dto);
  }

  @Post('availability/pause')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async pause(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: RiderAvailabilityActionDto,
  ) {
    return this.availability.pause(rider, dto);
  }

  @Patch('availability/radar')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  async updateRadar(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() body: UpdateRadarPreferencesDto,
  ) {
    return this.availability.updateRadarPreferences(rider, body);
  }
}

import {
  Body,
  Controller,
  HttpCode,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { RiderSosDto, RiderSelfieVerifyDto } from '../contracts/rider.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  CurrentDeliveryRider,
  type DeliveryRiderPrincipal,
  RiderBearerGuard,
} from '../riders/rider-bearer.guard';
import { RiderSafetyService } from './rider-safety.service';

/**
 * Rider selfie/liveness + SOS safety APIs (Chunk 5.3).
 *
 * - POST /api/v1/rider/shift/selfie-verify  -> 200 RiderSelfieResultDto
 * - POST /api/v1/rider/sos                   -> 201 DeliveryActionAckDto
 *
 * Rider-namespace Bearer JWT only; both POSTs require Idempotency-Key.
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider')
export class RiderSafetyController {
  constructor(private readonly safety: RiderSafetyService) {}

  @Post('shift/selfie-verify')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async verifySelfie(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: RiderSelfieVerifyDto,
  ) {
    return this.safety.verifySelfie(rider, dto);
  }

  @Post('sos')
  @HttpCode(201)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async raiseSos(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: RiderSosDto,
  ) {
    return this.safety.raiseSos(rider, dto);
  }
}

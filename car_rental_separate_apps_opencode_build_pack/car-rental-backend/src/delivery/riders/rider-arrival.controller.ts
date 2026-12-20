import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { RiderArriveDto } from '../contracts/rider.dto';
import { RiderArrivalService, type DeliveryArrivalStage } from './rider-arrival.service';
import {
  CurrentDeliveryRider,
  type DeliveryRiderPrincipal,
  RiderBearerGuard,
} from './rider-bearer.guard';

/**
 * Geofence-verified rider arrival APIs (Chunk 4.4):
 *  POST /api/v1/rider/jobs/:id/arrived-pickup
 *  POST /api/v1/rider/jobs/:id/arrived-drop
 * Rider Bearer auth + required Idempotency-Key (interceptor).
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider/jobs')
export class RiderArrivalController {
  constructor(private readonly arrivals: RiderArrivalService) {}

  @Post(':id/arrived-pickup')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async arrivePickup(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderArriveDto,
  ) {
    return this.arrive('pickup', rider, id, dto);
  }

  @Post(':id/arrived-drop')
  @HttpCode(200)
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async arriveDrop(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: RiderArriveDto,
  ) {
    return this.arrive('drop', rider, id, dto);
  }

  private arrive(
    stage: DeliveryArrivalStage,
    rider: DeliveryRiderPrincipal,
    id: string,
    dto: RiderArriveDto,
  ) {
    return this.arrivals.arrive(id, stage, dto as any, rider);
  }
}

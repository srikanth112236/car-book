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
import { RiderLocationPingDto } from '../contracts/rider.dto';
import {
  CurrentDeliveryRider,
  type DeliveryRiderPrincipal,
  RiderBearerGuard,
} from './rider-bearer.guard';
import { RiderLocationService } from './rider-location.service';

/**
 * Rider location ingestion API (Chunk 4.3).
 *
 * POST /api/v1/rider/location -> 202 RiderLocationAckDto
 * Auth: rider-namespace Bearer JWT only (no staff cookies / non-rider tokens).
 * Global JwtAuthGuard is bypassed with @Public while RiderBearerGuard enforces
 * the rider token contract for this route and future `/rider/*` routes.
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider')
export class RiderLocationController {
  constructor(private readonly location: RiderLocationService) {}

  @Post('location')
  @HttpCode(202)
  @Throttle({ default: { limit: 240, ttl: 60000 } })
  async ping(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: RiderLocationPingDto,
  ) {
    return this.location.ingest(dto as any, {
      companyId: rider.companyId,
      riderId: rider.riderId,
      ...(rider.deviceId ? { deviceId: rider.deviceId } : {}),
      ...(rider.userId ? { userId: rider.userId } : {}),
    });
  }
}

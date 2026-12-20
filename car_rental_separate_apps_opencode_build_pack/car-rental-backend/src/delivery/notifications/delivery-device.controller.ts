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
import { RiderDeviceRegisterDto } from '../contracts/rider.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  CurrentDeliveryRider,
  type DeliveryRiderPrincipal,
  RiderBearerGuard,
} from '../riders/rider-bearer.guard';
import { DeliveryDeviceService } from './delivery-device.service';

/**
 * Rider device + push token registration (Chunk 4.5).
 * POST /api/v1/rider/devices -> 201 DeliveryActionAckDto (Idempotency-Key required).
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider')
export class DeliveryDeviceController {
  constructor(private readonly devices: DeliveryDeviceService) {}

  @Post('devices')
  @HttpCode(201)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async register(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Body() dto: RiderDeviceRegisterDto,
  ) {
    const device = await this.devices.register(rider, dto as any);
    return {
      ok: true,
      id: device.deviceId,
      status: device.status,
      message: device.pushEnabled
        ? `Device registered with push (${device.platform})`
        : `Device registered without push token (${device.platform})`,
    };
  }
}

import { Body, Controller, HttpCode, Post, UseInterceptors } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryBookingLookupDto } from '../contracts/delivery.dto';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { DeliveryBookingService } from './delivery-booking.service';

/**
 * Legacy guest delivery lookup API.
 *
 * Phase 2 login-to-book: creating a delivery booking now requires an
 * authenticated customer portal session via
 * `POST /api/v1/portal/marketplace/delivery/book`; the former guest
 * `POST /public/marketplace/delivery/book` route was retired.
 *
 * - POST /api/v1/public/marketplace/delivery/bookings/lookup
 *     Guest status lookup by reference + phone, HTTP 200,
 *     DeliveryBookingResponseDto (legacy jobs only; no new booking can be
 *     created anonymously).
 */
@ApiTags('delivery-public')
@Controller('public/marketplace/delivery')
export class DeliveryBookingController {
  constructor(private readonly bookings: DeliveryBookingService) {}

  @Public()
  @Throttle({ auth: { limit: 30, ttl: 60000 } })
  @Post('bookings/lookup')
  @HttpCode(200)
  @UseInterceptors(DeliveryContractHeadersInterceptor)
  async lookup(@Body() dto: DeliveryBookingLookupDto) {
    return this.bookings.lookup(dto);
  }
}

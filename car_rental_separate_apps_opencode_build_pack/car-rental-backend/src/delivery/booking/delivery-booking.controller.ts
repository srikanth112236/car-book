import { Body, Controller, Headers, HttpCode, Post, Query, UseInterceptors } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryBookRequestDto, DeliveryBookingLookupDto } from '../contracts/delivery.dto';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { DeliveryBookingService } from './delivery-booking.service';

/**
 * Public delivery booking API (Chunk 2.7).
 *
 * - POST /api/v1/public/marketplace/delivery/book
 *     Idempotency-Key required (contract pattern), HTTP 201,
 *     DeliveryBookingResponseDto. Quote token must be valid, unused, unexpired.
 * - POST /api/v1/public/marketplace/delivery/bookings/lookup
 *     Guest status lookup by reference + phone, HTTP 200,
 *     DeliveryBookingResponseDto.
 */
@ApiTags('delivery-public')
@Controller('public/marketplace/delivery')
export class DeliveryBookingController {
  constructor(private readonly bookings: DeliveryBookingService) {}

  @Public()
  @Throttle({ auth: { limit: 20, ttl: 60000 } })
  @Post('book')
  @HttpCode(201)
  @UseInterceptors(DeliveryContractHeadersInterceptor, DeliveryIdempotencyInterceptor)
  async book(
    @Body() dto: DeliveryBookRequestDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Query('companyId') companyId?: string,
  ) {
    return this.bookings.book(dto, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
      ...(companyId ? { companyId } : {}),
    });
  }

  @Public()
  @Throttle({ auth: { limit: 30, ttl: 60000 } })
  @Post('bookings/lookup')
  @HttpCode(200)
  @UseInterceptors(DeliveryContractHeadersInterceptor)
  async lookup(@Body() dto: DeliveryBookingLookupDto) {
    return this.bookings.lookup(dto);
  }
}

import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import {
  DeliveryCancelDto,
  DeliveryProofVerifyDto,
  DeliveryRateDto,
} from '../contracts/delivery.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { DeliveryPublicActionsService } from './delivery-public-actions.service';

/**
 * Public customer booking actions (Chunk 6.8).
 *
 * POST /public/marketplace/delivery/bookings/:id/cancel        (200, Idempotency-Key)
 * POST /public/marketplace/delivery/bookings/:id/proof/verify  (200, Idempotency-Key)
 * POST /public/marketplace/delivery/bookings/:id/rate          (201, Idempotency-Key)
 *
 * Authorized by the job-scoped expiring tracking token in `?token=`.
 */
@ApiTags('delivery-public')
@Controller('public/marketplace/delivery')
export class DeliveryPublicActionsController {
  constructor(private readonly actions: DeliveryPublicActionsService) {}

  @Public()
  @Throttle({ auth: { limit: 30, ttl: 60000 } })
  @Post('bookings/:id/cancel')
  @HttpCode(200)
  @UseInterceptors(DeliveryContractHeadersInterceptor, DeliveryIdempotencyInterceptor)
  async cancel(
    @Param('id') id: string,
    @Body() dto: DeliveryCancelDto,
    @Query('token') token?: string,
  ) {
    return this.actions.cancelBooking(id, token, dto);
  }

  @Public()
  @Throttle({ auth: { limit: 30, ttl: 60000 } })
  @Post('bookings/:id/proof/verify')
  @HttpCode(200)
  @UseInterceptors(DeliveryContractHeadersInterceptor, DeliveryIdempotencyInterceptor)
  async verifyProof(
    @Param('id') id: string,
    @Body() dto: DeliveryProofVerifyDto,
    @Query('token') token?: string,
  ) {
    return this.actions.verifyProof(id, token, dto);
  }

  @Public()
  @Throttle({ auth: { limit: 30, ttl: 60000 } })
  @Post('bookings/:id/rate')
  @HttpCode(201)
  @UseInterceptors(DeliveryContractHeadersInterceptor, DeliveryIdempotencyInterceptor)
  async rate(
    @Param('id') id: string,
    @Body() dto: DeliveryRateDto,
    @Query('token') token?: string,
  ) {
    return this.actions.rateBooking(id, token, dto);
  }
}

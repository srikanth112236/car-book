import { Body, Controller, HttpCode, Post, Query, UseInterceptors } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryServiceabilityRequestDto } from '../contracts/delivery.dto';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { DeliveryServiceabilityService } from './delivery-serviceability.service';

/**
 * Public delivery serviceability endpoint (Chunk 2.3).
 * POST /api/v1/public/marketplace/delivery/serviceability -> 200 with
 * DeliveryServiceabilityResponseDto (serviceable true/false + reasonCode).
 */
@ApiTags('delivery-public')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('public/marketplace/delivery')
export class DeliveryServiceabilityController {
  constructor(private readonly serviceability: DeliveryServiceabilityService) {}

  @Public()
  @Throttle({ auth: { limit: 60, ttl: 60000 } })
  @Post('serviceability')
  @HttpCode(200)
  async check(
    @Body() dto: DeliveryServiceabilityRequestDto,
    @Query('companyId') companyId?: string,
  ) {
    return this.serviceability.check(dto, { companyId: companyId || undefined });
  }
}

import { Body, Controller, HttpCode, Post, Query, UseInterceptors } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';
import { DeliveryQuoteRequestDto } from '../contracts/delivery.dto';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { DeliveryQuoteService } from './delivery-quote.service';

/**
 * Public delivery quote endpoint (Chunk 2.4).
 * POST /api/v1/public/marketplace/delivery/quote -> HTTP 200 with
 * DeliveryQuoteResponseDto (signed 5-minute token + itemised breakdown).
 */
@ApiTags('delivery-public')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('public/marketplace/delivery')
export class DeliveryQuoteController {
  constructor(private readonly quotes: DeliveryQuoteService) {}

  @Public()
  @Throttle({ auth: { limit: 30, ttl: 60000 } })
  @Post('quote')
  @HttpCode(200)
  async create(
    @Body() dto: DeliveryQuoteRequestDto,
    @Query('companyId') companyId?: string,
  ) {
    return this.quotes.createQuote(dto, { companyId: companyId || undefined });
  }
}

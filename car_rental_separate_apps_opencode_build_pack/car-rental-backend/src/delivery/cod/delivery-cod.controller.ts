import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { AdminListQueryDto, CodRemittanceCreateDto } from '../contracts/admin.dto';
import type { CodUpiConfirmDto } from '../contracts/delivery.dto';
import { DELIVERY_IDEMPOTENCY_KEY_PATTERN } from '../contracts/contract-headers';
import type { CodCollectDto } from '../contracts/rider.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  CurrentDeliveryRider,
  RiderBearerGuard,
  type DeliveryRiderPrincipal,
} from '../riders/rider-bearer.guard';
import { DeliveryCodService } from './delivery-cod.service';

const IDEMPOTENCY_RE = new RegExp(DELIVERY_IDEMPOTENCY_KEY_PATTERN);

/**
 * Rider COD collection + UPI QR fallback APIs (Chunk 6.5; gated by DELIVERY_COD_ENABLED).
 *
 * POST /api/v1/rider/jobs/:id/cod/confirm  (200, Idempotency-Key)
 * POST /api/v1/rider/jobs/:id/cod/upi-qr   (200, Idempotency-Key)
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider/jobs')
export class RiderCodController {
  constructor(private readonly cod: DeliveryCodService) {}

  @Post(':id/cod/confirm')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async confirm(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: CodCollectDto,
  ) {
    return this.cod.confirmCollection(rider, id, dto);
  }

  @Post(':id/cod/upi-qr')
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async createUpiQr(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
  ) {
    return this.cod.createUpiQr(rider, id);
  }
}

/**
 * Public COD UPI QR fallback confirmation (Chunk 6.5; gated by DELIVERY_COD_ENABLED).
 *
 * POST /api/v1/public/marketplace/delivery/bookings/:id/cod/upi-confirm?token=<trackingToken>
 * (200, Idempotency-Key required, returns DeliveryActionAckDto)
 */
@ApiTags('delivery-public')
@Controller('public/marketplace/delivery')
export class DeliveryCodPublicController {
  constructor(private readonly cod: DeliveryCodService) {}

  @Public()
  @Throttle({ auth: { limit: 20, ttl: 60000 } })
  @Post('bookings/:id/cod/upi-confirm')
  @HttpCode(200)
  @UseInterceptors(DeliveryContractHeadersInterceptor, DeliveryIdempotencyInterceptor)
  async confirmUpi(
    @Param('id') id: string,
    @Body() dto: CodUpiConfirmDto,
    @Query('token') token?: string,
  ) {
    return this.cod.confirmPublicUpi(id, token, dto || {});
  }
}

/**
 * Admin COD collection ledger, remittance batches and variance report (Chunk 6.5).
 *
 * GET  /api/v1/admin/delivery/cod/collections
 * GET  /api/v1/admin/delivery/cod/variance
 * GET  /api/v1/admin/delivery/cod/remittance
 * POST /api/v1/admin/delivery/cod/remittance (201, Idempotency-Key required)
 */
@ApiTags('delivery-admin')
@ApiBearerAuth()
@RequirePermissions('settings.manage')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('admin/delivery')
export class DeliveryCodAdminController {
  constructor(private readonly cod: DeliveryCodService) {}

  private requireIdempotencyKey(key?: string): string {
    const value = String(key || '').trim();
    if (!value || !IDEMPOTENCY_RE.test(value)) {
      throw new BadRequestException(
        'Idempotency-Key header is required on COD remittance creation (8-128 chars: letters, digits, . _ : -)',
      );
    }
    return value;
  }

  @Get('cod/collections')
  listCollections(@CurrentUser() user: AuthUser, @Query() query: AdminListQueryDto) {
    return this.cod.listCollections(user, query || {});
  }

  @Get('cod/variance')
  varianceReport(@CurrentUser() user: AuthUser, @Query() query: AdminListQueryDto) {
    return this.cod.getVarianceReport(user, query || {});
  }

  @Get('cod/remittance')
  listRemittances(@CurrentUser() user: AuthUser, @Query() query: AdminListQueryDto) {
    return this.cod.listRemittances(user, query || {});
  }

  @Post('cod/remittance')
  @HttpCode(201)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createRemittance(
    @CurrentUser() user: AuthUser,
    @Body() dto: CodRemittanceCreateDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.cod.createRemittance(user, dto || {});
  }
}

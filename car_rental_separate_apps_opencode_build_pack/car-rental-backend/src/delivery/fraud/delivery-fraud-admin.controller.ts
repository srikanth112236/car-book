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
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import {
  FraudBlacklistCreateDto,
  FraudBlacklistListQueryDto,
  FraudBlacklistRevokeDto,
  FraudEventListQueryDto,
} from '../contracts/admin.dto';
import { DELIVERY_IDEMPOTENCY_KEY_PATTERN } from '../contracts/contract-headers';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { FraudAbuseService } from './fraud-abuse.service';

const IDEMPOTENCY_RE = new RegExp(DELIVERY_IDEMPOTENCY_KEY_PATTERN);

/**
 * Admin fraud / abuse blacklist + risk events (Chunk 7.4).
 *
 * GET  /api/v1/admin/delivery/fraud/blacklist
 * POST /api/v1/admin/delivery/fraud/blacklist            (201, Idempotency-Key)
 * POST /api/v1/admin/delivery/fraud/blacklist/:id/revoke (200, Idempotency-Key)
 * GET  /api/v1/admin/delivery/fraud/events
 *
 * Tenant-scoped (`settings.manage`); raw identifiers are accepted only on
 * create, HMAC-hashed + masked immediately, and never returned or audited.
 */
@ApiTags('delivery-admin')
@ApiBearerAuth()
@RequirePermissions('settings.manage')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('admin/delivery/fraud')
export class DeliveryFraudAdminController {
  constructor(private readonly fraud: FraudAbuseService) {}

  private requireIdempotencyKey(key?: string): string {
    const value = String(key || '').trim();
    if (!value || !IDEMPOTENCY_RE.test(value)) {
      throw new BadRequestException(
        'Idempotency-Key header is required on fraud admin mutations (8-128 chars: letters, digits, . _ : -)',
      );
    }
    return value;
  }

  @Get('blacklist')
  listBlacklist(
    @CurrentUser() user: AuthUser,
    @Query() query: FraudBlacklistListQueryDto,
  ) {
    return this.fraud.listBlacklist(user, query);
  }

  @Post('blacklist')
  @HttpCode(201)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createBlacklist(
    @CurrentUser() user: AuthUser,
    @Body() dto: FraudBlacklistCreateDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.fraud.createBlacklistEntry(user, dto);
  }

  @Post('blacklist/:id/revoke')
  @HttpCode(200)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  revokeBlacklist(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: FraudBlacklistRevokeDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.fraud.revokeBlacklistEntry(user, id, dto);
  }

  @Get('events')
  listEvents(
    @CurrentUser() user: AuthUser,
    @Query() query: FraudEventListQueryDto,
  ) {
    return this.fraud.listRiskEvents(user, query);
  }
}

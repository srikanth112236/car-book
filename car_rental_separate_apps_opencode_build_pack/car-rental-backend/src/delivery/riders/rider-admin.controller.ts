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
import { AdminListQueryDto, SuspendRiderDto, VerifyRiderDto } from '../contracts/admin.dto';
import { DELIVERY_IDEMPOTENCY_KEY_PATTERN } from '../contracts/contract-headers';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { RiderAdminService } from './rider-admin.service';

const IDEMPOTENCY_RE = new RegExp(DELIVERY_IDEMPOTENCY_KEY_PATTERN);

/**
 * Admin rider directory + KYC review / suspension (Chunk 7.2).
 *
 * GET  /api/v1/admin/riders
 * GET  /api/v1/admin/riders/:id
 * POST /api/v1/admin/riders/:id/verify   (required Idempotency-Key)
 * POST /api/v1/admin/riders/:id/suspend  (required Idempotency-Key)
 *
 * Masked PII only; tenant-scoped; `settings.manage` permission.
 */
@ApiTags('delivery-admin')
@ApiBearerAuth()
@RequirePermissions('settings.manage')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('admin/riders')
export class RiderAdminController {
  constructor(private readonly admin: RiderAdminService) {}

  private requireIdempotencyKey(key?: string): string {
    const value = String(key || '').trim();
    if (!value || !IDEMPOTENCY_RE.test(value)) {
      throw new BadRequestException(
        'Idempotency-Key header is required on rider admin mutations (8-128 chars: letters, digits, . _ : -)',
      );
    }
    return value;
  }

  @Get()
  listRiders(@CurrentUser() user: AuthUser, @Query() query: AdminListQueryDto) {
    return this.admin.listRiders(user, query);
  }

  @Get(':id')
  getRider(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.admin.getRider(user, id);
  }

  @Post(':id/verify')
  @HttpCode(200)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  verifyRider(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: VerifyRiderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.admin.verifyRider(user, id, dto);
  }

  @Post(':id/suspend')
  @HttpCode(200)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  suspendRider(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SuspendRiderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.admin.suspendRider(user, id, dto);
  }
}

import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { AdminListQueryDto, ResolveDisputeDto } from '../contracts/admin.dto';
import type { DeliveryDisputeDto, DisputeEvidenceUploadDto } from '../contracts/delivery.dto';
import { DELIVERY_IDEMPOTENCY_KEY_PATTERN } from '../contracts/contract-headers';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  CurrentDeliveryRider,
  RiderBearerGuard,
  type DeliveryRiderPrincipal,
} from '../riders/rider-bearer.guard';
import { DeliveryDisputeService } from './delivery-dispute.service';

const IDEMPOTENCY_RE = new RegExp(DELIVERY_IDEMPOTENCY_KEY_PATTERN);

/**
 * Public customer dispute APIs (Chunk 6.7).
 *
 * POST /api/v1/public/marketplace/delivery/bookings/:id/dispute?token=<trackingToken>
 * POST /api/v1/public/marketplace/delivery/disputes/:id/evidence?token=<trackingToken>
 */
@ApiTags('delivery-public')
@Controller('public/marketplace/delivery')
export class DeliveryDisputePublicController {
  constructor(private readonly disputes: DeliveryDisputeService) {}

  @Public()
  @Throttle({ auth: { limit: 30, ttl: 60000 } })
  @Post('bookings/:id/dispute')
  @HttpCode(201)
  @UseInterceptors(DeliveryContractHeadersInterceptor, DeliveryIdempotencyInterceptor)
  async openDispute(
    @Param('id') id: string,
    @Body() dto: DeliveryDisputeDto,
    @Query('token') token?: string,
  ) {
    return this.disputes.openPublicDispute(id, token, dto);
  }

  @Public()
  @Throttle({ auth: { limit: 30, ttl: 60000 } })
  @Post('disputes/:id/evidence')
  @HttpCode(201)
  @UseInterceptors(DeliveryContractHeadersInterceptor, DeliveryIdempotencyInterceptor)
  async uploadEvidence(
    @Param('id') id: string,
    @Body() dto: DisputeEvidenceUploadDto,
    @Query('token') token?: string,
  ) {
    return this.disputes.uploadPublicEvidence(id, token, dto);
  }
}

/**
 * Assigned-rider dispute evidence upload (Chunk 6.7).
 *
 * POST /api/v1/rider/jobs/:id/dispute/evidence (201, Idempotency-Key required)
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider/jobs')
export class RiderDisputeController {
  constructor(private readonly disputes: DeliveryDisputeService) {}

  @Post(':id/dispute/evidence')
  @HttpCode(201)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async uploadEvidence(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: DisputeEvidenceUploadDto,
  ) {
    return this.disputes.uploadRiderEvidence(rider, id, dto);
  }
}

/**
 * Admin/support dispute queue + resolution + evidence APIs (Chunk 6.7).
 *
 * GET   /api/v1/admin/delivery/disputes
 * GET   /api/v1/admin/delivery/disputes/:id
 * PATCH /api/v1/admin/delivery/disputes/:id          (Idempotency-Key required)
 * POST  /api/v1/admin/delivery/disputes/:id/evidence (Idempotency-Key required)
 */
@ApiTags('delivery-admin')
@ApiBearerAuth()
@RequirePermissions('settings.manage')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('admin/delivery')
export class DeliveryDisputeAdminController {
  constructor(private readonly disputes: DeliveryDisputeService) {}

  private requireIdempotencyKey(key?: string): string {
    const value = String(key || '').trim();
    if (!value || !IDEMPOTENCY_RE.test(value)) {
      throw new BadRequestException(
        'Idempotency-Key header is required for dispute resolution/evidence operations (8-128 chars: letters, digits, . _ : -)',
      );
    }
    return value;
  }

  @Get('disputes')
  async listDisputes(@CurrentUser() user: AuthUser, @Query() query: AdminListQueryDto) {
    return this.disputes.listAdminDisputes(user, query ?? {});
  }

  @Get('disputes/:id')
  async getDispute(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.disputes.getAdminDispute(user, id);
  }

  @Patch('disputes/:id')
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async resolveDispute(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ResolveDisputeDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.disputes.resolveDispute(user, id, dto);
  }

  @Post('disputes/:id/evidence')
  @HttpCode(201)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async uploadEvidence(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: DisputeEvidenceUploadDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.disputes.uploadAdminEvidence(user, id, dto);
  }
}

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
import { Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import type { PageQueryDto } from '../contracts/common.dto';
import { DELIVERY_IDEMPOTENCY_KEY_PATTERN } from '../contracts/contract-headers';
import type { ProofMediaCleanupDto, ProofMediaUploadDto } from '../contracts/rider.dto';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  CurrentDeliveryRider,
  RiderBearerGuard,
  type DeliveryRiderPrincipal,
} from '../riders/rider-bearer.guard';
import { DeliveryProofService } from './delivery-proof.service';

const IDEMPOTENCY_RE = new RegExp(DELIVERY_IDEMPOTENCY_KEY_PATTERN);

/**
 * Rider proof media upload/read APIs (Chunk 6.2).
 *
 * POST /api/v1/rider/jobs/:id/proof/media          (201, Idempotency-Key)
 * GET  /api/v1/rider/jobs/:id/proof/media
 * GET  /api/v1/rider/jobs/:id/proof/media/:mediaId
 *
 * Rider-namespace bearer only; access is restricted to jobs assigned to the
 * authenticated rider (cross-rider/cross-job reads denied).
 */
@ApiTags('delivery-rider')
@ApiBearerAuth('riderBearer')
@Public()
@UseGuards(RiderBearerGuard)
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('rider/jobs')
export class RiderProofController {
  constructor(private readonly proof: DeliveryProofService) {}

  @Post(':id/proof/media')
  @HttpCode(201)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  async upload(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Body() dto: ProofMediaUploadDto,
  ) {
    return this.proof.uploadProofMedia(rider, id, dto);
  }

  @Get(':id/proof/media')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async list(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Query() query: PageQueryDto,
  ) {
    return this.proof.listRiderProofMedia(rider, id, query);
  }

  @Get(':id/proof/media/:mediaId')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  async get(
    @CurrentDeliveryRider() rider: DeliveryRiderPrincipal,
    @Param('id') id: string,
    @Param('mediaId') mediaId: string,
  ) {
    return this.proof.getRiderProofMedia(rider, id, mediaId);
  }
}

/**
 * Admin/support proof media access + orphan cleanup (Chunk 6.2).
 *
 * GET  /api/v1/admin/delivery/jobs/:id/proof/media
 * GET  /api/v1/admin/delivery/jobs/:id/proof/media/:mediaId
 * POST /api/v1/admin/delivery/proof-media/cleanup (200, Idempotency-Key)
 *
 * Staff bearer + `settings.manage`; tenant-scoped by the staff user's company.
 */
@ApiTags('delivery-admin')
@ApiBearerAuth()
@RequirePermissions('settings.manage')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('admin/delivery')
export class DeliveryProofAdminController {
  constructor(private readonly proof: DeliveryProofService) {}

  private requireIdempotencyKey(key?: string): string {
    const value = String(key || '').trim();
    if (!value || !IDEMPOTENCY_RE.test(value)) {
      throw new BadRequestException(
        'Idempotency-Key header is required on proof cleanup (8-128 chars: letters, digits, . _ : -)',
      );
    }
    return value;
  }

  @Get('jobs/:id/proof/media')
  list(@CurrentUser() user: AuthUser, @Param('id') id: string, @Query() query: PageQueryDto) {
    return this.proof.listAdminProofMedia(user, id, query);
  }

  @Get('jobs/:id/proof/media/:mediaId')
  get(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('mediaId') mediaId: string,
  ) {
    return this.proof.getAdminProofMedia(user, id, mediaId);
  }

  @Post('proof-media/cleanup')
  @HttpCode(200)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  cleanup(
    @CurrentUser() user: AuthUser,
    @Body() dto: ProofMediaCleanupDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    this.requireIdempotencyKey(idempotencyKey);
    return this.proof.cleanupForAdmin(user, dto ?? {});
  }
}

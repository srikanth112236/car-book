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
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import {
  AdminListQueryDto,
  RiderIncentiveCreateDto,
  RiderPenaltyCreateDto,
  RiderPenaltyResolveDto,
  RiderPayoutBatchCreateDto,
} from '../contracts/admin.dto';
import { DELIVERY_IDEMPOTENCY_KEY_PATTERN } from '../contracts/contract-headers';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { RiderPayoutService } from './rider-payout.service';
import { RiderPenaltyService } from './rider-penalty.service';

const IDEMPOTENCY_RE = new RegExp(DELIVERY_IDEMPOTENCY_KEY_PATTERN);

function requireIdempotencyKey(key?: string): string {
  const value = String(key || '').trim();
  if (!value || !IDEMPOTENCY_RE.test(value)) {
    throw new BadRequestException(
      'Idempotency-Key header is required on create operations (8-128 chars: letters, digits, . _ : -)',
    );
  }
  return value;
}

/**
 * Admin rider penalties, appeals and incentives (Chunk 5.9).
 *
 * GET  /api/v1/admin/riders/:id/penalties
 * POST /api/v1/admin/riders/:id/penalties            (201, Idempotency-Key)
 * POST /api/v1/admin/riders/:id/penalties/:penaltyId/resolve (200, Idempotency-Key)
 * POST /api/v1/admin/riders/:id/incentives           (201, Idempotency-Key)
 */
@ApiTags('delivery-admin')
@ApiBearerAuth()
@RequirePermissions('settings.manage')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('admin/riders')
export class RiderPenaltyAdminController {
  constructor(private readonly penalties: RiderPenaltyService) {}

  @Get(':id/penalties')
  listPenalties(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.penalties.listAdminPenalties(user, id);
  }

  @Post(':id/penalties')
  @HttpCode(201)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createPenalty(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RiderPenaltyCreateDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    requireIdempotencyKey(idempotencyKey);
    return this.penalties.createPenalty(user, id, dto);
  }

  @Post(':id/penalties/:penaltyId/resolve')
  @HttpCode(200)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  resolveAppeal(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('penaltyId') penaltyId: string,
    @Body() dto: RiderPenaltyResolveDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    requireIdempotencyKey(idempotencyKey);
    return this.penalties.resolveAppeal(user, id, penaltyId, dto);
  }

  @Post(':id/incentives')
  @HttpCode(201)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createIncentive(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RiderIncentiveCreateDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    requireIdempotencyKey(idempotencyKey);
    return this.penalties.createIncentive(user, id, dto);
  }
}

/**
 * Admin rider payout batches, reconciliation and CSV export (Chunk 5.9).
 *
 * GET  /api/v1/admin/rider-payouts
 * POST /api/v1/admin/rider-payouts                     (201, Idempotency-Key)
 * GET  /api/v1/admin/rider-payouts/reconciliation
 * GET  /api/v1/admin/rider-payouts/:id/csv
 */
@ApiTags('delivery-admin')
@ApiBearerAuth()
@RequirePermissions('settings.manage')
@UseInterceptors(DeliveryContractHeadersInterceptor)
@Controller('admin/rider-payouts')
export class RiderPayoutAdminController {
  constructor(private readonly payouts: RiderPayoutService) {}

  @Get()
  listPayouts(@CurrentUser() user: AuthUser, @Query() query: AdminListQueryDto) {
    return this.payouts.listAdminPayouts(user, query);
  }

  @Post()
  @HttpCode(201)
  @UseInterceptors(DeliveryIdempotencyInterceptor)
  createPayoutBatch(
    @CurrentUser() user: AuthUser,
    @Body() dto: RiderPayoutBatchCreateDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    requireIdempotencyKey(idempotencyKey);
    return this.payouts.createPayoutBatch(user, dto);
  }

  @Get('reconciliation')
  reconciliation(@CurrentUser() user: AuthUser, @Query() query: AdminListQueryDto) {
    return this.payouts.reconcileAll(user, query);
  }

  @Get(':id/csv')
  exportCsv(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.payouts.exportBatchCsv(user, id);
  }
}

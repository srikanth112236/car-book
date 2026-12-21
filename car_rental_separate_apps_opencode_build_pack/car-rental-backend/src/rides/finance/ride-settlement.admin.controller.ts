import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import {
  RideSettlementQueryDto,
  RideSettlementReconcileRequestDto,
} from '../contracts/admin-ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideSettlementTransferService } from './ride-settlement-transfer.service';

/**
 * Local Rides admin settlement API (Phase 5.3).
 *
 * GET  /api/v1/admin/rides/settlements             - list settlement transfers
 * GET  /api/v1/admin/rides/settlements/exceptions  - exception queue
 * POST /api/v1/admin/rides/settlements/reconcile   - period reconciliation
 *
 * Staff JWT + rides.settlements.manage + RIDES_ENABLED; tenant-scoped;
 * reconcile requires Idempotency-Key and is audited.
 */
@ApiTags('rides-admin')
@ApiBearerAuth()
@RequirePermissions('rides.settlements.manage')
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Controller('admin/rides/settlements')
export class RideSettlementAdminController {
  constructor(private readonly settlement: RideSettlementTransferService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: RideSettlementQueryDto) {
    return this.settlement.listTransfers(user, query);
  }

  @Get('exceptions')
  exceptions(@CurrentUser() user: AuthUser) {
    return this.settlement.listExceptions(user);
  }

  @Post('reconcile')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  reconcile(
    @CurrentUser() user: AuthUser,
    @Body() dto: RideSettlementReconcileRequestDto,
  ) {
    return this.settlement.reconcile(user, dto);
  }
}

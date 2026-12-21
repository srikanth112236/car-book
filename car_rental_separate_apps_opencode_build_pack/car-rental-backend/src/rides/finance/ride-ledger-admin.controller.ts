import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RiderLedgerAdjustmentDto } from '../contracts/rider-ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideFinanceSummaryService } from './ride-finance-summary.service';

/**
 * Local Rides admin ledger adjustment API (Phase 3.6).
 * POST /api/v1/admin/rides/riders/:riderId/ledger-adjustments - audited append-only
 * incentive/penalty/adjustment ledger entry (`rides.compliance.manage` + RIDES_ENABLED,
 * Idempotency-Key required).
 */
@ApiTags('rides-admin')
@ApiBearerAuth()
@RequirePermissions('rides.compliance.manage')
@RequireRideFlag(RIDES_FEATURE_FLAGS.ridesEnabled)
@UseGuards(RidesFeatureGuard)
@UseInterceptors(RideContractHeadersInterceptor)
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('admin/rides/riders')
export class RideLedgerAdminController {
  constructor(private readonly summary: RideFinanceSummaryService) {}

  @Post(':riderId/ledger-adjustments')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  adjust(
    @CurrentUser() user: AuthUser,
    @Param('riderId') riderId: string,
    @Body() dto: RiderLedgerAdjustmentDto,
  ) {
    return this.summary.adjustRiderLedger(user, riderId, dto);
  }
}

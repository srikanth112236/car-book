import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import {
  RideBankCreditImportDto,
  RideManualPayoutBatchCreateDto,
  RideProviderSettlementReportImportDto,
  RideSettlementDailyExceptionQueryDto,
  RideSettlementDailyQueryDto,
  RideSettlementQueryDto,
  RideSettlementReconcileRequestDto,
} from '../contracts/admin-ride.dto';
import { RideContractHeadersInterceptor } from '../contracts/ride-contract-headers.interceptor';
import { RideIdempotencyInterceptor } from '../idempotency/ride-idempotency.interceptor';
import { RequireRideFlag, RidesFeatureGuard } from '../security/rides-feature-flags';
import { RideLaunchGatingService } from './ride-launch-gating.service';
import { RideManualPayoutService } from './ride-manual-payout.service';
import { RideSettlementReconciliationService } from './ride-settlement-reconciliation.service';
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
@Throttle({ default: { limit: 120, ttl: 60000 } })
@Controller('admin/rides/settlements')
export class RideSettlementAdminController {
  constructor(
    private readonly settlement: RideSettlementTransferService,
    private readonly reconciliation: RideSettlementReconciliationService,
    private readonly manualPayouts: RideManualPayoutService,
    private readonly launchGates: RideLaunchGatingService,
  ) {}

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

  @Post('provider-report')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  importProviderReport(
    @CurrentUser() user: AuthUser,
    @Body() dto: RideProviderSettlementReportImportDto,
  ) {
    return this.reconciliation.importProviderReport(user, dto);
  }

  @Post('bank-credits')
  @HttpCode(200)
  @UseInterceptors(RideIdempotencyInterceptor)
  importBankCredits(
    @CurrentUser() user: AuthUser,
    @Body() dto: RideBankCreditImportDto,
  ) {
    return this.reconciliation.importBankCredits(user, dto);
  }

  @Get('daily')
  dailyReport(@CurrentUser() user: AuthUser, @Query() query: RideSettlementDailyQueryDto) {
    return this.reconciliation.getDailyReport(user, query);
  }

  @Get('daily/exceptions')
  dailyExceptions(
    @CurrentUser() user: AuthUser,
    @Query() query: RideSettlementDailyExceptionQueryDto,
  ) {
    return this.reconciliation.listDailyExceptions(user, query);
  }

  @Get('daily/csv')
  dailyCsv(@CurrentUser() user: AuthUser, @Query() query: RideSettlementDailyQueryDto) {
    return this.reconciliation.exportDailyCsv(user, query);
  }

  @Get('launch-gates')
  launchGatesList(@CurrentUser() user: AuthUser) {
    return this.launchGates.listZoneLaunchGates(user);
  }

  @Get('manual-payout-batches')
  listManualPayoutBatches(@CurrentUser() user: AuthUser) {
    return this.manualPayouts.listBatches(user);
  }

  @Post('manual-payout-batches')
  @HttpCode(201)
  @UseInterceptors(RideIdempotencyInterceptor)
  createManualPayoutBatch(
    @CurrentUser() user: AuthUser,
    @Body() dto: RideManualPayoutBatchCreateDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.manualPayouts.createBatch(user, dto, {
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
  }
}

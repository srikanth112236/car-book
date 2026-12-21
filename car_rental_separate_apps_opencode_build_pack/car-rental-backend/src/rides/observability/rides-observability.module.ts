import { Global, Module } from '@nestjs/common';
import { AuditModule } from '../../common/audit/audit.module';
import { RideFinanceModule } from '../finance/ride-finance.module';
import { RidesMetricsService } from './rides-metrics.service';
import { RidesObservabilityService } from './rides-observability.service';

/**
 * Local Rides Phase 8.6 observability/SLO module.
 *
 * Provides the low-cardinality Rides metrics registry (merged into
 * `/health/metrics` and `/health/slo`) and the tenant-scoped observability
 * aggregator (dispatch funnel, accept/match/cancel, stale GPS, payment success,
 * webhook lag/DLQ, settlement variance, ledger drift and audit chain) with
 * pure SLO/alert/runbook rules. Read-only; never mutates ride/ledger/audit data.
 */
@Global()
@Module({
  imports: [AuditModule, RideFinanceModule],
  providers: [RidesMetricsService, RidesObservabilityService],
  exports: [RidesMetricsService, RidesObservabilityService],
})
export class RidesObservabilityModule {}

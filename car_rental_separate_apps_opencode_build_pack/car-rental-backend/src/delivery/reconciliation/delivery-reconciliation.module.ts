import { Global, Module } from '@nestjs/common';
import { OutboxModule } from '../../common/outbox/outbox.module';
import { DeliveryCodModule } from '../cod/delivery-cod.module';
import { DeliveryRiderFinanceModule } from '../finance/delivery-rider-finance.module';
import { DeliveryTelemetryModule } from '../observability/delivery-telemetry.module';
import { DeliveryReconciliationService } from './delivery-reconciliation.service';

/**
 * Scheduled delivery reconciliation jobs (Chunk 7.6): outbox replay,
 * rider payout/ledger reconciliation and COD remittance variance checks.
 * Global so SchedulerService/QueueService share the same implementation
 * without a module cycle.
 */
@Global()
@Module({
  imports: [
    OutboxModule,
    DeliveryRiderFinanceModule,
    DeliveryCodModule,
    DeliveryTelemetryModule,
  ],
  providers: [DeliveryReconciliationService],
  exports: [DeliveryReconciliationService],
})
export class DeliveryReconciliationModule {}

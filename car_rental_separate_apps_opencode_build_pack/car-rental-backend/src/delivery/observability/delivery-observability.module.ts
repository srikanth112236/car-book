import { Module } from '@nestjs/common';
import { MetricsModule } from '../../common/metrics/metrics.module';
import { OutboxModule } from '../../common/outbox/outbox.module';
import { DeliveryRiderFinanceModule } from '../finance/delivery-rider-finance.module';
import { DeliveryNotificationsModule } from '../notifications/delivery-notifications.module';
import { DeliveryObservabilityController } from './delivery-observability.controller';
import { DeliveryObservabilityService } from './delivery-observability.service';
import { DeliveryTelemetryModule } from './delivery-telemetry.module';

/**
 * Delivery observability dashboard module (Chunk 7.5): tenant-scoped SLO +
 * alert + trace API. Metrics/tracing providers live in the global
 * `DeliveryTelemetryModule`; outbox/metrics/notifications are global modules
 * and rider finance is imported for tenant payout reconciliation checks.
 */
@Module({
  imports: [
    DeliveryTelemetryModule,
    MetricsModule,
    OutboxModule,
    DeliveryNotificationsModule,
    DeliveryRiderFinanceModule,
  ],
  controllers: [DeliveryObservabilityController],
  providers: [DeliveryObservabilityService],
  exports: [DeliveryObservabilityService],
})
export class DeliveryObservabilityModule {}

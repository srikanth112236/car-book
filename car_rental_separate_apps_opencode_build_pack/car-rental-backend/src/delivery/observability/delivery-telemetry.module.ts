import { Global, Module } from '@nestjs/common';
import { DeliveryMetricsService } from './delivery-metrics.service';
import { DeliveryTracingService } from './delivery-tracing.service';

/**
 * Global delivery telemetry providers (Chunk 7.5): metrics registry + bounded
 * trace/span store. Runtime flows inject these optionally; the admin
 * observability module and HTTP interceptor read them for dashboards.
 */
@Global()
@Module({
  providers: [DeliveryMetricsService, DeliveryTracingService],
  exports: [DeliveryMetricsService, DeliveryTracingService],
})
export class DeliveryTelemetryModule {}

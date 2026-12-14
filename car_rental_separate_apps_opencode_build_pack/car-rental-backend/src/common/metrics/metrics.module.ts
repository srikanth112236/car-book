import { Global, Module } from '@nestjs/common';
import { MetricsService } from './metrics.service';
import { RealtimeMetricsService } from './realtime-metrics.service';

@Global()
@Module({
  providers: [MetricsService, RealtimeMetricsService],
  exports: [MetricsService, RealtimeMetricsService],
})
export class MetricsModule {}

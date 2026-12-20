import { Module } from '@nestjs/common';
import { DeliveryTelemetryModule } from '../delivery/observability/delivery-telemetry.module';
import { HealthController } from './health.controller';
import { ProductionReadinessService } from './production-readiness.service';

@Module({
  imports: [DeliveryTelemetryModule],
  controllers: [HealthController],
  providers: [ProductionReadinessService],
  exports: [ProductionReadinessService],
})
export class HealthModule {}

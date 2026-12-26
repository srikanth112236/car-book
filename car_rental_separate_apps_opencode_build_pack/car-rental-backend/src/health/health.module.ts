import { Module } from '@nestjs/common';
import { DeliveryTelemetryModule } from '../delivery/observability/delivery-telemetry.module';
import { PushModule } from '../push/push.module';
import { HealthController } from './health.controller';
import { ProductionReadinessService } from './production-readiness.service';

@Module({
  imports: [DeliveryTelemetryModule, PushModule],
  controllers: [HealthController],
  providers: [ProductionReadinessService],
  exports: [ProductionReadinessService],
})
export class HealthModule {}

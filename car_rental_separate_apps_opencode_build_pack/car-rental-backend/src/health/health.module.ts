import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { ProductionReadinessService } from './production-readiness.service';

@Module({
  controllers: [HealthController],
  providers: [ProductionReadinessService],
  exports: [ProductionReadinessService],
})
export class HealthModule {}

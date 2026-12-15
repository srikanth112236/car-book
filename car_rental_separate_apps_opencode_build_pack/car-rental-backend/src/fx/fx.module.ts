import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { FxRate, FxRateSchema } from './schemas/fx-rate.schema';
import { FxService } from './fx.service';
import { FxController } from './fx.controller';
import { SuperadminFxController } from './superadmin-fx.controller';
import { AuditModule } from '../common/audit/audit.module';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: FxRate.name, schema: FxRateSchema }]),
    AuditModule,
  ],
  providers: [FxService],
  controllers: [FxController, SuperadminFxController],
  exports: [FxService],
})
export class FxModule {}

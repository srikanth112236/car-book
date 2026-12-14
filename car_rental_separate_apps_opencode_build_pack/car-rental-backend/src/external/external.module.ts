import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { SettingsModule } from '../settings/settings.module';
import { ExternalController } from './external.controller';
import { ApiKeyGuard } from '../common/guards/api-key.guard';

@Module({
  imports: [BookingsModule, SettingsModule],
  controllers: [ExternalController],
  providers: [ApiKeyGuard],
})
export class ExternalModule {}

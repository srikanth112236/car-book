import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Tenant, TenantSchema } from '../../tenants/schemas/tenant.schema';
import { PlatformSettings, PlatformSettingsSchema } from '../../superadmin/schemas/platform-settings.schema';
import { SaaSPlan, SaaSPlanSchema } from '../../saas-billing/schemas/saas-plan.schema';
import { QuotaService } from './quota.service';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Tenant.name, schema: TenantSchema },
      { name: PlatformSettings.name, schema: PlatformSettingsSchema },
      { name: SaaSPlan.name, schema: SaaSPlanSchema },
    ]),
  ],
  providers: [QuotaService],
  exports: [QuotaService],
})
export class QuotaModule {}

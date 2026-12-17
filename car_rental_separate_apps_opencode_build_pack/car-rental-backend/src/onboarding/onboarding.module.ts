import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { CompanySettings, CompanySettingsSchema } from '../settings/schemas/company-settings.schema';
import { Branch, BranchSchema } from '../settings/schemas/branch.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { RentalPackage, RentalPackageSchema } from '../bookings/schemas/package.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Role, RoleSchema } from '../roles/schemas/role.schema';
import { TourProgress, TourProgressSchema } from './schemas/tour-progress.schema';
import { OnboardingService } from './onboarding.service';
import { OnboardingController } from './onboarding.controller';
import { ToursService } from './tours.service';
import { ToursController } from './tours.controller';
import { UsersModule } from '../users/users.module';
import { CatalogModule } from '../catalog/catalog.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Tenant.name, schema: TenantSchema },
      { name: CompanySettings.name, schema: CompanySettingsSchema },
      { name: Branch.name, schema: BranchSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: RentalPackage.name, schema: RentalPackageSchema },
      { name: User.name, schema: UserSchema },
      { name: Role.name, schema: RoleSchema },
      { name: TourProgress.name, schema: TourProgressSchema },
    ]),
    UsersModule,
    CatalogModule,
  ],
  providers: [OnboardingService, ToursService],
  controllers: [OnboardingController, ToursController],
  exports: [OnboardingService, ToursService],
})
export class OnboardingModule {}

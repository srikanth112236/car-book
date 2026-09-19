import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { SuperadminController } from './superadmin.controller';
import { SuperadminService } from './superadmin.service';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { Role, RoleSchema } from '../roles/schemas/role.schema';
import { NotificationsModule } from '../notifications/notifications.module';

import { SaaSPlan, SaaSPlanSchema } from '../saas-billing/schemas/saas-plan.schema';
import { SaasSubscriptionPayment, SaasSubscriptionPaymentSchema } from '../saas-billing/schemas/saas-subscription-payment.schema';

import { Branch, BranchSchema } from '../settings/schemas/branch.schema';

import { LoginAudit, LoginAuditSchema } from '../auth/schemas/login-audit.schema';
import { AppNotification, AppNotificationSchema } from '../notifications/schemas/notification.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { SuperadminTeam, SuperadminTeamSchema } from './schemas/superadmin-team.schema';
import { SupportTicket, SupportTicketSchema } from './schemas/support-ticket.schema';
import { EnterpriseContract, EnterpriseContractSchema } from './schemas/enterprise-contract.schema';
import { Settlement, SettlementSchema } from './schemas/settlement.schema';
import { PlatformOffer, PlatformOfferSchema } from './schemas/platform-offer.schema';
import { PlatformSettings, PlatformSettingsSchema } from './schemas/platform-settings.schema';
import { TenantCustomDiscount, TenantCustomDiscountSchema } from '../saas-billing/schemas/tenant-custom-discount.schema';
import { RolesModule } from '../roles/roles.module';
import { CounterService } from '../common/utils/counter.service';

@Module({
  imports: [
    JwtModule.register({}),
    MongooseModule.forFeature([
      { name: Tenant.name, schema: TenantSchema },
      { name: User.name, schema: UserSchema },
      { name: Role.name, schema: RoleSchema },
      { name: SaaSPlan.name, schema: SaaSPlanSchema },
      { name: SaasSubscriptionPayment.name, schema: SaasSubscriptionPaymentSchema },
      { name: Branch.name, schema: BranchSchema },
      { name: LoginAudit.name, schema: LoginAuditSchema },
      { name: AppNotification.name, schema: AppNotificationSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: SuperadminTeam.name, schema: SuperadminTeamSchema },
      { name: SupportTicket.name, schema: SupportTicketSchema },
      { name: EnterpriseContract.name, schema: EnterpriseContractSchema },
      { name: Settlement.name, schema: SettlementSchema },
      { name: PlatformOffer.name, schema: PlatformOfferSchema },
      { name: TenantCustomDiscount.name, schema: TenantCustomDiscountSchema },
      { name: PlatformSettings.name, schema: PlatformSettingsSchema },
    ]),
    NotificationsModule,
    RolesModule,
  ],
  controllers: [SuperadminController],
  providers: [SuperadminService, CounterService],
  exports: [SuperadminService, MongooseModule],
})
export class SuperadminModule {}

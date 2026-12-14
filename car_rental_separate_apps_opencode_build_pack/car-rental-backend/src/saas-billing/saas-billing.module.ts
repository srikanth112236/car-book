import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SaaSPlan, SaaSPlanSchema } from './schemas/saas-plan.schema';
import { SaaSPromo, SaaSPromoSchema } from './schemas/saas-promo.schema';
import { TenantCustomDiscount, TenantCustomDiscountSchema } from './schemas/tenant-custom-discount.schema';
import { SaasPlanAdminService } from './saas-plan-admin.service';
import { SaasPlanAdminController } from './saas-plan-admin.controller';

import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { Branch, BranchSchema } from '../settings/schemas/branch.schema';
import { CompanySettings, CompanySettingsSchema } from '../settings/schemas/company-settings.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { SaasSubscriptionPayment, SaasSubscriptionPaymentSchema } from './schemas/saas-subscription-payment.schema';
import { SaasSubscription, SaasSubscriptionSchema } from './schemas/saas-subscription.schema';
import { SaasInvoice, SaasInvoiceSchema } from './schemas/saas-invoice.schema';
import { SaasCreditNote, SaasCreditNoteSchema } from './schemas/saas-credit-note.schema';
import { SaasWebhookEvent, SaasWebhookEventSchema } from './schemas/saas-webhook-event.schema';
import { SaasChangeOrder, SaasChangeOrderSchema } from './schemas/saas-change-order.schema';
import { SaasDunningAttempt, SaasDunningAttemptSchema } from './schemas/saas-dunning-attempt.schema';
import { SaasPromoRedemption, SaasPromoRedemptionSchema } from './schemas/saas-promo-redemption.schema';
import { CounterService } from '../common/utils/counter.service';
import { SaasTenantBillingService } from './saas-tenant-billing.service';
import { SaasTenantBillingController } from './saas-tenant-billing.controller';
import { RazorpayService } from '../payments/razorpay.service';

import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { Lead, LeadSchema } from '../crm/schemas/lead.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { RentalPackage, RentalPackageSchema } from '../bookings/schemas/package.schema';
import { PlatformSettings, PlatformSettingsSchema } from '../superadmin/schemas/platform-settings.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SaaSPlan.name, schema: SaaSPlanSchema },
      { name: SaaSPromo.name, schema: SaaSPromoSchema },
      { name: TenantCustomDiscount.name, schema: TenantCustomDiscountSchema },
      { name: SaasSubscriptionPayment.name, schema: SaasSubscriptionPaymentSchema },
      { name: SaasSubscription.name, schema: SaasSubscriptionSchema },
      { name: SaasInvoice.name, schema: SaasInvoiceSchema },
      { name: SaasCreditNote.name, schema: SaasCreditNoteSchema },
      { name: SaasWebhookEvent.name, schema: SaasWebhookEventSchema },
      { name: SaasChangeOrder.name, schema: SaasChangeOrderSchema },
      { name: SaasDunningAttempt.name, schema: SaasDunningAttemptSchema },
      { name: SaasPromoRedemption.name, schema: SaasPromoRedemptionSchema },
      { name: Tenant.name, schema: TenantSchema },
      { name: Branch.name, schema: BranchSchema },
      { name: CompanySettings.name, schema: CompanySettingsSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Lead.name, schema: LeadSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: RentalPackage.name, schema: RentalPackageSchema },
      { name: PlatformSettings.name, schema: PlatformSettingsSchema },
    ]),
  ],
  providers: [SaasPlanAdminService, SaasTenantBillingService, RazorpayService, CounterService],
  controllers: [SaasPlanAdminController, SaasTenantBillingController],
  exports: [SaasPlanAdminService, SaasTenantBillingService, RazorpayService],
})
export class SaasBillingModule {}

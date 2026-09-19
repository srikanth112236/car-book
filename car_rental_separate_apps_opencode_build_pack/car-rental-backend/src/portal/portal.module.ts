import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { Lead, LeadSchema } from '../crm/schemas/lead.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Invoice, InvoiceSchema } from '../finance/schemas/invoice.schema';
import { RewardTxn, RewardTxnSchema } from '../rewards/schemas/reward-txn.schema';
import { Referral, ReferralSchema } from '../rewards/schemas/referral.schema';
import { Offer, OfferSchema } from '../finance/schemas/offer.schema';
import { CompanySettings, CompanySettingsSchema } from '../settings/schemas/company-settings.schema';
import { StorageProvider } from '../uploads/storage.provider';
import { PortalService } from './portal.service';
import { PortalController } from './portal.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Customer.name, schema: CustomerSchema },
      { name: Lead.name, schema: LeadSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Invoice.name, schema: InvoiceSchema },
      { name: RewardTxn.name, schema: RewardTxnSchema },
      { name: Referral.name, schema: ReferralSchema },
      { name: Offer.name, schema: OfferSchema },
      { name: CompanySettings.name, schema: CompanySettingsSchema },
    ]),
  ],
  providers: [PortalService, StorageProvider],
  controllers: [PortalController],
})
export class PortalModule {}

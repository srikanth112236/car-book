import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Lead, LeadSchema } from './schemas/lead.schema';
import { Customer, CustomerSchema } from './schemas/customer.schema';
import { LeadActivity, LeadActivitySchema } from './schemas/lead-activity.schema';
import { FollowUp, FollowUpSchema } from './schemas/followup.schema';
import { CrmService } from './crm.service';
import { CrmController } from './crm.controller';
import { CounterService } from '../common/utils/counter.service';

import { User, UserSchema } from '../users/schemas/user.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Payment, PaymentSchema } from '../finance/schemas/payment.schema';
import { Campaign, CampaignSchema } from './schemas/campaign.schema';
import { CampaignsService } from './campaigns.service';
import { CampaignsController } from './campaigns.controller';
import { CustomerHealthSnapshot, CustomerHealthSnapshotSchema } from './schemas/customer-health-snapshot.schema';
import { CustomerSuccessService } from './customer-success.service';
import { SupportTicket, SupportTicketSchema } from '../superadmin/schemas/support-ticket.schema';
import { CustomerReview, CustomerReviewSchema } from '../portal/schemas/customer-review.schema';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Lead.name, schema: LeadSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: LeadActivity.name, schema: LeadActivitySchema },
      { name: FollowUp.name, schema: FollowUpSchema },
      { name: User.name, schema: UserSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: Campaign.name, schema: CampaignSchema },
      { name: CustomerHealthSnapshot.name, schema: CustomerHealthSnapshotSchema },
      { name: SupportTicket.name, schema: SupportTicketSchema },
      { name: CustomerReview.name, schema: CustomerReviewSchema },
    ]),
    NotificationsModule,
  ],
  providers: [CrmService, CampaignsService, CustomerSuccessService, CounterService],
  controllers: [CrmController, CampaignsController],
  exports: [CrmService, CampaignsService, CustomerSuccessService, MongooseModule],
})
export class CrmModule {}

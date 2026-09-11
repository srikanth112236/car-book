import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Lead, LeadSchema } from '../crm/schemas/lead.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { FollowUp, FollowUpSchema } from '../crm/schemas/followup.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import { Ride, RideSchema } from '../fleet/schemas/ride.schema';
import { Payment, PaymentSchema } from '../finance/schemas/payment.schema';
import { RewardTxn, RewardTxnSchema } from '../rewards/schemas/reward-txn.schema';
import { Referral, ReferralSchema } from '../rewards/schemas/referral.schema';
import { ReportsService } from './reports.service';
import { ReportsController } from './reports.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Booking.name, schema: BookingSchema },
      { name: Lead.name, schema: LeadSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: FollowUp.name, schema: FollowUpSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Driver.name, schema: DriverSchema },
      { name: Ride.name, schema: RideSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: RewardTxn.name, schema: RewardTxnSchema },
      { name: Referral.name, schema: ReferralSchema },
    ]),
  ],
  providers: [ReportsService],
  controllers: [ReportsController],
})
export class ReportsModule {}

import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Lead, LeadSchema } from '../crm/schemas/lead.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { FollowUp, FollowUpSchema } from '../crm/schemas/followup.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverSchema } from '../fleet/schemas/driver.schema';
import { FLEET_RIDE_MODEL, Ride, RideSchema } from '../fleet/schemas/ride.schema';
import { Payment, PaymentSchema } from '../finance/schemas/payment.schema';
import { Invoice, InvoiceSchema } from '../finance/schemas/invoice.schema';
import { Expense, ExpenseSchema } from '../finance/schemas/expense.schema';
import { RewardTxn, RewardTxnSchema } from '../rewards/schemas/reward-txn.schema';
import { Referral, ReferralSchema } from '../rewards/schemas/referral.schema';
import { CustomerSubscription, CustomerSubscriptionSchema } from '../subscriptions/schemas/customer-subscription.schema';
import { Branch, BranchSchema } from '../settings/schemas/branch.schema';
import { MaintenanceOrder, MaintenanceOrderSchema } from '../fleet/schemas/maintenance-order.schema';
import { FuelLog, FuelLogSchema } from '../fleet/schemas/fuel-log.schema';
import { Tyre, TyreSchema } from '../fleet/schemas/tyre.schema';
import { VehicleIncident, VehicleIncidentSchema } from '../fleet/schemas/vehicle-incident.schema';
import { FleetModule } from '../fleet/fleet.module';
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
      { name: FLEET_RIDE_MODEL, schema: RideSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: Invoice.name, schema: InvoiceSchema },
      { name: Expense.name, schema: ExpenseSchema },
      { name: RewardTxn.name, schema: RewardTxnSchema },
      { name: Referral.name, schema: ReferralSchema },
      { name: CustomerSubscription.name, schema: CustomerSubscriptionSchema },
      { name: Branch.name, schema: BranchSchema },
      { name: MaintenanceOrder.name, schema: MaintenanceOrderSchema },
      { name: FuelLog.name, schema: FuelLogSchema },
      { name: Tyre.name, schema: TyreSchema },
      { name: VehicleIncident.name, schema: VehicleIncidentSchema },
    ]),
    FleetModule,
  ],
  providers: [ReportsService],
  controllers: [ReportsController],
})
export class ReportsModule {}

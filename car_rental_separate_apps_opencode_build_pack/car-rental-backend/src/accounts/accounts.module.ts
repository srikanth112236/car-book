import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Account, AccountSchema } from './schemas/account.schema';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';
import { Vehicle, VehicleSchema } from '../fleet/schemas/vehicle.schema';
import { Booking, BookingSchema } from '../bookings/schemas/booking.schema';
import { Customer, CustomerSchema } from '../crm/schemas/customer.schema';
import { Payment, PaymentSchema } from '../finance/schemas/payment.schema';
import { WorkspaceMembership, WorkspaceMembershipSchema } from '../auth/schemas/workspace-membership.schema';
import { User, UserSchema } from '../users/schemas/user.schema';
import { AccountsService } from './accounts.service';
import { AccountsController } from './accounts.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Account.name, schema: AccountSchema },
      { name: Tenant.name, schema: TenantSchema },
      { name: Vehicle.name, schema: VehicleSchema },
      { name: Booking.name, schema: BookingSchema },
      { name: Customer.name, schema: CustomerSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: WorkspaceMembership.name, schema: WorkspaceMembershipSchema },
      { name: User.name, schema: UserSchema },
    ]),
  ],
  controllers: [AccountsController],
  providers: [AccountsService],
  exports: [AccountsService],
})
export class AccountsModule {}

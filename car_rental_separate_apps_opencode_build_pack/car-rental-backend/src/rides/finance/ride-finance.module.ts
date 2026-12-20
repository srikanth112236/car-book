import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RiderAvailability, RiderAvailabilitySchema } from '../../delivery/riders/schemas/rider-availability.schema';
import { RideAssignment, RideAssignmentSchema } from '../dispatch/schemas/ride-assignment.schema';
import { Ride, RideSchema } from '../rides/schemas/ride.schema';
import { RideDailyCounter, RideDailyCounterSchema } from './schemas/ride-daily-counter.schema';
import { RideFinancial, RideFinancialSchema } from './schemas/ride-financial.schema';
import { MobilityLedgerEntry, MobilityLedgerEntrySchema } from './schemas/mobility-ledger-entry.schema';
import { RiderComplianceState, RiderComplianceStateSchema } from '../compliance/schemas/rider-compliance-state.schema';
import { RideComplianceModule } from '../compliance/ride-compliance.module';
import { RideFinancialService } from './ride-financial.service';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RidePaymentService } from './ride-payment.service';
import { RideRefundService } from './ride-refund.service';

@Module({
  imports: [
    RideComplianceModule,
    MongooseModule.forFeature([
      { name: RideFinancial.name, schema: RideFinancialSchema },
      { name: RideDailyCounter.name, schema: RideDailyCounterSchema },
      { name: MobilityLedgerEntry.name, schema: MobilityLedgerEntrySchema },
      { name: RiderComplianceState.name, schema: RiderComplianceStateSchema },
      { name: Ride.name, schema: RideSchema },
      { name: RideAssignment.name, schema: RideAssignmentSchema },
      { name: RiderAvailability.name, schema: RiderAvailabilitySchema },
    ]),
  ],
  providers: [RideFinancialService, MobilityLedgerService, RidePaymentService, RideRefundService],
  exports: [RideFinancialService, MobilityLedgerService, RidePaymentService, RideRefundService, MongooseModule],
})
export class RideFinanceModule {}

import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RiderAvailability, RiderAvailabilitySchema } from '../../delivery/riders/schemas/rider-availability.schema';
import { Rider, RiderSchema } from '../../delivery/riders/schemas/rider.schema';
import { RideAssignment, RideAssignmentSchema } from '../dispatch/schemas/ride-assignment.schema';
import { Ride, RideSchema } from '../rides/schemas/ride.schema';
import { RideIdempotencyModule } from '../idempotency/ride-idempotency.module';
import { RideDailyCounter, RideDailyCounterSchema } from './schemas/ride-daily-counter.schema';
import { RideFinancial, RideFinancialSchema } from './schemas/ride-financial.schema';
import { RidePaymentIntent, RidePaymentIntentSchema } from './schemas/ride-payment-intent.schema';
import { MobilityLedgerEntry, MobilityLedgerEntrySchema } from './schemas/mobility-ledger-entry.schema';
import { RiderComplianceState, RiderComplianceStateSchema } from '../compliance/schemas/rider-compliance-state.schema';
import { RideComplianceModule } from '../compliance/ride-compliance.module';
import { RideFinancialService } from './ride-financial.service';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RidePaymentService } from './ride-payment.service';
import { RidePaymentIntentService } from './ride-payment-intent.service';
import { RidesPaymentProviderService } from './ride-payment-provider.service';
import { RidesUpiQrProviderService } from './ride-upi-qr.provider';
import { RideRefundService } from './ride-refund.service';
import { RideFinanceSummaryService } from './ride-finance-summary.service';
import { RideLedgerReconciliationService } from './ride-ledger-reconciliation.service';
import { RidePaymentReconciliationService } from './ride-payment-reconciliation.service';
import { RideLedgerAdminController } from './ride-ledger-admin.controller';
import { RiderLinkedAccount, RiderLinkedAccountSchema } from './schemas/rider-linked-account.schema';
import { RidesPayoutProviderService } from './ride-payout-provider';
import { RideLinkedAccountService } from './ride-linked-account.service';
import { RideLinkedAccountAdminController } from './ride-linked-account.admin.controller';
import { RideSettlementTransfer, RideSettlementTransferSchema } from './schemas/ride-settlement-transfer.schema';
import { RideSettlementTransferService } from './ride-settlement-transfer.service';
import { RideSettlementAdminController } from './ride-settlement.admin.controller';
import {
  RideSettlementProviderEntry,
  RideSettlementProviderEntrySchema,
} from './schemas/ride-settlement-provider-entry.schema';
import {
  RideSettlementBankCredit,
  RideSettlementBankCreditSchema,
} from './schemas/ride-settlement-bank-credit.schema';
import { RideSettlementReconciliationService } from './ride-settlement-reconciliation.service';
import {
  RideManualPayoutBatch,
  RideManualPayoutBatchSchema,
} from './schemas/ride-manual-payout-batch.schema';
import { RideManualPayoutService } from './ride-manual-payout.service';
import { RideLaunchGatingService } from './ride-launch-gating.service';
import { RideZone, RideZoneSchema } from '../zones/schemas/ride-zone.schema';

@Module({
  imports: [
    RideIdempotencyModule,
    RideComplianceModule,
    MongooseModule.forFeature([
      { name: RideFinancial.name, schema: RideFinancialSchema },
      { name: RidePaymentIntent.name, schema: RidePaymentIntentSchema },
      { name: RideDailyCounter.name, schema: RideDailyCounterSchema },
      { name: MobilityLedgerEntry.name, schema: MobilityLedgerEntrySchema },
      { name: RiderComplianceState.name, schema: RiderComplianceStateSchema },
      { name: Ride.name, schema: RideSchema },
      { name: RideAssignment.name, schema: RideAssignmentSchema },
      { name: RiderAvailability.name, schema: RiderAvailabilitySchema },
      { name: Rider.name, schema: RiderSchema },
      { name: RiderLinkedAccount.name, schema: RiderLinkedAccountSchema },
      { name: RideSettlementTransfer.name, schema: RideSettlementTransferSchema },
      { name: RideSettlementProviderEntry.name, schema: RideSettlementProviderEntrySchema },
      { name: RideSettlementBankCredit.name, schema: RideSettlementBankCreditSchema },
      { name: RideManualPayoutBatch.name, schema: RideManualPayoutBatchSchema },
      { name: RideZone.name, schema: RideZoneSchema },
    ]),
  ],
  controllers: [
    RideLedgerAdminController,
    RideLinkedAccountAdminController,
    RideSettlementAdminController,
  ],
  providers: [
    RidesPaymentProviderService,
    RidesUpiQrProviderService,
    RidesPayoutProviderService,
    RideLinkedAccountService,
    RideSettlementTransferService,
    RideSettlementReconciliationService,
    RideManualPayoutService,
    RideLaunchGatingService,
    RidePaymentIntentService,
    RideFinancialService,
    MobilityLedgerService,
    RidePaymentService,
    RideRefundService,
    RideFinanceSummaryService,
    RideLedgerReconciliationService,
    RidePaymentReconciliationService,
  ],
  exports: [
    RidesPaymentProviderService,
    RidesUpiQrProviderService,
    RidesPayoutProviderService,
    RideLinkedAccountService,
    RideSettlementTransferService,
    RideSettlementReconciliationService,
    RideManualPayoutService,
    RideLaunchGatingService,
    RidePaymentIntentService,
    RideFinancialService,
    MobilityLedgerService,
    RidePaymentService,
    RideRefundService,
    RideFinanceSummaryService,
    RideLedgerReconciliationService,
    RidePaymentReconciliationService,
    MongooseModule,
  ],
})
export class RideFinanceModule {}

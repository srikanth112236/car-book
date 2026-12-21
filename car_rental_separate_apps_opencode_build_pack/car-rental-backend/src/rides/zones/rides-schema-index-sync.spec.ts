import { RideRateCardSchema } from '../ratecards/schemas/ride-rate-card.schema';
import { RideQuoteSchema } from '../quotes/schemas/ride-quote.schema';
import { RideIdempotencyRecordSchema } from '../idempotency/schemas/ride-idempotency-record.schema';
import { RideSchema } from '../rides/schemas/ride.schema';
import { RideOfferSchema } from '../dispatch/schemas/ride-offer.schema';
import { RideAssignmentSchema } from '../dispatch/schemas/ride-assignment.schema';
import { RiderComplianceStateSchema } from '../compliance/schemas/rider-compliance-state.schema';
import { RideFinancialSchema } from '../finance/schemas/ride-financial.schema';
import { RidePaymentIntentSchema } from '../finance/schemas/ride-payment-intent.schema';
import { RideWebhookEventSchema } from '../webhooks/schemas/ride-webhook-event.schema';
import { RideDailyCounterSchema } from '../finance/schemas/ride-daily-counter.schema';
import { MobilityLedgerEntrySchema } from '../finance/schemas/mobility-ledger-entry.schema';
import { RideDisputeSchema } from '../disputes/schemas/ride-dispute.schema';
import { RideSafetyEventSchema } from '../safety/schemas/ride-safety-event.schema';
import { RideCustomerPreferenceSchema } from '../safety/schemas/ride-customer-preference.schema';
import { RiderLinkedAccountSchema } from '../finance/schemas/rider-linked-account.schema';
import { RideSettlementTransferSchema } from '../finance/schemas/ride-settlement-transfer.schema';
import { RideSettlementProviderEntrySchema } from '../finance/schemas/ride-settlement-provider-entry.schema';
import { RideSettlementBankCreditSchema } from '../finance/schemas/ride-settlement-bank-credit.schema';
import { RideManualPayoutBatchSchema } from '../finance/schemas/ride-manual-payout-batch.schema';
import { CustomerPassSchema } from '../pass/schemas/customer-pass.schema';
import { CustomerPassUsageSchema } from '../pass/schemas/customer-pass-usage.schema';
import { RidePenaltySchema } from '../penalties/schemas/ride-penalty.schema';
import { buildRideCollectionSpecs } from '../schemas/rides-index-manifest';
import { RideZoneSchema } from './schemas/ride-zone.schema';

function actualIndexes(schema: any) {
  return (schema.indexes() as Array<[Record<string, any>, Record<string, any>]>).map(([key, options]) => ({
    name: options.name,
    key,
    unique: Boolean(options.unique),
    partialFilterExpression: options.partialFilterExpression,
    expireAfterSeconds: options.expireAfterSeconds,
  }));
}

function assertSchemaMatchesManifest(schema: any, collectionName: string) {
  const manifest = buildRideCollectionSpecs({}).find((spec) => spec.name === collectionName)!;
  expect(schema.get('collection') ?? schema.options?.collection).toBe(collectionName);
  const actual = actualIndexes(schema);
  expect(actual).toHaveLength(manifest.indexes.length);
  for (const expected of manifest.indexes) {
    const found = actual.find((index) => index.name === expected.name);
    expect({ collection: collectionName, index: expected.name, present: Boolean(found) }).toEqual({
      collection: collectionName,
      index: expected.name,
      present: true,
    });
    expect(found!.key).toEqual(expected.key);
    expect(found!.unique).toBe(Boolean(expected.unique));
    expect(found!.partialFilterExpression).toEqual(expected.partialFilterExpression);
    expect(found!.expireAfterSeconds).toBe(expected.expireAfterSeconds);
  }
}

describe('rides mongoose schema index sync with manifest (Phase 1.1)', () => {
  it('RideZone schema uses collection ridezones with manifest-matching indexes', () => {
    assertSchemaMatchesManifest(RideZoneSchema, 'ridezones');
  });

  it('RideIdempotencyRecord schema uses collection ride_idempotency_keys with TTL + unique key', () => {
    assertSchemaMatchesManifest(RideIdempotencyRecordSchema, 'ride_idempotency_keys');
  });

  it('RideRateCard schema uses collection ride_ratecards with manifest-matching indexes', () => {
    assertSchemaMatchesManifest(RideRateCardSchema, 'ride_ratecards');
  });

  it('RideQuote schema uses collection ride_quotes with manifest-matching indexes + TTL', () => {
    assertSchemaMatchesManifest(RideQuoteSchema, 'ride_quotes');
  });

  it('Ride schema uses collection rides with manifest-matching indexes', () => {
    assertSchemaMatchesManifest(RideSchema, 'rides');
  });

  it('RideOffer schema uses collection ride_offers with manifest-matching indexes', () => {
    assertSchemaMatchesManifest(RideOfferSchema, 'ride_offers');
  });

  it('RideAssignment schema uses collection ride_assignments with manifest partial unique indexes', () => {
    assertSchemaMatchesManifest(RideAssignmentSchema, 'ride_assignments');
  });

  it('RiderComplianceState schema uses collection rider_compliance_states with manifest indexes', () => {
    assertSchemaMatchesManifest(RiderComplianceStateSchema, 'rider_compliance_states');
  });

  it('RideFinancial schema uses collection ride_financials with manifest indexes', () => {
    assertSchemaMatchesManifest(RideFinancialSchema, 'ride_financials');
  });

  it('RidePaymentIntent schema uses collection ride_payment_intents with manifest indexes', () => {
    assertSchemaMatchesManifest(RidePaymentIntentSchema, 'ride_payment_intents');
  });

  it('RideWebhookEvent schema uses collection ride_webhook_events with manifest indexes', () => {
    assertSchemaMatchesManifest(RideWebhookEventSchema, 'ride_webhook_events');
  });

  it('RideDailyCounter schema uses collection ride_daily_counters with manifest indexes', () => {
    assertSchemaMatchesManifest(RideDailyCounterSchema, 'ride_daily_counters');
  });

  it('MobilityLedgerEntry schema uses collection mobility_ledger_entries with manifest indexes', () => {
    assertSchemaMatchesManifest(MobilityLedgerEntrySchema, 'mobility_ledger_entries');
  });

  it('RideDispute schema uses collection ride_disputes with manifest indexes', () => {
    assertSchemaMatchesManifest(RideDisputeSchema, 'ride_disputes');
  });

  it('RideSafetyEvent schema uses collection ride_safety_events with manifest indexes (Phase 6.5)', () => {
    assertSchemaMatchesManifest(RideSafetyEventSchema, 'ride_safety_events');
  });

  it('RideCustomerPreference schema uses collection ride_customer_preferences with manifest index (Phase 6.5)', () => {
    assertSchemaMatchesManifest(RideCustomerPreferenceSchema, 'ride_customer_preferences');
  });

  it('RiderLinkedAccount schema uses collection rider_linked_accounts with manifest indexes', () => {
    assertSchemaMatchesManifest(RiderLinkedAccountSchema, 'rider_linked_accounts');
  });

  it('RideSettlementTransfer schema uses collection settlement_transfers with manifest indexes (Phase 5.3)', () => {
    assertSchemaMatchesManifest(RideSettlementTransferSchema, 'settlement_transfers');
  });

  it('RideSettlementProviderEntry schema uses collection settlement_provider_report_entries with manifest indexes (Phase 5.5)', () => {
    assertSchemaMatchesManifest(
      RideSettlementProviderEntrySchema,
      'settlement_provider_report_entries',
    );
  });

  it('RideSettlementBankCredit schema uses collection settlement_bank_credits with manifest indexes (Phase 5.5)', () => {
    assertSchemaMatchesManifest(RideSettlementBankCreditSchema, 'settlement_bank_credits');
  });

  it('RideManualPayoutBatch schema uses collection settlement_manual_payout_batches with manifest indexes (Phase 5.6)', () => {
    assertSchemaMatchesManifest(RideManualPayoutBatchSchema, 'settlement_manual_payout_batches');
  });

  it('RidePenalty schema uses collection ride_penalties with manifest indexes (Phase 6.3)', () => {
    assertSchemaMatchesManifest(RidePenaltySchema, 'ride_penalties');
  });

  it('CustomerPass schema uses collection customer_passes with manifest indexes (Phase 6.1)', () => {
    assertSchemaMatchesManifest(CustomerPassSchema, 'customer_passes');
  });

  it('CustomerPassUsage schema uses collection customer_pass_usages with manifest indexes (Phase 6.1)', () => {
    assertSchemaMatchesManifest(CustomerPassUsageSchema, 'customer_pass_usages');
  });
});

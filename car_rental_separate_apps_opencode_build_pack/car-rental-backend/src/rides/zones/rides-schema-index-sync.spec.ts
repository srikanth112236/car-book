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
import { CustomerPassTrialSchema } from '../pass/schemas/customer-pass-trial.schema';
import { CustomerPassAutopaySchema } from '../pass/schemas/customer-pass-autopay.schema';
import { RidePenaltySchema } from '../penalties/schemas/ride-penalty.schema';
import { buildRideCollectionSpecs } from '../schemas/rides-index-manifest';
import { RideZoneSchema } from './schemas/ride-zone.schema';
import { RidePayoutRequestSchema } from '../finance/schemas/rider-payout-request.schema';
import { RidePayoutScheduleSchema } from '../finance/schemas/rider-payout-schedule.schema';
import { RideCompanyRevenueEntrySchema } from '../finance/schemas/ride-company-revenue-entry.schema';
import { NotificationDeliverySchema } from '../../push/schemas/notification-delivery.schema';
import { RiderAdvanceSchema } from '../advances/schemas/rider-advance.schema';
import { RideSupportTicketSchema } from '../support/schemas/ride-support-ticket.schema';
import { LoyaltyProfileSchema } from '../loyalty/schemas/loyalty-profile.schema';
import { EngagementPushLogSchema } from '../engagement/schemas/engagement-push-log.schema';
import { EngagementMuteRuleSchema } from '../engagement/schemas/engagement-mute-rule.schema';
import { EngagementTemplateConfigSchema } from '../engagement/schemas/engagement-template-config.schema';
import { InAppNotificationSchema } from '../engagement/schemas/in-app-notification.schema';
import { RideRecurringScheduleSchema } from '../engagement/schemas/ride-recurring-schedule.schema';
import { SmsFallbackLogSchema } from '../engagement/schemas/sms-fallback-log.schema';
import { ReferralCodeSchema } from '../referrals/schemas/referral-code.schema';
import { ReferralEventSchema } from '../referrals/schemas/referral-event.schema';
import { RideSplitPlanSchema } from '../split/schemas/ride-split-plan.schema';
import { RideSplitInviteSchema } from '../split/schemas/ride-split-invite.schema';
import { CombinedBookingSchema } from '../combined/schemas/combined-booking.schema';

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

  it('RidePayoutRequest schema uses collection rider_payout_requests with manifest indexes (P1.1)', () => {
    assertSchemaMatchesManifest(RidePayoutRequestSchema, 'rider_payout_requests');
  });

  it('RidePayoutSchedule schema uses collection rider_payout_schedules with manifest indexes (P1.1)', () => {
    assertSchemaMatchesManifest(RidePayoutScheduleSchema, 'rider_payout_schedules');
  });

  it('RideCompanyRevenueEntry schema uses collection ride_company_revenue_entries with manifest indexes', () => {
    assertSchemaMatchesManifest(RideCompanyRevenueEntrySchema, 'ride_company_revenue_entries');
  });

  it('NotificationDelivery schema uses collection notification_deliveries with manifest indexes', () => {
    assertSchemaMatchesManifest(NotificationDeliverySchema, 'notification_deliveries');
  });

  it('ReferralCode schema uses collection referral_codes with manifest indexes (P1.2)', () => {
    assertSchemaMatchesManifest(ReferralCodeSchema, 'referral_codes');
  });

  it('ReferralEvent schema uses collection referral_events with manifest indexes (P1.2)', () => {
    assertSchemaMatchesManifest(ReferralEventSchema, 'referral_events');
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

  it('CustomerPassTrial schema uses collection customer_pass_trials with manifest indexes (P1.5)', () => {
    assertSchemaMatchesManifest(CustomerPassTrialSchema, 'customer_pass_trials');
  });

  it('CustomerPassAutopay schema uses collection customer_pass_autopays with manifest indexes (P1.5)', () => {
    assertSchemaMatchesManifest(CustomerPassAutopaySchema, 'customer_pass_autopays');
  });

  it('RideSplitPlan schema uses collection ride_split_plans with manifest indexes (P2.1)', () => {
    assertSchemaMatchesManifest(RideSplitPlanSchema, 'ride_split_plans');
  });

  it('RideSplitInvite schema uses collection ride_split_invites with manifest indexes (P2.1)', () => {
    assertSchemaMatchesManifest(RideSplitInviteSchema, 'ride_split_invites');
  });

  it('CombinedBooking schema uses collection combined_bookings with manifest indexes (P2.2)', () => {
    assertSchemaMatchesManifest(CombinedBookingSchema, 'combined_bookings');
  });

  it('RiderAdvance schema uses collection rider_advances with manifest indexes (P2.3)', () => {
    assertSchemaMatchesManifest(RiderAdvanceSchema, 'rider_advances');
  });

  it('RideSupportTicket schema uses collection ride_support_tickets with manifest indexes (P2.4)', () => {
    assertSchemaMatchesManifest(RideSupportTicketSchema, 'ride_support_tickets');
  });

  it('LoyaltyProfile schema uses collection loyalty_profiles with manifest indexes (P2.5)', () => {
    assertSchemaMatchesManifest(LoyaltyProfileSchema, 'loyalty_profiles');
  });

  it('EngagementPushLog schema uses collection engagement_push_logs with manifest indexes (Phase 1)', () => {
    assertSchemaMatchesManifest(EngagementPushLogSchema, 'engagement_push_logs');
  });

  it('EngagementMuteRule schema uses collection engagement_mute_rules with manifest indexes (Phase 1)', () => {
    assertSchemaMatchesManifest(EngagementMuteRuleSchema, 'engagement_mute_rules');
  });

  it('EngagementTemplateConfig schema uses collection engagement_template_configs with manifest indexes (Phase 1)', () => {
    assertSchemaMatchesManifest(EngagementTemplateConfigSchema, 'engagement_template_configs');
  });

  it('InAppNotification schema uses collection in_app_notifications with manifest indexes (Phase 1)', () => {
    assertSchemaMatchesManifest(InAppNotificationSchema, 'in_app_notifications');
  });

  it('RideRecurringSchedule schema uses collection ride_recurring_schedules with manifest indexes (Phase 1)', () => {
    assertSchemaMatchesManifest(RideRecurringScheduleSchema, 'ride_recurring_schedules');
  });

  it('SmsFallbackLog schema uses collection sms_fallback_logs with manifest indexes (Phase 1)', () => {
    assertSchemaMatchesManifest(SmsFallbackLogSchema, 'sms_fallback_logs');
  });
});

import { RIDE_ACTIVE_ASSIGNMENT_STATUSES } from '../contracts/ride-domain';

/**
 * Local Rides data/index migration manifest - Phase 0.4.
 *
 * Single source of truth for:
 * - collection names (later Mongoose schemas must pass `{ collection: name }`)
 * - index names/definitions, including anti-double-booking unique partial indexes
 * - TTL / retention policy for quotes and idempotency records
 * - rollback operations (scripts/rides-migrations.js)
 *
 * Partial filter expressions use equality-style fields only (boolean flags) so
 * they are portable across MongoDB versions; the state machine must maintain
 * `isActive=true` on `ride_assignments` exactly while the assignment status is
 * one of RIDE_ACTIVE_ASSIGNMENT_STATUSES.
 *
 * No Mongoose schemas/controllers exist yet; this manifest locks the planned
 * collections so Phase 1+ schema work must conform and runs through the
 * migration runner/lint spec.
 */
export type RideIndexDirection = 1 | -1 | '2dsphere';

export interface RideIndexSpec {
  name: string;
  key: Record<string, RideIndexDirection>;
  unique?: boolean;
  partialFilterExpression?: Record<string, unknown>;
  expireAfterSeconds?: number;
  purpose: string;
}

export interface RideCollectionSpec {
  name: string;
  domain: 'rides' | 'rider' | 'customer' | 'settlement';
  tenantScoped: boolean;
  indexes: RideIndexSpec[];
  retention: string;
  notes?: string;
}

export const RIDES_MIGRATION_ID = 'rides-phase0-2026-12-20';

export const RIDE_QUOTE_RETENTION_DAYS_DEFAULT = 90;
export const RIDE_QUOTE_RETENTION_DAYS_MAX = 365;
export const RIDE_IDEMPOTENCY_TTL_HOURS_DEFAULT = 24;
export const RIDE_IDEMPOTENCY_TTL_HOURS_MIN = 1;
export const RIDE_IDEMPOTENCY_TTL_HOURS_MAX = 168;

function parsePositiveInt(raw: unknown): number | null {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function resolveRideQuoteRetentionDays(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = parsePositiveInt(env?.RIDE_QUOTE_RETENTION_DAYS);
  if (parsed === null) return RIDE_QUOTE_RETENTION_DAYS_DEFAULT;
  return Math.min(parsed, RIDE_QUOTE_RETENTION_DAYS_MAX);
}

export function resolveRideIdempotencyTtlHours(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.RIDE_IDEMPOTENCY_TTL_HOURS;
  if (raw === undefined || raw === null || String(raw).trim() === '') return RIDE_IDEMPOTENCY_TTL_HOURS_DEFAULT;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return RIDE_IDEMPOTENCY_TTL_HOURS_DEFAULT;
  return Math.min(RIDE_IDEMPOTENCY_TTL_HOURS_MAX, Math.max(RIDE_IDEMPOTENCY_TTL_HOURS_MIN, parsed));
}

export function buildRideCollectionSpecs(env: NodeJS.ProcessEnv = process.env): RideCollectionSpec[] {
  const quoteRetentionDays = resolveRideQuoteRetentionDays(env);
  const idempotencyTtlHours = resolveRideIdempotencyTtlHours(env);
  const activeStatuses = RIDE_ACTIVE_ASSIGNMENT_STATUSES.join(', ');

  return [
    // ---------------------------------------------------------------------
    // Zone capability config
    // ---------------------------------------------------------------------
    {
      name: 'ridezones',
      domain: 'rides',
      tenantScoped: true,
      retention: 'Operational config; retained while active + 2 years audit.',
      indexes: [
        { name: 'ux_ridezones_company_zone', key: { companyId: 1, zoneId: 1 }, unique: true, purpose: 'Zone id unique per company' },
        { name: 'ix_ridezones_company_active', key: { companyId: 1, active: 1 }, purpose: 'Active ride zone lookup per tenant' },
        { name: 'ix_ridezones_company_pincodes', key: { companyId: 1, pincodes: 1 }, purpose: 'Pincode -> serviceable ride zones lookup' },
        { name: 'ix_ridezones_company_city_tier', key: { companyId: 1, city: 1, tier: 1 }, purpose: 'City/tier capability config listing' },
      ],
    },
    // ---------------------------------------------------------------------
    // Versioned rate cards
    // ---------------------------------------------------------------------
    {
      name: 'ride_ratecards',
      domain: 'rides',
      tenantScoped: true,
      retention: 'Versioned config never deleted; issued quotes keep their own immutable rate-card snapshot.',
      indexes: [
        {
          name: 'ux_ride_ratecards_company_ratecard_version',
          key: { companyId: 1, rateCardId: 1, version: 1 },
          unique: true,
          purpose: 'One row per rate card version per tenant',
        },
        {
          name: 'ix_ride_ratecards_zone_class_active',
          key: { companyId: 1, zoneId: 1, vehicleClass: 1, active: 1, effectiveFrom: -1 },
          purpose: 'Resolve active rate card for zone + vehicle class',
        },
        {
          name: 'ix_ride_ratecards_tier_class_active',
          key: { companyId: 1, cityTier: 1, vehicleClass: 1, active: 1 },
          purpose: 'Resolve tier preset rate cards (Tier 1/2/3)',
        },
      ],
    },
    // ---------------------------------------------------------------------
    // Quotes (signed, single-use token)
    // ---------------------------------------------------------------------
    {
      name: 'ride_quotes',
      domain: 'rides',
      tenantScoped: true,
      retention: `Quote TTL is 300s default (max 600s); rows purged by TTL ${quoteRetentionDays} days after expiresAt (RIDE_QUOTE_RETENTION_DAYS override, max ${RIDE_QUOTE_RETENTION_DAYS_MAX}).`,
      indexes: [
        { name: 'ux_ride_quotes_quote_id', key: { quoteId: 1 }, unique: true, purpose: 'Quote lookup / one-use consumption by id' },
        { name: 'ux_ride_quotes_token_hash', key: { tokenHash: 1 }, unique: true, purpose: 'Signed quote token hash lookup (raw token never stored)' },
        { name: 'ix_ride_quotes_company_created', key: { companyId: 1, createdAt: -1 }, purpose: 'Tenant quote audit listing' },
        {
          name: 'ttl_ride_quotes_expires_at',
          key: { expiresAt: 1 },
          expireAfterSeconds: quoteRetentionDays * 86400,
          purpose: 'TTL purge of old quote rows after expiry + retention window',
        },
      ],
    },
    // ---------------------------------------------------------------------
    // Ride lifecycle
    // ---------------------------------------------------------------------
    {
      name: 'rides',
      domain: 'rides',
      tenantScoped: true,
      retention: 'Ride records retained 8 years for finance/dispute/audit; closed rides may be archived per retention policy.',
      notes: 'Status values come from RIDE_STATUSES; active assignment statuses are: ' + activeStatuses + '.',
      indexes: [
        { name: 'ux_rides_ride_id', key: { rideId: 1 }, unique: true, purpose: 'Global ride lookup by id' },
        { name: 'ix_rides_company_status_created', key: { companyId: 1, status: 1, createdAt: -1 }, purpose: 'Tenant ride listing by status' },
        { name: 'ix_rides_company_customer_created', key: { companyId: 1, customerId: 1, createdAt: -1 }, purpose: 'Customer ride history' },
        { name: 'ix_rides_zone_status', key: { zoneId: 1, status: 1 }, purpose: 'Live ops rides board by zone/status' },
        { name: 'ix_rides_assigned_rider_status', key: { 'assignment.riderId': 1, status: 1 }, purpose: 'Active ride lookup for a driver' },
        { name: 'ix_rides_company_status_scheduled', key: { companyId: 1, status: 1, scheduledAt: 1 }, purpose: 'Scheduled-ride promotion/reminder scans (P1.3)' },
        { name: 'ix_rides_company_created', key: { companyId: 1, createdAt: -1 }, purpose: 'Tenant ride audit timeline' },
      ],
    },
    // ---------------------------------------------------------------------
    // Dispatch offers + assignments
    // ---------------------------------------------------------------------
    {
      name: 'ride_offers',
      domain: 'rides',
      tenantScoped: true,
      retention: 'Offer/dispatch evidence kept 90 days for dispute/audit, then purged by scheduled job.',
      indexes: [
        { name: 'ux_ride_offers_offer_id', key: { offerId: 1 }, unique: true, purpose: 'Offer lookup and atomic accept claim' },
        { name: 'ix_ride_offers_ride_status', key: { rideId: 1, status: 1 }, purpose: 'Offers per ride / sibling cancellation' },
        { name: 'ix_ride_offers_rider_status', key: { riderId: 1, status: 1 }, purpose: 'Active offers for a driver' },
        { name: 'ix_ride_offers_expires_at', key: { expiresAt: 1 }, purpose: 'Offer expiry sweeps' },
      ],
    },
    {
      name: 'ride_assignments',
      domain: 'rides',
      tenantScoped: true,
      retention: 'Assignment + lease history retained 2 years after terminal status for audit/disputes.',
      notes:
        'State machine must keep isActive=true while status is one of RIDE_ACTIVE_ASSIGNMENT_STATUSES (' +
        activeStatuses +
        '); unique partial indexes enforce at most one active ride, one active rider and one active vehicle.',
      indexes: [
        { name: 'ux_ride_assignments_assignment_id', key: { assignmentId: 1 }, unique: true, purpose: 'Assignment lookup / lease checks' },
        {
          name: 'ux_ride_assignments_active_ride',
          key: { rideId: 1 },
          unique: true,
          partialFilterExpression: { isActive: true },
          purpose: 'Zero double-booking: at most one active assignment per ride',
        },
        {
          name: 'ux_ride_assignments_active_rider',
          key: { riderId: 1 },
          unique: true,
          partialFilterExpression: { isActive: true },
          purpose: 'Zero double-booking: at most one active ride per driver',
        },
        {
          name: 'ux_ride_assignments_active_vehicle',
          key: { vehicleId: 1 },
          unique: true,
          partialFilterExpression: { isActive: true },
          purpose: 'Zero double-booking: at most one active ride per vehicle',
        },
        { name: 'ix_ride_assignments_ride_created', key: { rideId: 1, createdAt: -1 }, purpose: 'Assignment history for a ride' },
        { name: 'ix_ride_assignments_rider_created', key: { riderId: 1, createdAt: -1 }, purpose: 'Assignment history for a driver' },
      ],
    },
    // ---------------------------------------------------------------------
    // Financial record + append-only ledger + slab counter
    // ---------------------------------------------------------------------
    {
      name: 'ride_financials',
      domain: 'rides',
      tenantScoped: true,
      retention:
        'Immutable per-ride financial snapshot retained 8 years for finance/tax/dispute; corrections only via reversing ledger entries, never edits.',
      indexes: [
        { name: 'ux_ride_financials_ride_id', key: { rideId: 1 }, unique: true, purpose: 'Exactly one immutable financial record per completed ride' },
        { name: 'ix_ride_financials_company_completed', key: { companyId: 1, completedAt: -1 }, purpose: 'Tenant finance listing by completion time' },
        { name: 'ix_ride_financials_company_rider_completed', key: { companyId: 1, riderId: 1, completedAt: -1 }, purpose: 'Rider earnings statements / period summaries' },
        { name: 'ix_ride_financials_company_mode_status', key: { companyId: 1, paymentMode: 1, paymentStatus: 1 }, purpose: 'Payment mode/status reconciliation filters' },
        { name: 'ix_ride_financials_rider_istday', key: { riderId: 1, istDayKey: 1 }, purpose: 'Per-driver IST day slab/commission audit' },
      ],
    },
    {
      name: 'ride_payment_intents',
      domain: 'rides',
      tenantScoped: true,
      retention:
        'Per-ride payment intent/order records retained 8 years for finance/tax/chargeback audit; no card or bank data is stored.',
      indexes: [
        { name: 'ux_ride_payment_intents_intent_id', key: { intentId: 1 }, unique: true, purpose: 'Payment intent lookup / idempotent creation' },
        {
          name: 'ux_ride_payment_intents_company_ride_mode',
          key: { companyId: 1, rideId: 1, mode: 1 },
          unique: true,
          purpose: 'Exactly one payment intent per ride + payment mode',
        },
        { name: 'ix_ride_payment_intents_provider_order', key: { providerOrderId: 1 }, purpose: 'Webhook/provider order correlation' },
        { name: 'ix_ride_payment_intents_company_ride', key: { companyId: 1, rideId: 1 }, purpose: 'All payment intents for a ride' },
        { name: 'ix_ride_payment_intents_company_status', key: { companyId: 1, status: 1 }, purpose: 'Tenant payment intent status reconciliation/listing' },
      ],
    },
    {
      name: 'ride_webhook_events',
      domain: 'rides',
      tenantScoped: true,
      retention:
        'Signed webhook event dedupe/queue/DLQ records retained 8 years for finance/chargeback audit; no card or bank data is stored, payloads are bounded and raw signatures are never persisted.',
      indexes: [
        {
          name: 'ux_ride_webhook_events_dedupe_key',
          key: { dedupeKey: 1 },
          unique: true,
          purpose: 'Exactly-once webhook ingestion per signature scheme + provider event id',
        },
        { name: 'ix_ride_webhook_events_event_id', key: { eventId: 1 }, purpose: 'Replay/audit lookup by provider event id' },
        {
          name: 'ix_ride_webhook_events_status_next_attempt',
          key: { status: 1, nextAttemptAt: 1, createdAt: 1 },
          purpose: 'Durable queue claim of due queued/failed/deferred events',
        },
        {
          name: 'ix_ride_webhook_events_company_status',
          key: { companyId: 1, status: 1, createdAt: -1 },
          purpose: 'Tenant webhook ops listing (DLQ/failed filters)',
        },
        {
          name: 'ix_ride_webhook_events_company_ride',
          key: { companyId: 1, rideId: 1, createdAt: -1 },
          purpose: 'All webhook deliveries for a ride (support/disputes)',
        },
        { name: 'ix_ride_webhook_events_provider_order', key: { providerOrderId: 1 }, purpose: 'Correlate deliveries to payment intent/order' },
        { name: 'ix_ride_webhook_events_status_dead', key: { status: 1, deadLetteredAt: 1 }, purpose: 'Dead-letter queue sweep and replay tool' },
      ],
    },
    {
      name: 'mobility_ledger_entries',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Append-only money ledger retained 8 years for tax/audit; entries are never updated or deleted (reversal entries only).',
      indexes: [
        { name: 'ux_mobility_ledger_entries_entry_id', key: { entryId: 1 }, unique: true, purpose: 'Ledger entry lookup / idempotent append' },
        {
          name: 'ux_mobility_ledger_entries_idempotency',
          key: { riderId: 1, referenceType: 1, referenceId: 1, type: 1 },
          unique: true,
          purpose: 'Exactly-once ledger posting per rider/reference/type (replay-safe)',
        },
        { name: 'ix_mobility_ledger_entries_company_rider_occurred', key: { companyId: 1, riderId: 1, occurredAt: -1 }, purpose: 'Rider ledger statements / balance derivation' },
        { name: 'ix_mobility_ledger_entries_company_ride', key: { companyId: 1, rideId: 1 }, purpose: 'All ledger entries for a ride (support/disputes)' },
        { name: 'ix_mobility_ledger_entries_company_type_occurred', key: { companyId: 1, type: 1, occurredAt: -1 }, purpose: 'Finance reconciliation by entry type' },
      ],
    },
    {
      name: 'ride_daily_counters',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Daily per-driver counters (slab position, online share window) kept 2 years for audit then purged.',
      indexes: [
        {
          name: 'ux_ride_daily_counters_rider_day',
          key: { riderId: 1, istDayKey: 1 },
          unique: true,
          purpose: 'Atomic per-rider per-IST-day slab position and online counters',
        },
        { name: 'ix_ride_daily_counters_company_day', key: { companyId: 1, istDayKey: 1 }, purpose: 'Tenant day-level driver activity summaries' },
      ],
    },
    // ---------------------------------------------------------------------
    // Rider compliance state
    // ---------------------------------------------------------------------
    {
      name: 'rider_compliance_states',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Current policy/dues summary retained while rider active + 2 years audit; history lives in the append-only ledger.',
      indexes: [
        { name: 'ux_rider_compliance_states_company_rider', key: { companyId: 1, riderId: 1 }, unique: true, purpose: 'One compliance state row per rider' },
        { name: 'ix_rider_compliance_states_company_policy', key: { companyId: 1, paymentPolicy: 1 }, purpose: 'Find ONLINE_ONLY / standard drivers for ops' },
        { name: 'ix_rider_compliance_states_company_updated', key: { companyId: 1, updatedAt: -1 }, purpose: 'Compliance review audit listing' },
      ],
    },
    // ---------------------------------------------------------------------
    // Driver penalties + appeals (Phase 6.3)
    // ---------------------------------------------------------------------
    {
      name: 'ride_penalties',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Driver penalty + appeal records retained 8 years for finance/tax and dispute audit; ledger debits/reversals are append-only.',
      notes: 'State machine: applied -> appealed -> upheld|waived; one penalty per (companyId, rideId, type) via unique penaltyKey.',
      indexes: [
        { name: 'ux_ride_penalties_penalty_id', key: { penaltyId: 1 }, unique: true, purpose: 'Penalty lookup by deterministic id' },
        { name: 'ux_ride_penalties_dedupe_key', key: { penaltyKey: 1 }, unique: true, purpose: 'One penalty per company/ride/type (idempotent apply)' },
        {
          name: 'ix_ride_penalties_company_rider_status_created',
          key: { companyId: 1, riderId: 1, status: 1, createdAt: -1 },
          purpose: 'Rider penalty list and appeal-state lookups',
        },
        {
          name: 'ix_ride_penalties_company_status_created',
          key: { companyId: 1, status: 1, createdAt: -1 },
          purpose: 'Admin penalty/appeal queue listing by status',
        },
      ],
    },
    // ---------------------------------------------------------------------
    // Customer pass
    // ---------------------------------------------------------------------
    {
      name: 'customer_passes',
      domain: 'customer',
      tenantScoped: true,
      retention: 'Pass billing/entitlement records retained 8 years for tax/audit; active entitlement state while currently valid.',
      notes: 'State machine must keep isActive=true only for the single currently valid pass per customer.',
      indexes: [
        { name: 'ux_customer_passes_pass_id', key: { passId: 1 }, unique: true, purpose: 'Pass lookup' },
        {
          name: 'ux_customer_passes_active_customer',
          key: { companyId: 1, customerId: 1 },
          unique: true,
          partialFilterExpression: { isActive: true },
          purpose: 'At most one active Kwiqdo Pass per customer',
        },
        { name: 'ix_customer_passes_company_customer_created', key: { companyId: 1, customerId: 1, createdAt: -1 }, purpose: 'Customer pass history / invoices' },
        { name: 'ix_customer_passes_company_status_period_end', key: { companyId: 1, status: 1, periodEnd: 1 }, purpose: 'Renewal/expiry sweeps by status/period end' },
      ],
    },
    {
      name: 'customer_pass_usages',
      domain: 'customer',
      tenantScoped: true,
      retention:
        'Kwiqdo Pass per-IST-month usage counters + idempotency references retained 8 years for pass/finance audit; never stores payment card data.',
      indexes: [
        {
          name: 'ux_customer_pass_usages_usage_id',
          key: { usageId: 1 },
          unique: true,
          purpose: 'Deterministic monthly usage row lookup / idempotent upsert',
        },
        {
          name: 'ux_customer_pass_usages_company_customer_month',
          key: { companyId: 1, customerId: 1, istMonthKey: 1 },
          unique: true,
          purpose: 'One usage counter row per customer per IST calendar month',
        },
        {
          name: 'ix_customer_pass_usages_company_month_updated',
          key: { companyId: 1, istMonthKey: 1, updatedAt: -1 },
          purpose: 'Tenant monthly pass usage reporting',
        },
      ],
    },
    {
      name: 'customer_pass_trials',
      domain: 'customer',
      tenantScoped: true,
      retention:
        'Kwiqdo Pass trial eligibility + lifecycle retained 8 years for finance/audit; one lifetime trial claim per customer.',
      indexes: [
        { name: 'ux_customer_pass_trials_trial_id', key: { trialId: 1 }, unique: true, purpose: 'Trial row lookup' },
        {
          name: 'ux_customer_pass_trials_customer',
          key: { companyId: 1, customerId: 1 },
          unique: true,
          purpose: 'One lifetime trial claim per customer',
        },
        { name: 'ix_customer_pass_trials_company_pass', key: { companyId: 1, passId: 1 }, purpose: 'Trial <-> pass lifecycle sync' },
        { name: 'ix_customer_pass_trials_status_period_end', key: { status: 1, periodEnd: 1 }, purpose: 'Trial expiry sweep' },
      ],
    },
    {
      name: 'customer_pass_autopays',
      domain: 'customer',
      tenantScoped: true,
      retention:
        'Kwiqdo Pass UPI autopay mandate + verified charge history retained 8 years for finance/tax/audit; never stores UPI VPA or bank/card credentials.',
      indexes: [
        { name: 'ux_customer_pass_autopays_autopay_id', key: { autopayId: 1 }, unique: true, purpose: 'Autopay mandate lookup' },
        {
          name: 'ux_customer_pass_autopays_live_customer',
          key: { companyId: 1, customerId: 1 },
          unique: true,
          partialFilterExpression: { isLive: true },
          purpose: 'At most one live (pending/active) autopay mandate per customer',
        },
        {
          name: 'ix_customer_pass_autopays_company_customer_created',
          key: { companyId: 1, customerId: 1, createdAt: -1 },
          purpose: 'Customer autopay history',
        },
        {
          name: 'ix_customer_pass_autopays_provider_subscription',
          key: { providerSubscriptionId: 1 },
          purpose: 'Webhook correlation by provider subscription id',
        },
        {
          name: 'ix_customer_pass_autopays_status_next_charge',
          key: { status: 1, nextChargeAt: 1 },
          purpose: 'Autopay renewal/dunning sweeps',
        },
      ],
    },
    {
      name: 'ride_split_plans',
      domain: 'rides',
      tenantScoped: true,
      retention: 'Split-fare plans + share payments retained 8 years for finance/tax/dispute audit; stores phone hashes only.',
      indexes: [
        { name: 'ux_ride_split_plans_split_id', key: { splitId: 1 }, unique: true, purpose: 'Split plan lookup' },
        { name: 'ux_ride_split_plans_company_ride', key: { companyId: 1, rideId: 1 }, unique: true, purpose: 'One split plan per ride' },
        { name: 'ix_ride_split_plans_company_customer_created', key: { companyId: 1, customerId: 1, createdAt: -1 }, purpose: 'Customer split history' },
        { name: 'ix_ride_split_plans_status_expires', key: { status: 1, expiresAt: 1 }, purpose: 'Split plan expiry sweep' },
      ],
    },
    {
      name: 'ride_split_invites',
      domain: 'rides',
      tenantScoped: true,
      retention: 'Split-fare invites retained 8 years for finance/audit; invitee phone numbers are stored only as SHA-256 hashes.',
      indexes: [
        { name: 'ux_ride_split_invites_invite_id', key: { inviteId: 1 }, unique: true, purpose: 'Invite lookup' },
        { name: 'ux_ride_split_invites_split_phone', key: { splitId: 1, inviteePhoneHash: 1 }, unique: true, purpose: 'One invite per phone hash per split' },
        { name: 'ix_ride_split_invites_company_ride_created', key: { companyId: 1, rideId: 1, createdAt: -1 }, purpose: 'Ride split invites listing' },
        { name: 'ix_ride_split_invites_status_expires', key: { status: 1, expiresAt: 1 }, purpose: 'Invite expiry sweep' },
      ],
    },
    {
      name: 'combined_bookings',
      domain: 'rides',
      tenantScoped: true,
      retention: 'Combined Ride + Parcel bookings retained 8 years for finance/dispute/audit; links ride and delivery job records.',
      indexes: [
        { name: 'ux_combined_bookings_combined_id', key: { combinedId: 1 }, unique: true, purpose: 'Combined booking lookup' },
        { name: 'ux_combined_bookings_company_ride', key: { companyId: 1, rideId: 1 }, unique: true, purpose: 'One combined booking per ride' },
        { name: 'ux_combined_bookings_company_job', key: { companyId: 1, jobId: 1 }, unique: true, purpose: 'One combined booking per delivery job' },
        { name: 'ix_combined_bookings_company_customer_created', key: { companyId: 1, customerId: 1, createdAt: -1 }, purpose: 'Customer combined booking history' },
        { name: 'ix_combined_bookings_status_updated', key: { status: 1, updatedAt: -1 }, purpose: 'Combined ops / completion sweeps' },
      ],
    },
    // ---------------------------------------------------------------------
    // Settlement transfers + disputes + idempotency
    // ---------------------------------------------------------------------
    {
      name: 'settlement_transfers',
      domain: 'settlement',
      tenantScoped: true,
      retention: 'Split-transfer and settlement records retained 8 years for finance/tax/reconciliation.',
      indexes: [
        { name: 'ux_settlement_transfers_transfer_id', key: { transferId: 1 }, unique: true, purpose: 'Transfer lookup / webhook correlation' },
        {
          name: 'ux_settlement_transfers_idempotency',
          key: { idempotencyKey: 1 },
          unique: true,
          purpose: 'Exactly-once split instruction per ride payment/kind',
        },
        { name: 'ix_settlement_transfers_company_status_created', key: { companyId: 1, status: 1, createdAt: -1 }, purpose: 'Settlement ops/exception listing' },
        { name: 'ix_settlement_transfers_company_rider_created', key: { companyId: 1, riderId: 1, createdAt: -1 }, purpose: 'Rider payout history' },
        { name: 'ix_settlement_transfers_company_ride', key: { companyId: 1, rideId: 1 }, purpose: 'Transfers for a ride (refund/reversal lookup)' },
        { name: 'ix_settlement_transfers_provider_reference', key: { providerReference: 1 }, purpose: 'Provider reference reconciliation' },
      ],
    },
    {
      name: 'settlement_provider_report_entries',
      domain: 'settlement',
      tenantScoped: true,
      retention:
        'Provider daily settlement report rows retained 8 years for finance/tax/reconciliation; no raw bank/card data stored.',
      indexes: [
        {
          name: 'ux_settlement_provider_report_entries_entry',
          key: { reportEntryId: 1 },
          unique: true,
          purpose: 'Deterministic provider report row id / idempotent import',
        },
        {
          name: 'ux_settlement_provider_report_entries_provider_row',
          key: { companyId: 1, provider: 1, providerEntryId: 1 },
          unique: true,
          purpose: 'One row per provider statement row id (duplicate import detection)',
        },
        {
          name: 'ix_settlement_provider_report_entries_company_date',
          key: { companyId: 1, reportDate: 1, status: 1 },
          purpose: 'Daily provider settlement report lookup by IST date/status',
        },
        {
          name: 'ix_settlement_provider_report_entries_company_reference',
          key: { companyId: 1, providerReference: 1 },
          purpose: 'Match provider reference to internal settlement transfer',
        },
        {
          name: 'ix_settlement_provider_report_entries_company_transfer',
          key: { companyId: 1, transferId: 1 },
          purpose: 'Match provider report rows to internal transfer id',
        },
      ],
    },
    {
      name: 'settlement_bank_credits',
      domain: 'settlement',
      tenantScoped: true,
      retention:
        'Imported bank credit statement lines retained 8 years for finance/tax/reconciliation; only bank reference/amount/date (never raw account numbers).',
      indexes: [
        {
          name: 'ux_settlement_bank_credits_credit_id',
          key: { bankCreditId: 1 },
          unique: true,
          purpose: 'Deterministic bank credit row id / idempotent import',
        },
        {
          name: 'ux_settlement_bank_credits_company_reference',
          key: { companyId: 1, bankReference: 1 },
          unique: true,
          purpose: 'One bank credit per company bank reference (UTR)',
        },
        {
          name: 'ix_settlement_bank_credits_company_date',
          key: { companyId: 1, creditDate: 1 },
          purpose: 'Daily bank credits lookup by IST credit date',
        },
        {
          name: 'ix_settlement_bank_credits_company_provider_reference',
          key: { companyId: 1, providerReference: 1 },
          purpose: 'Match bank credit provider reference to provider report rows',
        },
      ],
    },
    {
      name: 'settlement_manual_payout_batches',
      domain: 'settlement',
      tenantScoped: true,
      retention:
        'Legal/finance-approved manual batch payout records retained 8 years for finance/tax/audit; only masked destinations + approval refs stored (never raw bank/UPI data).',
      indexes: [
        {
          name: 'ux_settlement_manual_payout_batches_batch_id',
          key: { batchId: 1 },
          unique: true,
          purpose: 'Manual payout batch lookup / provider idempotency',
        },
        {
          name: 'ux_settlement_manual_payout_batches_idempotency',
          key: { idempotencyKey: 1 },
          unique: true,
          purpose: 'Exactly-once manual payout batch per idempotency key',
        },
        {
          name: 'ix_settlement_manual_payout_batches_company_status_created',
          key: { companyId: 1, status: 1, createdAt: -1 },
          purpose: 'Tenant manual payout batch ops listing by status',
        },
        {
          name: 'ix_settlement_manual_payout_batches_company_zone_created',
          key: { companyId: 1, zoneId: 1, createdAt: -1 },
          purpose: 'Manual payout batches per zone (pilot/legal review reporting)',
        },
      ],
    },
    {
      name: 'ride_disputes',
      domain: 'rides',
      tenantScoped: true,
      retention: 'Dispute records retained 8 years; evidence references follow media retention policy.',
      indexes: [
        { name: 'ux_ride_disputes_dispute_id', key: { disputeId: 1 }, unique: true, purpose: 'Dispute lookup' },
        { name: 'ix_ride_disputes_company_status_created', key: { companyId: 1, status: 1, createdAt: -1 }, purpose: 'Dispute queue by status' },
        { name: 'ix_ride_disputes_company_ride', key: { companyId: 1, rideId: 1 }, purpose: 'Disputes for a ride' },
        { name: 'ix_ride_disputes_company_rider', key: { companyId: 1, riderId: 1 }, purpose: 'Disputes involving a rider' },
      ],
    },
    // ---------------------------------------------------------------------
    // Safety SOS alerts + minimal customer ride preferences (Phase 6.5)
    // ---------------------------------------------------------------------
    {
      name: 'ride_safety_events',
      domain: 'rides',
      tenantScoped: true,
      retention:
        'SOS safety alerts and honest location snapshots retained 8 years for safety/audit/dispute review; no raw phone numbers or provider secrets stored.',
      indexes: [
        { name: 'ux_ride_safety_events_event_id', key: { eventId: 1 }, unique: true, purpose: 'SOS event lookup / idempotent alert id' },
        {
          name: 'ix_ride_safety_events_company_type_status_created',
          key: { companyId: 1, type: 1, status: 1, createdAt: -1 },
          purpose: 'Tenant SOS ops queue by status and newest first',
        },
        {
          name: 'ix_ride_safety_events_company_ride_created',
          key: { companyId: 1, rideId: 1, createdAt: -1 },
          purpose: 'All safety alerts for a ride (support/disputes)',
        },
      ],
    },
    {
      name: 'ride_customer_preferences',
      domain: 'customer',
      tenantScoped: true,
      retention:
        'Minimal passenger ride preference profile retained while customer active + 2 years audit; stored for later and not yet applied to matching/pricing.',
      indexes: [
        {
          name: 'ux_ride_customer_preferences_company_customer',
          key: { companyId: 1, customerId: 1 },
          unique: true,
          purpose: 'One preferences profile per customer per tenant',
        },
      ],
    },
    // ---------------------------------------------------------------------
    // Rider payout linked accounts (bank/UPI + provider KYC status)
    // ---------------------------------------------------------------------
    {
      name: 'rider_linked_accounts',
      domain: 'rider',
      tenantScoped: true,
      retention:
        'Encrypted payout destination + provider KYC status retained while rider active + 8 years for finance/tax/audit; raw identifiers never exposed by APIs/audits.',
      indexes: [
        {
          name: 'ux_rider_linked_accounts_company_rider',
          key: { companyId: 1, riderId: 1 },
          unique: true,
          purpose: 'One linked payout account row per rider',
        },
        {
          name: 'ix_rider_linked_accounts_provider_account',
          key: { provider: 1, providerAccountId: 1 },
          purpose: 'Correlate provider linked-account id to rider (webhook/settlement support)',
        },
        {
          name: 'ix_rider_linked_accounts_company_kyc_updated',
          key: { companyId: 1, kycStatus: 1, updatedAt: -1 },
          purpose: 'Tenant KYC status review/ops listing',
        },
      ],
    },
    // ---------------------------------------------------------------------
    // Rider instant payout requests + schedules (P1.1)
    // ---------------------------------------------------------------------
    {
      name: 'rider_payout_requests',
      domain: 'settlement',
      tenantScoped: true,
      retention:
        'Instant payout requests retained 8 years for finance/tax/reconciliation; ledger debits post only on paid; no raw bank/UPI data stored.',
      indexes: [
        { name: 'ux_rider_payout_requests_payout_id', key: { payoutId: 1 }, unique: true, purpose: 'Payout lookup / webhook correlation' },
        { name: 'ux_rider_payout_requests_company_idem', key: { companyId: 1, idempotencyKey: 1 }, unique: true, purpose: 'Exactly-once payout per client Idempotency-Key' },
        { name: 'ix_rider_payout_requests_company_rider_created', key: { companyId: 1, riderId: 1, createdAt: -1 }, purpose: 'Rider payout history listing' },
        { name: 'ix_rider_payout_requests_company_status_created', key: { companyId: 1, status: 1, createdAt: -1 }, purpose: 'Stale payout reconciliation / ops listing' },
        { name: 'ix_rider_payout_requests_provider_reference', key: { providerReference: 1 }, purpose: 'Provider webhook/reconciliation correlation' },
      ],
    },
    // ---------------------------------------------------------------------
    // Captain earnings-linked advances (P2.3)
    // ---------------------------------------------------------------------
    // ---------------------------------------------------------------------
    // Loyalty streaks, tiers and perk badges (P2.5)
    // ---------------------------------------------------------------------
    {
      name: 'loyalty_profiles',
      domain: 'customer',
      tenantScoped: true,
      retention:
        'Loyalty profiles and badge entitlements retained 8 years for audit/grants reconciliation; grants remain in reward_grants keyed lifetime.',
      indexes: [
        { name: 'ux_loyalty_profiles_profile_id', key: { profileId: 1 }, unique: true, purpose: 'Deterministic loyalty profile row lookup' },
        {
          name: 'ux_loyalty_profiles_company_audience_subject',
          key: { companyId: 1, audience: 1, subjectId: 1 },
          unique: true,
          purpose: 'One loyalty profile per customer/captain per tenant',
        },
        { name: 'ix_loyalty_profiles_company_audience_tier_updated', key: { companyId: 1, audience: 1, tierRank: 1, updatedAt: -1 }, purpose: 'Tenant tier cohort listing' },
        { name: 'ix_loyalty_profiles_company_audience_evaluated', key: { companyId: 1, audience: 1, evaluatedAt: -1 }, purpose: 'Recalculation / audit ordering' },
      ],
    },
    // ---------------------------------------------------------------------
    // Support SLA & ticketing (P2.4)
    // ---------------------------------------------------------------------
    {
      name: 'ride_support_tickets',
      domain: 'rides',
      tenantScoped: true,
      retention:
        'Support tickets, capped message/event timelines and attachment metadata retained 8 years for dispute/audit; binary attachments live only in private storage with signed expiring URLs.',
      indexes: [
        { name: 'ux_ride_support_tickets_ticket_id', key: { ticketId: 1 }, unique: true, purpose: 'Ticket lookup / idempotent create' },
        {
          name: 'ix_ride_support_tickets_requester_created',
          key: { companyId: 1, requesterType: 1, requesterId: 1, createdAt: -1 },
          purpose: 'Customer/captain own ticket listing',
        },
        { name: 'ix_ride_support_tickets_company_status_updated', key: { companyId: 1, status: 1, updatedAt: -1 }, purpose: 'Admin queue listing by status' },
        { name: 'ix_ride_support_tickets_company_category_status', key: { companyId: 1, category: 1, status: 1 }, purpose: 'Category filters and metrics' },
        { name: 'ix_ride_support_tickets_company_assignee_status', key: { companyId: 1, assignee: 1, status: 1 }, purpose: 'Assignment filters and queue views' },
        { name: 'ix_ride_support_tickets_company_ride', key: { companyId: 1, rideId: 1 }, purpose: 'Tickets linked to a ride' },
        { name: 'ix_ride_support_tickets_company_sla_due', key: { companyId: 1, status: 1, slaDueAt: 1 }, purpose: 'SLA breach sweep' },
      ],
    },
    {
      name: 'rider_advances',
      domain: 'settlement',
      tenantScoped: true,
      retention:
        'Advance offers, consent snapshots, schedules and repayments retained 8 years for finance/credit/audit; KYC and repayment rails stay on partner boundary.',
      indexes: [
        { name: 'ux_rider_advances_advance_id', key: { advanceId: 1 }, unique: true, purpose: 'Advance lookup / accept / repay' },
        {
          name: 'ux_rider_advances_company_rider_open',
          key: { companyId: 1, riderId: 1, open: 1 },
          unique: true,
          partialFilterExpression: { open: true },
          purpose: 'At most one open (offered/active/overdue) advance per pilot per tenant',
        },
        { name: 'ix_rider_advances_company_rider_created', key: { companyId: 1, riderId: 1, createdAt: -1 }, purpose: 'Pilot advance history listing' },
        { name: 'ix_rider_advances_company_status_due', key: { companyId: 1, status: 1, nextInstallmentDueAt: 1 }, purpose: 'Due installment collection ticker' },
      ],
    },
    {
      name: 'rider_payout_schedules',
      domain: 'settlement',
      tenantScoped: true,
      retention: 'Payout schedule config retained while rider active + 2 years audit.',
      indexes: [
        { name: 'ux_rider_payout_schedules_company_rider', key: { companyId: 1, riderId: 1 }, unique: true, purpose: 'One payout schedule per rider per tenant' },
        { name: 'ix_rider_payout_schedules_enabled_next', key: { enabled: 1, nextRunAt: 1 }, purpose: 'Due schedule execution scan' },
        { name: 'ix_rider_payout_schedules_company_enabled_next', key: { companyId: 1, enabled: 1, nextRunAt: 1 }, purpose: 'Tenant-scoped due schedule scan' },
      ],
    },
    {
      name: 'ride_company_revenue_entries',
      domain: 'settlement',
      tenantScoped: true,
      retention:
        'Company/platform revenue ledger rows (one per completed split/online booking) retained 8 years for finance/audit; immutable, corrections via reversal rows.',
      indexes: [
        { name: 'ux_ride_company_revenue_entries_revenue_id', key: { revenueId: 1 }, unique: true, purpose: 'Revenue row lookup' },
        { name: 'ux_ride_company_revenue_entries_ride_id', key: { rideId: 1 }, unique: true, purpose: 'Exactly one company revenue row per ride (idempotent completion/webhook)' },
        { name: 'ix_ride_company_revenue_entries_company_recorded', key: { companyId: 1, recordedAt: -1 }, purpose: 'Tenant company revenue statement listing + period summary' },
        { name: 'ix_ride_company_revenue_entries_company_rider_recorded', key: { companyId: 1, riderId: 1, recordedAt: -1 }, purpose: 'Per-pilot company share contribution listing' },
      ],
    },
    {
      name: 'referral_codes',
      domain: 'rides',
      tenantScoped: true,
      retention: 'Referral codes retained while owner active + 2 years audit.',
      indexes: [
        { name: 'ux_referral_codes_code_id', key: { codeId: 1 }, unique: true, purpose: 'Code row lookup' },
        { name: 'ux_referral_codes_company_code', key: { companyId: 1, code: 1 }, unique: true, purpose: 'Tenant-scoped code resolution at apply time' },
        { name: 'ux_referral_codes_company_owner', key: { companyId: 1, ownerType: 1, ownerId: 1 }, unique: true, purpose: 'One referral code per owner per tenant' },
      ],
    },
    {
      name: 'referral_events',
      domain: 'rides',
      tenantScoped: true,
      retention:
        'Referral events and reward credits retained 8 years for finance/audit; only SHA-256 device/phone hashes stored.',
      indexes: [
        { name: 'ux_referral_events_event_id', key: { eventId: 1 }, unique: true, purpose: 'Referral event lookup' },
        { name: 'ux_referral_events_company_referee', key: { companyId: 1, refereeType: 1, refereeId: 1 }, unique: true, purpose: 'Exactly one referral event per referee per tenant' },
        { name: 'ix_referral_events_company_referrer_created', key: { companyId: 1, referrerType: 1, referrerId: 1, createdAt: -1 }, purpose: 'Referrer invited/rewarded listing' },
        { name: 'ix_referral_events_company_status_created', key: { companyId: 1, status: 1, createdAt: -1 }, purpose: 'Pending qualification ops listing' },
        { name: 'ix_referral_events_company_device_hash', key: { companyId: 1, deviceFingerprintHash: 1 }, purpose: 'Duplicate-device anti-fraud lookup' },
        { name: 'ix_referral_events_company_phone_hash', key: { companyId: 1, phoneHash: 1 }, purpose: 'Duplicate-phone anti-fraud lookup' },
      ],
    },
    {
      name: 'rider_shift_plans',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Shift plan config retained while rider active + 2 years audit.',
      indexes: [
        { name: 'ux_rider_shift_plans_company_rider', key: { companyId: 1, riderId: 1 }, unique: true, purpose: 'One shift plan per rider per tenant' },
        { name: 'ix_rider_shift_plans_reminders_updated', key: { remindersEnabled: 1, updatedAt: -1 }, purpose: 'Shift window reminder scans (P1.3)' },
      ],
    },
    // ---------------------------------------------------------------------
    // Engagement pushes, inbox, repeat schedules & SMS fallback (Phase 1)
    // ---------------------------------------------------------------------
    {
      name: 'engagement_push_logs',
      domain: 'rides',
      tenantScoped: true,
      retention:
        'Engagement push attempts and feedback retained 2 years for safety/cap audit and conversion metrics; deterministic dedupeKey prevents replay.',
      indexes: [
        { name: 'ux_engagement_push_logs_dedupe_key', key: { dedupeKey: 1 }, unique: true, purpose: 'Cron retries never double-send the same subject/template/IST day' },
        { name: 'ix_engagement_push_logs_subject_date', key: { subjectType: 1, subjectId: 1, istDate: 1 }, purpose: 'Daily per-user engagement send count' },
        { name: 'ix_engagement_push_logs_company_subject_date', key: { companyId: 1, subjectType: 1, subjectId: 1, istDate: 1 }, purpose: 'Tenant-scoped daily cap and subject metrics' },
        { name: 'ix_engagement_push_logs_template_sent', key: { templateId: 1, sentAt: -1 }, purpose: 'Admin engagement metrics/conversion by template' },
      ],
    },
    {
      name: 'engagement_mute_rules',
      domain: 'customer',
      tenantScoped: true,
      retention:
        'Auto-mute skip counters/mute windows retained 2 years for preference/audit; expired mutes simply stop blocking sends.',
      indexes: [
        {
          name: 'ux_engagement_mute_rules_subject_template',
          key: { companyId: 1, subjectType: 1, subjectId: 1, templateId: 1 },
          unique: true,
          purpose: 'One skip/auto-mute state row per subject and template',
        },
        { name: 'ix_engagement_mute_rules_muted_until', key: { mutedUntil: 1 }, purpose: 'Active mute lookup and expiry sweep' },
      ],
    },
    {
      name: 'engagement_template_configs',
      domain: 'rides',
      tenantScoped: true,
      retention: 'Template enable/disable and channel policy config retained while active + 2 years audit.',
      indexes: [
        {
          name: 'ux_engagement_template_configs_company_template',
          key: { companyId: 1, templateId: 1 },
          unique: true,
          purpose: 'One enable/SMS policy override row per tenant template',
        },
        { name: 'ix_engagement_template_configs_company_enabled', key: { companyId: 1, enabled: 1 }, purpose: 'Scheduler template enablement resolution per tenant' },
      ],
    },
    {
      name: 'in_app_notifications',
      domain: 'customer',
      tenantScoped: true,
      retention:
        'Mobile in-app inbox rows retained 1 year for support/audit with read state; expired rows excluded by query/cleanup policy.',
      indexes: [
        { name: 'ux_in_app_notifications_notification_id', key: { notificationId: 1 }, unique: true, purpose: 'Idempotent unified inbox row per notification' },
        {
          name: 'ix_in_app_notifications_company_subject_created',
          key: { companyId: 1, subjectType: 1, subjectId: 1, createdAt: -1 },
          purpose: 'Paginated inbox list newest-first per customer/captain',
        },
        {
          name: 'ix_in_app_notifications_company_subject_read',
          key: { companyId: 1, subjectType: 1, subjectId: 1, read: 1 },
          purpose: 'Unread badge count and mark-all-read',
        },
      ],
    },
    {
      name: 'notification_deliveries',
      domain: 'customer',
      tenantScoped: true,
      retention:
        'Per-channel notification delivery log rows retained 1 year for support/audit; expired rows excluded by query/cleanup policy.',
      indexes: [
        {
          name: 'ux_notification_deliveries_notification_device_channel',
          key: { notificationId: 1, deviceId: 1, channel: 1 },
          unique: true,
          purpose: 'Exactly one delivery row per notification/device/channel (idempotent replay)',
        },
        {
          name: 'ix_notification_deliveries_company_created',
          key: { companyId: 1, createdAt: -1 },
          purpose: 'Tenant-scoped delivery log listing newest-first',
        },
        {
          name: 'ix_notification_deliveries_event_created',
          key: { event: 1, createdAt: -1 },
          purpose: 'Delivery health / failure rate per event',
        },
        {
          name: 'ix_notification_deliveries_created',
          key: { createdAt: -1 },
          purpose: 'Phase 6 fleet-wide notification health window scans newest-first',
        },
      ],
    },
    {
      name: 'ride_recurring_schedules',
      domain: 'rides',
      tenantScoped: true,
      retention: 'Recurring ride schedule config retained while active + 2 years audit; materialized rides follow ride retention.',
      indexes: [
        { name: 'ux_ride_recurring_schedules_schedule_id', key: { scheduleId: 1 }, unique: true, purpose: 'Recurring schedule lookup / idempotent create' },
        {
          name: 'ix_ride_recurring_schedules_company_customer_created',
          key: { companyId: 1, customerId: 1, createdAt: -1 },
          purpose: 'Customer recurring schedules listing',
        },
        { name: 'ix_ride_recurring_schedules_active_next', key: { active: 1, nextOccurrenceAt: 1 }, purpose: 'Due repeat-schedule materialization ticker scan' },
      ],
    },
    {
      name: 'sms_fallback_logs',
      domain: 'rides',
      tenantScoped: true,
      retention:
        'SMS/WhatsApp fallback audit retained 2 years for policy/budget audit; only phone hashes/metadata, never raw phone numbers.',
      indexes: [
        { name: 'ux_sms_fallback_logs_dedupe_key', key: { dedupeKey: 1 }, unique: true, purpose: 'Idempotent SMS fallback log per event/attempt' },
        { name: 'ix_sms_fallback_logs_subject_date', key: { subjectType: 1, subjectId: 1, istDate: 1 }, purpose: 'Daily per-user SMS cap guard' },
        { name: 'ix_sms_fallback_logs_company_month', key: { companyId: 1, istMonthKey: 1 }, purpose: 'Monthly SMS budget aggregation per tenant' },
      ],
    },
    {
      name: 'ride_idempotency_keys',
      domain: 'rides',
      tenantScoped: false,
      retention: `Idempotency replay records expire after ${idempotencyTtlHours}h (RIDE_IDEMPOTENCY_TTL_HOURS override, clamped ${RIDE_IDEMPOTENCY_TTL_HOURS_MIN}-${RIDE_IDEMPOTENCY_TTL_HOURS_MAX}h); TTL index purges expired rows.`,
      indexes: [
        {
          name: 'ux_ride_idempotency_keys_scope_key',
          key: { scope: 1, keyHash: 1 },
          unique: true,
          purpose: 'One idempotency record per scope + key hash (replay vs conflict detection)',
        },
        {
          name: 'ttl_ride_idempotency_keys_expires_at',
          key: { expiresAt: 1 },
          expireAfterSeconds: 0,
          purpose: 'TTL purge at expiresAt (default 24h)',
        },
        { name: 'ix_ride_idempotency_keys_created_at', key: { createdAt: 1 }, purpose: 'Cleanup/observability of idempotency records' },
      ],
    },
  ];
}

export type RideMigrationOp =
  | {
      collection: string;
      action: 'createCollection';
      rollback: { action: 'dropCollection'; collection: string };
    }
  | {
      collection: string;
      action: 'createIndex';
      name: string;
      key: Record<string, RideIndexDirection>;
      unique?: boolean;
      partialFilterExpression?: Record<string, unknown>;
      expireAfterSeconds?: number;
      rollback: { action: 'dropIndex'; collection: string; indexName: string };
    };

export function buildRideMigrationOps(env: NodeJS.ProcessEnv = process.env): RideMigrationOp[] {
  const ops: RideMigrationOp[] = [];
  for (const spec of buildRideCollectionSpecs(env)) {
    ops.push({
      collection: spec.name,
      action: 'createCollection',
      rollback: { action: 'dropCollection', collection: spec.name },
    });
    for (const index of spec.indexes) {
      ops.push({
        collection: spec.name,
        action: 'createIndex',
        name: index.name,
        key: index.key,
        ...(index.unique ? { unique: true } : {}),
        ...(index.partialFilterExpression ? { partialFilterExpression: index.partialFilterExpression } : {}),
        ...(index.expireAfterSeconds !== undefined ? { expireAfterSeconds: index.expireAfterSeconds } : {}),
        rollback: { action: 'dropIndex', collection: spec.name, indexName: index.name },
      });
    }
  }
  return ops;
}

export const RIDE_REFERENCE_COLLECTIONS = ['ridemigrations'] as const;

export { RIDE_ACTIVE_ASSIGNMENT_STATUSES };

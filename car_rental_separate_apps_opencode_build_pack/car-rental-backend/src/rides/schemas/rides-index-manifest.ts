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
          purpose: 'At most one active WheelHouse Pass per customer',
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
        'WheelHouse Pass per-IST-month usage counters + idempotency references retained 8 years for pass/finance audit; never stores payment card data.',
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

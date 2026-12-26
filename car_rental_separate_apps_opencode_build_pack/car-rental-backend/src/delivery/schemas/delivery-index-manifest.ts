/**
 * Delivery + Rider platform data/index migration manifest (Chunk 0.4).
 *
 * Single source of truth for:
 * - collection names (later Mongoose schemas must pass `{ collection: name }`)
 * - indexes, including the anti-double-booking unique partial indexes
 * - location-history TTL retention policy
 * - rollback operations (scripts/delivery-migrations.js)
 */
export type IndexDirection = 1 | -1 | '2dsphere';

export interface DeliveryIndexSpec {
  name: string;
  key: Record<string, IndexDirection>;
  unique?: boolean;
  partialFilterExpression?: Record<string, unknown>;
  expireAfterSeconds?: number;
  purpose: string;
}

export interface DeliveryCollectionSpec {
  name: string;
  domain: 'delivery' | 'rider' | 'marketplace' | 'privacy';
  tenantScoped: boolean;
  indexes: DeliveryIndexSpec[];
  retention: string;
  notes?: string;
}

export const DELIVERY_MIGRATION_ID = 'delivery-track0-2026-12-19';
export const DELIVERY_LOCATION_RETENTION_DAYS_DEFAULT = 30;
export const DELIVERY_LOCATION_RETENTION_DAYS_MAX = 90;

/**
 * Statuses where an assignment occupies the rider and the job. The state
 * machine must maintain `deliveryAssignments.isActive = true` for exactly
 * these statuses and `false` once terminal/reassigned; the unique partial
 * indexes below enforce at most one active assignment per job and per rider.
 */
export const DELIVERY_ACTIVE_ASSIGNMENT_STATUSES = [
  'assigned',
  'accepted',
  'en_route_pickup',
  'arrived_pickup',
  'picked_up',
  'in_transit',
  'arrived_drop',
] as const;

export function resolveLocationRetentionDays(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number.parseInt(String(env.DELIVERY_LOCATION_RETENTION_DAYS ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DELIVERY_LOCATION_RETENTION_DAYS_DEFAULT;
  return Math.min(parsed, DELIVERY_LOCATION_RETENTION_DAYS_MAX);
}

export function buildDeliveryCollectionSpecs(env: NodeJS.ProcessEnv = process.env): DeliveryCollectionSpec[] {
  const retentionDays = resolveLocationRetentionDays(env);
  return [
    // ------------------------- delivery domain -------------------------
    {
      name: 'servicezones',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Operational config; retained while active + 2 years audit.',
      indexes: [
        { name: 'ux_servicezones_company_zone', key: { companyId: 1, zoneId: 1 }, unique: true, purpose: 'Zone id unique per company' },
        { name: 'ix_servicezones_company_active', key: { companyId: 1, active: 1 }, purpose: 'Active zone lookup' },
      ],
    },
    {
      name: 'pincodecentroids',
      domain: 'delivery',
      tenantScoped: false,
      retention: 'Reference geo data for 19,586 India PINs.',
      indexes: [
        { name: 'ux_pincodecentroids_pincode', key: { pincode: 1 }, unique: true, purpose: 'One centroid row per PIN' },
        { name: 'ix_pincodecentroids_state_city', key: { stateCode: 1, cityId: 1 }, purpose: 'PIN suggestions by state/city' },
        { name: 'ix_pincodecentroids_geo_2dsphere', key: { geo: '2dsphere' }, purpose: 'Chunk 1.1: 2dsphere nearest/radius PIN query ($geoNear)' },
        { name: 'ix_pincodecentroids_h3r9', key: { h3r9: 1 }, purpose: 'Chunk 1.1: H3 resolution-9 candidate bucket lookup' },
        { name: 'ix_pincodecentroids_h3r8', key: { h3r8: 1 }, purpose: 'Chunk 1.1: H3 resolution-8 hyperlocal clustering' },
      ],
    },
    {
      name: 'marketplace_listings',
      domain: 'marketplace',
      tenantScoped: true,
      retention: 'Existing marketplace listing data; Chunk 1.1 geo fields (lat/lng/geo/h3r8/h3r9) are additive and backfilled from PIN/city centroids.',
      notes: 'Pre-existing collection owned by the marketplace module; migration only adds geo indexes and records collection creation only if absent.',
      indexes: [
        { name: 'ix_marketplacelistings_geo_2dsphere', key: { geo: '2dsphere' }, purpose: 'Chunk 1.1: radius/nearest listing search ($geoNear)' },
        { name: 'ix_marketplacelistings_h3r9', key: { h3r9: 1 }, purpose: 'Chunk 1.1: H3 resolution-9 listing candidate buckets' },
        { name: 'ix_marketplacelistings_h3r8', key: { h3r8: 1 }, purpose: 'Chunk 1.1: H3 resolution-8 hyperlocal listing clustering' },
      ],
    },
    {
      name: 'deliverypricingrules',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Rules are never deleted; quote snapshots keep pricing immutable.',
      indexes: [
        { name: 'ix_deliverypricingrules_lookup', key: { companyId: 1, zoneId: 1, vehicleClass: 1, active: 1 }, purpose: 'Resolve active rule for zone/class' },
        { name: 'ix_deliverypricingrules_active_window', key: { activeFrom: 1, activeTo: 1 }, purpose: 'Rule validity windows' },
      ],
    },
    {
      name: 'deliveryquotes',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Quote tokens expire in 5 min; rows kept 90 days for dispute/audit then purged by scheduled job.',
      indexes: [
        { name: 'ux_deliveryquotes_quote_id', key: { quoteId: 1 }, unique: true, purpose: 'Quote lookup by id' },
        { name: 'ix_deliveryquotes_company_created', key: { companyId: 1, createdAt: -1 }, purpose: 'Tenant quote listing' },
        { name: 'ix_deliveryquotes_expires_at', key: { expiresAt: 1 }, purpose: 'Expiry sweeps (token TTL enforced in service)' },
      ],
    },
    {
      name: 'deliveryidempotencykeys',
      domain: 'delivery',
      tenantScoped: false,
      retention: 'Idempotency replay records kept 24h by default (DELIVERY_IDEMPOTENCY_TTL_SECONDS override, clamped 60s-7d); TTL index purges expired rows.',
      notes: 'Stores only SHA-256 hashes of the Idempotency-Key (raw keys are never persisted) plus the cached response; scope hash includes route and tenant/actor when present.',
      indexes: [
        { name: 'ux_deliveryidempotencykeys_key_hash', key: { keyHash: 1 }, unique: true, purpose: 'Atomic idempotency reservation by hashed key' },
        { name: 'ttl_deliveryidempotencykeys_expires_at', key: { expiresAt: 1 }, expireAfterSeconds: 0, purpose: 'TTL cleanup after 24h replay window' },
        { name: 'ix_deliveryidempotencykeys_scope_created', key: { scope: 1, createdAt: -1 }, purpose: 'Ops inspection of keys per route/tenant' },
      ],
    },
    {
      name: 'deliverybookinglocks',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Short-lived lock leases (default TTL 15s, wait budget 5s); rows are reused, no PII stored.',
      notes: 'Deterministic sorted lock keys (quote/idempotency/slot/customer) held only for the booking transaction; lease timestamp lets crashed pods expire automatically.',
      indexes: [
        { name: 'ux_deliverybookinglocks_lock_key', key: { lockKey: 1 }, unique: true, purpose: 'One active lease row per sorted booking lock key' },
        { name: 'ix_deliverybookinglocks_lease', key: { leaseExpiresAt: 1 }, purpose: 'Expired lease sweeps / ops visibility' },
      ],
    },
    {
      name: 'deliverypaymentintents',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Payment intent stub kept 7 years with job financial record; dev/no-op mode is explicitly labelled. No card data stored.',
      notes: 'Chunk 2.7: one intent per quote/booking attempt; stores provider order id, amount, devMode/live flags + explicit disclosure. Live capture and payment webhooks land in Track 8.',
      indexes: [
        { name: 'ux_deliverypaymentintents_intent_id', key: { intentId: 1 }, unique: true, purpose: 'Deterministic intent id lookup' },
        { name: 'ux_deliverypaymentintents_company_quote', key: { companyId: 1, quoteId: 1 }, unique: true, purpose: 'One payment intent per quote/booking attempt' },
        { name: 'ix_deliverypaymentintents_job', key: { jobId: 1 }, purpose: 'Intent lookup by job' },
      ],
    },
    {
      name: 'deliveryledgerentries',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Append-only booking payment ledger stub kept 7 years; corrections only via new reversal entries.',
      notes: 'Chunk 2.7 stub records the pending booking payment intent (status stub_pending); it is never marked paid without a verified payment webhook (Track 8).',
      indexes: [
        { name: 'ux_deliveryledgerentries_entry_id', key: { entryId: 1 }, unique: true, purpose: 'Ledger entry lookup by id' },
        { name: 'ux_deliveryledgerentries_job_type', key: { jobId: 1, type: 1 }, unique: true, purpose: 'Idempotent one stub entry per job and payment type' },
        { name: 'ix_deliveryledgerentries_company_created', key: { companyId: 1, createdAt: -1 }, purpose: 'Tenant ledger listing and reconciliation' },
      ],
    },
    {
      name: 'deliveryjobs',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Job/audit record kept 7 years (financial/dispute); PII fields encrypted at rest and masked in logs.',
      indexes: [
        { name: 'ux_deliveryjobs_company_number', key: { companyId: 1, jobNumber: 1 }, unique: true, purpose: 'Human job number unique per tenant' },
        { name: 'ix_deliveryjobs_company_status_created', key: { companyId: 1, status: 1, createdAt: -1 }, purpose: 'Admin job list + ops board' },
        { name: 'ix_deliveryjobs_customer_created', key: { customerId: 1, createdAt: -1 }, purpose: 'Customer booking history' },
        { name: 'ix_deliveryjobs_assigned_rider_status', key: { 'assignment.riderId': 1, status: 1 }, purpose: 'Rider active/closed jobs' },
      ],
    },
    {
      name: 'deliverystops',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Kept with job (7 years); contact details encrypted/masked.',
      indexes: [
        { name: 'ux_deliverystops_job_sequence', key: { jobId: 1, sequence: 1 }, unique: true, purpose: 'Stop order deterministic per job (pickup=1, drop=2)' },
        { name: 'ux_deliverystops_job_type', key: { jobId: 1, type: 1 }, unique: true, purpose: 'Phase 1 (D1): one pickup stop + one drop stop per job' },
      ],
    },
    {
      name: 'deliveryparcels',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Kept with job (7 years); declared value/insurance disclosure snapshotted.',
      indexes: [{ name: 'ux_deliveryparcels_job', key: { jobId: 1 }, unique: true, purpose: 'One parcel record per Phase 1 job (D1)' }],
    },
    {
      name: 'deliveryslots',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Slot capacity rows kept 1 year then aggregated for reporting.',
      indexes: [
        { name: 'ux_deliveryslots_zone_window', key: { zoneId: 1, date: 1, startTime: 1, endTime: 1 }, unique: true, purpose: 'No duplicate slot rows' },
        { name: 'ix_deliveryslots_zone_date', key: { zoneId: 1, date: 1, startTime: 1 }, purpose: 'Available slot lookup' },
      ],
    },
    {
      name: 'deliveryoffers',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Offer audit kept 1 year for matching/penalty disputes.',
      indexes: [
        { name: 'ux_deliveryoffers_offer_id', key: { offerId: 1 }, unique: true, purpose: 'Offer id lookup' },
        { name: 'ix_deliveryoffers_job_status', key: { jobId: 1, status: 1 }, purpose: 'Cancel sibling offers on accept; wave state' },
        { name: 'ix_deliveryoffers_rider_status_expiry', key: { riderId: 1, status: 1, expiresAt: 1 }, purpose: 'Rider inbox + expiry sweeps' },
      ],
    },
    {
      name: 'deliveryassignments',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Assignment + lease history kept 7 years (safety/audit).',
      notes:
        'Layer 2 anti-double-booking: unique partial indexes on { jobId } and { riderId } ' +
        'where isActive=true. State machine sets isActive=true on assign/accept and false on any terminal or reassigned state.',
      indexes: [
        {
          name: 'ux_deliveryassignments_active_job',
          key: { jobId: 1 },
          unique: true,
          partialFilterExpression: { isActive: true },
          purpose: 'At most ONE active assignment per job (DB-level double-assignment guard)',
        },
        {
          name: 'ux_deliveryassignments_active_rider',
          key: { riderId: 1 },
          unique: true,
          partialFilterExpression: { isActive: true },
          purpose: 'At most ONE active job per rider unless explicit batching (DB-level double-booking guard)',
        },
        { name: 'ix_deliveryassignments_job_created', key: { jobId: 1, createdAt: -1 }, purpose: 'Assignment history per job' },
        { name: 'ix_deliveryassignments_rider_created', key: { riderId: 1, createdAt: -1 }, purpose: 'Assignment history per rider' },
      ],
    },
    {
      name: 'proofofdelivery',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Proof photos/signatures kept 365 days minimum; legal hold overrides purge (policy in DATA-MIGRATION-PLAN).',
      indexes: [
        { name: 'ix_proofofdelivery_job_stage', key: { jobId: 1, stage: 1 }, purpose: 'Pickup/drop proof lookup' },
        { name: 'ix_proofofdelivery_job_image_hash', key: { jobId: 1, imageHash: 1 }, purpose: 'Duplicate image hash detection' },
        { name: 'ix_proofofdelivery_captured_at', key: { capturedAt: 1 }, purpose: 'Retention sweep' },
      ],
    },
    {
      name: 'proofmedia',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Proof photos/signatures stored privately; orphaned uploads purged after TTL; proof media kept with legal hold override.',
      indexes: [
        { name: 'ux_proofmedia_media_id', key: { mediaId: 1 }, unique: true, purpose: 'Proof media lookup' },
        { name: 'ix_proofmedia_company_job_stage_uploaded', key: { companyId: 1, jobId: 1, stage: 1, uploadedAt: -1 }, purpose: 'Job/stage proof media listing' },
        { name: 'ux_proofmedia_company_image_hash', key: { companyId: 1, imageHash: 1 }, unique: true, purpose: 'Duplicate proof image hash detection' },
        { name: 'ix_proofmedia_uploaded_at', key: { uploadedAt: 1 }, purpose: 'Orphaned proof media cleanup sweep' },
      ],
    },
    {
      name: 'equipmentshifts',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Commercial equipment shift proof kept 7 years for billing/dispute audit; evidence bundle hash stored on shift.',
      indexes: [
        { name: 'ux_equipmentshifts_shift_id', key: { shiftId: 1 }, unique: true, purpose: 'Equipment shift lookup' },
        { name: 'ix_equipmentshifts_company_booking', key: { companyId: 1, bookingId: 1, createdAt: -1 }, purpose: 'Shift history per booking' },
        { name: 'ix_equipmentshifts_company_vehicle_status', key: { companyId: 1, vehicleId: 1, status: 1, startedAt: -1 }, purpose: 'Active shift and vehicle shift history' },
        { name: 'ix_equipmentshifts_company_site_status', key: { companyId: 1, projectSiteId: 1, status: 1, startedAt: -1 }, purpose: 'Project-site shift proof listing' },
      ],
    },
    {
      name: 'deliveryevents',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Append-only event log kept 7 years; no updates/deletes through application code.',
      indexes: [
        { name: 'ux_deliveryevents_job_sequence', key: { jobId: 1, sequence: 1 }, unique: true, purpose: 'Monotonic per-job event sequence' },
        { name: 'ix_deliveryevents_job_at', key: { jobId: 1, at: 1 }, purpose: 'Timeline replay' },
      ],
    },
    {
      name: 'deliverydisputes',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Dispute + evidence kept 7 years; resolution audit immutable.',
      indexes: [
        { name: 'ux_deliverydisputes_dispute_id', key: { disputeId: 1 }, unique: true, purpose: 'Dispute id lookup' },
        { name: 'ix_deliverydisputes_company_status_sla', key: { companyId: 1, status: 1, slaDeadline: 1 }, purpose: 'Dispute queue + SLA breach alerts' },
        {
          name: 'ix_deliverydisputes_company_job_created',
          key: { companyId: 1, jobId: 1, createdAt: -1 },
          purpose: 'Job dispute history + active dispute dedupe (Chunk 6.7)',
        },
      ],
    },
    {
      name: 'codcollections',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Financial record kept 7 years (COD flag-gated; enabled only when DELIVERY_COD_ENABLED=true).',
      notes: 'Chunk 6.5: one collection ledger row per COD job; pending -> collected -> remitted with variance/mismatch and optional UPI QR fallback evidence.',
      indexes: [
        { name: 'ux_codcollections_job', key: { jobId: 1 }, unique: true, purpose: 'One collection record per job' },
        { name: 'ix_codcollections_company_remitted', key: { companyId: 1, remittedAt: 1 }, purpose: 'Remittance reconciliation' },
        { name: 'ix_codcollections_company_rider_status', key: { companyId: 1, riderId: 1, status: 1, collectedAt: -1 }, purpose: 'Rider COD ledger and remittance period scan' },
      ],
    },
    {
      name: 'codremittances',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'COD remittance batch kept 7 years for finance reconciliation/variance audit.',
      notes: 'Chunk 6.5: rider remittance batches reconciled against collected COD ledger rows; variance report matches ledger sums.',
      indexes: [
        { name: 'ux_codremittances_remittance_id', key: { remittanceId: 1 }, unique: true, purpose: 'Remittance id lookup' },
        { name: 'ux_codremittances_company_ref', key: { companyId: 1, remittanceRef: 1 }, unique: true, purpose: 'Duplicate remittance reference blocked per tenant' },
        { name: 'ix_codremittances_company_rider_recorded', key: { companyId: 1, riderId: 1, recordedAt: -1 }, purpose: 'Rider remittance history' },
        { name: 'ix_codremittances_company_status_recorded', key: { companyId: 1, status: 1, recordedAt: -1 }, purpose: 'Variance/matched remittance listing' },
      ],
    },
    {
      name: 'rtocases',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'RTO cases kept 7 years with proof/attempt log.',
      indexes: [
        { name: 'ux_rtocases_rto_id', key: { rtoId: 1 }, unique: true, purpose: 'RTO id lookup' },
        { name: 'ix_rtocases_job_status', key: { jobId: 1, status: 1 }, purpose: 'RTO flow lookup' },
        {
          name: 'ix_rtocases_company_status_created',
          key: { companyId: 1, status: 1, createdAt: -1 },
          purpose: 'Tenant RTO/no-show queue list by status (Chunk 6.6 admin list)',
        },
      ],
    },
    // ------------------------- rider domain -------------------------
    {
      name: 'riders',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Rider profile/KYC retained while active + statutory retention; PII encrypted at rest, phone masked in APIs/logs.',
      indexes: [
        { name: 'ux_riders_company_phone', key: { companyId: 1, phone: 1 }, unique: true, purpose: 'One rider identity per phone per company' },
        { name: 'ix_riders_company_status', key: { companyId: 1, status: 1 }, purpose: 'Rider directory filters' },
        { name: 'ix_riders_company_kyc', key: { companyId: 1, kycStatus: 1 }, purpose: 'Pending KYC queue' },
      ],
    },
    {
      name: 'rideravailability',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Current presence state only; overwritten per rider.',
      indexes: [
        { name: 'ux_rideravailability_rider', key: { riderId: 1 }, unique: true, purpose: 'Single availability row per rider' },
        { name: 'ix_rideravailability_company_status_heartbeat', key: { companyId: 1, status: 1, lastHeartbeatAt: 1 }, purpose: 'Stale GPS / offline sweeps + zone ops' },
        { name: 'ix_rideravailability_geo_2dsphere', key: { geo: '2dsphere' }, purpose: 'Chunk 3.1: nearest/radius rider candidate lookup ($geoNear)' },
        { name: 'ix_rideravailability_h3r9', key: { h3r9: 1 }, purpose: 'Chunk 3.1: H3 resolution-9 dispatch candidate buckets' },
        { name: 'ix_rideravailability_h3r8', key: { h3r8: 1 }, purpose: 'Chunk 3.1: H3 resolution-8 hyperlocal rider clustering' },
      ],
    },
    {
      name: 'riderdocuments',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Document metadata kept while active + 2 years; file references expire per document policy; PII encrypted.',
      indexes: [
        { name: 'ix_riderdocuments_rider_type', key: { riderId: 1, type: 1 }, purpose: 'Latest document per type' },
        { name: 'ix_riderdocuments_company_status_expiry', key: { companyId: 1, status: 1, expiresAt: 1 }, purpose: 'Expiry reminders (D-30/D-7/D-1) + dispatch gate' },
      ],
    },
    {
      name: 'ridervehicles',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Vehicle records kept while active + 2 years (safety/audit).',
      indexes: [
        { name: 'ux_ridervehicles_company_registration', key: { companyId: 1, registrationNumber: 1 }, unique: true, purpose: 'No duplicate vehicle registrations per company' },
        { name: 'ix_ridervehicles_rider_class_status', key: { riderId: 1, vehicleClass: 1, status: 1 }, purpose: 'Dispatch eligible vehicle lookup' },
      ],
    },
    {
      name: 'ridersubscriptions',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Subscription + invoice history kept 7 years (finance).',
      indexes: [
        { name: 'ux_ridersubscriptions_subscription_id', key: { subscriptionId: 1 }, unique: true, purpose: 'Subscription id lookup' },
        {
          name: 'ux_ridersubscriptions_one_active_per_rider',
          key: { riderId: 1 },
          unique: true,
          partialFilterExpression: { status: 'active' },
          purpose: 'Phase 1: only ONE active plan per rider (D4/D5)',
        },
        {
          name: 'ix_ridersubscriptions_rider_ends',
          key: { riderId: 1, endsAt: -1 },
          purpose: 'Expiry reminders + current plan',
        },
        {
          name: 'ix_ridersubscriptions_company_payment_order',
          key: { companyId: 1, paymentOrderId: 1 },
          purpose: 'Chunk 5.6 payment webhook lookup by provider order id',
        },
      ],
    },
    {
      name: 'riderplans',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Plan catalog configuration retained while referenced by subscriptions + 7 years finance/audit; no PII.',
      indexes: [
        {
          name: 'ux_riderplans_company_code',
          key: { companyId: 1, code: 1 },
          unique: true,
          purpose: 'Plan code unique per tenant (normalized uppercase)',
        },
        {
          name: 'ix_riderplans_company_active',
          key: { companyId: 1, active: 1 },
          purpose: 'Active tenant plan catalog listing',
        },
      ],
    },
    {
      name: 'riderinvoices',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Rider plan invoices/credit notes retained 7 years (finance/tax); no card data stored.',
      indexes: [
        { name: 'ux_riderinvoices_invoice_id', key: { invoiceId: 1 }, unique: true, purpose: 'Invoice lookup by id' },
        {
          name: 'ux_riderinvoices_company_number',
          key: { companyId: 1, invoiceNumber: 1 },
          unique: true,
          purpose: 'Invoice number unique per tenant',
        },
        {
          name: 'ix_riderinvoices_company_rider_issued',
          key: { companyId: 1, riderId: 1, issuedAt: -1 },
          purpose: 'Rider invoice list newest-first',
        },
      ],
    },
    {
      name: 'riderledgerentries',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Append-only financial ledger kept 7 years; corrections via reversal entries only.',
      indexes: [
        { name: 'ux_riderledgerentries_entry_id', key: { entryId: 1 }, unique: true, purpose: 'Entry lookup' },
        { name: 'ix_riderledgerentries_rider_created', key: { riderId: 1, createdAt: -1 }, purpose: 'Ledger statement' },
        {
          name: 'ux_riderledgerentries_idempotency',
          key: { riderId: 1, referenceType: 1, referenceId: 1, type: 1 },
          unique: true,
          purpose: 'Duplicate completion/webhook never double-credits the rider',
        },
      ],
    },
    {
      name: 'riderpayouts',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Payout + bank reference kept 7 years (finance/tax).',
      indexes: [
        { name: 'ux_riderpayouts_payout_id', key: { payoutId: 1 }, unique: true, purpose: 'Payout id lookup' },
        { name: 'ix_riderpayouts_company_status_created', key: { companyId: 1, status: 1, createdAt: -1 }, purpose: 'Payout batch queue' },
      ],
    },
    {
      name: 'riderdevices',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Device session rows kept until revoked + 1 year; invalid push tokens pruned on provider feedback.',
      indexes: [
        { name: 'ux_riderdevices_rider_device', key: { riderId: 1, deviceId: 1 }, unique: true, purpose: 'One session row per rider device' },
        { name: 'ix_riderdevices_rider_status', key: { riderId: 1, status: 1 }, purpose: 'Revoke sessions / active device list' },
      ],
    },
    {
      name: 'ridernotifications',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Rider in-app notification inbox rows kept 1 year; read/unread state and reminder dedupe by notificationId.',
      indexes: [
        { name: 'ux_ridernotifications_notification_id', key: { notificationId: 1 }, unique: true, purpose: 'Idempotent notification dispatch/reminder dedupe across restarts' },
        { name: 'ix_ridernotifications_company_rider_created', key: { companyId: 1, riderId: 1, createdAt: -1 }, purpose: 'Rider notification inbox newest-first' },
        { name: 'ix_ridernotifications_company_rider_read', key: { companyId: 1, riderId: 1, read: 1 }, purpose: 'Unread badge count and mark-all-read' },
      ],
    },
    {
      name: 'riderpenalties',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Penalty + appeal evidence kept 7 years; ledger reversal references the penalty.',
      indexes: [
        { name: 'ux_riderpenalties_penalty_id', key: { penaltyId: 1 }, unique: true, purpose: 'Penalty id lookup' },
        { name: 'ix_riderpenalties_rider_status_created', key: { riderId: 1, status: 1, createdAt: -1 }, purpose: 'Penalty/appeal history' },
      ],
    },
    {
      name: 'riderlocations',
      domain: 'rider',
      tenantScoped: true,
      retention: `Location history TTL = ${retentionDays} day(s) via TTL index on at (env DELIVERY_LOCATION_RETENTION_DAYS, max ${DELIVERY_LOCATION_RETENTION_DAYS_MAX}); active-job visibility only.`,
      notes: 'Highest-PII collection: never expose history to customers; active job location only, job-scoped tokens.',
      indexes: [
        {
          name: 'ttl_riderlocations_at',
          key: { at: 1 },
          expireAfterSeconds: retentionDays * 86400,
          purpose: `Automatic purge of location history after ${retentionDays} day(s)`,
        },
        { name: 'ix_riderlocations_rider_at', key: { riderId: 1, at: -1 }, purpose: 'Rider location trail (ops/audit)' },
        { name: 'ix_riderlocations_company_at', key: { companyId: 1, at: -1 }, purpose: 'Tenant-scoped retention/reconciliation' },
      ],
    },
    {
      name: 'safetyevents',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Rider SOS/selfie safety evidence kept 7 years (safety/legal); coordinates and notes retained inside evidence, phone masked, no raw selfie references/nonces.',
      indexes: [
        { name: 'ux_safetyevents_event_id', key: { eventId: 1 }, unique: true, purpose: 'Safety event lookup + idempotent evidence row' },
        {
          name: 'ix_safetyevents_company_type_status_created',
          key: { companyId: 1, type: 1, status: 1, createdAt: -1 },
          purpose: 'Ops SOS queue + rider selfie verification history',
        },
      ],
    },
    {
      name: 'deliveryfraudevents',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Fraud/risk decision evidence kept 7 years (audit/dispute); HMAC-hashed identifiers and masked metadata only, no raw PII.',
      indexes: [
        { name: 'ux_deliveryfraudevents_event_id', key: { eventId: 1 }, unique: true, purpose: 'Fraud event lookup + idempotent evidence row' },
        { name: 'ix_deliveryfraudevents_company_created', key: { companyId: 1, createdAt: -1 }, purpose: 'Tenant fraud risk event listing' },
        {
          name: 'ix_deliveryfraudevents_company_rider_action_created',
          key: { companyId: 1, riderId: 1, action: 1, createdAt: -1 },
          purpose: 'Rolling rider cancel/decline window counts',
        },
        {
          name: 'ix_deliveryfraudevents_company_identifier_action_created',
          key: { companyId: 1, identifierHash: 1, action: 1, createdAt: -1 },
          purpose: 'Tenant identifier velocity/abuse evidence lookups',
        },
      ],
    },
    {
      name: 'deliveryfraudblacklist',
      domain: 'rider',
      tenantScoped: true,
      retention: 'Tenant blacklist retains HMAC hashes + masked identifiers while active + 2 years audit; raw values never stored.',
      indexes: [
        { name: 'ux_deliveryfraudblacklist_entry_id', key: { entryId: 1 }, unique: true, purpose: 'Blacklist entry lookup/revoke' },
        {
          name: 'ux_deliveryfraudblacklist_company_type_hash',
          key: { companyId: 1, type: 1, valueHash: 1 },
          unique: true,
          purpose: 'One tenant blacklist row per identifier type/hash (reactivatable)',
        },
        {
          name: 'ix_deliveryfraudblacklist_company_active_type',
          key: { companyId: 1, active: 1, type: 1 },
          purpose: 'Tenant active blacklist lookup by identifier type',
        },
        { name: 'ix_deliveryfraudblacklist_company_created', key: { companyId: 1, createdAt: -1 }, purpose: 'Tenant blacklist audit listing' },
      ],
    },
    // ------------------------- captain KYC + DPDP privacy -------------------------
    {
      name: 'captainkycrecords',
      domain: 'rider',
      tenantScoped: true,
      retention:
        'Masked references + peppered hashes + consent audit only (no raw IDs/photos). Unverified/abandoned records expire after KYC_UNVERIFIED_TTL_DAYS (default 30) and are purged by cleanup; verified minimal status/hashes retained per policy.',
      indexes: [
        {
          name: 'ux_captainkycrecords_company_captain',
          key: { companyId: 1, captainId: 1 },
          unique: true,
          purpose: 'One active pilot KYC record per pilot per tenant',
        },
        {
          name: 'ix_captainkycrecords_company_dl_hash',
          key: { companyId: 1, dlHash: 1, status: 1 },
          purpose: 'Duplicate DL identity detection across pilot accounts',
        },
        {
          name: 'ix_captainkycrecords_company_rc_hash',
          key: { companyId: 1, rcHash: 1, status: 1 },
          purpose: 'Duplicate RC identity detection across pilot accounts',
        },
        {
          name: 'ix_captainkycrecords_company_bank_hash',
          key: { companyId: 1, bankOrUpiHash: 1 },
          purpose: 'Duplicate payout account/UPI detection + bank verification cache',
        },
        {
          name: 'ix_captainkycrecords_expiry_status',
          key: { status: 1, expiresAt: 1 },
          purpose: 'Batched TTL cleanup of expired unverified/abandoned KYC records',
        },
      ],
    },
    {
      name: 'privacydeletionrequests',
      domain: 'privacy',
      tenantScoped: true,
      retention:
        'Data-subject deletion requests retained as compliance audit; covered categories list erased vs legally retained records with reason codes.',
      indexes: [
        {
          name: 'ux_privacydeletionrequests_request_id',
          key: { requestId: 1 },
          unique: true,
          purpose: 'Deletion request id lookup',
        },
        {
          name: 'ix_privacydeletionrequests_company_subject',
          key: { companyId: 1, subjectType: 1, subjectId: 1, requestedAt: -1 },
          purpose: 'Latest deletion request status for one subject',
        },
        {
          name: 'ix_privacydeletionrequests_company_status',
          key: { companyId: 1, status: 1, requestedAt: -1 },
          purpose: 'Deletion request processing queue and status reporting',
        },
      ],
    },
    // ------------------------- rewards program -------------------------
    {
      name: 'reward_programs',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Config history; retained for audit. Superseded programs are archived, never deleted.',
      indexes: [
        { name: 'ux_reward_programs_company_code', key: { companyId: 1, code: 1 }, unique: true, purpose: 'Program code unique per tenant' },
        { name: 'ix_reward_programs_company_status', key: { companyId: 1, status: 1 }, purpose: 'Active/paused program lookup' },
      ],
    },
    {
      name: 'reward_rules',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Versioned rules; retained for audit. Effective dating controls runtime use.',
      indexes: [
        { name: 'ux_reward_rules_program_code', key: { companyId: 1, programId: 1, code: 1 }, unique: true, purpose: 'Rule code unique per program' },
        { name: 'ix_reward_rules_company_audience_active', key: { companyId: 1, audience: 1, active: 1 }, purpose: 'Active rules by audience' },
      ],
    },
    {
      name: 'commission_slab_configs',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Versioned slab history; never deleted. Ride snapshots keep historical rates immutable.',
      indexes: [
        { name: 'ux_commission_slab_configs_company_version', key: { companyId: 1, version: 1 }, unique: true, purpose: 'One row per tenant slab version' },
        { name: 'ix_commission_slab_configs_active', key: { companyId: 1, active: 1, effectiveFrom: -1 }, purpose: 'Resolve active effective slab config' },
      ],
    },
    {
      name: 'milestone_progress',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Period counters; retained for reconciliation and audit.',
      indexes: [
        { name: 'ux_milestone_progress_key', key: { companyId: 1, audience: 1, subjectId: 1, periodType: 1, periodKey: 1, ruleId: 1 }, unique: true, purpose: 'Idempotent progress doc per subject/period/rule' },
        { name: 'ix_milestone_progress_subject', key: { companyId: 1, audience: 1, subjectId: 1 }, purpose: 'Snapshot reads for one subject' },
      ],
    },
    {
      name: 'milestone_outbox',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Processed events retained 30 days for replay/debug; failures dead-lettered.',
      indexes: [
        { name: 'ux_milestone_outbox_event', key: { eventId: 1 }, unique: true, purpose: 'Outbox event dedupe' },
        { name: 'ix_milestone_outbox_status_next', key: { status: 1, nextAttemptAt: 1 }, purpose: 'Worker claim/retry sweep' },
      ],
    },
    {
      name: 'reward_grants',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Append-only grant records; revoked grants retained for audit.',
      indexes: [
        { name: 'ux_reward_grants_period', key: { companyId: 1, audience: 1, subjectId: 1, ruleId: 1, periodKey: 1 }, unique: true, purpose: 'One grant per subject/rule/period' },
        { name: 'ix_reward_grants_company_month_status', key: { companyId: 1, monthKey: 1, status: 1 }, purpose: 'Monthly budget aggregation + grant listing' },
        { name: 'ix_reward_grants_company_created', key: { companyId: 1, createdAt: -1 }, purpose: 'Newest-first grant listing' },
      ],
    },
    {
      name: 'free_day_credits',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Credit wallet history; used/expired credits retained for audit.',
      indexes: [
        { name: 'ux_free_day_credits_credit_id', key: { creditId: 1 }, unique: true, purpose: 'Credit lookup by id' },
        { name: 'ix_free_day_credits_rider_status', key: { companyId: 1, riderId: 1, status: 1 }, purpose: 'Available credit balance per rider' },
        { name: 'ix_free_day_credits_rider_date', key: { companyId: 1, riderId: 1, usedIstDate: 1 }, purpose: 'Active commission-free day lookup' },
      ],
    },
    {
      name: 'customer_cashback_wallets',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Monthly cashback wallets; retained for finance reconciliation.',
      indexes: [
        { name: 'ux_customer_cashback_wallets_month', key: { companyId: 1, customerId: 1, monthKey: 1 }, unique: true, purpose: 'One cashback wallet per customer per IST month' },
        { name: 'ix_customer_cashback_wallets_customer_status', key: { companyId: 1, customerId: 1, status: 1 }, purpose: 'Active wallet lookup at quote/booking' },
      ],
    },
    {
      name: 'free_day_activations',
      domain: 'delivery',
      tenantScoped: true,
      retention: 'Per-day commission-free activations; retained for audit and savings reconciliation.',
      indexes: [
        { name: 'ux_free_day_activations_rider_date', key: { companyId: 1, riderId: 1, istDate: 1 }, unique: true, purpose: 'One commission-free activation per rider per IST day' },
        { name: 'ix_free_day_activations_company_date_status', key: { companyId: 1, istDate: 1, status: 1 }, purpose: 'Reconciler day-close sweep of active activations' },
      ],
    },
  ];
}

export type DeliveryMigrationOp =
  | {
      collection: string;
      action: 'createCollection';
      rollback: { action: 'dropCollection'; collection: string };
    }
  | {
      collection: string;
      action: 'createIndex';
      name: string;
      key: Record<string, IndexDirection>;
      unique?: boolean;
      partialFilterExpression?: Record<string, unknown>;
      expireAfterSeconds?: number;
      rollback: { action: 'dropIndex'; collection: string; indexName: string };
    };

export function buildDeliveryMigrationOps(env: NodeJS.ProcessEnv = process.env): DeliveryMigrationOp[] {
  const ops: DeliveryMigrationOp[] = [];
  for (const spec of buildDeliveryCollectionSpecs(env)) {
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

export const DELIVERY_REFERENCE_COLLECTIONS = ['deliverymigrations'] as const;

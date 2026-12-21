import {
  buildRideCollectionSpecs,
  buildRideMigrationOps,
  RIDE_ACTIVE_ASSIGNMENT_STATUSES,
  RIDE_IDEMPOTENCY_TTL_HOURS_DEFAULT,
  RIDE_IDEMPOTENCY_TTL_HOURS_MAX,
  RIDE_IDEMPOTENCY_TTL_HOURS_MIN,
  RIDE_QUOTE_RETENTION_DAYS_DEFAULT,
  RIDE_QUOTE_RETENTION_DAYS_MAX,
  RIDES_MIGRATION_ID,
  resolveRideIdempotencyTtlHours,
  resolveRideQuoteRetentionDays,
} from './rides-index-manifest';

const EXPECTED_COLLECTIONS = [
  'rides',
  'ridezones',
  'ride_ratecards',
  'ride_quotes',
  'ride_offers',
  'ride_assignments',
  'ride_financials',
  'ride_payment_intents',
  'ride_webhook_events',
  'mobility_ledger_entries',
  'ride_daily_counters',
  'rider_compliance_states',
  'ride_penalties',
  'customer_passes',
  'customer_pass_usages',
  'settlement_transfers',
  'settlement_provider_report_entries',
  'settlement_bank_credits',
  'settlement_manual_payout_batches',
  'ride_disputes',
  'ride_safety_events',
  'ride_customer_preferences',
  'rider_linked_accounts',
  'ride_idempotency_keys',
];

describe('local rides data/index migration manifest (Phase 0.4)', () => {
  const specs = buildRideCollectionSpecs({});
  const byName = (name: string) => specs.find((spec) => spec.name === name)!;

  it('declares unique collection names covering the roadmap list and supporting collections', () => {
    const names = specs.map((spec) => spec.name);
    expect(new Set(names).size).toBe(names.length);
    expect(specs).toHaveLength(EXPECTED_COLLECTIONS.length);
    expect(names.sort()).toEqual([...EXPECTED_COLLECTIONS].sort());
    for (const required of [
      'rides',
      'ridezones',
      'ride_ratecards',
      'ride_financials',
      'mobility_ledger_entries',
      'rider_compliance_states',
      'customer_passes',
      'customer_pass_usages',
      'settlement_transfers',
    ]) {
      expect(names).toContain(required);
    }
    expect(RIDES_MIGRATION_ID).toBe('rides-phase0-2026-12-20');
  });

  it('has unique index names per collection, bounded names, non-empty keys and purposes', () => {
    for (const spec of specs) {
      expect(spec.retention.trim().length).toBeGreaterThan(10);
      const indexNames = spec.indexes.map((index) => index.name);
      expect(new Set(indexNames).size).toBe(indexNames.length);
      for (const index of spec.indexes) {
        expect(Object.keys(index.key).length).toBeGreaterThan(0);
        expect(index.purpose.length).toBeGreaterThan(5);
        expect(index.name.length).toBeLessThanOrEqual(64);
        // Collection prefix convention keeps index names easy to trace.
        expect(index.name.includes(spec.name)).toBe(true);
      }
    }
  });

  it('enforces anti-double-booking with equality-style unique partial indexes on active assignments', () => {
    expect(RIDE_ACTIVE_ASSIGNMENT_STATUSES).toEqual([
      'driver_assigned',
      'en_route_pickup',
      'arrived_pickup',
      'in_progress',
      'arrived_drop',
      'payment_pending',
    ]);
    const assignments = byName('ride_assignments');
    const rideIdx = assignments.indexes.find((i) => i.name === 'ux_ride_assignments_active_ride')!;
    const riderIdx = assignments.indexes.find((i) => i.name === 'ux_ride_assignments_active_rider')!;
    const vehicleIdx = assignments.indexes.find((i) => i.name === 'ux_ride_assignments_active_vehicle')!;
    expect(rideIdx).toMatchObject({ unique: true, key: { rideId: 1 }, partialFilterExpression: { isActive: true } });
    expect(riderIdx).toMatchObject({ unique: true, key: { riderId: 1 }, partialFilterExpression: { isActive: true } });
    expect(vehicleIdx).toMatchObject({ unique: true, key: { vehicleId: 1 }, partialFilterExpression: { isActive: true } });
    expect(assignments.notes).toContain('isActive=true');
  });

  it('uses only equality-style partial filters (portable across MongoDB versions)', () => {
    let partialCount = 0;
    for (const spec of specs) {
      for (const index of spec.indexes) {
        if (!index.partialFilterExpression) continue;
        partialCount += 1;
        expect(index.unique).toBe(true);
        for (const value of Object.values(index.partialFilterExpression)) {
          expect(typeof value === 'object' && value !== null).toBe(false);
        }
      }
    }
    expect(partialCount).toBeGreaterThanOrEqual(4);
  });

  it('allows only one active customer pass per customer', () => {
    const passes = byName('customer_passes');
    const activeIdx = passes.indexes.find((i) => i.name === 'ux_customer_passes_active_customer')!;
    expect(activeIdx).toMatchObject({
      unique: true,
      key: { companyId: 1, customerId: 1 },
      partialFilterExpression: { isActive: true },
    });
    expect(passes.notes).toContain('isActive=true');
  });

  it('locks one-time quote tokens and TTL retention for quotes + idempotency records', () => {
    expect(resolveRideQuoteRetentionDays({})).toBe(RIDE_QUOTE_RETENTION_DAYS_DEFAULT);
    expect(resolveRideQuoteRetentionDays({ RIDE_QUOTE_RETENTION_DAYS: '7' })).toBe(7);
    expect(resolveRideQuoteRetentionDays({ RIDE_QUOTE_RETENTION_DAYS: '500' })).toBe(RIDE_QUOTE_RETENTION_DAYS_MAX);
    expect(resolveRideQuoteRetentionDays({ RIDE_QUOTE_RETENTION_DAYS: 'abc' })).toBe(RIDE_QUOTE_RETENTION_DAYS_DEFAULT);

    const quotes = byName('ride_quotes');
    expect(quotes.indexes.find((i) => i.name === 'ux_ride_quotes_quote_id')).toMatchObject({ unique: true, key: { quoteId: 1 } });
    expect(quotes.indexes.find((i) => i.name === 'ux_ride_quotes_token_hash')).toMatchObject({ unique: true, key: { tokenHash: 1 } });
    const ttlDefault = quotes.indexes.find((i) => i.name === 'ttl_ride_quotes_expires_at')!;
    expect(ttlDefault.expireAfterSeconds).toBe(RIDE_QUOTE_RETENTION_DAYS_DEFAULT * 86400);
    const custom = buildRideCollectionSpecs({ RIDE_QUOTE_RETENTION_DAYS: '7' })
      .find((s) => s.name === 'ride_quotes')!
      .indexes.find((i) => i.name === 'ttl_ride_quotes_expires_at')!;
    expect(custom.expireAfterSeconds).toBe(7 * 86400);

    expect(resolveRideIdempotencyTtlHours({})).toBe(RIDE_IDEMPOTENCY_TTL_HOURS_DEFAULT);
    expect(resolveRideIdempotencyTtlHours({ RIDE_IDEMPOTENCY_TTL_HOURS: '0' })).toBe(RIDE_IDEMPOTENCY_TTL_HOURS_MIN);
    expect(resolveRideIdempotencyTtlHours({ RIDE_IDEMPOTENCY_TTL_HOURS: '9999' })).toBe(RIDE_IDEMPOTENCY_TTL_HOURS_MAX);
    const idem = byName('ride_idempotency_keys');
    expect(idem.indexes.find((i) => i.name === 'ux_ride_idempotency_keys_scope_key')).toMatchObject({
      unique: true,
      key: { scope: 1, keyHash: 1 },
    });
    expect(idem.indexes.find((i) => i.name === 'ttl_ride_idempotency_keys_expires_at')).toMatchObject({
      key: { expiresAt: 1 },
      expireAfterSeconds: 0,
    });
  });

  it('locks ledger, financial, daily-counter and settlement idempotency constraints', () => {
    const ledger = byName('mobility_ledger_entries');
    expect(ledger.indexes.find((i) => i.name === 'ux_mobility_ledger_entries_idempotency')).toMatchObject({
      unique: true,
      key: { riderId: 1, referenceType: 1, referenceId: 1, type: 1 },
    });
    const financials = byName('ride_financials');
    expect(financials.indexes.find((i) => i.name === 'ux_ride_financials_ride_id')).toMatchObject({
      unique: true,
      key: { rideId: 1 },
    });
    const counters = byName('ride_daily_counters');
    expect(counters.indexes.find((i) => i.name === 'ux_ride_daily_counters_rider_day')).toMatchObject({
      unique: true,
      key: { riderId: 1, istDayKey: 1 },
    });
    const compliance = byName('rider_compliance_states');
    expect(compliance.indexes.find((i) => i.name === 'ux_rider_compliance_states_company_rider')).toMatchObject({
      unique: true,
      key: { companyId: 1, riderId: 1 },
    });
    const transfers = byName('settlement_transfers');
    expect(transfers.indexes.find((i) => i.name === 'ux_settlement_transfers_transfer_id')).toMatchObject({
      unique: true,
      key: { transferId: 1 },
    });
    expect(transfers.indexes.find((i) => i.name === 'ux_settlement_transfers_idempotency')).toMatchObject({
      unique: true,
      key: { idempotencyKey: 1 },
    });
  });

  it('declares a matching rollback action for every migration operation', () => {
    const ops = buildRideMigrationOps({});
    const indexCount = specs.reduce((sum, spec) => sum + spec.indexes.length, 0);
    expect(ops).toHaveLength(specs.length + indexCount);
    for (const op of ops) {
      if (op.action === 'createCollection') {
        expect(op.rollback).toEqual({ action: 'dropCollection', collection: op.collection });
      } else {
        expect(op.rollback).toEqual({ action: 'dropIndex', collection: op.collection, indexName: op.name });
      }
    }
  });
});

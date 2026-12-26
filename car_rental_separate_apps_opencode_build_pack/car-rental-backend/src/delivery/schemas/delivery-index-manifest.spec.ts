import {
  buildDeliveryCollectionSpecs,
  buildDeliveryMigrationOps,
  DELIVERY_ACTIVE_ASSIGNMENT_STATUSES,
  DELIVERY_LOCATION_RETENTION_DAYS_DEFAULT,
  DELIVERY_LOCATION_RETENTION_DAYS_MAX,
  DELIVERY_MIGRATION_ID,
  resolveLocationRetentionDays,
} from './delivery-index-manifest';

describe('delivery data/index migration manifest (Chunk 0.4)', () => {
  const specs = buildDeliveryCollectionSpecs({});
  const byName = (name: string) => specs.find((spec) => spec.name === name)!;

  it('declares unique collection names covering delivery + rider domains', () => {
    const names = specs.map((spec) => spec.name);
    expect(new Set(names).size).toBe(names.length);
    expect(specs).toHaveLength(50);
    for (const required of [
      'servicezones', 'pincodecentroids', 'deliverypricingrules', 'deliveryquotes', 'deliveryjobs',
      'deliverystops', 'deliveryparcels', 'deliveryslots', 'deliveryoffers', 'deliveryassignments',
      'proofofdelivery', 'proofmedia', 'equipmentshifts', 'deliveryevents', 'deliverydisputes', 'codcollections', 'codremittances', 'rtocases',
      'deliveryidempotencykeys', 'deliverybookinglocks', 'deliverypaymentintents', 'deliveryledgerentries',
      'riders', 'rideravailability', 'riderdocuments', 'ridervehicles', 'ridersubscriptions',
      'riderplans', 'riderinvoices', 'ridernotifications',
      'riderledgerentries', 'riderpayouts', 'riderdevices', 'riderpenalties', 'riderlocations',
      'safetyevents', 'deliveryfraudevents', 'deliveryfraudblacklist',
      'reward_programs', 'reward_rules', 'commission_slab_configs', 'milestone_progress',
      'milestone_outbox', 'reward_grants', 'free_day_credits', 'customer_cashback_wallets',
      'free_day_activations', 'captainkycrecords', 'privacydeletionrequests',
    ]) {
      expect(names).toContain(required);
    }
    expect(DELIVERY_MIGRATION_ID).toBe('delivery-track0-2026-12-19');
  });

  it('has unique index names per collection and non-empty purpose on every index', () => {
    for (const spec of specs) {
      const names = spec.indexes.map((index) => index.name);
      expect(new Set(names).size).toBe(names.length);
      for (const index of spec.indexes) {
        expect(Object.keys(index.key).length).toBeGreaterThan(0);
        expect(index.purpose.length).toBeGreaterThan(5);
        expect(index.name.length).toBeLessThanOrEqual(64);
      }
    }
  });

  it('enforces anti-double-booking via unique partial indexes on active assignments', () => {
    expect(DELIVERY_ACTIVE_ASSIGNMENT_STATUSES).toEqual([
      'assigned', 'accepted', 'en_route_pickup', 'arrived_pickup', 'picked_up', 'in_transit', 'arrived_drop',
    ]);
    const assignments = byName('deliveryassignments');
    const jobIdx = assignments.indexes.find((i) => i.name === 'ux_deliveryassignments_active_job')!;
    const riderIdx = assignments.indexes.find((i) => i.name === 'ux_deliveryassignments_active_rider')!;
    expect(jobIdx).toMatchObject({ unique: true, key: { jobId: 1 }, partialFilterExpression: { isActive: true } });
    expect(riderIdx).toMatchObject({ unique: true, key: { riderId: 1 }, partialFilterExpression: { isActive: true } });
    expect(assignments.notes).toContain('isActive=true');
  });

  it('allows only one active rider subscription in Phase 1', () => {
    const subs = byName('ridersubscriptions');
    const activeIdx = subs.indexes.find((i) => i.name === 'ux_ridersubscriptions_one_active_per_rider')!;
    expect(activeIdx).toMatchObject({ unique: true, key: { riderId: 1 }, partialFilterExpression: { status: 'active' } });
  });

  it('uses only equality-style partial filters (portable across MongoDB versions)', () => {
    for (const spec of specs) {
      for (const index of spec.indexes) {
        if (!index.partialFilterExpression) continue;
        for (const value of Object.values(index.partialFilterExpression)) {
          expect(typeof value === 'object' && value !== null).toBe(false);
        }
      }
    }
  });

  it('applies location-history TTL retention policy with env override and clamp', () => {
    expect(resolveLocationRetentionDays({})).toBe(DELIVERY_LOCATION_RETENTION_DAYS_DEFAULT);
    expect(resolveLocationRetentionDays({ DELIVERY_LOCATION_RETENTION_DAYS: '7' })).toBe(7);
    expect(resolveLocationRetentionDays({ DELIVERY_LOCATION_RETENTION_DAYS: '500' })).toBe(DELIVERY_LOCATION_RETENTION_DAYS_MAX);
    expect(resolveLocationRetentionDays({ DELIVERY_LOCATION_RETENTION_DAYS: 'abc' })).toBe(DELIVERY_LOCATION_RETENTION_DAYS_DEFAULT);

    const ttlDefault = byName('riderlocations').indexes.find((i) => i.name === 'ttl_riderlocations_at')!;
    expect(ttlDefault.expireAfterSeconds).toBe(30 * 86400);
    const custom = buildDeliveryCollectionSpecs({ DELIVERY_LOCATION_RETENTION_DAYS: '7' })
      .find((s) => s.name === 'riderlocations')!
      .indexes.find((i) => i.name === 'ttl_riderlocations_at')!;
    expect(custom.expireAfterSeconds).toBe(7 * 86400);
    expect(byName('riderlocations').retention).toContain('TTL');
    expect(byName('riderlocations').notes).toContain('active job location only');
  });

  it('creates idempotent ledger + event sequence constraints', () => {
    const ledger = byName('riderledgerentries');
    expect(ledger.indexes.find((i) => i.name === 'ux_riderledgerentries_idempotency')).toMatchObject({
      unique: true,
      key: { riderId: 1, referenceType: 1, referenceId: 1, type: 1 },
    });
    const events = byName('deliveryevents');
    expect(events.indexes.find((i) => i.name === 'ux_deliveryevents_job_sequence')).toMatchObject({
      unique: true,
      key: { jobId: 1, sequence: 1 },
    });
  });

  it('declares 2dsphere + H3 indexes for pincode centroids and marketplace listings (Chunk 1.1)', () => {
    const pincodes = byName('pincodecentroids');
    expect(pincodes.indexes.find((i) => i.name === 'ix_pincodecentroids_geo_2dsphere')).toMatchObject({
      key: { geo: '2dsphere' },
    });
    expect(pincodes.indexes.find((i) => i.name === 'ix_pincodecentroids_h3r9')).toMatchObject({ key: { h3r9: 1 } });
    expect(pincodes.indexes.find((i) => i.name === 'ix_pincodecentroids_h3r8')).toMatchObject({ key: { h3r8: 1 } });
    const listings = byName('marketplace_listings');
    expect(listings.domain).toBe('marketplace');
    expect(listings.indexes.find((i) => i.name === 'ix_marketplacelistings_geo_2dsphere')).toMatchObject({
      key: { geo: '2dsphere' },
    });
    expect(listings.indexes.find((i) => i.name === 'ix_marketplacelistings_h3r9')).toMatchObject({ key: { h3r9: 1 } });
    expect(listings.indexes.find((i) => i.name === 'ix_marketplacelistings_h3r8')).toMatchObject({ key: { h3r8: 1 } });
  });

  it('declares 2dsphere + H3 indexes for rider availability dispatch candidates (Chunk 3.1)', () => {
    const availability = byName('rideravailability');
    expect(availability.indexes.find((i) => i.name === 'ix_rideravailability_geo_2dsphere')).toMatchObject({
      key: { geo: '2dsphere' },
    });
    expect(availability.indexes.find((i) => i.name === 'ix_rideravailability_h3r9')).toMatchObject({ key: { h3r9: 1 } });
    expect(availability.indexes.find((i) => i.name === 'ix_rideravailability_h3r8')).toMatchObject({ key: { h3r8: 1 } });
  });

  it('declares a matching rollback action for every migration operation', () => {
    const ops = buildDeliveryMigrationOps({});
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

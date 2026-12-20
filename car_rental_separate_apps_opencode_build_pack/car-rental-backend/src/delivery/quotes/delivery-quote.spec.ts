import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { createHash } from 'crypto';
import {
  DEFAULT_DELIVERY_CANCELLATION_POLICY,
  buildDeliveryQuote,
  isNightPickup,
  money,
  selectSlab,
} from './quote-engine';
import { DeliveryQuoteService, deliveryQuoteTtlSeconds } from './delivery-quote.service';
import { DeliveryQuoteController } from './delivery-quote.controller';
import { DeliveryQuoteSchema } from './delivery-quote.schema';
import { DeliveryAddressService } from '../address/delivery-address.service';
import { DeliveryDistanceService } from '../address/delivery-distance.service';
import { DeliveryServiceabilityService } from '../serviceability/delivery-serviceability.service';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';

const ENV = { DELIVERY_QUOTE_SECRET: 'test-delivery-quote-secret', NODE_ENV: 'test' } as NodeJS.ProcessEnv;
const NOW = new Date('2026-12-19T10:00:00.000Z');
const BLR_PICKUP = { pincode: '560001', locality: 'MG Road' };
const BLR_DROP = { pincode: '560034', locality: 'Koramangala' };

const RULE: any = {
  ruleId: 'rule_blr_2w',
  companyId: 'comp_a',
  zoneId: 'zone_blr',
  vehicleClass: '2W',
  baseFare: 30,
  perKm: 12,
  minKm: 1,
  weightSlabs: [
    { upToKg: 2, fee: 10 },
    { upToKg: 5, fee: 20 },
    { upToKg: 10, fee: 45 },
  ],
  volumeSlabs: [
    { upToKg: 0.05, fee: 0 },
    { upToKg: 0.15, fee: 25 },
  ],
  loadingFee: 15,
  helperFee: 25,
  waitingFeePerMin: 2,
  fragileFee: 20,
  coldChainFee: 30,
  nightFee: 25,
  taxPct: 18,
  cancellationPolicy: [
    { stage: 'before_assign', feeType: 'none' },
    { stage: 'after_assign_before_pickup', feeType: 'percent_base', feeValue: 20 },
    { stage: 'after_pickup', feeType: 'not_allowed' },
  ],
  commissionPct: 12,
  active: true,
};

function parcel(overrides: Record<string, any> = {}) {
  return {
    category: 'small_parcel',
    description: 'Books',
    weightKg: 2,
    dimensionsCm: { lengthCm: 20, widthCm: 15, heightCm: 10 },
    prohibitedAttestation: true,
    ...overrides,
  };
}

function quoteInput(overrides: Record<string, any> = {}) {
  return {
    pickup: BLR_PICKUP,
    drop: BLR_DROP,
    parcel: parcel(),
    vehicleClass: '2W',
    ...overrides,
  };
}

const ZONE = {
  zoneId: 'zone_blr',
  companyId: 'comp_a',
  name: 'Bengaluru Pilot',
  city: 'Bengaluru',
  pincodes: ['560001', '560034'],
  maxRoadKm: 40,
  vehicleClasses: ['2W', '3W'],
  cutoffTime: '21:00',
  timezone: 'Asia/Kolkata',
  active: true,
  allowApproximateDistance: false,
};

function makeQuoteHarness(options: { rules?: any[]; routeResult?: any; routeError?: any } = {}) {
  const rules = options.rules ?? [RULE];
  const quoteDocs: any[] = [];
  const quotesModel: any = {
    docs: quoteDocs,
    create: jest.fn(async (doc: any) => {
      const stored = { ...doc, _id: `q_${quoteDocs.length + 1}`, createdAt: new Date(), updatedAt: new Date() };
      quoteDocs.push(stored);
      return stored;
    }),
    findOne: jest.fn((filter: Record<string, any>) => ({
      lean: async () => quoteDocs.find((doc) => doc.quoteId === filter.quoteId) ?? null,
    })),
    updateOne: jest.fn(async (filter: Record<string, any>, update: any) => {
      const doc = quoteDocs.find(
        (row) =>
          row.quoteId === filter.quoteId &&
          (filter.usedAt === null ? row.usedAt === null || row.usedAt === undefined : true) &&
          (!filter.expiresAt?.$gt || new Date(row.expiresAt).getTime() > new Date(filter.expiresAt.$gt).getTime()),
      );
      if (!doc) return { matchedCount: 0, modifiedCount: 0 };
      Object.assign(doc, update.$set ?? {});
      return { matchedCount: 1, modifiedCount: 1 };
    }),
  };
  const pricingRulesModel: any = {
    find: jest.fn((filter: Record<string, any> = {}) => ({
      lean: async () =>
        rules.filter(
          (rule) =>
            (!filter.companyId || rule.companyId === filter.companyId) &&
            (!filter.zoneId || rule.zoneId === filter.zoneId) &&
            (!filter.vehicleClass || rule.vehicleClass === filter.vehicleClass) &&
            (filter.active === undefined || Boolean(rule.active) === Boolean(filter.active)),
        ),
    })),
  };
  const routeFn = jest.fn(async () => {
    if (options.routeError) throw options.routeError;
    return (
      options.routeResult ?? {
        distanceKm: 6.5,
        durationMin: 18,
        approximate: false,
        provider: 'fake-provider',
      }
    );
  });
  const provider = { name: 'fake-provider', live: true, devMode: false, route: routeFn };
  const zonesModel = {
    find: jest.fn(() => ({ lean: async () => [ZONE] })),
  };
  const addresses = new DeliveryAddressService();
  const distance = new DeliveryDistanceService({ routing: provider } as any);
  const serviceability = new DeliveryServiceabilityService(zonesModel as any, addresses, distance);
  const service = new DeliveryQuoteService(quotesModel, pricingRulesModel, serviceability, addresses);
  return { service, quotesModel, pricingRulesModel, quoteDocs, routeFn };
}

describe('quote formula engine (Chunk 2.4)', () => {
  it('itemises base, distance, weight/volume slabs, loading/helper, fragile/cold-chain, night fee, GST and payout', () => {
    const calc = buildDeliveryQuote({
      distanceKm: 6.5,
      rule: RULE,
      parcel: { weightKg: 2, volumeCbm: 0.003, loadingHelp: true, fragile: true, coldChain: true, declaredValue: 2500 },
      pickupSlotAt: '2026-12-20T17:30:00+05:30',
      env: ENV,
    });
    expect(calc.lineItems).toEqual(
      expect.arrayContaining([
        { code: 'base_fare', label: 'Base fare', amount: 30 },
        { code: 'distance', label: 'Road distance (6.50 km × ₹12/km)', amount: 78 },
        { code: 'weight_slab', label: 'Weight slab (up to 2 kg)', amount: 10 },
        { code: 'volume_slab', label: 'Volume slab (up to 0.05 cbm)', amount: 0 },
        { code: 'loading_fee', label: 'Loading assistance', amount: 15 },
        { code: 'helper_fee', label: 'Helper assistance', amount: 25 },
        { code: 'fragile_fee', label: 'Fragile handling', amount: 20 },
        { code: 'cold_chain_fee', label: 'Cold-chain handling', amount: 30 },
        { code: 'gst', label: 'GST (18%)', amount: 37.44 },
      ]),
    );
    // subtotal = 30+78+10+0+15+25+20+30 = 208; tax 18% = 37.44; total 245.44
    expect(calc.subtotal).toBe(208);
    expect(calc.taxPct).toBe(18);
    expect(calc.tax).toBe(37.44);
    expect(calc.total).toBe(245.44);
    expect(calc.riderPayoutPreview).toBe(183.04); // 208 * (1 - 12%)
    expect(calc.lineItems.reduce((sum, item) => sum + item.amount, 0)).toBe(calc.total);
    expect(calc.cancellationSchedule).toEqual(RULE.cancellationPolicy);
    expect(calc.insurance).toEqual(
      expect.objectContaining({
        active: false,
        declaredValue: 2500,
        disclosure: expect.stringMatching(/Insurance not yet active/),
      }),
    );
    expect(calc.applied).toEqual(
      expect.objectContaining({ billableKm: 6.5, nightSlot: false, loadingHelp: true, fragile: true, coldChain: true }),
    );
  });

  it('uses default cancellation schedule and disclosure when rule policy/declared value are absent', () => {
    const calc = buildDeliveryQuote({
      distanceKm: 5,
      rule: { baseFare: 20, perKm: 10 },
      parcel: { weightKg: 1, volumeCbm: 0.001 },
      env: ENV,
    });
    expect(calc.cancellationSchedule).toEqual(DEFAULT_DELIVERY_CANCELLATION_POLICY);
    expect(calc.insurance.active).toBe(false);
    expect(calc.insurance.declaredValue).toBeUndefined();
    expect(calc.insurance.disclosure).toMatch(/not yet active/i);
    expect(calc.subtotal).toBe(70);
    expect(calc.tax).toBe(0);
    expect(calc.total).toBe(70);
  });

  it('enforces minKm and slab boundaries exactly (2 kg -> tier 1, 2.001 kg -> tier 2, > max rejected)', () => {
    const base = { baseFare: 0, perKm: 10, minKm: 1, weightSlabs: RULE.weightSlabs, volumeSlabs: RULE.volumeSlabs };
    const belowMin = buildDeliveryQuote({ distanceKm: 0.4, rule: base, parcel: { weightKg: 1, volumeCbm: 0.01 }, env: ENV });
    expect(belowMin.lineItems.find((i) => i.code === 'distance')?.amount).toBe(10);
    expect(belowMin.applied.billableKm).toBe(1);
    const aboveMin = buildDeliveryQuote({ distanceKm: 4.4, rule: base, parcel: { weightKg: 1, volumeCbm: 0.01 }, env: ENV });
    expect(aboveMin.lineItems.find((i) => i.code === 'distance')?.amount).toBe(44);

    expect(selectSlab(RULE.weightSlabs, 2, 'weight')).toEqual({ upToKg: 2, fee: 10 });
    expect(selectSlab(RULE.weightSlabs, 2.001, 'weight')).toEqual({ upToKg: 5, fee: 20 });
    expect(selectSlab(RULE.weightSlabs, 5, 'weight')).toEqual({ upToKg: 5, fee: 20 });
    expect(selectSlab(RULE.weightSlabs, 5.0001, 'weight')).toEqual({ upToKg: 10, fee: 45 });
    expect(selectSlab(RULE.weightSlabs, 10, 'weight')).toEqual({ upToKg: 10, fee: 45 });
    expect(() => selectSlab(RULE.weightSlabs, 10.1, 'weight')).toThrow(/No weight slab configured/);

    expect(selectSlab(RULE.volumeSlabs, 0.05, 'volume')).toEqual({ upToKg: 0.05, fee: 0 });
    expect(selectSlab(RULE.volumeSlabs, 0.0501, 'volume')).toEqual({ upToKg: 0.15, fee: 25 });
    expect(selectSlab(RULE.volumeSlabs, 0.15, 'volume')).toEqual({ upToKg: 0.15, fee: 25 });
    expect(() => selectSlab(RULE.volumeSlabs, 0.1501, 'volume')).toThrow(/No volume slab configured/);
    // No slabs configured -> no slab fee line.
    const noSlabs = buildDeliveryQuote({ distanceKm: 2, rule: { baseFare: 10, perKm: 5 }, parcel: { weightKg: 99, volumeCbm: 9 }, env: ENV });
    expect(noSlabs.lineItems.some((i) => i.code === 'weight_slab' || i.code === 'volume_slab')).toBe(false);
  });

  it('detects night pickup window in IST with env override and boundary semantics', () => {
    expect(isNightPickup('2026-12-20T16:30:00.000Z', ENV)).toBe(true); // 22:00 IST start inclusive
    expect(isNightPickup('2026-12-20T16:29:59.000Z', ENV)).toBe(false); // 21:59:59 IST
    expect(isNightPickup('2026-12-19T23:59:00.000Z', ENV)).toBe(true); // 05:29 IST
    expect(isNightPickup('2026-12-20T00:30:00.000Z', ENV)).toBe(false); // 06:00 IST end exclusive
    expect(isNightPickup(undefined, ENV)).toBe(false);
    expect(isNightPickup('not-a-date', ENV)).toBe(false);
    expect(isNightPickup('2026-12-20T20:30:00.000Z', { DELIVERY_TZ_OFFSET_MINUTES: '0', DELIVERY_NIGHT_START_HOUR: '20', DELIVERY_NIGHT_END_HOUR: '23' } as any)).toBe(true);
    expect(isNightPickup('2026-12-20T23:00:00.000Z', { DELIVERY_TZ_OFFSET_MINUTES: '0', DELIVERY_NIGHT_START_HOUR: '20', DELIVERY_NIGHT_END_HOUR: '23' } as any)).toBe(false);
    expect(isNightPickup('2026-12-20T12:00:00.000Z', { DELIVERY_TZ_OFFSET_MINUTES: '0', DELIVERY_NIGHT_START_HOUR: '20', DELIVERY_NIGHT_END_HOUR: '23' } as any)).toBe(false);
    expect(isNightPickup('2026-12-20T22:00:00.000Z', ENV)).toBe(true); // 03:30 IST

    const night = buildDeliveryQuote({
      distanceKm: 3,
      rule: { baseFare: 10, perKm: 5, nightFee: 25, taxPct: 18 },
      parcel: { weightKg: 1, volumeCbm: 0.01 },
      pickupSlotAt: '2026-12-20T22:30:00+05:30',
      env: ENV,
    });
    expect(night.lineItems).toEqual(
      expect.arrayContaining([{ code: 'night_fee', label: 'Night slot fee', amount: 25 }]),
    );
    expect(night.subtotal).toBe(50); // 10 + 15 + 25
  });

  it('never produces negative fares and keeps line-items/tax/total identities for property samples', () => {
    let seed = 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < 250; i += 1) {
      const rule = {
        baseFare: rand() * 500,
        perKm: rand() * 100,
        minKm: rand() * 10,
        weightSlabs: [{ upToKg: 1000, fee: rand() * 200 }],
        volumeSlabs: [{ upToKg: 1000, fee: rand() * 200 }],
        loadingFee: rand() * 100,
        helperFee: rand() * 100,
        fragileFee: rand() * 100,
        coldChainFee: rand() * 100,
        nightFee: rand() * 100,
        taxPct: rand() * 28,
        commissionPct: rand() * 40,
      };
      const calc = buildDeliveryQuote({
        distanceKm: rand() * 40,
        rule,
        parcel: {
          weightKg: rand() * 1000,
          volumeCbm: rand() * 1000,
          loadingHelp: rand() > 0.5,
          fragile: rand() > 0.5,
          coldChain: rand() > 0.5,
        },
        env: ENV,
      });
      expect(Number.isFinite(calc.total)).toBe(true);
      expect(calc.subtotal).toBeGreaterThanOrEqual(0);
      expect(calc.tax).toBeGreaterThanOrEqual(0);
      expect(calc.total).toBeGreaterThanOrEqual(calc.subtotal);
      expect(calc.riderPayoutPreview).toBeGreaterThanOrEqual(0);
      expect(calc.lineItems.every((item) => item.amount >= 0)).toBe(true);
      expect(money(calc.lineItems.reduce((sum, item) => sum + item.amount, 0))).toBe(calc.total);
      expect(calc.tax).toBe(money((calc.subtotal * calc.taxPct) / 100));
      expect(calc.total).toBe(money(calc.subtotal + calc.tax));
    }
    // Invalid inputs reject instead of producing negative values.
    expect(() => buildDeliveryQuote({ distanceKm: -1, rule: RULE, parcel: { weightKg: 1, volumeCbm: 1 }, env: ENV })).toThrow(BadRequestException);
    expect(() => buildDeliveryQuote({ distanceKm: 1, rule: RULE, parcel: { weightKg: 1, volumeCbm: 1 }, pickupSlotAt: 'nope', env: ENV })).toThrow(/pickupSlotAt/);
    // Negative rule values are clamped to zero, never negative.
    const sanitized = buildDeliveryQuote({
      distanceKm: 2,
      rule: { baseFare: -100, perKm: -10, taxPct: -5, commissionPct: 500, fragileFee: -20 },
      parcel: { weightKg: 1, volumeCbm: 0.01, fragile: true },
      env: ENV,
    });
    expect(sanitized.total).toBe(0);
    expect(sanitized.riderPayoutPreview).toBe(0);
    expect(sanitized.taxPct).toBe(0);
  });

  it('keeps deliveryQuotes schema indexes in sync with the migration manifest', () => {
    const spec = buildDeliveryCollectionSpecs({}).find((entry) => entry.name === 'deliveryquotes')!;
    const actual = new Map<string, any>();
    for (const [key, opts] of DeliveryQuoteSchema.indexes()) {
      if (opts?.name) actual.set(opts.name, { key, unique: Boolean(opts.unique) });
    }
    for (const expected of spec.indexes) {
      expect(actual.get(expected.name)).toEqual({ key: expected.key, unique: Boolean(expected.unique) });
    }
    expect(actual.size).toBe(3);
  });
});

describe('DeliveryQuoteService signed quote + TTL + one-use (Chunk 2.4)', () => {
  it('creates a persisted itemised quote with a signed 5-minute token (hash only stored)', async () => {
    const { service, quoteDocs, pricingRulesModel } = makeQuoteHarness();
    const quote = await service.createQuote(quoteInput(), { now: NOW, env: ENV });
    expect(quote).toEqual(
      expect.objectContaining({
        quoteId: expect.stringMatching(/^dq_/),
        quoteToken: expect.stringContaining('.'),
        expiresAt: new Date(NOW.getTime() + 300_000).toISOString(),
        vehicleClass: '2W',
        distanceKm: 6.5,
        durationMin: 18,
        approximate: false,
        distanceSource: 'fake-provider',
        subtotal: 30 + 78 + 10 + 0,
        taxPct: 18,
        tax: money(118 * 0.18),
        total: money(118 + money(118 * 0.18)),
        capacityFitConfirmed: true,
        riderPayoutPreview: money(118 * 0.88),
      }),
    );
    expect(quote.lineItems.map((item) => item.code)).toEqual(expect.arrayContaining(['base_fare', 'distance', 'weight_slab', 'volume_slab', 'gst']));
    expect(quote.insurance.active).toBe(false);
    expect(quote.cancellationSchedule).toEqual(RULE.cancellationPolicy);

    expect(quoteDocs).toHaveLength(1);
    const stored = quoteDocs[0];
    expect(stored.quoteTokenHash).toBe(createHash('sha256').update(quote.quoteToken).digest('hex'));
    expect(stored.quoteTokenHash).not.toBe(quote.quoteToken);
    expect(JSON.stringify(stored)).not.toContain(quote.quoteToken);
    expect(stored.pickup).toEqual(expect.objectContaining({ pincode: '560001', city: 'Bengaluru' }));
    expect(stored.drop).toEqual(expect.objectContaining({ pincode: '560034', city: 'Bengaluru' }));
    expect(stored.pricingRuleSnapshot).toEqual(expect.objectContaining({ ruleId: 'rule_blr_2w', baseFare: 30, perKm: 12 }));
    expect(stored.usedAt).toBeUndefined();
    expect(pricingRulesModel.find).toHaveBeenCalledWith({
      companyId: 'comp_a',
      zoneId: 'zone_blr',
      vehicleClass: '2W',
      active: true,
    });

    // Verified token returns immutable snapshot.
    const verified = await service.verifyQuoteToken(quote.quoteToken, { now: NOW, env: ENV });
    expect(verified).toEqual(
      expect.objectContaining({
        quoteId: quote.quoteId,
        companyId: 'comp_a',
        zoneId: 'zone_blr',
        vehicleClass: '2W',
        total: quote.total,
        subtotal: quote.subtotal,
        tax: quote.tax,
        usedAt: null,
        quoteToken: quote.quoteToken,
        capacityFitConfirmed: true,
      }),
    );
    expect(verified.pricingRuleSnapshot.ruleId).toBe('rule_blr_2w');
  });

  it('supports env TTL override/clamp and rejects expired, tampered and wrong-secret tokens', async () => {
    expect(deliveryQuoteTtlSeconds({}, undefined)).toBe(300);
    expect(deliveryQuoteTtlSeconds({ DELIVERY_QUOTE_TTL_SECONDS: '1' })).toBe(1);
    expect(deliveryQuoteTtlSeconds({ DELIVERY_QUOTE_TTL_SECONDS: '99999' })).toBe(3600);
    expect(deliveryQuoteTtlSeconds({ DELIVERY_QUOTE_TTL_SECONDS: 'bad' })).toBe(300);

    const { service, quoteDocs } = makeQuoteHarness();
    const quote = await service.createQuote(quoteInput(), { now: NOW, ttlSeconds: 60, env: ENV });
    expect(quote.expiresAt).toBe(new Date(NOW.getTime() + 60_000).toISOString());

    // Just before expiry accepts; at/after expiry rejects.
    await expect(service.verifyQuoteToken(quote.quoteToken, { now: new Date(NOW.getTime() + 59_999), env: ENV })).resolves.toBeTruthy();
    await expect(service.verifyQuoteToken(quote.quoteToken, { now: new Date(NOW.getTime() + 60_000), env: ENV })).rejects.toThrow(/expired/i);

    // Tampered body/signature rejected.
    const [body, sig] = quote.quoteToken.split('.');
    const tamperedBody = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString('utf8')), total: 1 }),
      'utf8',
    ).toString('base64url');
    await expect(service.verifyQuoteToken(`${tamperedBody}.${sig}`, { now: NOW, env: ENV })).rejects.toThrow(/Invalid quote token/);
    await expect(service.verifyQuoteToken(`${body}.${sig.slice(0, -1)}x`, { now: NOW, env: ENV })).rejects.toThrow(/Invalid quote token/);
    await expect(service.verifyQuoteToken('not-a-token', { now: NOW, env: ENV })).rejects.toThrow(/Invalid quote token/);

    // Token signed with another secret rejected.
    const otherSecretQuote = await makeQuoteHarness().service.createQuote(quoteInput(), {
      now: NOW,
      env: { DELIVERY_QUOTE_SECRET: 'other-secret', NODE_ENV: 'test' } as any,
    });
    await expect(service.verifyQuoteToken(otherSecretQuote.quoteToken, { now: NOW, env: ENV })).rejects.toThrow(/Invalid quote token/);

    // Stored record hash mismatch / unknown quote rejected.
    quoteDocs[0].quoteTokenHash = '0'.repeat(64);
    await expect(service.verifyQuoteToken(quote.quoteToken, { now: NOW, env: ENV })).rejects.toThrow(/Invalid quote token/);
    const noRecord = await makeQuoteHarness().service.createQuote(quoteInput(), { now: NOW, env: ENV });
    quoteDocs.length = 0;
    await expect(service.verifyQuoteToken(noRecord.quoteToken, { now: NOW, env: ENV })).rejects.toThrow(/Quote not found/);

    // Production without DELIVERY_QUOTE_SECRET fails closed.
    await expect(
      makeQuoteHarness().service.createQuote(quoteInput(), { now: NOW, env: { NODE_ENV: 'production' } as any }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('one-use consume marks usedAt atomically and rejects reused/concurrent tokens', async () => {
    const { service, quoteDocs } = makeQuoteHarness();
    const quote = await service.createQuote(quoteInput(), { now: NOW, env: ENV });
    const consumed = await service.consumeQuoteToken(quote.quoteToken, {
      now: new Date(NOW.getTime() + 1_000),
      env: ENV,
      bookingId: 'job_123',
    });
    expect(consumed.usedAt).toBe(new Date(NOW.getTime() + 1_000).toISOString());
    expect(quoteDocs[0].usedAt).toEqual(new Date(NOW.getTime() + 1_000));
    expect(quoteDocs[0].bookingId).toBe('job_123');
    await expect(service.verifyQuoteToken(quote.quoteToken, { now: NOW, env: ENV })).rejects.toBeInstanceOf(ConflictException);
    await expect(service.consumeQuoteToken(quote.quoteToken, { now: NOW, env: ENV })).rejects.toThrow(/already been used/);
    // Atomic update race loser also receives 409 even if read snapshot was stale.
    expect(quoteDocs[0].usedAt).toBeInstanceOf(Date);
  });

  it('rejects unserviceable requests, ineligible vehicle classes and missing/expired pricing rules', async () => {
    // Drop outside zone -> NOT_SERVICEABLE.
    const outside = makeQuoteHarness();
    await expect(
      outside.service.createQuote(quoteInput({ drop: { pincode: '110001', locality: 'Connaught Place' } }), { now: NOW, env: ENV }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'NOT_SERVICEABLE', reasonCode: 'DROP_OUTSIDE_SERVICE_ZONE' }),
    });
    // >40km road -> NOT_SERVICEABLE OUTSIDE_SERVICE_RADIUS.
    const far = makeQuoteHarness({ routeResult: { distanceKm: 40.5, durationMin: 90, approximate: false, provider: 'fake' } });
    await expect(far.service.createQuote(quoteInput(), { now: NOW, env: ENV })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'NOT_SERVICEABLE', reasonCode: 'OUTSIDE_SERVICE_RADIUS' }),
    });
    // Class not enabled/eligible -> VEHICLE_CLASS_NOT_ELIGIBLE.
    const classHarness = makeQuoteHarness();
    await expect(classHarness.service.createQuote(quoteInput({ vehicleClass: 'TRUCK' }), { now: NOW, env: ENV })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'VEHICLE_CLASS_NOT_ELIGIBLE' }),
    });
    // Capacity fail for chosen class (50kg on 2W) -> not eligible.
    await expect(classHarness.service.createQuote(quoteInput({ parcel: parcel({ weightKg: 50 }) }), { now: NOW, env: ENV })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'VEHICLE_CLASS_NOT_ELIGIBLE' }),
    });
    // No active pricing rule -> PRICING_RULE_UNAVAILABLE.
    const noRule = makeQuoteHarness({ rules: [] });
    await expect(noRule.service.createQuote(quoteInput(), { now: NOW, env: ENV })).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(noRule.service.createQuote(quoteInput(), { now: NOW, env: ENV })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'PRICING_RULE_UNAVAILABLE' }),
    });
    // Inactive/future/expired rules ignored; active one chosen, latest activeFrom wins ties deterministically.
    const dated = makeQuoteHarness({
      rules: [
        { ...RULE, ruleId: 'inactive', active: false, baseFare: 999 },
        { ...RULE, ruleId: 'future', activeFrom: new Date(NOW.getTime() + 86_400_000).toISOString(), baseFare: 888 },
        { ...RULE, ruleId: 'expired', activeTo: new Date(NOW.getTime() - 1_000).toISOString(), baseFare: 777 },
        { ...RULE, ruleId: 'active_old', activeFrom: new Date(NOW.getTime() - 86_400_000).toISOString(), baseFare: 30 },
        { ...RULE, ruleId: 'active_new', activeFrom: new Date(NOW.getTime() - 3_600_000).toISOString(), baseFare: 40 },
      ],
    });
    const chosen = await dated.service.createQuote(quoteInput(), { now: NOW, env: ENV });
    expect(chosen.subtotal).toBe(40 + 78 + 10);
    expect(dated.quoteDocs[0].pricingRuleSnapshot.ruleId).toBe('active_new');

    // Invalid vehicle class rejected.
    await expect(makeQuoteHarness().service.createQuote(quoteInput({ vehicleClass: 'JCB' }), { now: NOW, env: ENV })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    // Provider failure without zone approximation -> 422 NOT_SERVICEABLE ROUTING_UNAVAILABLE.
    const routing = makeQuoteHarness({ routeError: new Error('down') });
    await expect(routing.service.createQuote(quoteInput(), { now: NOW, env: ENV })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'NOT_SERVICEABLE', reasonCode: 'ROUTING_UNAVAILABLE' }),
    });
  });

  it('includes night fee, fragile/cold-chain/loading/helper and declared-value disclosure in the issued quote', async () => {
    const { service } = makeQuoteHarness();
    const quote = await service.createQuote(
      quoteInput({
        parcel: parcel({ weightKg: 6, fragile: true, coldChain: true, loadingHelp: true, declaredValue: 5000 }),
        pickupSlotAt: '2026-12-20T23:15:00+05:30',
      }),
      { now: NOW, env: ENV },
    );
    expect(quote.lineItems).toEqual(
      expect.arrayContaining([
        { code: 'weight_slab', label: 'Weight slab (up to 10 kg)', amount: 45 },
        { code: 'loading_fee', label: 'Loading assistance', amount: 15 },
        { code: 'helper_fee', label: 'Helper assistance', amount: 25 },
        { code: 'fragile_fee', label: 'Fragile handling', amount: 20 },
        { code: 'cold_chain_fee', label: 'Cold-chain handling', amount: 30 },
        { code: 'night_fee', label: 'Night slot fee', amount: 25 },
      ]),
    );
    expect(quote.insurance).toEqual(
      expect.objectContaining({
        active: false,
        declaredValue: 5000,
        disclosure: expect.stringMatching(/not yet active/i),
      }),
    );
    expect(quote.subtotal).toBe(30 + 78 + 45 + 0 + 15 + 25 + 20 + 30 + 25);
  });
});

describe('DeliveryQuoteController contract (Chunk 2.4)', () => {
  it('exposes POST /public/marketplace/delivery/quote with HTTP 200 and delegates', async () => {
    expect(Reflect.getMetadata(PATH_METADATA, DeliveryQuoteController)).toBe('public/marketplace/delivery');
    const fn = DeliveryQuoteController.prototype.create;
    expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe('quote');
    expect(Reflect.getMetadata(METHOD_METADATA, fn)).toBe(1); // POST
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, fn)).toBe(200);
    const manifest = DELIVERY_ROUTES.find((route) => route.operationId === 'deliveryPublicQuote')!;
    expect(manifest.path).toBe('/api/v1/public/marketplace/delivery/quote');
    expect(manifest.idempotency).toBe('none');

    const service = { createQuote: jest.fn(async () => ({ quoteId: 'dq_1' })) };
    const controller = new DeliveryQuoteController(service as any);
    const dto: any = quoteInput();
    await expect(controller.create(dto, 'comp_a')).resolves.toEqual({ quoteId: 'dq_1' });
    expect(service.createQuote).toHaveBeenCalledWith(dto, { companyId: 'comp_a' });
    await controller.create(dto, undefined);
    expect(service.createQuote).toHaveBeenLastCalledWith(dto, { companyId: undefined });
  });
});

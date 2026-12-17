import { BadRequestException } from '@nestjs/common';
import { BookingsService } from './bookings.service';
import { PricingService } from './pricing.service';

const user: any = { companyId: 'c1', sub: 'u1', allBranches: true, branchIds: [], permissions: ['*'] };

function packageDto(extra: Record<string, any> = {}) {
  return {
    name: 'Wedding Sedan', vehicleCategory: 'Sedan', assetClass: 'car', tripType: 'Wedding & Events',
    hours: 8, km: 80, basePrice: 5000, extraKmRate: 20, extraHourRate: 300, ...extra,
  } as any;
}

describe('bookings catalogue gating', () => {
  it('rejects creating a package for a disabled service before writing', async () => {
    const svc: any = Object.create(BookingsService.prototype);
    svc.serviceOfferings = {
      assertBookable: jest.fn(async () => { throw new BadRequestException('Wedding & events is disabled for this workspace. Enable it in Settings → Services & pricing.'); }),
    };
    svc.packages = { create: jest.fn() };
    await expect(svc.createPackage(user, packageDto({ rentalModel: 'wedding' }))).rejects.toThrow(/Wedding & events is disabled/);
    expect(svc.packages.create).not.toHaveBeenCalled();
    expect(svc.serviceOfferings.assertBookable).toHaveBeenCalledWith('c1', expect.objectContaining({
      rentalModel: 'wedding', tripType: 'Wedding & Events', assetClass: 'car',
    }));
  });

  it('stores the resolved rental model on a valid package', async () => {
    const svc: any = Object.create(BookingsService.prototype);
    svc.serviceOfferings = {
      assertBookable: jest.fn(async () => ({ rentalModel: 'selfDrive', tripType: 'daily', assetClass: 'car' })),
    };
    svc.packages = { create: jest.fn(async (doc: any) => doc) };
    const created = await svc.createPackage(user, packageDto({ rentalModel: 'self-drive', tripType: 'Daily Rental' }));
    expect(created).toEqual(expect.objectContaining({
      companyId: 'c1', rentalModel: 'selfDrive', driverAllowance: 0,
    }));
  });

  it('validates combination changes on package update but still allows hiding a legacy package', async () => {
    const svc: any = Object.create(BookingsService.prototype);
    const pkg: any = {
      _id: 'p1', companyId: 'c1', assetClass: 'car', tripType: 'Wedding & Events', active: true,
      save: jest.fn(async () => undefined),
    };
    svc.loadPackageForWrite = jest.fn(async () => pkg);
    svc.serviceOfferings = {
      assertBookable: jest.fn(async () => ({ rentalModel: 'selfDrive', tripType: 'daily', assetClass: 'car' })),
    };
    await svc.updatePackage(user, 'p1', { active: false });
    expect(svc.serviceOfferings.assertBookable).not.toHaveBeenCalled();
    expect(pkg.active).toBe(false);

    await svc.updatePackage(user, 'p1', { rentalModel: 'selfDrive', tripType: 'Daily Rental' });
    expect(svc.serviceOfferings.assertBookable).toHaveBeenCalledWith('c1', expect.objectContaining({
      rentalModel: 'selfDrive', tripType: 'Daily Rental', assetClass: 'car',
    }));
    expect(pkg.rentalModel).toBe('selfDrive');
  });
});

describe('BookingsService unified pricing resolver', () => {
  function resolverService() {
    const svc: any = Object.create(BookingsService.prototype);
    svc.pricing = new PricingService();
    svc.rateCards = {
      quote: jest.fn((input: any, card: any) => ({
        ...svc.pricing.calculate({
          packageBasePrice: Number(card.rules[0].baseRate) || 0,
          includedKm: 0,
          includedHours: 0,
          extraKmRate: 0,
          extraHourRate: 0,
          estimatedKm: Number(input.estimatedKm) || 0,
          estimatedHours: Number(input.estimatedHours) || 0,
          rateUnit: card.rules[0].unit,
          units: input.units,
          minUnits: card.rules[0].minUnits,
          discount: input.discount,
          taxRate: input.taxRate,
          taxInclusive: Boolean(card.taxInclusive),
        }),
        usageTerms: { source: 'rate_card', unit: card.rules[0].unit, includedUnits: card.rules[0].includedUnits || 0 },
      })),
    };
    svc.serverTaxRate = jest.fn(async () => 0.18);
    svc.resolveCouponDiscount = jest.fn(async () => ({ discount: 0 }));
    return svc;
  }

  it('prices a package booking once and re-applies the server coupon in the same resolver', async () => {
    const svc = resolverService();
    svc.resolveCouponDiscount = jest.fn(async () => ({ discount: 500, snapshot: { code: 'SAVE500', discount: 500 } }));
    const out = await svc.resolveDocumentPricing({
      user, branchId: 'b1', assetClass: 'car', customerId: 'cust1',
      package: { _id: 'pkg1', basePrice: 3000, km: 100, hours: 8, extraKmRate: 15, extraHourRate: 200, driverPerDay: 700, rateUnit: 'day', minUnits: 1 },
      card: null,
      dto: { estimatedKm: 140, estimatedHours: 10, driverDays: 2, withDriver: true, discountCode: 'SAVE500' },
      routeStops: 0, routeKm: 0, couponMeta: { customerId: 'cust1', packageId: 'pkg1' },
      rentalModel: 'selfDrive', tripType: 'daily',
    });
    // base 3000 + 40km x 15 + 2h x 200 + 2 driver days x 700 = 5400
    expect(out.priced.subtotal).toBe(5400);
    expect(out.priced.discount).toBe(500);
    expect(out.priced.tax).toBeCloseTo(882, 2);
    expect(out.priced.total).toBeCloseTo(5782, 2);
    expect(out.usageTerms).toEqual(expect.objectContaining({ source: 'package', unit: 'day', includedKm: 100, includedHours: 8 }));
    expect(out.coupon.snapshot).toEqual({ code: 'SAVE500', discount: 500 });
    expect(svc.resolveCouponDiscount).toHaveBeenCalledWith('c1', 'SAVE500', 5400, { customerId: 'cust1', packageId: 'pkg1' });
  });

  it('passes the resolved model and trip type to rate-card pricing and keeps usage terms', async () => {
    const svc = resolverService();
    svc.rateCards.quote.mockImplementation((input: any, card: any) => ({
      lineItems: [{ label: 'Base', amount: 2000 - Number(input.discount || 0) }],
      subtotal: 2000,
      discount: Number(input.discount || 0),
      tax: 0,
      total: 2000 - Number(input.discount || 0),
      usageTerms: { source: 'rate_card', unit: 'day', includedUnits: 0 },
      __input: input,
    }));
    const card = { _id: 'card1', taxInclusive: false, rules: [{ unit: 'day', baseRate: 2000, minUnits: 0, includedUnits: 0 }] };
    const out = await svc.resolveDocumentPricing({
      user, branchId: 'b1', assetClass: 'car', customerId: 'cust1',
      package: null, card,
      dto: { rateUnit: 'day', units: 1, estimatedKm: 120, estimatedHours: 8, toll: 100, parking: 50, nightCharge: 200 },
      routeStops: 0, routeKm: 0, couponMeta: { customerId: 'cust1' },
      rentalModel: 'chauffeur', tripType: 'daily',
    });
    const firstCall = svc.rateCards.quote.mock.calls[0][0];
    const secondCall = svc.rateCards.quote.mock.calls[1]?.[0];
    expect(firstCall).toEqual(expect.objectContaining({ rentalModel: 'chauffeur', tripType: 'daily', discount: 0, taxRate: 0.18, toll: 100, parking: 50, nightCharge: 200 }));
    expect(secondCall).toBeUndefined();
    expect(out.usageTerms).toEqual({ source: 'rate_card', unit: 'day', includedUnits: 0 });
    expect(out.priced.total).toBe(2000);
  });

  it('re-prices the discounted total when a coupon applies', async () => {
    const svc = resolverService();
    svc.resolveCouponDiscount = jest.fn(async () => ({ discount: 300, snapshot: { code: 'C300', discount: 300 } }));
    const card = { _id: 'card1', taxInclusive: false, rules: [{ unit: 'day', baseRate: 2000, minUnits: 0, includedUnits: 0 }] };
    const out = await svc.resolveDocumentPricing({
      user, branchId: 'b1', assetClass: 'car', customerId: 'cust1',
      package: null, card,
      dto: { rateUnit: 'day', units: 1, discountCode: 'C300' },
      routeStops: 0, routeKm: 0, couponMeta: { customerId: 'cust1' },
      rentalModel: 'selfDrive', tripType: 'daily',
    });
    expect(svc.rateCards.quote).toHaveBeenCalledTimes(2);
    expect(svc.rateCards.quote.mock.calls[1][0]).toEqual(expect.objectContaining({ discount: 300 }));
    expect(out.priced.discount).toBe(300);
  });
});

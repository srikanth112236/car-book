import { BadRequestException } from '@nestjs/common';
import {
  H3_CELL_RESOLUTION,
  H3_CLUSTER_RESOLUTION,
  assertGeoQuery,
  distanceToCellCenterKm,
  h3Cell,
  h3CellPair,
  h3CellsForRadius,
  isValidH3Cell,
} from './geo.util';
import { getPincodeCentroid } from './pincode-centroids';
import {
  computeListingGeoFields,
  listingAccuracyKm,
  listingDistanceKm,
} from './listing-geo.util';
import { haversineKm } from '../providers/geo.util';
import { DeliveryGeoService } from './delivery-geo.service';
import { MarketplaceListingsService } from '../../marketplace/listings/marketplace-listings.service';

const BENGALURU = { lat: 12.9716, lng: 77.5946 };

describe('H3 geo utilities (Chunk 1.1)', () => {
  it('encodes valid r8/r9 cells and rejects invalid coordinates', () => {
    const cells = h3CellPair(BENGALURU.lat, BENGALURU.lng);
    expect(cells.h3r8).toBe(h3Cell(BENGALURU.lat, BENGALURU.lng, H3_CLUSTER_RESOLUTION));
    expect(cells.h3r9).toBe(h3Cell(BENGALURU.lat, BENGALURU.lng, H3_CELL_RESOLUTION));
    expect(isValidH3Cell(cells.h3r9, 9)).toBe(true);
    expect(isValidH3Cell(cells.h3r8, 9)).toBe(false);
    expect(() => h3Cell(91, 77)).toThrow(BadRequestException);
    expect(() => assertGeoQuery(12, 77, 0)).toThrow(BadRequestException);
    expect(() => assertGeoQuery(12, 77, 101)).toThrow(BadRequestException);
    expect(() => assertGeoQuery(Number.NaN, 77, 5)).toThrow(BadRequestException);
  });

  it('builds radius H3 cell sets that include the centre cell and nearby PINs', () => {
    const cells = h3CellsForRadius(BENGALURU.lat, BENGALURU.lng, 5, 9);
    const center = h3Cell(BENGALURU.lat, BENGALURU.lng, 9);
    expect(cells).toContain(center);
    expect(new Set(cells).size).toBe(cells.length);
    expect(cells.length).toBeGreaterThan(1);
    const koramangala = getPincodeCentroid('560034')!;
    expect(cells).toContain(koramangala.h3r9);
    expect(distanceToCellCenterKm(BENGALURU.lat, BENGALURU.lng, center)).toBeLessThan(1);
    // A far cell (Delhi) is not in the 5 km ring set
    expect(cells).not.toContain(getPincodeCentroid('110001')!.h3r9);
  });
});

describe('listing geo derivation (Chunk 1.1)', () => {
  it('prefers explicit coordinates, then PIN centroid, then city centroid, else null', () => {
    const explicit = computeListingGeoFields({ lat: 12.9784, lng: 77.6408, city: 'Bengaluru' })!;
    expect(explicit).toMatchObject({ lat: 12.9784, lng: 77.6408, geoSource: 'listing-location', geoPrecision: 'coordinates', geoAccuracyKm: 0.5 });
    expect(explicit.geo).toEqual({ type: 'Point', coordinates: [77.6408, 12.9784] });

    const byPin = computeListingGeoFields({ pincode: '560034', city: 'Bengaluru' })!;
    const pin = getPincodeCentroid('560034')!;
    expect(byPin).toMatchObject({
      lat: pin.lat,
      lng: pin.lng,
      h3r8: pin.h3r8,
      h3r9: pin.h3r9,
      geoSource: 'pincode-centroid',
      geoPrecision: pin.precision,
      geoAccuracyKm: pin.accuracyKm,
    });

    const byCity = computeListingGeoFields({ city: 'Bengaluru' })!;
    expect(byCity.geoSource).toBe('city-centroid');
    expect(byCity.geoPrecision).toBe('city');
    expect(haversineKm(BENGALURU, byCity)).toBeLessThan(25);

    expect(computeListingGeoFields({ city: 'Nowhereville' })).toBeNull();
    expect(computeListingGeoFields({ lat: 200, lng: 77, city: 'Nowhereville' })).toBeNull();
    expect(computeListingGeoFields(null)).toBeNull();
  });

  it('keeps derived geo provenance stable and measures distances', () => {
    const fields = computeListingGeoFields({ pincode: '560001', area: 'MG Road' })!;
    expect(fields.geoSource).toBe('pincode-centroid');
    expect(listingAccuracyKm(fields)).toBe(1);
    expect(listingDistanceKm(BENGALURU, fields)).toBeLessThan(1);
  });
});

describe('listing create/update geo wiring', () => {
  function chain(result: unknown) {
    const q: any = { sort: () => q, skip: () => q, limit: () => q, select: () => q, lean: async () => result };
    return q;
  }
  const vendorUser: any = { sub: 'user-vendor-1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN', isPlatformSuperAdmin: false };
  const seller = { sellerId: 'SEL-1', ownerCompanyId: 'comp_tenant', status: 'approved', marketplaceEnabled: true, vendorUserIds: ['user-vendor-1'] };

  function service(listing: any) {
    const svc: any = Object.create(MarketplaceListingsService.prototype);
    svc.listings = {
      create: jest.fn(async (doc: any) => ({ _id: 'new-listing', ...doc })),
      findById: jest.fn(async () => listing),
      ...{},
    };
    svc.sellers = { findOne: jest.fn(() => chain(seller)) };
    svc.vehicles = { findOne: jest.fn(() => chain(null)) };
    svc.audit = { write: jest.fn(async () => undefined) };
    return svc;
  }

  it('derives lat/lng/geo/h3 when a listing is created with a PIN', async () => {
    const svc = service(null);
    const created = await svc.create(vendorUser, {
      title: 'Koramangala hatchback',
      assetClass: 'car',
      location: { city: 'Bengaluru', pincode: '560034' },
      ratePlan: { dailyRate: 1800 },
    } as any);
    const pin = getPincodeCentroid('560034')!;
    expect(created.lat).toBe(pin.lat);
    expect(created.lng).toBe(pin.lng);
    expect(created.geo).toEqual({ type: 'Point', coordinates: [pin.lng, pin.lat] });
    expect(created.h3r9).toBe(pin.h3r9);
    expect(created.geoSource).toBe('pincode-centroid');
    expect(created.location).toEqual({ city: 'Bengaluru', pincode: '560034' });
  });

  it('recomputes geo fields when a listing location is updated', async () => {
    const listing: any = {
      _id: 'l1', listingId: 'LST-1', sellerId: 'SEL-1', ownerCompanyId: 'comp_tenant', status: 'draft',
      location: { city: 'Bengaluru' }, geo: undefined, save: jest.fn(async () => undefined),
    };
    const svc = service(listing);
    await svc.update(vendorUser, 'l1', { location: { city: 'Bengaluru', pincode: '560001' } } as any);
    const pin = getPincodeCentroid('560001')!;
    expect(listing.h3r9).toBe(pin.h3r9);
    expect(listing.geo.coordinates[0]).toBe(pin.lng);
    expect(listing.geoPrecision).toBe('post-office');
  });
});

describe('DeliveryGeoService local lookup + validation', () => {
  function service() {
    return new DeliveryGeoService({ aggregate: jest.fn(), find: jest.fn() } as any);
  }

  it('resolves PIN metadata from local catalog and rejects invalid PINs', () => {
    const svc = service();
    const record = svc.lookupPincode('560001') as any;
    expect(record).toMatchObject({ pincode: '560001', precision: 'post-office' });
    expect(record.geo).toEqual({ type: 'Point', coordinates: [record.lng, record.lat] });
    expect(() => svc.lookupPincode('12345')).toThrow(BadRequestException);
    expect(() => svc.lookupPincode('000000')).toThrow(BadRequestException);
    expect(svc.meta().count).toBe(19586);
    expect(svc.meta().cities).toBeGreaterThan(100);
  });

  it('rejects invalid nearby queries before hitting MongoDB', async () => {
    const svc = service();
    await expect(svc.findNearbyPincodes({ lat: 95, lng: 77, radiusKm: 5 })).rejects.toThrow(BadRequestException);
    await expect(svc.findNearbyPincodes({ lat: 12, lng: 77, radiusKm: 0 })).rejects.toThrow(BadRequestException);
  });

  it('maps $geoNear rows to labelled straight-line results', async () => {
    const aggregate = jest.fn(async (_pipeline: any[]) => [
      { pincode: '560001', lat: 12.971599, lng: 77.594563, distanceM: 4.01, accuracyKm: 1, precision: 'post-office', source: 'indiapin-indi-post', h3r9: '8960145b483ffff' },
    ]);
    const svc = new DeliveryGeoService({ aggregate } as any);
    const result: any = await svc.findNearbyPincodes({ lat: 12.9716, lng: 77.5946, radiusKm: 5, limit: 5 });
    expect(result).toMatchObject({
      query: { lat: 12.9716, lng: 77.5946, radiusKm: 5, limit: 5, strategy: 'geo' },
      distanceBasis: 'straight-line-centroid',
      approximate: true,
      count: 1,
    });
    expect(result.items[0]).toMatchObject({ pincode: '560001', distanceKm: 0 });
    const pipeline: any[] = (aggregate.mock.calls[0] as any[])[0];
    expect(pipeline[0].$geoNear).toMatchObject({ key: 'geo', maxDistance: 5000, spherical: true });
    expect(pipeline[0].$geoNear.near).toEqual({ type: 'Point', coordinates: [77.5946, 12.9716] });
  });

  it('uses H3 cells for candidate lookup, filters to the radius and sorts by distance', async () => {
    const find = jest.fn((_filter: any) => ({
      select: () => ({ lean: async () => [
        { pincode: '560027', lat: 12.95935, lng: 77.595903, accuracyKm: 1, precision: 'post-office', source: 'indiapin-indi-post', h3r9: 'a' },
        { pincode: '560001', lat: 12.971599, lng: 77.594563, accuracyKm: 1, precision: 'post-office', source: 'indiapin-indi-post', h3r9: 'b' },
        { pincode: '110001', lat: 28.627642, lng: 77.218011, accuracyKm: 1, precision: 'post-office', source: 'indiapin-indi-post', h3r9: 'c' },
      ] }),
    }));
    const svc = new DeliveryGeoService({ find } as any);
    const result: any = await svc.findNearbyPincodes({ lat: 12.9716, lng: 77.5946, radiusKm: 2, limit: 5, strategy: 'h3' });
    expect(result.query.strategy).toBe('h3');
    expect(result.items.map((i: any) => i.pincode)).toEqual(['560001', '560027']);
    expect(result.items.every((i: any) => i.distanceKm <= 2)).toBe(true);
    const filter: any = (find.mock.calls[0] as any[])[0];
    expect(Array.isArray(filter.h3r9.$in)).toBe(true);
    expect(filter.h3r9.$in.length).toBeGreaterThan(0);
  });
});

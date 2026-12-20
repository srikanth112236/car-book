import { BadRequestException } from '@nestjs/common';
import { MarketplaceCatalogService } from './marketplace-catalog.service';

function service() {
  const svc: any = Object.create(MarketplaceCatalogService.prototype);
  svc.sellers = { find: jest.fn(() => ({ select: () => ({ lean: async () => [] }) })) };
  return svc;
}

describe('marketplace catalog geo radius filter (Chunk 1.3)', () => {
  it('adds a $centerSphere clause on geo using the 2dsphere index and converts km to radians', async () => {
    const svc = service();
    const filter = await svc.buildPublicFilter({ lat: 12.9716, lng: 77.5946, radiusKm: 10 }, ['SEL-1']);
    const geoClause = (filter.$and || []).find((clause: any) => clause.geo);
    expect(geoClause).toBeDefined();
    const center = geoClause.geo.$geoWithin.$centerSphere;
    expect(center[0]).toEqual([77.5946, 12.9716]);
    expect(center[1]).toBeCloseTo(10 / 6378.1, 8);
    expect(filter.status).toBe('live');
    expect(filter.sellerId).toEqual({ $in: ['SEL-1'] });
  });

  it('defaults radius to 10 km and accepts the 40 km cap', async () => {
    const svc = service();
    const defaultFilter = await svc.buildPublicFilter({ lat: 12.9716, lng: 77.5946 }, ['SEL-1']);
    const defaultRadius = (defaultFilter.$and || []).find((clause: any) => clause.geo).geo.$geoWithin.$centerSphere[1];
    expect(defaultRadius).toBeCloseTo(10 / 6378.1, 8);

    const capped = await svc.buildPublicFilter({ lat: 12.9716, lng: 77.5946, radiusKm: 40 }, ['SEL-1']);
    expect((capped.$and || []).find((clause: any) => clause.geo)).toBeDefined();
  });

  it('fails closed for half coordinates, invalid coordinates and radius over 40 km', async () => {
    const svc = service();
    await expect(svc.buildPublicFilter({ lat: 12.9716 }, ['SEL-1'])).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.buildPublicFilter({ lng: 77.5946 }, ['SEL-1'])).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.buildPublicFilter({ lat: 95, lng: 77.5946 }, ['SEL-1'])).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.buildPublicFilter({ lat: 12.9716, lng: 181 }, ['SEL-1'])).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.buildPublicFilter({ lat: 12.9716, lng: 77.5946, radiusKm: 41 }, ['SEL-1'])).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(svc.buildPublicFilter({ lat: 12.9716, lng: 77.5946, radiusKm: 0 }, ['SEL-1'])).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('leaves non-geo queries unchanged (no geo clause)', async () => {
    const svc = service();
    const filter = await svc.buildPublicFilter({ city: 'Hyderabad', assetClass: 'car' }, ['SEL-1']);
    expect(JSON.stringify(filter)).not.toContain('$centerSphere');
    expect(filter['location.city']).toBeDefined();
    expect(filter.assetClass).toBe('car');
  });
});

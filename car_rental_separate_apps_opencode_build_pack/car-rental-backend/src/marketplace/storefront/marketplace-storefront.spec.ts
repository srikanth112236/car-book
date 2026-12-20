import { NotFoundException } from '@nestjs/common';
import { MarketplaceStorefrontService } from './marketplace-storefront.service';

function chain(result: any) {
  const q: any = {
    select: () => q,
    sort: () => q,
    limit: () => q,
    lean: async () => result,
  };
  return q;
}

const tenant = { name: 'Demo City Rentals & Mobility', slug: 'demo-city-rentals', companyId: 'comp_demo' };
const settings = {
  companyName: 'Demo City Rentals & Mobility Services',
  contactEmail: 'desk@demo.example',
  contactPhone: '+91 90000 11111',
  city: 'Hyderabad',
  state: 'Telangana',
  locale: 'en-IN',
  currency: 'INR',
  displayCurrency: 'USD',
  timezone: 'Asia/Kolkata',
  paymentSettings: { secretKey: 'must-never-leak' },
  integrations: { token: 'secret-token' },
};

function makeService(overrides: Record<string, any> = {}) {
  const tenants = { findOne: jest.fn(() => chain(overrides.tenant === null ? null : overrides.tenant ?? tenant)), find: jest.fn(() => chain(overrides.tenants ?? [tenant])) };
  const companySettings = { findOne: jest.fn(() => chain(overrides.settings ?? settings)) };
  const listings = {
    countDocuments: jest.fn(async () => overrides.liveListings ?? 5),
    find: jest.fn(() => chain(overrides.listings ?? [{ _id: 'l1', updatedAt: new Date('2026-12-18T10:00:00.000Z') }])),
  };
  const sellers = {
    find: jest.fn(() => chain(overrides.sellers ?? [{ sellerId: 'sel1' }])),
  };
  const rides = {
    countDocuments: jest.fn(async () => overrides.ridesCount ?? 2),
    find: jest.fn(() => chain(overrides.rides ?? [{ _id: 'r1', updatedAt: new Date('2026-12-18T10:00:00.000Z') }])),
  };
  const svc = new MarketplaceStorefrontService(
    tenants as any,
    companySettings as any,
    listings as any,
    sellers as any,
    rides as any,
  );
  return { svc, tenants, companySettings, listings, sellers, rides };
}

describe('marketplace white-label storefront + sitemap (Phase 9)', () => {
  it('resolves a tenant slug to a safe public storefront projection', async () => {
    const { svc, tenants, sellers } = makeService();
    const storefront = await svc.resolve('Demo-City-Rentals');
    expect(tenants.findOne).toHaveBeenCalledWith({ slug: 'demo-city-rentals' });
    expect(sellers.find).toHaveBeenCalledWith({
      status: 'approved',
      marketplaceEnabled: true,
      $or: [{ ownerCompanyId: 'comp_demo' }, { tenantId: 'comp_demo' }],
    });
    expect(storefront).toEqual(
      expect.objectContaining({
        slug: 'demo-city-rentals',
        companyId: 'comp_demo',
        name: 'Demo City Rentals & Mobility',
        legalName: 'Demo City Rentals & Mobility Services',
        contactEmail: 'desk@demo.example',
        contactPhone: '+91 90000 11111',
        city: 'Hyderabad',
        state: 'Telangana',
        locale: 'en-IN',
        currency: 'INR',
        displayCurrency: 'USD',
        timezone: 'Asia/Kolkata',
        marketplace: { enabled: true, liveListings: 5, publishedRides: 2, sellers: 1 },
        seo: expect.objectContaining({
          title: 'Demo City Rentals & Mobility — Verified vehicle marketplace',
          canonicalPath: '/t/demo-city-rentals/marketplace',
        }),
      }),
    );
    const raw = JSON.stringify(storefront);
    expect(raw).not.toContain('must-never-leak');
    expect(raw).not.toContain('secret-token');
    expect(raw).not.toContain('paymentSettings');
  });

  it('returns not found for unknown, empty or platform slugs', async () => {
    const missing = makeService({ tenant: null });
    await expect(missing.svc.resolve('nope')).rejects.toBeInstanceOf(NotFoundException);
    const empty = makeService();
    await expect(empty.svc.resolve('   ')).rejects.toBeInstanceOf(NotFoundException);
    const platform = makeService({ tenant: { ...tenant, companyId: 'platform_global' } });
    await expect(platform.svc.resolve('demo-city-rentals')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('builds an XML sitemap with storefront, live listing and ride URLs', async () => {
    const previous = process.env.PUBLIC_WEB_URL;
    process.env.PUBLIC_WEB_URL = 'https://market.example/';
    try {
      const { svc, listings } = makeService({ listings: [{ _id: 'lst&1', updatedAt: new Date('2026-12-18T10:00:00.000Z') }] });
      const xml = await svc.sitemapXml();
      expect(listings.find).toHaveBeenCalledWith(expect.objectContaining({ status: 'live', sellerId: { $in: ['sel1'] } }));
      expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
      expect(xml).toContain('<loc>https://market.example/marketplace</loc>');
      expect(xml).toContain('<loc>https://market.example/t/demo-city-rentals/marketplace</loc>');
      expect(xml).toContain('<loc>https://market.example/marketplace/lst&amp;1</loc>');
      expect(xml).toContain('<loc>https://market.example/marketplace/rides/r1</loc>');
      expect(xml).toContain('<lastmod>2026-12-18T10:00:00.000Z</lastmod>');
    } finally {
      if (previous === undefined) delete process.env.PUBLIC_WEB_URL;
      else process.env.PUBLIC_WEB_URL = previous;
    }
  });
});

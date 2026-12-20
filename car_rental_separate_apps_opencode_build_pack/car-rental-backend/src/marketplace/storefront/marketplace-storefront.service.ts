import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Tenant, TenantDocument } from '../../tenants/schemas/tenant.schema';
import { CompanySettings, CompanySettingsDocument } from '../../settings/schemas/company-settings.schema';
import { MarketplaceListing, MarketplaceListingDocument } from '../schemas/marketplace-listing.schema';
import { MarketplaceSeller, MarketplaceSellerDocument } from '../schemas/marketplace-seller.schema';
import { OneWayRide, OneWayRideDocument } from '../rides/schemas/one-way-ride.schema';

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * White-label enterprise storefront directory (Phase 9).
 *
 * A tenant slug (`/t/:slug/marketplace`) resolves to its public brand,
 * contact details, locale/currency defaults and live marketplace counts, plus
 * a machine-readable sitemap for enterprise SEO.
 */
@Injectable()
export class MarketplaceStorefrontService {
  constructor(
    @InjectModel(Tenant.name) private readonly tenants: Model<TenantDocument>,
    @InjectModel(CompanySettings.name) private readonly settings: Model<CompanySettingsDocument>,
    @InjectModel(MarketplaceListing.name) private readonly listings: Model<MarketplaceListingDocument>,
    @InjectModel(MarketplaceSeller.name) private readonly sellers: Model<MarketplaceSellerDocument>,
    @InjectModel(OneWayRide.name) private readonly rides: Model<OneWayRideDocument>,
  ) {}

  async resolve(slug: string) {
    const clean = String(slug || '').trim().toLowerCase();
    if (!clean) throw new NotFoundException('Storefront not found');
    const tenant: any = await this.tenants.findOne({ slug: clean }).lean().catch(() => null);
    if (!tenant || String(tenant.companyId) === 'platform_global') {
      throw new NotFoundException('Storefront not found');
    }
    const companyId = String(tenant.companyId || '');
    const settings: any = companyId
      ? await this.settings.findOne({ companyId }).lean().catch(() => null)
      : null;
    const sellers: any[] = await this.sellers
      .find({
        status: 'approved',
        marketplaceEnabled: true,
        $or: [{ ownerCompanyId: companyId }, { tenantId: companyId }],
      })
      .select('sellerId')
      .lean()
      .catch(() => []);
    const sellerIds = sellers.map((seller) => String(seller.sellerId));
    const [liveListings, publishedRides] = await Promise.all([
      sellerIds.length
        ? this.listings.countDocuments({ status: 'live', sellerId: { $in: sellerIds } })
        : Promise.resolve(0),
      sellerIds.length
        ? this.rides.countDocuments({ status: 'published', sellerId: { $in: sellerIds } }).catch(() => 0)
        : Promise.resolve(0),
    ]);

    const brandName = String(tenant.name || settings?.companyName || tenant.slug).trim();
    const legalName = String(settings?.companyName || tenant.name || tenant.slug).trim();
    const city = settings?.city || null;
    const state = settings?.state || null;
    const currency = String(settings?.currency || 'INR').toUpperCase();
    const displayCurrency = String(settings?.displayCurrency || currency).toUpperCase();
    return {
      slug: clean,
      companyId,
      name: brandName,
      legalName,
      logoUrl: settings?.logoUrl || null,
      website: settings?.website || null,
      contactEmail: settings?.contactEmail || null,
      contactPhone: settings?.contactPhone || null,
      city,
      state,
      country: 'IN',
      locale: settings?.locale || 'en-IN',
      currency,
      displayCurrency,
      timezone: settings?.timezone || 'Asia/Kolkata',
      marketplace: {
        enabled: sellerIds.length > 0,
        liveListings,
        publishedRides,
        sellers: sellerIds.length,
      },
      seo: {
        title: `${brandName} — Verified vehicle marketplace`,
        description: `Book cars, bikes, buses, trucks, trailers and equipment from verified sellers on ${brandName}. Live availability, transparent pricing and instant or owner-confirmed bookings.`,
        canonicalPath: `/t/${clean}/marketplace`,
      },
    };
  }

  async sitemapXml(): Promise<string> {
    const base = String(process.env.PUBLIC_WEB_URL || process.env.PUBLIC_APP_URL || 'http://localhost:5174')
      .trim()
      .replace(/\/+$/, '');
    const [tenants, sellers, rides] = await Promise.all([
      this.tenants.find({ companyId: { $ne: 'platform_global' } }).select('slug companyId').limit(500).lean().catch(() => []),
      this.sellers.find({ status: 'approved', marketplaceEnabled: true }).select('sellerId').lean().catch(() => []),
      this.rides
        .find({ status: 'published' })
        .select('_id updatedAt')
        .sort({ updatedAt: -1 })
        .limit(1000)
        .lean()
        .catch(() => []),
    ]);
    const sellerIds = (sellers as any[]).map((seller) => String(seller.sellerId)).filter(Boolean);
    const liveListings: any[] = sellerIds.length
      ? await this.listings
          .find({ status: 'live', sellerId: { $in: sellerIds } })
          .select('_id updatedAt')
          .sort({ updatedAt: -1 })
          .limit(5000)
          .lean()
          .catch(() => [])
      : [];
    const urls: Array<{ loc: string; lastmod?: string }> = [
      { loc: `${base}/marketplace` },
      { loc: `${base}/marketplace/review` },
      { loc: `${base}/marketplace/dispute` },
    ];
    for (const tenant of tenants as any[]) {
      if (tenant?.slug) urls.push({ loc: `${base}/t/${encodeURIComponent(tenant.slug)}/marketplace` });
    }
    for (const listing of liveListings) {
      urls.push({
        loc: `${base}/marketplace/${listing._id}`,
        lastmod: listing.updatedAt ? new Date(listing.updatedAt).toISOString() : undefined,
      });
    }
    for (const ride of rides as any[]) {
      urls.push({
        loc: `${base}/marketplace/rides/${ride._id}`,
        lastmod: ride.updatedAt ? new Date(ride.updatedAt).toISOString() : undefined,
      });
    }
    const entries = urls
      .map((entry) =>
        [
          '  <url>',
          `    <loc>${escapeXml(entry.loc)}</loc>`,
          ...(entry.lastmod ? [`    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`] : []),
          '  </url>',
        ].join('\n'),
      )
      .join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
  }
}

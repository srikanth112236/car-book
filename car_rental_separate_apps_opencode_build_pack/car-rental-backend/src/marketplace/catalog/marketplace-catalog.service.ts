import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHmac, timingSafeEqual } from 'crypto';
import { Model } from 'mongoose';
import { DeliveryProvidersService } from '../../delivery/providers/delivery-providers.service';
import type { RoutingProvider } from '../../delivery/providers/provider.interfaces';
import { ASSET_CLASSES } from '../../catalog/taxonomy';
import { assetClassSpecCatalog, specFieldsFor } from './asset-class-specs';
import { assetClassFilterCatalog, buildSpecFilterClauses } from './asset-class-filters';
import {
  alignedPriceBounds,
  buildPriceBands,
  estimatePrice,
  parsePriceOptions,
  priceBasisMeta,
  type MarketplacePriceOptions,
} from './marketplace-price-estimate';
import {
  computeTrustReadiness,
  parseTrustFilterValue,
  readinessTrustFlags,
  TRUST_READINESS_KEYS,
  type TrustReadiness,
} from './marketplace-trust-readiness';
import {
  RENTAL_DURATION_FILTERS,
  computeRentalPricing,
  effectiveDailyRate,
  rentalModesFor,
  type RentalRateBreakdownItem,
} from './rental-pricing';
import { MarketplaceSeller, MarketplaceSellerDocument } from '../schemas/marketplace-seller.schema';
import { MarketplaceListing, MarketplaceListingDocument } from '../schemas/marketplace-listing.schema';
import { MarketplaceCommissionRule, MarketplaceCommissionRuleDocument } from '../schemas/marketplace-commission-rule.schema';
import { Booking, BookingDocument } from '../../bookings/schemas/booking.schema';
import { Tenant, TenantDocument } from '../../tenants/schemas/tenant.schema';
import { bookingBufferMinutes, dateKey, isRangeAvailable } from '../listings/listing-availability';
import { normalizeCancellationPolicy } from '../bookings/cancellation-policy';
import { CustomerReview, CustomerReviewDocument } from '../../portal/schemas/customer-review.schema';
import {
  allLocationCities,
  locationsCatalog,
  normalizeLocationText,
  resolveCityScope,
  searchLocationCatalog,
} from '../locations/location-catalog';
import {
  pincodesCatalog,
  popularPincodeHighlights,
  resolvePincodeScope,
  searchPincodeCatalog,
} from '../locations/pincode-catalog';
import { matchCandidateFields, matchTextScore } from '../locations/suggestion-matching';
import { categoryAliases, resolveAliasIntent } from '../locations/suggestion-intelligence';
import {
  buildDistanceBands,
  computeRankingScore,
  fallbackGeoMetrics,
  listingCoordinates,
  rankingWeights,
  resolveGeoMetrics,
  responseSlaScore,
  roadFallbackOptions,
  type GeoMetrics,
  type LatLngPoint,
  type RankingScore,
  type RankingWeights,
} from './marketplace-ranking';
import {
  MarketplaceSearchCache,
  canonicalSearchCacheKey,
  marketplaceSearchCacheTtlMs,
} from './marketplace-search-cache';

/** GST applied to marketplace rentals in the pilot quote. */
export const MARKETPLACE_TAX_PCT = 18;
/** Fallback platform commission when no rule is configured. */
export const DEFAULT_COMMISSION_PCT = 10;
const QUOTE_TTL_MS = 15 * 60_000;
const TERMINAL_BOOKING_STATUS = ['Cancelled', 'No Show', 'Refunded'];

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface MarketplaceQuotePayload {
  companyId: string;
  listingId: string;
  sellerId: string;
  from: string;
  to: string;
  days: number;
  lineItems: { label: string; amount: number }[];
  rateBreakdown?: RentalRateBreakdownItem[];
  subtotal: number;
  tax: number;
  total: number;
  deposit: number;
  commissionSnapshot: Record<string, any>;
  oneWay?: boolean;
  dropOff?: string;
  exp: number;
}

/**
 * Public marketplace demand (Wave D): catalog reads plus quote issuance.
 * Only live listings from approved, marketplace-enabled sellers are visible;
 * everything else is a 404, never a status leak.
 */
@Injectable()
export class MarketplaceCatalogService {
  constructor(
    @InjectModel(MarketplaceSeller.name) private sellers: Model<MarketplaceSellerDocument>,
    @InjectModel(MarketplaceListing.name) private listings: Model<MarketplaceListingDocument>,
    @InjectModel(MarketplaceCommissionRule.name) private rules: Model<MarketplaceCommissionRuleDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Tenant.name) private tenants: Model<TenantDocument>,
    @InjectModel(CustomerReview.name) private reviews: Model<CustomerReviewDocument>,
    @Optional() private readonly deliveryProviders?: DeliveryProvidersService,
  ) {}

  private searchCacheInstance?: MarketplaceSearchCache;

  private getSearchCache(): MarketplaceSearchCache {
    if (!this.searchCacheInstance) {
      this.searchCacheInstance = new MarketplaceSearchCache({ ttlMs: marketplaceSearchCacheTtlMs() });
    }
    return this.searchCacheInstance;
  }

  private routingProvider(): RoutingProvider | undefined {
    try {
      return this.deliveryProviders?.routing;
    } catch {
      return undefined;
    }
  }

  private secret(): string {
    return process.env.MARKETPLACE_QUOTE_SECRET || process.env.PUBLIC_BOOKING_SECRET || 'dev-marketplace-quote-secret';
  }

  signQuote(payload: MarketplaceQuotePayload): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = createHmac('sha256', this.secret()).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  verifyQuote(token: string): MarketplaceQuotePayload {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) throw new BadRequestException('Invalid quote token');
    const expected = createHmac('sha256', this.secret()).update(body).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new BadRequestException('Invalid quote token');
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as MarketplaceQuotePayload;
    if (!payload?.exp || payload.exp < Date.now()) throw new BadRequestException('Quote expired - request a fresh quote');
    return payload;
  }

  /** Seller ids visible in the public catalog (approved + enabled). */
  private async publicSellerIds(companyId?: string): Promise<string[]> {
    let scope = companyId ? String(companyId).trim() : '';
    // White-label catalogs address a tenant by slug (/t/:slug/marketplace).
    if (scope && !scope.startsWith('comp_')) {
      const tenant: any = await this.tenants.findOne({ slug: scope.toLowerCase() }).lean();
      scope = tenant?.companyId ? String(tenant.companyId) : scope;
    }
    const filter: Record<string, any> = { status: 'approved', marketplaceEnabled: true };
    if (scope) filter.$or = [{ ownerCompanyId: scope }, { tenantId: scope }];
    const rows = await this.sellers.find(filter).select('sellerId').lean();
    return rows.map((r: any) => String(r.sellerId));
  }

  /** Validate/parse optional geo origin + radius (Chunk 1.3 / reused by ranking 1.9). */
  private parseGeoQuery(query: Record<string, any>): { lat: number; lng: number; radiusKm: number } | null {
    const hasLat = query.lat !== undefined && query.lat !== null && query.lat !== '';
    const hasLng = query.lng !== undefined && query.lng !== null && query.lng !== '';
    if (!hasLat && !hasLng) return null;
    const lat = Number(query.lat);
    const lng = Number(query.lng);
    if (!hasLat || !hasLng) {
      throw new BadRequestException('lat and lng must be provided together');
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      throw new BadRequestException('lat/lng must be valid coordinates');
    }
    const radiusKm = Number(query.radiusKm ?? 10);
    if (!Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > 40) {
      throw new BadRequestException('radiusKm must be between 1 and 40');
    }
    return { lat, lng, radiusKm };
  }

  /** Shared public search filter: used by both the list and filter-aware facets. */
  private async buildPublicFilter(query: Record<string, any>, sellerIds: string[]) {
    const filter: Record<string, any> = { status: 'live', sellerId: { $in: sellerIds } };
    const text = (value?: string) => ({ $regex: String(value).slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' });
    const andClauses: Record<string, any>[] = [];
    if (query.q) {
      filter.$or = [
        { title: text(query.q) },
        { 'vehicleSnapshot.make': text(query.q) },
        { 'vehicleSnapshot.model': text(query.q) },
        { 'vehicleSnapshot.registrationNumber': text(query.q) },
      ];
    }
    if (query.place) {
      andClauses.push({ $or: [{ 'location.city': text(query.place) }, { 'location.area': text(query.place) }] });
    }
    if (query.city) filter['location.city'] = text(query.city);
    if (query.area) filter['location.area'] = text(query.area);
    // Pincode scope: match listings tagged with the exact PIN or located in the
    // PIN's city/district/post-office places. Unknown pincodes fail closed.
    if (query.pincode) {
      const pin = String(query.pincode).trim();
      const scope = resolvePincodeScope(pin);
      if (!scope) {
        andClauses.push({ _id: { $in: [] } });
      } else {
        const exact = (value: string) =>
          new RegExp(`^${String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
        const or: Record<string, any>[] = [{ 'location.pincode': pin }];
        if (scope.cityCandidates.length > 0) {
          or.push({ 'location.city': { $in: scope.cityCandidates.map(exact) } });
        }
        if (scope.placeCandidates.length > 0) {
          or.push({ 'location.area': { $in: scope.placeCandidates.map(exact) } });
        }
        andClauses.push({ $or: or });
      }
    }
    // Country/state scope resolves through the JSON location catalog. Unknown
    // scopes fail closed (empty result) instead of silently widening search.
    if (query.state || query.country) {
      const scope = resolveCityScope({ state: query.state, country: query.country });
      if (scope.restricted) {
        const exact = scope.cityNames.map(
          (name) => new RegExp(`^${String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
        );
        andClauses.push({ 'location.city': { $in: exact } });
      }
    }
    // Trip search origin (Phase 3): match pickup city or area text.
    if (query.origin) {
      andClauses.push({ $or: [{ 'location.city': text(query.origin) }, { 'location.area': text(query.origin) }] });
    }
    // Trip destination: listings that allow one-way drop-off at that place.
    // Listings without an explicit drop-off branch list are eligible everywhere.
    if (query.destination) {
      andClauses.push({
        $or: [
          { 'oneWay.dropOffBranches': { $exists: false } },
          { 'oneWay.dropOffBranches': { $size: 0 } },
          { 'oneWay.dropOffBranches': text(query.destination) },
        ],
      });
    }
    if (query.assetClass) filter.assetClass = query.assetClass;
    if (query.fuel) filter['vehicleSnapshot.fuelType'] = text(query.fuel);
    if (query.transmission) filter['vehicleSnapshot.transmission'] = text(query.transmission);
    // Passenger count excludes vehicles with fewer seats. Seats may live on the
    // vehicle snapshot (tenant fleet) or in the class specs (Phase 1).
    const minSeats = Number(query.passengers ?? query.seats ?? 0);
    if (Number.isFinite(minSeats) && minSeats > 0) {
      andClauses.push({
        $or: [{ 'vehicleSnapshot.seats': { $gte: minSeats } }, { 'specs.seats': { $gte: minSeats } }],
      });
    }
    if (query.withDriver !== undefined) {
      filter['ratePlan.withDriver'] = !['0', 'false'].includes(String(query.withDriver));
    }
    if (query.oneWay !== undefined && !['0', 'false', ''].includes(String(query.oneWay))) {
      filter['oneWay.enabled'] = true;
    }
    if (query.instantBook !== undefined && query.instantBook !== null && String(query.instantBook).trim() !== '') {
      const instantActive = parseTrustFilterValue(query.instantBook, 'instantBook');
      if (instantActive) filter.instantBook = true;
    }
    // Trust/readiness filters (Chunk 1.7): explicit data-source mapping.
    if (parseTrustFilterValue(query.rcVerified, 'rcVerified') === true) {
      const now = new Date();
      const nowIsoDate = now.toISOString().slice(0, 10);
      const validExpiry = {
        $or: [
          { expiry: { $exists: false } },
          { expiry: null },
          { expiry: '' },
          { expiry: { $regex: /^\d{4}-\d{2}-\d{2}/, $gte: nowIsoDate } },
          { expiry: { $gt: now } },
        ],
      };
      andClauses.push({
        documents: {
          $all: [
            { $elemMatch: { type: { $regex: '^rc$', $options: 'i' }, ...validExpiry } },
            { $elemMatch: { type: { $regex: '^insurance$', $options: 'i' }, ...validExpiry } },
          ],
        },
      });
    }
    if (parseTrustFilterValue(query.zeroDeposit, 'zeroDeposit') === true) {
      andClauses.push({
        $or: [{ depositAmount: 0 }, { depositAmount: { $exists: false } }, { depositAmount: null }],
      });
    }
    if (parseTrustFilterValue(query.liveGps, 'liveGps') === true) {
      andClauses.push({
        $or: [
          { trustFlags: { $in: ['live_gps_tracked', 'live_gps', 'gps_tracked', 'live_gps_tracking'] } },
          { 'vehicleSnapshot.telematics.enabled': true },
          { 'vehicleSnapshot.telematics.liveGps': true },
          { 'vehicleSnapshot.telematics.gps': true },
          { 'vehicleSnapshot.telematics.status': { $in: ['active', 'live'] } },
          { 'vehicleSnapshot.gpsTracked': true },
          { gpsTracked: true },
          { liveGpsTracked: true },
        ],
      });
    }
    if (parseTrustFilterValue(query.freeCancellation, 'freeCancellation') === true) {
      const eligibleSellers = await this.cancellationEligibleSellerIds(sellerIds);
      if (eligibleSellers.length === 0) andClauses.push({ _id: { $in: [] } });
      else andClauses.push({ sellerId: { $in: eligibleSellers } });
    }
    if (query.minPrice !== undefined || query.maxPrice !== undefined) {
      // Filter on the effective daily-equivalent price so weekly/monthly deals
      // and hourly-only listings rank and filter by what they really cost.
      filter.effectiveDailyRate = {
        ...(query.minPrice !== undefined ? { $gte: Number(query.minPrice) } : {}),
        ...(query.maxPrice !== undefined ? { $lte: Number(query.maxPrice) } : {}),
      };
    }
    const durationKey: Record<string, string> = {
      hourly: 'ratePlan.hourlyRate',
      daily: 'ratePlan.dailyRate',
      weekly: 'ratePlan.weeklyRate',
      monthly: 'ratePlan.monthlyRate',
    };
    if (query.duration && durationKey[String(query.duration)]) {
      filter[durationKey[String(query.duration)]] = { $gt: 0 };
    }
    if (query.sellerType) {
      const typed = await this.sellers.find({ sellerId: { $in: sellerIds }, type: query.sellerType }).select('sellerId').lean();
      filter.sellerId = { $in: typed.map((t: any) => String(t.sellerId)) };
    }
    if (query.from && query.to) {
      const fromKey = dateKey(query.from);
      const toKey = dateKey(query.to);
      if (fromKey && toKey) {
        filter.blockedDates = { $not: { $elemMatch: { $gte: fromKey, $lte: toKey } } };
      }
    }
    // Geo radius filter (Chunk 1.3): uses the 2dsphere index on listings.geo
    // (derived from explicit coords / PIN-centroid / city-centroid in 1.1).
    // Listings without geo are excluded (never faked into the circle).
    const geo = this.parseGeoQuery(query);
    if (geo) {
      andClauses.push({
        geo: {
          $geoWithin: {
            $centerSphere: [[geo.lng, geo.lat], geo.radiusKm / 6378.1],
          },
        },
      });
    }
    // Schema-driven per-asset-class filters (Chunk 1.4): `specs=key:value,...`
    // validated against ASSET_CLASS_FILTERS for the selected assetClass.
    if (query.specs !== undefined && query.specs !== null && String(query.specs).trim() !== '') {
      andClauses.push(...buildSpecFilterClauses(query.assetClass, query.specs));
    }
    if (andClauses.length > 0) filter.$and = [...(filter.$and ?? []), ...andClauses];
    return filter;
  }

  private priceRange(query: Record<string, any>): { min?: number; max?: number } {
    const hasMin = query.minPrice !== undefined && query.minPrice !== null && query.minPrice !== '';
    const hasMax = query.maxPrice !== undefined && query.maxPrice !== null && query.maxPrice !== '';
    const min = hasMin ? Number(query.minPrice) : undefined;
    const max = hasMax ? Number(query.maxPrice) : undefined;
    if (min !== undefined && (!Number.isFinite(min) || min < 0)) throw new BadRequestException('minPrice must be a non-negative number');
    if (max !== undefined && (!Number.isFinite(max) || max < 0)) throw new BadRequestException('maxPrice must be a non-negative number');
    if (min !== undefined && max !== undefined && min > max) throw new BadRequestException('minPrice cannot exceed maxPrice');
    return { min, max };
  }

  private matchesPriceRange(estimate: { appliedTotal: number }, query: Record<string, any>): boolean {
    const { min, max } = this.priceRange(query);
    if (min !== undefined && estimate.appliedTotal < min) return false;
    if (max !== undefined && estimate.appliedTotal > max) return false;
    return true;
  }

  private usesCustomPriceBasis(options: MarketplacePriceOptions): boolean {
    return options.unit !== 'day' || options.allIn;
  }

  /** Public geo/ETA fields attached to listing rows (honest approximate labels). */
  private geoRowFields(metrics: GeoMetrics) {
    return {
      distanceKm: metrics.roadKm,
      straightLineKm: metrics.straightLineKm,
      etaMinutes: metrics.etaMinutes,
      etaApproximate: metrics.approximate,
      etaSource: metrics.source,
      distanceBasis: metrics.basis,
      geo: {
        roadKm: metrics.roadKm,
        straightLineKm: metrics.straightLineKm,
        etaMinutes: metrics.etaMinutes,
        approximate: metrics.approximate,
        source: metrics.source,
        basis: metrics.basis,
      },
    };
  }

  private async attachGeoMetricsToProjected(
    projected: any[],
    rawRows: any[],
    geo: { lat: number; lng: number; radiusKm: number } | null,
  ): Promise<any[]> {
    if (!geo || projected.length === 0) return projected;
    const ids = rawRows.map((row, index) => ({
      id: String(row?._id ?? `row-${index}`),
      coords: listingCoordinates(row),
    }));
    const metrics = await resolveGeoMetrics({ lat: geo.lat, lng: geo.lng }, ids, this.routingProvider());
    return projected.map((row, index) => {
      const metric = metrics.get(ids[index]?.id ?? `row-${index}`);
      return metric ? { ...row, ...this.geoRowFields(metric) } : row;
    });
  }

  /** Sellers whose normalized cancellation policy grants a free-cancellation window. */
  private async cancellationEligibleSellerIds(sellerIds: string[]): Promise<string[]> {
    if (!sellerIds.length) return [];
    const rows: any[] = await this.sellers
      .find({ sellerId: { $in: sellerIds } })
      .select('sellerId cancellationPolicy')
      .lean();
    return rows
      .filter((row) => {
        try {
          // normalizeCancellationPolicy default freeHours=48 when seller uses the default policy.
          return normalizeCancellationPolicy(row.cancellationPolicy).freeHours > 0;
        } catch {
          return false;
        }
      })
      .map((row) => String(row.sellerId));
  }

  private async readinessForRows(rows: any[]): Promise<TrustReadiness[]> {
    if (!rows.length) return [];
    const sellerIds = [...new Set(rows.map((row) => String(row.sellerId || '')).filter(Boolean))];
    let sellers: any[] = [];
    if (sellerIds.length) {
      try {
        sellers = await this.sellers
          .find({ sellerId: { $in: sellerIds } })
          .select('sellerId cancellationPolicy')
          .lean();
      } catch {
        sellers = [];
      }
    }
    const sellerById = new Map(sellers.map((seller) => [String(seller.sellerId), seller]));
    return rows.map((row) => computeTrustReadiness(row, sellerById.get(String(row.sellerId))));
  }

  /**
   * Timestamp-aware window validation (Chunk 1.6): when from/to carry a time
   * component the return instant must be strictly after pickup; legacy
   * date-only windows keep their previous inclusive-day behavior.
   */
  private assertTimestampWindow(query: Record<string, any>): void {
    if (!query?.from || !query?.to) return;
    const from = new Date(query.from);
    const to = new Date(query.to);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new BadRequestException('from/to must be valid dates');
    }
    const hasTime = /[T ]\d{2}:\d{2}/.test(String(query.from)) || /[T ]\d{2}:\d{2}/.test(String(query.to));
    if (hasTime && to.getTime() <= from.getTime()) {
      throw new BadRequestException('to must be after from');
    }
  }

  /** Count live public listings matching a saved search filter set (Phase 7). */
  async countMatches(query: Record<string, any>): Promise<number> {
    const sellerIds = await this.publicSellerIds(query?.companyId ? String(query.companyId) : undefined);
    if (sellerIds.length === 0) return 0;
    const raw = query || {};
    const priceOptions = parsePriceOptions(raw);
    if (this.usesCustomPriceBasis(priceOptions)) {
      const filter = await this.buildPublicFilter({ ...raw, minPrice: undefined, maxPrice: undefined }, sellerIds);
      const rows: any[] = await this.listings.find(filter).select('ratePlan effectiveDailyRate').lean();
      return rows.filter((row) =>
        this.matchesPriceRange(estimatePrice(row.ratePlan, row.effectiveDailyRate ?? effectiveDailyRate(row.ratePlan), priceOptions), raw),
      ).length;
    }
    const filter = await this.buildPublicFilter(raw, sellerIds);
    return this.listings.countDocuments(filter);
  }

  /** True when a specific live listing matches a saved search filter set. */
  async doesListingMatch(listingId: string, query: Record<string, any>): Promise<boolean> {
    if (!listingId) return false;
    const sellerIds = await this.publicSellerIds();
    if (sellerIds.length === 0) return false;
    const raw = query || {};
    const priceOptions = parsePriceOptions(raw);
    if (this.usesCustomPriceBasis(priceOptions)) {
      const filter = await this.buildPublicFilter({ ...raw, minPrice: undefined, maxPrice: undefined }, sellerIds);
      const row: any = await this.listings.findOne({ ...filter, _id: listingId }).select('ratePlan effectiveDailyRate').lean();
      if (!row) return false;
      return this.matchesPriceRange(estimatePrice(row.ratePlan, row.effectiveDailyRate ?? effectiveDailyRate(row.ratePlan), priceOptions), raw);
    }
    const filter = await this.buildPublicFilter(raw, sellerIds);
    const count = await this.listings.countDocuments({ ...filter, _id: listingId });
    return count > 0;
  }

  async list(query: {
    companyId?: string;
    city?: string;
    area?: string;
    state?: string;
    country?: string;
    pincode?: string;
    assetClass?: string;
    from?: string;
    to?: string;
    minPrice?: number;
    maxPrice?: number;
    duration?: string;
    sellerType?: string;
    page?: number;
    limit?: number;
    q?: string;
    place?: string;
    origin?: string;
    destination?: string;
    passengers?: number;
    fuel?: string;
    transmission?: string;
    seats?: number;
    withDriver?: boolean | string;
    oneWay?: string;
    instantBook?: string;
    sort?: string;
    priceUnit?: string;
    allIn?: string;
    lat?: number;
    lng?: number;
    radiusKm?: number;
  }) {
    this.assertTimestampWindow(query);
    const sellerIds = await this.publicSellerIds(query.companyId);
    if (sellerIds.length === 0) return { rows: [], total: 0, page: 1, limit: 24 };
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(query.limit) || 24));
    const priceOptions = parsePriceOptions(query);
    const customPriceBasis = this.usesCustomPriceBasis(priceOptions);
    const geo = this.parseGeoQuery(query);
    const sortRequested = String(query.sort || '');
    const wantsRanked =
      sortRequested === 'recommended' || sortRequested === 'nearby' || (!sortRequested && Boolean(geo));

    if (!wantsRanked) {
      let rows: any[];
      let total: number;
      if (customPriceBasis) {
        // Custom unit / all-in estimate: compute per-listing estimate in app space
        // (pilot scale) so filtering & sorting match the displayed all-in number.
        this.priceRange(query);
        const filter = await this.buildPublicFilter({ ...query, minPrice: undefined, maxPrice: undefined }, sellerIds);
        const candidates: any[] = await this.listings.find(filter).sort({ createdAt: -1 }).limit(5000).lean();
        const scored = candidates
          .map((row) => ({
            row,
            estimate: estimatePrice(row.ratePlan, row.effectiveDailyRate ?? effectiveDailyRate(row.ratePlan), priceOptions),
          }))
          .filter(({ estimate }) => this.matchesPriceRange(estimate, query));
        const sort = sortRequested;
        if (sort === 'price_asc') scored.sort((a, b) => a.estimate.appliedTotal - b.estimate.appliedTotal);
        else if (sort === 'price_desc') scored.sort((a, b) => b.estimate.appliedTotal - a.estimate.appliedTotal);
        total = scored.length;
        rows = scored.slice((page - 1) * limit, (page - 1) * limit + limit).map((entry) => entry.row);
      } else {
        const filter = await this.buildPublicFilter(query, sellerIds);
        const sortMap: Record<string, Record<string, 1 | -1>> = {
          price_asc: { effectiveDailyRate: 1 },
          price_desc: { effectiveDailyRate: -1 },
          newest: { createdAt: -1 },
        };
        const [found, count] = await Promise.all([
          this.listings.find(filter).sort(sortMap[sortRequested] ?? { createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
          this.listings.countDocuments(filter),
        ]);
        rows = found;
        total = count;
      }
      let visible = rows;
      if (query.from && query.to) {
        const from = new Date(query.from);
        const to = new Date(query.to);
        const busy = await this.busyByListing(rows.map((r: any) => r.listingId));
        visible = rows.filter((r: any) =>
          isRangeAvailable({
            blockedDates: r.blockedDates ?? [],
            busy: busy[r.listingId] ?? [],
            from,
            to,
            bufferMinutes: bookingBufferMinutes(),
          }).available,
        );
      }
      const projected = await this.publicProjection(visible, priceOptions);
      const enriched = await this.attachGeoMetricsToProjected(projected, visible, geo);
      return { rows: enriched, total, page, limit };
    }

    // Ranked path (Chunk 1.9): recommended / nearby / geo-origin search.
    // Fetch a bounded candidate set so availability, road-ETA and weighted
    // ranking are applied before pagination and totals stay consistent.
    const filter = customPriceBasis
      ? await this.buildPublicFilter({ ...query, minPrice: undefined, maxPrice: undefined }, sellerIds)
      : await this.buildPublicFilter(query, sellerIds);
    const filterCandidates: any[] = await this.listings.find(filter).sort({ createdAt: -1 }).limit(5000).lean();
    let eligible = filterCandidates;
    if (customPriceBasis) {
      this.priceRange(query);
      eligible = filterCandidates.filter((row) =>
        this.matchesPriceRange(
          estimatePrice(row.ratePlan, row.effectiveDailyRate ?? effectiveDailyRate(row.ratePlan), priceOptions),
          query,
        ),
      );
    }
    const datesRequested = Boolean(query.from && query.to);
    if (datesRequested && eligible.length > 0) {
      const from = new Date(query.from as string);
      const to = new Date(query.to as string);
      const busy = await this.busyByListing(eligible.map((r: any) => r.listingId));
      eligible = eligible.filter((r: any) =>
        isRangeAvailable({
          blockedDates: r.blockedDates ?? [],
          busy: busy[r.listingId] ?? [],
          from,
          to,
          bufferMinutes: bookingBufferMinutes(),
        }).available,
      );
    }
    const total = eligible.length;
    const buildRankingMeta = (entries: Array<{ geo: GeoMetrics | null }>) => ({
      strategy: sortRequested === 'nearby' ? 'nearby' : 'recommended',
      origin: geo ? { lat: geo.lat, lng: geo.lng, radiusKm: geo.radiusKm } : null,
      weights: rankingWeights(),
      etaBasis: geo
        ? entries.some((entry) => entry.geo?.basis === 'provider-road')
          ? 'provider-road'
          : 'road-estimate'
        : 'none',
      approximate: geo ? entries.every((entry) => !entry.geo || entry.geo.approximate) : false,
      etaSources: [...new Set(entries.map((entry) => entry.geo?.source).filter(Boolean))],
    });
    if (eligible.length === 0) {
      return { rows: [], total: 0, page, limit, rankingMeta: buildRankingMeta([]) };
    }
    const rowSellerIds = [...new Set(eligible.map((row: any) => String(row.sellerId || '')).filter(Boolean))];
    let sellerRows: any[] = [];
    if (rowSellerIds.length > 0) {
      try {
        sellerRows = await this.sellers
          .find({ sellerId: { $in: rowSellerIds } })
          .select('sellerId displayName type rating cancellationPolicy stats')
          .lean();
        if (!Array.isArray(sellerRows)) sellerRows = [];
      } catch {
        sellerRows = [];
      }
    }
    const sellerById = new Map(sellerRows.map((seller: any) => [String(seller.sellerId), seller]));
    const coords = eligible.map((row: any, index: number) => ({
      id: String(row._id ?? `row-${index}`),
      coords: geo ? listingCoordinates(row) : null,
    }));
    const geoMap = geo
      ? await resolveGeoMetrics({ lat: geo.lat, lng: geo.lng }, coords, this.routingProvider())
      : new Map<string, GeoMetrics>();
    const priced = eligible.map((row: any, index: number) => {
      const id = String(row._id ?? `row-${index}`);
      const estimate = estimatePrice(
        row.ratePlan,
        row.effectiveDailyRate ?? effectiveDailyRate(row.ratePlan),
        priceOptions,
      );
      return { row, id, price: estimate.appliedTotal, geo: geoMap.get(id) ?? null };
    });
    const priceValues = priced.map((entry) => entry.price).filter((price) => Number.isFinite(price) && price > 0);
    const priceMin = priceValues.length ? Math.min(...priceValues) : 0;
    const priceMax = priceValues.length ? Math.max(...priceValues) : 0;
    const weights: RankingWeights = rankingWeights();
    const todayKey = dateKey(new Date());
    const scored = priced.map((entry) => {
      const seller = sellerById.get(String(entry.row.sellerId || ''));
      const readiness = computeTrustReadiness(entry.row, seller);
      const trustCount = Object.values(readiness).filter(Boolean).length;
      const available = datesRequested ? 1 : (entry.row.blockedDates ?? []).includes(todayKey) ? 0 : 1;
      const ranking: RankingScore = computeRankingScore({
        price: entry.price,
        priceMin,
        priceMax,
        geo: entry.geo,
        radiusKm: geo?.radiusKm ?? 40,
        available,
        rating: Number(seller?.rating ?? 0),
        trustCount,
        instantBook: entry.row.instantBook === true,
        responseSla: responseSlaScore(seller),
        weights,
      });
      return { ...entry, ranking };
    });
    const compareId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
    if (sortRequested === 'nearby') {
      scored.sort(
        (a, b) =>
          (a.geo?.roadKm ?? Number.POSITIVE_INFINITY) - (b.geo?.roadKm ?? Number.POSITIVE_INFINITY) ||
          b.ranking.score - a.ranking.score ||
          a.price - b.price ||
          compareId(a, b),
      );
    } else {
      scored.sort(
        (a, b) =>
          b.ranking.score - a.ranking.score ||
          (a.geo?.roadKm ?? Number.POSITIVE_INFINITY) - (b.geo?.roadKm ?? Number.POSITIVE_INFINITY) ||
          a.price - b.price ||
          compareId(a, b),
      );
    }
    const pageEntries = scored.slice((page - 1) * limit, (page - 1) * limit + limit);
    const projected = await this.publicProjection(
      pageEntries.map((entry) => entry.row),
      priceOptions,
      sellerById,
    );
    const rankedRows = projected.map((row, index) => {
      const entry = pageEntries[index];
      return {
        ...row,
        ...(entry.geo ? this.geoRowFields(entry.geo) : {}),
        ranking: { score: entry.ranking.score, factors: entry.ranking.factors },
      };
    });
    return { rows: rankedRows, total, page, limit, rankingMeta: buildRankingMeta(pageEntries) };
  }

  async detail(id: string) {
    const listing: any = await this.listings.findById(id).lean().catch(() => null);
    if (!listing || listing.status !== 'live') throw new NotFoundException('Listing not found');
    const seller: any = await this.sellers.findOne({ sellerId: listing.sellerId }).lean();
    if (!seller || seller.status !== 'approved' || !seller.marketplaceEnabled) throw new NotFoundException('Listing not found');
    const [projected] = await this.publicProjection([listing]);
    const since: any = seller.createdAt || undefined;
    const completedTrips =
      typeof (this.bookings as any)?.countDocuments === 'function'
        ? await this.bookings.countDocuments({ sellerId: listing.sellerId, status: 'Completed' })
        : 0;
    const reviewsCount =
      this.reviews && typeof (this.reviews as any)?.countDocuments === 'function'
        ? await this.reviews.countDocuments({ sellerId: listing.sellerId, marketplace: true, status: 'published' })
        : 0;

    // Availability summary for the next 30 days (blocked + booked).
    const busy = await this.busyByListing([listing.listingId]);
    const now = new Date();
    const windowEnd = new Date(now.getTime() + 30 * 86_400_000);
    const booked = (busy[listing.listingId] ?? [])
      .filter((b) => b.to > now && b.from < windowEnd)
      .map((b) => ({ from: dateKey(b.from), to: dateKey(b.to) }));

    // Similar vehicles from visible sellers (never from the same listing).
    const sellerIds = await this.publicSellerIds();
    const similar: any[] = await this.listings
      .find({ status: 'live', assetClass: listing.assetClass, _id: { $ne: listing._id }, sellerId: { $in: sellerIds } })
      .limit(4)
      .lean();
    const similarProjected = await this.publicProjection(similar);

    const classDef = ASSET_CLASSES.find((entry) => entry.code === listing.assetClass);
    return {
      ...projected,
      seller: {
        displayName: seller.displayName,
        type: seller.type,
        rating: seller.rating ?? 0,
        completedTrips,
        reviewsCount,
        since: since || null,
      },
      specs: { assetClassLabel: classDef?.label ?? listing.assetClass, ...projected.vehicle, ...projected.specs },
      specFields: specFieldsFor(listing.assetClass),
      policies: {
        depositAmount: listing.depositAmount ?? 0,
        minDuration: listing.minDuration ?? 1,
        maxDuration: listing.maxDuration ?? null,
        cancellation: normalizeCancellationPolicy(seller.cancellationPolicy),
        fuelPolicy: 'Same-to-same fuel level at pick-up and return',
        documentsRequired: ['Driving licence', 'Government photo ID'],
        withDriver: Boolean(listing.ratePlan?.withDriver),
        selfDrive: listing.ratePlan?.selfDrive !== false,
      },
      availability: { blockedDates: listing.blockedDates ?? [], booked, windowDays: 30 },
      similar: similarProjected,
    };
  }

  categories() {
    return ASSET_CLASSES.map((entry) => ({ code: entry.code, label: entry.label, hint: entry.hint }));
  }

  /** Per-asset-class spec schema + rate mode presets for listing forms and clients. */
  assetSpecs() {
    const catalog = assetClassSpecCatalog();
    const filterCatalog = assetClassFilterCatalog();
    const filtersByClass = new Map(filterCatalog.assetClasses.map((entry) => [entry.assetClass, entry.filters]));
    return {
      assetClasses: catalog.assetClasses.map((entry) => ({
        ...entry,
        filters: filtersByClass.get(entry.assetClass as any) ?? [],
      })),
    };
  }

  /**
   * Cached facets (Chunk 1.9): canonical query key + short TTL; mutations bump
   * the global invalidation epoch so fresh counts are served immediately.
   */
  async facets(queryOrCompanyId?: string | Record<string, any>) {
    const key = canonicalSearchCacheKey(
      'facets',
      typeof queryOrCompanyId === 'string' ? { companyId: queryOrCompanyId } : queryOrCompanyId ?? {},
    );
    const cache = this.getSearchCache();
    const hit = cache.get<any>(key);
    if (hit !== undefined) return hit;
    const result = await this.computeFacets(queryOrCompanyId);
    cache.set(key, result);
    return result;
  }

  /** Live listing counts per asset class for the interactive tiles (P1.1).
   *  Filter-aware (P8.2): counts respect city/dates/toggles but exclude the
   *  category itself so every tile keeps its own count while one is selected. */
  private async computeFacets(queryOrCompanyId?: string | Record<string, any>) {
    const query: Record<string, any> =
      typeof queryOrCompanyId === 'string' ? { companyId: queryOrCompanyId } : queryOrCompanyId || {};
    this.assertTimestampWindow(query);
    const geo = this.parseGeoQuery(query);
    const geoFacetExtras = () =>
      geo
        ? {
            distanceBands: buildDistanceBands([]),
            distanceBasis: 'haversine-road-estimate',
            distanceApproximate: true,
          }
        : {};
    const priceOptions = parsePriceOptions(query);
    const customPriceBasis = this.usesCustomPriceBasis(priceOptions);
    const priceBasis = priceBasisMeta(priceOptions);
    const sellerIds = await this.publicSellerIds(query.companyId);
    if (sellerIds.length === 0) {
      return {
        assetClasses: [],
        cities: [],
        price: { min: 0, max: 0 },
        priceBands: [],
        priceBasis,
        total: 0,
        flags: { oneWay: 0, instantBook: 0 },
        durations: { hourly: 0, daily: 0, weekly: 0, monthly: 0 },
        trust: { rcVerified: 0, zeroDeposit: 0, freeCancellation: 0, liveGps: 0, instantBook: 0 },
        bookingBufferMinutes: bookingBufferMinutes(),
        ...geoFacetExtras(),
      };
    }
    const filter = await this.buildPublicFilter(
      { ...query, assetClass: undefined, minPrice: undefined, maxPrice: undefined },
      sellerIds,
    );
    const rows: any[] = await this.listings.aggregate([
      { $match: filter },
      {
        $group: {
          _id: '$assetClass',
          count: { $sum: 1 },
          minPrice: { $min: '$effectiveDailyRate' },
          maxPrice: { $max: '$effectiveDailyRate' },
        },
      },
    ]);
    const cities = (await this.listings.distinct('location.city', { status: 'live', sellerId: { $in: sellerIds } }))
      .filter(Boolean)
      .slice(0, 50);
    const prices = rows.flatMap((r) => [Number(r.minPrice || 0), Number(r.maxPrice || 0)]).filter((n) => n > 0);
    // Histogram data for the price slider: count of live listings per price band.
    let priceBands: { min: number; max: number; count: number }[] = [];
    let rateRows: any[] = [];
    try {
      rateRows = await this.listings
        .find(filter)
        .select('ratePlan effectiveDailyRate lat lng geo')
        .lean();
      const rates = rateRows
        .map((r) => Number(r.effectiveDailyRate ?? effectiveDailyRate(r.ratePlan) ?? 0))
        .filter((n) => n > 0);
      if (rates.length) {
        const lo = Math.min(...rates);
        const hi = Math.max(...rates);
        const BANDS = 6;
        const span = Math.max(1, (hi - lo) / BANDS);
        priceBands = Array.from({ length: BANDS }, (_, i) => {
          const min = Math.floor(lo + i * span);
          const max = Math.ceil(lo + (i + 1) * span);
          const count = rates.filter((v) => v >= min && (i === BANDS - 1 ? v <= max : v < max)).length;
          return { min, max, count };
        });
      }
    } catch {
      priceBands = [];
    }
    // Default basis preserves the legacy effective-daily-rate bounds; custom
    // unit / all-in basis recomputes bounds + histogram from the same estimator
    // used by the listing API so slider values match returned results.
    let priceBounds = {
      min: prices.length ? Math.floor(Math.min(...prices) / 100) * 100 : 0,
      max: prices.length ? Math.ceil(Math.max(...prices) / 100) * 100 : 0,
    };
    if (customPriceBasis) {
      const estimateValues = rateRows
        .map((r) => estimatePrice(r.ratePlan, r.effectiveDailyRate ?? effectiveDailyRate(r.ratePlan), priceOptions).appliedTotal)
        .filter((n) => n > 0);
      priceBounds = alignedPriceBounds(estimateValues, priceOptions.step);
      priceBands = buildPriceBands(estimateValues, priceBounds);
    }
    // Distance bands (Chunk 1.9): approximate road-distance bands around the
    // requested geo origin; counts respect the other active filters.
    const distanceBands = geo
      ? buildDistanceBands(
          rateRows
            .map((row) => {
              const coords = listingCoordinates(row);
              if (!coords) return null;
              return fallbackGeoMetrics({ lat: geo.lat, lng: geo.lng }, coords, roadFallbackOptions()).roadKm;
            })
            .filter((value): value is number => value !== null),
        )
      : undefined;
    // Feature toggle counts (P8.6): respect the other filters but ignore the
    // flag itself so the quick-filter chip keeps its count while active.
    let flags = { oneWay: 0, instantBook: 0 };
    try {
      const flagBase = await this.buildPublicFilter(
        { ...query, assetClass: undefined, minPrice: undefined, maxPrice: undefined, oneWay: undefined, instantBook: undefined },
        sellerIds,
      );
      const [oneWay, instantBook] = await Promise.all([
        this.listings.countDocuments({ ...flagBase, 'oneWay.enabled': true }),
        this.listings.countDocuments({ ...flagBase, instantBook: true }),
      ]);
      flags = { oneWay: Number(oneWay || 0), instantBook: Number(instantBook || 0) };
    } catch {
      flags = { oneWay: 0, instantBook: 0 };
    }
    // Rental length counts (Phase 2): respect the other filters but ignore the
    // duration itself so each mode chip keeps its own count while selected.
    let durations: Record<string, number> = { hourly: 0, daily: 0, weekly: 0, monthly: 0 };
    try {
      const durationBase = await this.buildPublicFilter(
        { ...query, assetClass: undefined, minPrice: undefined, maxPrice: undefined, duration: undefined },
        sellerIds,
      );
      const keys: Record<string, string> = {
        hourly: 'ratePlan.hourlyRate',
        daily: 'ratePlan.dailyRate',
        weekly: 'ratePlan.weeklyRate',
        monthly: 'ratePlan.monthlyRate',
      };
      const counts = await Promise.all(
        RENTAL_DURATION_FILTERS.map((mode) => this.listings.countDocuments({ ...durationBase, [keys[mode]]: { $gt: 0 } })),
      );
      durations = Object.fromEntries(RENTAL_DURATION_FILTERS.map((mode, i) => [mode, Number(counts[i] || 0)]));
    } catch {
      durations = { hourly: 0, daily: 0, weekly: 0, monthly: 0 };
    }
    // Trust/readiness facet counts (Chunk 1.7): respect other filters but ignore
    // the trust filters themselves so each readiness chip keeps its own count.
    let trust: Record<(typeof TRUST_READINESS_KEYS)[number], number> = {
      rcVerified: 0,
      zeroDeposit: 0,
      freeCancellation: 0,
      liveGps: 0,
      instantBook: 0,
    };
    try {
      const trustBase = await this.buildPublicFilter(
        {
          ...query,
          assetClass: undefined,
          minPrice: undefined,
          maxPrice: undefined,
          duration: undefined,
          oneWay: undefined,
          instantBook: undefined,
          rcVerified: undefined,
          zeroDeposit: undefined,
          freeCancellation: undefined,
          liveGps: undefined,
        },
        sellerIds,
      );
      const trustRows: any[] = await this.listings
        .find(trustBase)
        .select('documents trustFlags depositAmount instantBook vehicleSnapshot telematics sellerId')
        .lean();
      const readiness = await this.readinessForRows(trustRows);
      for (const item of readiness) {
        for (const key of TRUST_READINESS_KEYS) {
          if (item[key]) trust[key] += 1;
        }
      }
    } catch {
      trust = { rcVerified: 0, zeroDeposit: 0, freeCancellation: 0, liveGps: 0, instantBook: 0 };
    }
    return {
      assetClasses: rows.map((r) => ({ code: r._id, count: r.count })),
      cities,
      // Bounds are aligned to the active unit/estimate slider step.
      price: priceBounds,
      priceBands,
      priceBasis,
      total: rows.reduce((sum, r) => sum + r.count, 0),
      flags,
      durations,
      trust,
      // Turnaround buffer applied on top of busy booking intervals (Chunk 1.6).
      bookingBufferMinutes: bookingBufferMinutes(),
      ...(distanceBands
        ? {
            distanceBands,
            distanceBasis: 'haversine-road-estimate',
            distanceApproximate: true,
          }
        : {}),
    };
  }

  /** Operator segments for the browse rails (P8.7): seller-type buckets with
   *  live counts and a top preview of listings, computed server-side so rails
   *  stay accurate beyond the first page of results. */
  async segments(companyId?: string) {
    const segmentDefs: { type: string; title: string; blurb: string }[] = [
      { type: 'tenant', title: 'Rental companies', blurb: 'Verified multi-branch rental fleets' },
      { type: 'sub_vendor', title: 'Partner fleets', blurb: 'Fleets operated by partner sub-vendors' },
      { type: 'independent', title: 'Owner-operators', blurb: 'Independent local owners' },
    ];
    const sellerIds = await this.publicSellerIds(companyId);
    if (sellerIds.length === 0) return [];
    const sellers: any[] = await this.sellers
      .find({ sellerId: { $in: sellerIds } })
      .select('sellerId type')
      .lean();
    const byType = new Map<string, string[]>();
    for (const seller of sellers) {
      if (!byType.has(seller.type)) byType.set(seller.type, []);
      byType.get(seller.type)!.push(String(seller.sellerId));
    }
    const counts: any[] = await this.listings.aggregate([
      { $match: { status: 'live', sellerId: { $in: sellerIds } } },
      { $group: { _id: '$sellerId', count: { $sum: 1 } } },
    ]);
    const countBySeller = new Map<string, number>(counts.map((c) => [String(c._id), Number(c.count || 0)]));
    const out: { type: string; title: string; blurb: string; count: number; listings: any[] }[] = [];
    for (const def of segmentDefs) {
      const typeSellerIds = byType.get(def.type) ?? [];
      const count = typeSellerIds.reduce((sum, id) => sum + (countBySeller.get(id) ?? 0), 0);
      if (count === 0 || typeSellerIds.length === 0) continue;
      const rows = await this.listings
        .find({ status: 'live', sellerId: { $in: typeSellerIds } })
        .sort({ createdAt: -1 })
        .limit(8)
        .lean();
      const listings = await this.publicProjection(rows);
      out.push({ type: def.type, title: def.title, blurb: def.blurb, count, listings });
    }
    return out.sort((a, b) => b.count - a.count);
  }

  /** Country/state/city location JSON catalog with local + outskirts search. */
  async locations(query: {
    country?: string;
    state?: string;
    q?: string;
    limit?: number;
  } = {}) {
    return { ...locationsCatalog(query), popularPincodes: popularPincodeHighlights() };
  }

  /** Complete India PIN directory lookup/search (urban, semi-urban and rural). */
  async pincodes(query: {
    q?: string;
    state?: string;
    district?: string;
    areaType?: string;
    limit?: number;
    page?: number;
  } = {}) {
    return pincodesCatalog(query);
  }

  /** Grouped typeahead suggestions from visible listings + location catalog (P1.2). */
  /**
   * Cached suggestions (Chunk 1.9): hot keystroke queries reuse the same
   * normalized result until TTL expiry or a catalog mutation bumps the cache epoch.
   */
  async suggest(rawQuery: string, companyId?: string) {
    const query = String(rawQuery || '').trim().slice(0, 60);
    if (query.length < 2) return { vehicles: [], categories: [], places: [] };
    const key = canonicalSearchCacheKey('suggest', { q: query.toLowerCase(), companyId: companyId ?? '' });
    const cache = this.getSearchCache();
    const hit = cache.get<any>(key);
    if (hit !== undefined) return hit;
    const result = await this.computeSuggest(rawQuery, companyId);
    cache.set(key, result);
    return result;
  }

  private async computeSuggest(rawQuery: string, companyId?: string) {
    const query = String(rawQuery || '').trim().slice(0, 60);
    if (query.length < 2) return { vehicles: [], categories: [], places: [] };
    const sellerIds = await this.publicSellerIds(companyId);
    const intent = resolveAliasIntent(query, allLocationCities());
    const normalizedQuery = normalizeLocationText(query) || normalizeLocationText(intent.matchedCity?.name ?? '');
    const searchTerms = [...new Set([normalizedQuery, ...intent.expandedTerms].filter(Boolean))];
    const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = (searchTerms.length ? searchTerms : [query]).map(escapeRegex).join('|') || escapeRegex(query);
    const rx = { $regex: pattern, $options: 'i' };
    const base = { status: 'live', sellerId: { $in: sellerIds } };
    const [vehicleRows, liveCities, liveAreas] = sellerIds.length
      ? await Promise.all([
          this.listings
            .find({
              ...base,
              $or: [
                { title: rx },
                { 'vehicleSnapshot.make': rx },
                { 'vehicleSnapshot.model': rx },
                { 'vehicleSnapshot.registrationNumber': rx },
              ],
            })
            .select('_id title assetClass location.city vehicleSnapshot.make vehicleSnapshot.model vehicleSnapshot.registrationNumber')
            .limit(5)
            .lean(),
          this.listings.distinct('location.city', { ...base, 'location.city': rx }),
          this.listings.distinct('location.area', { ...base, 'location.area': rx }),
        ])
      : [[], [], []];
    let vehicleCandidates = vehicleRows as any[];
    let fuzzyVehicles = false;
    if (vehicleCandidates.length === 0 && sellerIds.length && query.length >= 3 && normalizedQuery) {
      // Bounded typo fallback over the latest live vehicles; exact regex stays the fast path.
      try {
        let fuzzyQuery: any = this.listings
          .find(base)
          .select('_id title assetClass location.city vehicleSnapshot.make vehicleSnapshot.model vehicleSnapshot.registrationNumber');
        if (typeof fuzzyQuery?.sort === 'function') fuzzyQuery = fuzzyQuery.sort({ createdAt: -1 });
        if (typeof fuzzyQuery?.limit === 'function') fuzzyQuery = fuzzyQuery.limit(250);
        vehicleCandidates = await fuzzyQuery.lean();
        fuzzyVehicles = true;
      } catch {
        vehicleCandidates = [];
      }
    }
    const vehicleMatches = vehicleCandidates
      .map((row: any) => {
        if (!fuzzyVehicles) {
          const match = normalizedQuery
            ? matchTextScore(row.title, [
                row.vehicleSnapshot?.make,
                row.vehicleSnapshot?.model,
                row.vehicleSnapshot?.registrationNumber,
              ].filter(Boolean) as string[], normalizedQuery)
            : null;
          return { row, score: match?.score ?? 0.9, matchType: match?.matchType ?? 'exact', matchedText: match?.matchedText };
        }
        const match = matchCandidateFields(
          [
            row.title,
            row.vehicleSnapshot?.make,
            row.vehicleSnapshot?.model,
            row.vehicleSnapshot?.registrationNumber,
          ],
          normalizedQuery,
        );
        return match ? { row, score: match.score, matchType: match.matchType, matchedText: match.matchedText } : null;
      })
      .filter(Boolean) as Array<{ row: any; score: number; matchType: string; matchedText?: string }>;
    vehicleMatches.sort((a, b) => a.score - b.score || String(a.row.title).localeCompare(String(b.row.title)));
    const vehicles = vehicleMatches.slice(0, 5).map(({ row, score, matchType, matchedText }) => ({
      id: String(row._id),
      title: row.title,
      assetClass: row.assetClass,
      city: row.location?.city,
      score: Number(score.toFixed(2)),
      matchType,
      ...(matchedText && matchType === 'fuzzy' ? { matchedText } : {}),
    }));

    const normalizedForCategories = normalizedQuery || normalizeLocationText(query);
    const categoryMatches = ASSET_CLASSES.map((entry) => {
      const match = matchTextScore(entry.label, categoryAliases(entry.code, entry.aliases), normalizedForCategories);
      return match ? { entry, match } : null;
    })
      .filter(Boolean) as Array<{ entry: (typeof ASSET_CLASSES)[number]; match: NonNullable<ReturnType<typeof matchTextScore>> }>;
    categoryMatches.sort((a, b) => a.match.score - b.match.score || a.entry.label.localeCompare(b.entry.label));
    const categories = categoryMatches.map(({ entry, match }) => ({
      code: entry.code,
      label: entry.label,
      score: Number(match.score.toFixed(2)),
      matchType: match.matchType,
      ...(match.matchedAlias ? { matchedAlias: match.matchedAlias } : {}),
    }));

    const location = searchLocationCatalog(query, 8);
    const pincodes = searchPincodeCatalog(query, 8);
    const livePlaces = [...new Set([...(liveCities as string[]), ...(liveAreas as string[])].filter(Boolean))];
    const catalogPlaces = location.cities.map((city) => city.name);

    // Unified ranked list across groups (Chunk 1.8). Lower score is better;
    // ties prefer the group matching the query type (PIN for digits, city for text).
    const digitsQuery = /^\d+$/.test(query);
    const kindPriority: Record<string, number> = digitsQuery
      ? { pincode: 0, city: 1, state: 2, locality: 3, outskirt: 4, country: 5, category: 6, vehicle: 7 }
      : { city: 0, state: 1, country: 2, locality: 3, outskirt: 4, pincode: 5, category: 6, vehicle: 7 };
    const rankedCandidates: Array<{ kind: string; label: string; value: string; score: number; matchType: string }> = [];
    for (const item of location.countries) {
      rankedCandidates.push({ kind: 'country', label: item.name, value: item.value, score: item.score ?? 5, matchType: item.matchType ?? 'exact' });
    }
    for (const item of location.states) {
      rankedCandidates.push({ kind: 'state', label: item.name, value: item.value, score: item.score ?? 5, matchType: item.matchType ?? 'exact' });
    }
    for (const item of location.cities) {
      rankedCandidates.push({ kind: 'city', label: item.name, value: item.value, score: item.score ?? 5, matchType: item.matchType ?? 'exact' });
    }
    for (const item of location.localities) {
      rankedCandidates.push({ kind: 'locality', label: item.name, value: item.value, score: item.score ?? 5, matchType: item.matchType ?? 'exact' });
    }
    for (const item of location.outskirts) {
      rankedCandidates.push({ kind: 'outskirt', label: item.name, value: item.value, score: item.score ?? 5, matchType: item.matchType ?? 'exact' });
    }
    for (const item of pincodes) {
      rankedCandidates.push({
        kind: 'pincode',
        label: item.pincode,
        value: item.value,
        score: item.score ?? (item.pincode === query ? 0 : 1),
        matchType: item.matchType ?? 'exact',
      });
    }
    for (const item of categories) {
      rankedCandidates.push({ kind: 'category', label: item.label, value: item.code, score: item.score, matchType: item.matchType });
    }
    for (const item of vehicles) {
      rankedCandidates.push({ kind: 'vehicle', label: item.title, value: item.id, score: item.score, matchType: item.matchType });
    }
    rankedCandidates.sort(
      (a, b) =>
        a.score - b.score ||
        (kindPriority[a.kind] ?? 9) - (kindPriority[b.kind] ?? 9) ||
        a.label.localeCompare(b.label) ||
        a.value.localeCompare(b.value),
    );
    const ranked = rankedCandidates.slice(0, 15).map((item) => ({
      ...item,
      score: Number(item.score.toFixed(2)),
    }));

    return {
      vehicles,
      categories,
      // Legacy flat place list kept for existing clients; new structured
      // country/state/city/localities/outskirts/pincode groups are additive.
      places: [...new Set([...livePlaces, ...catalogPlaces])].slice(0, 6),
      pincodes,
      ...location,
      ranked,
      ...(intent.didYouMean ? { didYouMean: intent.didYouMean } : {}),
    };
  }

  private async busyByListing(listingIds: string[]) {
    const rows: any[] = await this.bookings
      .find({
        marketplaceListingId: { $in: listingIds },
        status: { $nin: TERMINAL_BOOKING_STATUS },
        scheduledAt: { $ne: null },
      })
      .select('marketplaceListingId scheduledAt estimatedHours bookingNumber')
      .lean();
    const map: Record<string, { from: Date; to: Date; ref?: string }[]> = {};
    for (const row of rows) {
      const from = new Date(row.scheduledAt);
      const to = new Date(from.getTime() + (Number(row.estimatedHours) || 4) * 3_600_000);
      (map[row.marketplaceListingId] ||= []).push({ from, to, ref: row.bookingNumber });
    }
    return map;
  }

  /** Whitelisted public projection - never seller bank/KYC/commission data. */
  private async publicProjection(
    rows: any[],
    priceOptions?: MarketplacePriceOptions,
    preloadedSellerById?: Map<string, any>,
  ) {
    if (rows.length === 0) return [];
    const priceOpts = priceOptions ?? parsePriceOptions({});
    let sellerById: Map<string, any>;
    if (preloadedSellerById) {
      sellerById = preloadedSellerById;
    } else {
      sellerById = new Map<string, any>();
      try {
        const sellerIds = [...new Set(rows.map((r) => String(r.sellerId || '')).filter(Boolean))];
        const sellers: any[] = sellerIds.length
          ? await this.sellers.find({ sellerId: { $in: sellerIds } }).select('sellerId displayName type rating cancellationPolicy').lean()
          : [];
        sellerById = new Map(sellers.map((s: any) => [String(s.sellerId), s]));
      } catch {
        sellerById = new Map();
      }
    }
    return rows.map((row) => {
      const seller = sellerById.get(String(row.sellerId));
      const rawSpecs = row.specs && typeof row.specs === 'object' && !Array.isArray(row.specs) ? row.specs : {};
      const readiness = computeTrustReadiness(row, seller);
      const trustFlags = Array.from(new Set([...readinessTrustFlags(readiness), ...(row.trustFlags ?? [])]));
      return {
      _id: String(row._id),
      listingId: row.listingId,
      title: row.title,
      description: row.description,
      assetClass: row.assetClass,
      categoryCode: row.categoryCode,
      location: {
        city: row.location?.city,
        area: row.location?.area,
      },
      vehicle: {
        make: row.vehicleSnapshot?.make ?? rawSpecs.make,
        model: row.vehicleSnapshot?.model ?? rawSpecs.model,
        year: row.vehicleSnapshot?.year ?? rawSpecs.year,
        seats: row.vehicleSnapshot?.seats ?? rawSpecs.seats,
        fuelType: row.vehicleSnapshot?.fuelType ?? rawSpecs.fuelType,
        transmission: row.vehicleSnapshot?.transmission ?? rawSpecs.transmission,
      },
      specs: rawSpecs,
      images: row.images ?? [],
      mainImage: row.mainImage || row.images?.[0],
      ratePlan: {
        hourlyRate: row.ratePlan?.hourlyRate,
        dailyRate: row.ratePlan?.dailyRate,
        weeklyRate: row.ratePlan?.weeklyRate,
        monthlyRate: row.ratePlan?.monthlyRate,
        tripRate: row.ratePlan?.tripRate,
        extraKmRate: row.ratePlan?.extraKmRate,
        withDriver: row.ratePlan?.withDriver,
        selfDrive: row.ratePlan?.selfDrive,
      },
      effectiveDailyRate: row.effectiveDailyRate ?? effectiveDailyRate(row.ratePlan),
      // Transparent itemised estimate for the requested unit / all-in toggle (Chunk 1.5).
      priceEstimate: estimatePrice(
        row.ratePlan,
        row.effectiveDailyRate ?? effectiveDailyRate(row.ratePlan),
        priceOpts,
      ),
      rentalModes: rentalModesFor(row.ratePlan),
      oneWay: { enabled: Boolean(row.oneWay?.enabled), flatFee: row.oneWay?.flatFee ?? 0 },
      instantBook: Boolean(row.instantBook),
      depositAmount: row.depositAmount ?? 0,
      minDuration: row.minDuration,
      maxDuration: row.maxDuration,
      minHours: row.minHours ?? 1,
      trustFlags,
      // Itemised readiness flags with explicit data sources (Chunk 1.7).
      readiness,
      blockedDates: row.blockedDates ?? [],
      seller: seller
        ? { displayName: seller.displayName, type: seller.type, rating: seller.rating ?? 0 }
        : undefined,
      };
    });
  }

  // ---- quote (D4) ----------------------------------------------------------

  private async resolveCommission(seller: any, ownerCompanyId: string) {
    const now = new Date();
    const active = {
      active: true,
      $and: [
        { $or: [{ effectiveFrom: { $exists: false } }, { effectiveFrom: null }, { effectiveFrom: { $lte: now } }] },
        { $or: [{ effectiveTo: { $exists: false } }, { effectiveTo: null }, { effectiveTo: { $gte: now } }] },
      ],
    };
    const rule: any =
      (await this.rules.findOne({ ownerCompanyId, sellerId: seller.sellerId, ...active }).lean()) ||
      (await this.rules.findOne({ ownerCompanyId, sellerId: { $exists: false }, ...active }).lean());
    if (!rule) {
      return { ruleId: null, type: 'percent', value: DEFAULT_COMMISSION_PCT, source: 'platform_default' };
    }
    return { ruleId: rule.ruleId, type: rule.type, value: rule.value, source: 'rule' };
  }

  private commissionAmount(rule: { type: string; value: number }, base: number): number {
    if (rule.type === 'flat') return round2(Math.min(base, rule.value));
    return round2((base * rule.value) / 100);
  }

  /** Commission snapshot for any marketplace sale (listings, rides, ...). */
  async commissionSnapshot(seller: any, ownerCompanyId: string, subtotal: number) {
    const rule = await this.resolveCommission(seller, ownerCompanyId);
    return {
      ...rule,
      baseAmount: subtotal,
      commissionAmount: this.commissionAmount(rule, subtotal),
      calculatedAt: new Date().toISOString(),
    };
  }

  async quote(input: { listingId: string; from: string; to: string; withDriver?: boolean; oneWay?: boolean; dropOff?: string }) {
    const listing: any = await this.listings.findById(input.listingId).lean().catch(() => null);
    if (!listing || listing.status !== 'live') throw new NotFoundException('Listing not found');
    const seller: any = await this.sellers.findOne({ sellerId: listing.sellerId }).lean();
    if (!seller || seller.status !== 'approved' || !seller.marketplaceEnabled) throw new NotFoundException('Listing not found');

    const from = new Date(input.from);
    const to = new Date(input.to);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) {
      throw new BadRequestException('from/to must be a valid range');
    }
    if (to.getTime() - from.getTime() > 90 * 86_400_000) throw new BadRequestException('Maximum rental window is 90 days');

    const busy = await this.busyByListing([listing.listingId]);
    const availability = isRangeAvailable({
      blockedDates: listing.blockedDates ?? [],
      busy: busy[listing.listingId] ?? [],
      from,
      to,
      bufferMinutes: bookingBufferMinutes(),
    });
    if (!availability.available) throw new BadRequestException('The listing is not available for those dates');

    const hours = Math.max(1, (to.getTime() - from.getTime()) / 3_600_000);
    const pricing = computeRentalPricing({
      ratePlan: listing.ratePlan,
      minDuration: listing.minDuration,
      maxDuration: listing.maxDuration,
      minHours: listing.minHours,
      hours,
    });
    if ('error' in pricing) throw new BadRequestException(pricing.error);
    const days = pricing.days;
    const rateBreakdown = pricing.breakdown;
    const rp = listing.ratePlan ?? {};
    let base = pricing.rentalBase;
    const lineItems: { label: string; amount: number }[] = rateBreakdown.map((item) => ({
      label: item.label,
      amount: item.amount,
    }));
    if (input.withDriver && rp.withDriver) {
      const driverFee = round2(base * 0.15);
      base = round2(base + driverFee);
      lineItems.push({ label: 'Chauffeur fee', amount: driverFee });
    }

    if (input.oneWay) {
      if (!listing.oneWay?.enabled) throw new BadRequestException('This listing does not allow one-way rentals');
      const oneWayFee = round2(Math.max(0, Number(listing.oneWay?.flatFee) || 0));
      if (oneWayFee > 0) {
        base = round2(base + oneWayFee);
        lineItems.push({ label: 'One-way drop-off fee', amount: oneWayFee });
      }
    }

    const subtotal = base;
    const tax = round2((subtotal * MARKETPLACE_TAX_PCT) / 100);
    const total = round2(subtotal + tax);
    const deposit = round2(Number(listing.depositAmount) || 0);

    const commissionSnapshot = await this.commissionSnapshot(seller, String(listing.ownerCompanyId), subtotal);

    const payload: MarketplaceQuotePayload = {
      companyId: String(listing.ownerCompanyId),
      listingId: listing.listingId,
      sellerId: listing.sellerId,
      from: from.toISOString(),
      to: to.toISOString(),
      days,
      lineItems,
      rateBreakdown,
      subtotal,
      tax,
      total,
      deposit,
      commissionSnapshot,
      oneWay: Boolean(input.oneWay),
      dropOff: input.dropOff ? String(input.dropOff).slice(0, 120) : undefined,
      exp: Date.now() + QUOTE_TTL_MS,
    };
    const token = this.signQuote(payload);
    return {
      quoteToken: token,
      expiresAt: new Date(payload.exp),
      lineItems,
      rateBreakdown,
      subtotal,
      tax,
      taxPercent: MARKETPLACE_TAX_PCT,
      total,
      deposit,
      days,
      hours: round2(hours),
      listing: { listingId: listing.listingId, title: listing.title, assetClass: listing.assetClass },
    };
  }
}

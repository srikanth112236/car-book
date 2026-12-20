import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { normalizeRole } from '../../common/auth/roles';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { EventsService } from '../../events/events.service';
import { MARKETPLACE_EVENTS, publishMarketplaceEvent } from '../marketplace-events';
import { MarketplaceSavedSearchesService } from '../saved-searches/marketplace-saved-searches.service';
import { ASSET_CLASS_CODES } from '../../catalog/taxonomy';
import { validateAssetClassSpecs } from '../catalog/asset-class-specs';
import { effectiveDailyRate } from '../catalog/rental-pricing';
import { MarketplaceSeller, MarketplaceSellerDocument } from '../schemas/marketplace-seller.schema';
import { MarketplaceListing, MarketplaceListingDocument } from '../schemas/marketplace-listing.schema';
import { Vehicle, VehicleDocument } from '../../fleet/schemas/vehicle.schema';
import { Booking, BookingDocument } from '../../bookings/schemas/booking.schema';
import { BlockedDatesDto, CreateListingDto, UpdateListingDto } from '../dto/marketplace-listing.dto';
import { bookingBufferMinutes, isRangeAvailable } from './listing-availability';
import { computeListingGeoFields } from '../../delivery/geo/listing-geo.util';
import { invalidateMarketplaceSearchCache } from '../catalog/marketplace-search-cache';

const RATE_KEYS = ['hourlyRate', 'dailyRate', 'weeklyRate', 'monthlyRate', 'tripRate'];
const TERMINAL_BOOKING_STATUS = ['Cancelled', 'No Show', 'Refunded'];
const REQUIRED_PUBLISH_DOCS = ['rc', 'insurance'];

const LISTING_TRANSITIONS: Record<string, string[]> = {
  draft: ['pending_review'],
  rejected: ['pending_review', 'draft'],
  pending_review: ['live', 'rejected'],
  live: ['paused', 'suspended'],
  paused: ['live', 'pending_review'],
  suspended: ['live', 'rejected'],
};

/**
 * Marketplace supply (Wave C): listing CRUD for every asset class, document
 * gating before publish, moderation, availability and the seller overview.
 */
@Injectable()
export class MarketplaceListingsService {
  constructor(
    @InjectModel(MarketplaceListing.name) private listings: Model<MarketplaceListingDocument>,
    @InjectModel(MarketplaceSeller.name) private sellers: Model<MarketplaceSellerDocument>,
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    private readonly audit: AuditLogService,
    @Optional() private readonly events?: EventsService,
    @Optional() private readonly savedSearches?: MarketplaceSavedSearchesService,
  ) {}

  private listingEventPayload(listing: any, sellerId?: string) {
    return {
      listingId: String(listing._id ?? listing.listingId ?? ''),
      listingCode: listing.listingId,
      sellerId: sellerId ?? listing.sellerId,
      assetClass: listing.assetClass,
      status: listing.status,
      city: listing.location?.city,
    };
  }

  private isPlatform(user: AuthUser): boolean {
    return Boolean(user.isPlatformSuperAdmin) || String(user.companyId) === 'platform_global';
  }

  private isVendorRole(user: AuthUser): boolean {
    const role = normalizeRole(user.role, user.isPlatformSuperAdmin);
    return role === 'VENDOR_ADMIN' || role === 'VENDOR_STAFF';
  }

  /** Seller ids the user may read. */
  private async scopeSellerIds(user: AuthUser): Promise<string[]> {
    if (this.isPlatform(user)) return [];
    if (this.isVendorRole(user)) {
      const rows = await this.sellers.find({ vendorUserIds: user.sub }).select('sellerId').lean();
      return rows.map((r: any) => String(r.sellerId));
    }
    const rows = await this.sellers
      .find({ $or: [{ ownerCompanyId: user.companyId }, { tenantId: user.companyId }] })
      .select('sellerId')
      .lean();
    return rows.map((r: any) => String(r.sellerId));
  }

  private async assertRead(user: AuthUser, listing: any): Promise<void> {
    if (!listing) throw new NotFoundException('Listing not found');
    if (this.isPlatform(user)) return;
    const ids = await this.scopeSellerIds(user);
    if (!ids.includes(String(listing.sellerId))) throw new NotFoundException('Listing not found');
  }

  private async assertWrite(user: AuthUser, listing: any): Promise<void> {
    if (this.isPlatform(user)) return;
    const seller: any = await this.sellers.findOne({ sellerId: listing.sellerId }).lean();
    if (!seller) throw new NotFoundException('Listing not found');
    if (this.isVendorRole(user)) {
      if (!(seller.vendorUserIds ?? []).map(String).includes(String(user.sub))) {
        throw new ForbiddenException('This listing belongs to another seller');
      }
      return;
    }
    if (String(seller.ownerCompanyId) !== String(user.companyId) && String(seller.tenantId) !== String(user.companyId)) {
      throw new ForbiddenException('This listing belongs to another company');
    }
  }

  private async mySeller(user: AuthUser): Promise<any> {
    if (this.isVendorRole(user)) return this.sellers.findOne({ vendorUserIds: user.sub }).lean();
    return this.sellers.findOne({ $or: [{ ownerCompanyId: user.companyId }, { tenantId: user.companyId }] }).lean();
  }

  private assertCanSell(seller: any): void {
    if (!seller) throw new BadRequestException('No seller profile in this workspace');
    if (seller.status !== 'approved') throw new ForbiddenException(`Seller is '${seller.status}' - listings open after approval`);
    if (!seller.marketplaceEnabled) throw new ForbiddenException('Marketplace is disabled for this seller');
  }

  private assertTransition(from: string, to: string): void {
    if (from === to) return;
    if (!(LISTING_TRANSITIONS[from] ?? []).includes(to)) {
      throw new BadRequestException(`Listing cannot move from '${from}' to '${to}'`);
    }
  }

  /** Server-enforced publish gate: required docs, no expired docs, a real rate. */
  private assertPublishable(listing: any): void {
    const docs: any[] = listing.documents ?? [];
    for (const required of REQUIRED_PUBLISH_DOCS) {
      if (!docs.some((d) => d.type === required)) {
        throw new BadRequestException(`Add the ${required} document before publishing`);
      }
    }
    for (const doc of docs) {
      if (doc.expiry && new Date(doc.expiry).getTime() < Date.now()) {
        throw new BadRequestException(`The ${doc.type} document has expired - renew it before publishing`);
      }
    }
    const rates = RATE_KEYS.map((k) => Number(listing.ratePlan?.[k] ?? 0));
    if (!rates.some((r) => r > 0)) throw new BadRequestException('Set at least one positive rate before publishing');
  }

  private async trustFlags(seller: any, listing: any): Promise<string[]> {
    const flags: string[] = [];
    if (seller?.status === 'approved') flags.push('verified_seller');
    const insured = (listing.documents ?? []).some(
      (d: any) => d.type === 'insurance' && (!d.expiry || new Date(d.expiry).getTime() > Date.now()),
    );
    if (insured) flags.push('insured');
    if (listing.vehicleId) flags.push('verified_vehicle');
    if (Number(seller?.rating ?? 0) >= 4.5) flags.push('top_rated');
    return flags;
  }

  private normalizeDates(listing: any): any {
    for (const doc of listing.documents ?? []) {
      if (doc.expiry && !(doc.expiry instanceof Date)) doc.expiry = new Date(doc.expiry);
    }
    return listing;
  }

  // ---- CRUD ----------------------------------------------------------------

  async create(user: AuthUser, dto: CreateListingDto) {
    const seller: any = await this.mySeller(user);
    this.assertCanSell(seller);
    if (!ASSET_CLASS_CODES.includes(dto.assetClass as any)) {
      throw new BadRequestException(`Unknown asset class '${dto.assetClass}'`);
    }
    if (dto.vehicleId) {
      const vehicle = await this.vehicles.findOne({ _id: dto.vehicleId, companyId: seller.ownerCompanyId }).lean();
      if (!vehicle) throw new BadRequestException('Vehicle not found in your company');
    }
    if (dto.minDuration && dto.maxDuration && dto.minDuration > dto.maxDuration) {
      throw new BadRequestException('minDuration cannot exceed maxDuration');
    }
    const specsResult = validateAssetClassSpecs(dto.assetClass, dto.specs);
    if (!specsResult.valid) throw new BadRequestException(specsResult.errors[0]);

    const geoFields = computeListingGeoFields(dto.location as any);
    const listing = await this.listings.create({
      listingId: `lst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      sellerId: seller.sellerId,
      ownerCompanyId: seller.ownerCompanyId,
      branchId: dto.branchId,
      title: dto.title,
      description: dto.description,
      assetClass: dto.assetClass,
      categoryCode: dto.categoryCode,
      location: dto.location,
      ...(geoFields
        ? {
            lat: geoFields.lat,
            lng: geoFields.lng,
            geo: geoFields.geo,
            h3r8: geoFields.h3r8,
            h3r9: geoFields.h3r9,
            geoSource: geoFields.geoSource,
            geoPrecision: geoFields.geoPrecision,
            geoAccuracyKm: geoFields.geoAccuracyKm,
          }
        : {}),
      vehicleId: dto.vehicleId,
      vehicleSnapshot: dto.vehicleSnapshot,
      specs: specsResult.value,
      images: dto.images ?? [],
      documents: dto.documents ?? [],
      ratePlan: dto.ratePlan,
      effectiveDailyRate: effectiveDailyRate(dto.ratePlan),
      oneWay: dto.oneWay,
      instantBook: dto.instantBook === true,
      depositAmount: dto.depositAmount ?? 0,
      minDuration: dto.minDuration ?? 1,
      maxDuration: dto.maxDuration,
      minHours: dto.minHours ?? 1,
      blockedDates: dto.blockedDates ?? [],
      status: 'draft',
      trustFlags: [],
      createdBy: user.sub,
    });
    await this.audit.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'marketplace.listing.create',
      entity: 'marketplace.listing',
      entityId: String((listing as any)._id),
      after: { listingId: listing.listingId, assetClass: listing.assetClass },
    });
    publishMarketplaceEvent(
      this.events,
      MARKETPLACE_EVENTS.listingCreated,
      String(seller.ownerCompanyId),
      this.listingEventPayload(listing, seller.sellerId),
    );
    invalidateMarketplaceSearchCache('listing.create');
    return listing;
  }

  async update(user: AuthUser, id: string, dto: UpdateListingDto) {
    const listing: any = await this.listings.findById(id);
    await this.assertWrite(user, listing);
    if (!['draft', 'rejected', 'paused'].includes(String(listing.status))) {
      throw new BadRequestException(`Edit is not allowed while the listing is '${listing.status}'`);
    }
    if (dto.assetClass && !ASSET_CLASS_CODES.includes(dto.assetClass as any)) {
      throw new BadRequestException(`Unknown asset class '${dto.assetClass}'`);
    }
    if (dto.minDuration && dto.maxDuration && dto.minDuration > dto.maxDuration) {
      throw new BadRequestException('minDuration cannot exceed maxDuration');
    }
    if (dto.assetClass !== undefined || dto.specs !== undefined) {
      const nextAssetClass = String(dto.assetClass ?? listing.assetClass);
      const existingSpecs = listing.specs && typeof listing.specs === 'object' ? listing.specs : {};
      const inputSpecs = dto.specs !== undefined ? dto.specs : existingSpecs;
      const specsResult = validateAssetClassSpecs(nextAssetClass, inputSpecs);
      if (!specsResult.valid) throw new BadRequestException(specsResult.errors[0]);
      listing.specs = specsResult.value;
    }
    for (const key of [
      'title',
      'description',
      'assetClass',
      'categoryCode',
      'branchId',
      'location',
      'vehicleSnapshot',
      'ratePlan',
      'oneWay',
      'instantBook',
      'depositAmount',
      'minDuration',
      'maxDuration',
      'minHours',
      'images',
      'documents',
      'blockedDates',
    ]) {
      const value = (dto as any)[key];
      if (value !== undefined) listing[key] = value;
    }
    if (dto.location !== undefined) {
      const geoFields = computeListingGeoFields(dto.location as any);
      listing.lat = geoFields?.lat;
      listing.lng = geoFields?.lng;
      listing.geo = geoFields?.geo;
      listing.h3r8 = geoFields?.h3r8;
      listing.h3r9 = geoFields?.h3r9;
      listing.geoSource = geoFields?.geoSource;
      listing.geoPrecision = geoFields?.geoPrecision;
      listing.geoAccuracyKm = geoFields?.geoAccuracyKm;
    }
    if (dto.ratePlan !== undefined) listing.effectiveDailyRate = effectiveDailyRate(dto.ratePlan);
    if (dto.vehicleId !== undefined) {
      const vehicle = await this.vehicles.findOne({ _id: dto.vehicleId, companyId: listing.ownerCompanyId }).lean();
      if (!vehicle) throw new BadRequestException('Vehicle not found in your company');
      listing.vehicleId = dto.vehicleId;
    }
    this.normalizeDates(listing);
    await listing.save();
    publishMarketplaceEvent(
      this.events,
      MARKETPLACE_EVENTS.listingUpdated,
      String(listing.ownerCompanyId ?? user.companyId),
      this.listingEventPayload(listing),
    );
    invalidateMarketplaceSearchCache('listing.update');
    return listing;
  }

  async remove(user: AuthUser, id: string) {
    const listing: any = await this.listings.findById(id);
    await this.assertWrite(user, listing);
    if (!['draft', 'rejected'].includes(String(listing.status))) {
      throw new BadRequestException('Only draft or rejected listings can be deleted - pause live ones instead');
    }
    await this.listings.deleteOne({ _id: listing._id });
    invalidateMarketplaceSearchCache('listing.remove');
    return { deleted: true, id: String(listing._id) };
  }

  async getOne(user: AuthUser, id: string) {
    const listing: any = await this.listings.findById(id).lean();
    await this.assertRead(user, listing);
    return listing;
  }

  /** The signed-in seller's own listings, every status (drafts included). */
  async listMine(user: AuthUser, query: { status?: string; assetClass?: string }) {
    const filter: Record<string, any> = {};
    if (!this.isPlatform(user)) filter.sellerId = { $in: await this.scopeSellerIds(user) };
    if (query.status) filter.status = query.status;
    if (query.assetClass) filter.assetClass = query.assetClass;
    return this.listings.find(filter).sort({ createdAt: -1 }).limit(300).lean();
  }

  // ---- seller actions ------------------------------------------------------

  async submit(user: AuthUser, id: string) {
    const listing: any = await this.listings.findById(id);
    await this.assertWrite(user, listing);
    this.assertTransition(String(listing.status), 'pending_review');
    this.assertPublishable(listing);
    listing.status = 'pending_review';
    listing.moderationReason = undefined;
    await listing.save();
    invalidateMarketplaceSearchCache('listing.submit');
    return listing;
  }

  async pause(user: AuthUser, id: string) {
    const listing: any = await this.listings.findById(id);
    await this.assertWrite(user, listing);
    this.assertTransition(String(listing.status), 'paused');
    listing.status = 'paused';
    await listing.save();
    invalidateMarketplaceSearchCache('listing.pause');
    return listing;
  }

  async resume(user: AuthUser, id: string) {
    const listing: any = await this.listings.findById(id);
    await this.assertWrite(user, listing);
    this.assertTransition(String(listing.status), 'live');
    listing.status = 'live';
    await listing.save();
    invalidateMarketplaceSearchCache('listing.resume');
    try {
      await this.savedSearches?.notifyForLiveListing(listing);
    } catch {
      /* saved-search alerts are best-effort and never block resuming a listing */
    }
    return listing;
  }

  // ---- moderation (admin) --------------------------------------------------

  async reviewQueue(user: AuthUser) {
    const filter: Record<string, any> = { status: 'pending_review' };
    if (!this.isPlatform(user)) filter.ownerCompanyId = user.companyId;
    return this.listings.find(filter).sort({ createdAt: 1 }).limit(200).lean();
  }

  async moderate(user: AuthUser, id: string, decision: 'approve' | 'reject' | 'suspend' | 'reinstate', reason?: string) {
    const listing: any = await this.listings.findById(id);
    if (!listing) throw new NotFoundException('Listing not found');
    if (decision === 'approve') {
      this.assertTransition(String(listing.status), 'live');
      this.assertPublishable(listing);
      const seller: any = await this.sellers.findOne({ sellerId: listing.sellerId }).lean();
      listing.trustFlags = await this.trustFlags(seller, listing);
      listing.status = 'live';
      listing.reviewedBy = user.sub;
      listing.reviewedAt = new Date();
      listing.moderationReason = undefined;
    } else if (decision === 'reject') {
      if (!reason) throw new BadRequestException('A rejection reason is required');
      this.assertTransition(String(listing.status), 'rejected');
      listing.status = 'rejected';
      listing.moderationReason = String(reason).slice(0, 500);
      listing.reviewedBy = user.sub;
      listing.reviewedAt = new Date();
    } else if (decision === 'suspend') {
      this.assertTransition(String(listing.status), 'suspended');
      listing.status = 'suspended';
      listing.moderationReason = reason ? String(reason).slice(0, 500) : undefined;
    } else {
      this.assertTransition(String(listing.status), 'live');
      listing.status = 'live';
    }
    await listing.save();
    invalidateMarketplaceSearchCache(`listing.${decision}`);
    await this.audit.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: `marketplace.listing.${decision}`,
      entity: 'marketplace.listing',
      entityId: String(listing._id),
      after: { listingId: listing.listingId, status: listing.status, reason: reason || undefined },
    });
    publishMarketplaceEvent(
      this.events,
      MARKETPLACE_EVENTS.listingUpdated,
      String(listing.ownerCompanyId ?? user.companyId),
      { ...this.listingEventPayload(listing), decision },
    );
    if (listing.status === 'live' && (decision === 'approve' || decision === 'reinstate')) {
      try {
        await this.savedSearches?.notifyForLiveListing(listing);
      } catch {
        /* saved-search alerts are best-effort and never block moderation */
      }
    }
    return listing;
  }

  // ---- availability --------------------------------------------------------

  private async busyIntervals(listing: any) {
    const rows: any[] = await this.bookings
      .find({
        marketplaceListingId: listing.listingId,
        status: { $nin: TERMINAL_BOOKING_STATUS },
        scheduledAt: { $ne: null },
      })
      .select('scheduledAt estimatedHours bookingNumber status')
      .lean();
    return rows.map((b) => ({
      from: new Date(b.scheduledAt),
      to: new Date(new Date(b.scheduledAt).getTime() + (Number(b.estimatedHours) || 4) * 3_600_000),
      ref: b.bookingNumber,
    }));
  }

  async availability(user: AuthUser, id: string, from: string, to: string) {
    const listing: any = await this.listings.findById(id).lean();
    await this.assertRead(user, listing);
    const fromDate = new Date(from);
    const toDate = new Date(to);
    if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime()) || toDate <= fromDate) {
      throw new BadRequestException('from/to must be a valid range');
    }
    return {
      listingId: listing.listingId,
      ...isRangeAvailable({
        blockedDates: listing.blockedDates ?? [],
        busy: await this.busyIntervals(listing),
        from: fromDate,
        to: toDate,
        bufferMinutes: bookingBufferMinutes(),
      }),
    };
  }

  async updateBlockedDates(user: AuthUser, id: string, dto: BlockedDatesDto) {
    const listing: any = await this.listings.findById(id);
    await this.assertWrite(user, listing);
    const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
    if (dto.dates.some((d) => !DATE_RE.test(d))) throw new BadRequestException('Dates must be YYYY-MM-DD');
    const current = new Set<string>(listing.blockedDates ?? []);
    for (const date of dto.dates) {
      if (dto.action === 'add') current.add(date);
      else current.delete(date);
    }
    listing.blockedDates = [...current].sort();
    await listing.save();
    invalidateMarketplaceSearchCache('listing.blockedDates');
    return { blockedDates: listing.blockedDates };
  }
}

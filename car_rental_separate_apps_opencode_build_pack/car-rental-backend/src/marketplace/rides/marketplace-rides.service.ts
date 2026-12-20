import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { normalizeRole } from '../../common/auth/roles';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { ASSET_CLASS_CODES } from '../../catalog/taxonomy';
import { EventsService } from '../../events/events.service';
import { MarketplaceSeller, MarketplaceSellerDocument } from '../schemas/marketplace-seller.schema';
import { OneWayRide, OneWayRideDocument } from './schemas/one-way-ride.schema';
import { MARKETPLACE_EVENTS, publishMarketplaceEvent } from '../marketplace-events';
import { computeRidePricing, normalizeRideStop } from './ride-pricing';
import {
  CreateOneWayRideDto,
  UpdateOneWayRideDto,
} from '../dto/one-way-ride.dto';

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * One-way scheduled rides (Phase 4): seller/moderator CRUD with stop-cost
 * pricing, plus the public ride search/detail surface.
 */
@Injectable()
export class MarketplaceRidesService {
  constructor(
    @InjectModel(OneWayRide.name) private rides: Model<OneWayRideDocument>,
    @InjectModel(MarketplaceSeller.name) private sellers: Model<MarketplaceSellerDocument>,
    private readonly audit: AuditLogService,
    @Optional() private readonly events?: EventsService,
  ) {}

  private isPlatform(user: AuthUser): boolean {
    return Boolean(user.isPlatformSuperAdmin) || String(user.companyId) === 'platform_global';
  }

  private isVendorRole(user: AuthUser): boolean {
    const role = normalizeRole(user.role, user.isPlatformSuperAdmin);
    return role === 'VENDOR_ADMIN' || role === 'VENDOR_STAFF';
  }

  private async sellerForActor(user: AuthUser): Promise<any> {
    if (this.isVendorRole(user)) return this.sellers.findOne({ vendorUserIds: user.sub }).lean();
    return this.sellers
      .findOne({ $or: [{ ownerCompanyId: user.companyId }, { tenantId: user.companyId }] })
      .sort({ createdAt: 1 })
      .lean();
  }

  private assertCanSell(seller: any): void {
    if (!seller) throw new BadRequestException('No seller profile in this workspace');
    if (seller.status !== 'approved') throw new ForbiddenException(`Seller is '${seller.status}' - rides open after approval`);
    if (!seller.marketplaceEnabled) throw new ForbiddenException('Marketplace is disabled for this seller');
  }

  /** Resolve the seller for a create call, honouring moderator on-behalf creation. */
  private async resolveCreateSeller(user: AuthUser, sellerId?: string): Promise<{ seller: any; onBehalfOf?: string }> {
    const explicit = String(sellerId || '').trim();
    if (explicit) {
      const seller: any = await this.sellers.findOne({ sellerId: explicit }).lean();
      if (!seller) throw new NotFoundException('Seller not found');
      this.assertCanSell(seller);
      if (this.isVendorRole(user)) {
        if (!(seller.vendorUserIds ?? []).map(String).includes(String(user.sub))) {
          throw new ForbiddenException('This seller belongs to another workspace');
        }
        return { seller };
      }
      if (!this.isPlatform(user)) {
        const inTenant =
          String(seller.ownerCompanyId) === String(user.companyId) ||
          String(seller.tenantId || '') === String(user.companyId);
        if (!inTenant) throw new ForbiddenException('This seller belongs to another company');
      }
      return { seller, onBehalfOf: explicit };
    }
    const seller: any = await this.sellerForActor(user);
    this.assertCanSell(seller);
    return { seller };
  }

  private async assertWrite(user: AuthUser, ride: any): Promise<void> {
    if (!ride) throw new NotFoundException('Ride not found');
    if (this.isPlatform(user)) return;
    const seller: any = await this.sellers.findOne({ sellerId: ride.sellerId }).lean();
    if (!seller) throw new NotFoundException('Ride not found');
    if (this.isVendorRole(user)) {
      if (!(seller.vendorUserIds ?? []).map(String).includes(String(user.sub))) {
        throw new ForbiddenException('This ride belongs to another seller');
      }
      return;
    }
    if (String(seller.ownerCompanyId) !== String(user.companyId) && String(seller.tenantId) !== String(user.companyId)) {
      throw new ForbiddenException('This ride belongs to another company');
    }
  }

  private normalizeStops(stops: any[] | undefined) {
    return (stops ?? [])
      .map((stop) => normalizeRideStop(stop))
      .filter((stop) => stop.place.length > 0)
      .slice(0, 20);
  }

  private normalizeExtras(extras: any[] | undefined) {
    return (extras ?? [])
      .map((extra) => ({
        name: String(extra?.name ?? '').trim().slice(0, 80),
        price: Math.max(0, Number(extra?.price) || 0),
      }))
      .filter((extra) => extra.name.length > 0)
      .slice(0, 10);
  }

  private normalizeLuggage(luggage: any) {
    const out: Record<string, any> = {};
    if (luggage?.allowanceKg !== undefined && Number.isFinite(Number(luggage.allowanceKg))) {
      out.allowanceKg = Math.max(0, Number(luggage.allowanceKg));
    }
    if (typeof luggage?.carryOn === 'boolean') out.carryOn = luggage.carryOn;
    if (luggage?.note && String(luggage.note).trim()) out.note = String(luggage.note).trim().slice(0, 200);
    return out;
  }

  private normalizeCancellation(policy: any) {
    if (!policy) return undefined;
    const out: Record<string, number> = {};
    if (policy.freeHours !== undefined) out.freeHours = Math.max(0, Math.floor(Number(policy.freeHours) || 0));
    if (policy.partialHours !== undefined) out.partialHours = Math.max(0, Math.floor(Number(policy.partialHours) || 0));
    if (policy.partialPct !== undefined) out.partialPct = Math.max(0, Math.min(100, Math.floor(Number(policy.partialPct) || 0)));
    return Object.keys(out).length ? out : undefined;
  }

  private parseDeparture(value: string): Date {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) throw new BadRequestException('departureAt must be a valid date/time');
    return date;
  }

  private applyPricing(input: { basePrice: number; stops: any[]; extras: any[] }) {
    if (!(Number(input.basePrice) > 0)) throw new BadRequestException('Base price must be greater than 0');
    const pricing = computeRidePricing({ basePrice: input.basePrice, stops: input.stops, extras: input.extras });
    return { stopsTotal: pricing.stopsTotal, totalPerSeat: pricing.totalPerSeat };
  }

  private publishRideEvent(ride: any) {
    publishMarketplaceEvent(this.events, MARKETPLACE_EVENTS.rideCreated, String(ride.ownerCompanyId), {
      rideId: ride.rideId,
      sellerId: ride.sellerId,
      title: ride.title,
      route: { start: ride.route?.start, end: ride.route?.end },
      departureAt: ride.departureAt ? new Date(ride.departureAt).toISOString() : undefined,
      seats: ride.seats,
      totalPerSeat: ride.totalPerSeat,
      stops: (ride.stops ?? []).length,
    });
  }

  // ---- seller / moderator CRUD ----------------------------------------------

  async create(user: AuthUser, dto: CreateOneWayRideDto) {
    const { seller, onBehalfOf } = await this.resolveCreateSeller(user, dto.sellerId);
    const assetClass = String(dto.assetClass || 'car');
    if (!ASSET_CLASS_CODES.includes(assetClass as any)) {
      throw new BadRequestException(`Unknown asset class '${assetClass}'`);
    }
    const start = String(dto.route?.start ?? '').trim();
    const end = String(dto.route?.end ?? '').trim();
    if (!start || !end) throw new BadRequestException('Route start and end are required');
    if (start.toLowerCase() === end.toLowerCase()) {
      throw new BadRequestException('Route start and end must be different places');
    }
    const departureAt = this.parseDeparture(dto.departureAt);
    const stops = this.normalizeStops(dto.stops);
    const extras = this.normalizeExtras(dto.extras);
    const pricing = this.applyPricing({ basePrice: Number(dto.basePrice), stops, extras });
    const status = dto.status === 'published' ? 'published' : 'draft';

    const ride: any = await this.rides.create({
      rideId: `ride_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      sellerId: seller.sellerId,
      ownerCompanyId: seller.ownerCompanyId,
      title: dto.title.trim(),
      description: dto.description?.trim() || undefined,
      assetClass,
      route: { start, end },
      departureAt,
      seats: Number(dto.seats),
      seatsBooked: 0,
      basePrice: round2(Number(dto.basePrice)),
      stops,
      luggage: this.normalizeLuggage(dto.luggage),
      extras,
      cancellationPolicy: this.normalizeCancellation(dto.cancellationPolicy),
      ...pricing,
      status,
      publishedAt: status === 'published' ? new Date() : undefined,
      createdBy: user.sub,
      ...(onBehalfOf ? { onBehalfOf } : {}),
    });
    await this.audit.write({
      companyId: String(seller.ownerCompanyId),
      actorId: user.sub,
      action: onBehalfOf ? 'marketplace.ride.create-on-behalf' : 'marketplace.ride.create',
      entity: 'marketplace.ride',
      entityId: String(ride._id),
      after: {
        rideId: ride.rideId,
        sellerId: ride.sellerId,
        route: ride.route,
        stops: ride.stops.length,
        totalPerSeat: ride.totalPerSeat,
        status: ride.status,
        onBehalfOf: onBehalfOf || undefined,
      },
    });
    if (status === 'published') this.publishRideEvent(ride);
    return ride;
  }

  async listMine(user: AuthUser) {
    const filter: Record<string, any> = {};
    if (!this.isPlatform(user)) {
      if (this.isVendorRole(user)) {
        const sellers: any[] = await this.sellers.find({ vendorUserIds: user.sub }).select('sellerId').lean();
        filter.sellerId = { $in: sellers.map((s) => String(s.sellerId)) };
      } else {
        const sellers: any[] = await this.sellers
          .find({ $or: [{ ownerCompanyId: user.companyId }, { tenantId: user.companyId }] })
          .select('sellerId')
          .lean();
        filter.sellerId = { $in: sellers.map((s) => String(s.sellerId)) };
      }
    }
    return this.rides.find(filter).sort({ departureAt: 1 }).limit(300).lean();
  }

  async update(user: AuthUser, id: string, dto: UpdateOneWayRideDto) {
    const ride: any = await this.rides.findById(id);
    await this.assertWrite(user, ride);
    if (!['draft', 'paused'].includes(String(ride.status)) && !this.isPlatform(user)) {
      throw new BadRequestException(`Pause the ride before editing (status is '${ride.status}')`);
    }
    if (dto.title !== undefined) ride.title = dto.title.trim();
    if (dto.description !== undefined) ride.description = dto.description?.trim() || undefined;
    if (dto.assetClass !== undefined) {
      if (!ASSET_CLASS_CODES.includes(dto.assetClass as any)) {
        throw new BadRequestException(`Unknown asset class '${dto.assetClass}'`);
      }
      ride.assetClass = dto.assetClass;
    }
    if (dto.route !== undefined) {
      const start = String(dto.route.start ?? '').trim();
      const end = String(dto.route.end ?? '').trim();
      if (!start || !end) throw new BadRequestException('Route start and end are required');
      if (start.toLowerCase() === end.toLowerCase()) throw new BadRequestException('Route start and end must be different places');
      ride.route = { start, end };
    }
    if (dto.departureAt !== undefined) ride.departureAt = this.parseDeparture(dto.departureAt);
    if (dto.seats !== undefined) ride.seats = Number(dto.seats);
    if (dto.stops !== undefined) ride.stops = this.normalizeStops(dto.stops);
    if (dto.extras !== undefined) ride.extras = this.normalizeExtras(dto.extras);
    if (dto.luggage !== undefined) ride.luggage = this.normalizeLuggage(dto.luggage);
    if (dto.cancellationPolicy !== undefined) ride.cancellationPolicy = this.normalizeCancellation(dto.cancellationPolicy);
    if (dto.basePrice !== undefined) ride.basePrice = round2(Number(dto.basePrice));
    // Re-total whenever the fare inputs change (editing a stop re-totals).
    Object.assign(ride, this.applyPricing({ basePrice: Number(ride.basePrice), stops: ride.stops ?? [], extras: ride.extras ?? [] }));
    await ride.save();
    await this.audit.write({
      companyId: String(ride.ownerCompanyId),
      actorId: user.sub,
      action: 'marketplace.ride.update',
      entity: 'marketplace.ride',
      entityId: String(ride._id),
      after: { rideId: ride.rideId, route: ride.route, stops: (ride.stops ?? []).length, totalPerSeat: ride.totalPerSeat },
    });
    return ride;
  }

  async publish(user: AuthUser, id: string) {
    const ride: any = await this.rides.findById(id);
    await this.assertWrite(user, ride);
    if (ride.status === 'cancelled') throw new BadRequestException('A cancelled ride cannot be published');
    if (!(Number(ride.basePrice) > 0)) throw new BadRequestException('Base price must be greater than 0');
    if (!['draft', 'paused'].includes(String(ride.status))) return ride;
    ride.status = 'published';
    ride.publishedAt = new Date();
    await ride.save();
    await this.audit.write({
      companyId: String(ride.ownerCompanyId),
      actorId: user.sub,
      action: 'marketplace.ride.publish',
      entity: 'marketplace.ride',
      entityId: String(ride._id),
      after: { rideId: ride.rideId, status: 'published' },
    });
    this.publishRideEvent(ride);
    return ride;
  }

  async pause(user: AuthUser, id: string) {
    const ride: any = await this.rides.findById(id);
    await this.assertWrite(user, ride);
    if (!['published', 'draft'].includes(String(ride.status))) {
      throw new BadRequestException(`Ride cannot be paused from '${ride.status}'`);
    }
    ride.status = 'paused';
    await ride.save();
    return ride;
  }

  async remove(user: AuthUser, id: string) {
    const ride: any = await this.rides.findById(id);
    await this.assertWrite(user, ride);
    if (!['draft', 'paused', 'cancelled'].includes(String(ride.status))) {
      throw new BadRequestException('Only draft or paused rides can be deleted - pause a published ride first');
    }
    await this.rides.deleteOne({ _id: ride._id });
    await this.audit.write({
      companyId: String(ride.ownerCompanyId),
      actorId: user.sub,
      action: 'marketplace.ride.delete',
      entity: 'marketplace.ride',
      entityId: String(ride._id),
      before: { rideId: ride.rideId, route: ride.route, status: ride.status },
    });
    return { deleted: true, id: String(ride._id) };
  }

  // ---- public surface -------------------------------------------------------

  private async publicSellerIds(companyId?: string): Promise<string[]> {
    const scope = String(companyId || '').trim();
    const filter: Record<string, any> = { status: 'approved', marketplaceEnabled: true };
    if (scope) filter.$or = [{ ownerCompanyId: scope }, { tenantId: scope }];
    const rows = await this.sellers.find(filter).select('sellerId').lean();
    return rows.map((row: any) => String(row.sellerId));
  }

  private seatsLeftFor(ride: any): number {
    return Math.max(0, Number(ride.seats || 0) - Number(ride.seatsBooked || 0));
  }

  private publicProjection(ride: any, seller?: any) {
    return {
      _id: String(ride._id),
      rideId: ride.rideId,
      title: ride.title,
      description: ride.description,
      assetClass: ride.assetClass,
      route: { start: ride.route?.start, end: ride.route?.end },
      departureAt: ride.departureAt ? new Date(ride.departureAt).toISOString() : undefined,
      seats: ride.seats,
      seatsLeft: this.seatsLeftFor(ride),
      basePrice: ride.basePrice,
      stopsTotal: ride.stopsTotal ?? 0,
      totalPerSeat: ride.totalPerSeat ?? ride.basePrice ?? 0,
      stops: (ride.stops ?? []).map((stop: any) => ({
        place: stop.place,
        arriveAt: stop.arriveAt,
        cost: stop.cost ?? 0,
        breakMinutes: stop.breakMinutes ?? 0,
        note: stop.note,
      })),
      luggage: ride.luggage ?? {},
      extras: ride.extras ?? [],
      cancellationPolicy: ride.cancellationPolicy ?? {},
      seller: seller
        ? { displayName: seller.displayName, type: seller.type, rating: seller.rating ?? 0 }
        : undefined,
    };
  }

  async searchPublic(query: {
    companyId?: string;
    origin?: string;
    destination?: string;
    date?: string;
    passengers?: number;
  }) {
    const sellerIds = await this.publicSellerIds(query.companyId);
    if (sellerIds.length === 0) return { rows: [], total: 0 };
    const text = (value: string) => ({
      $regex: String(value).slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      $options: 'i',
    });
    const filter: Record<string, any> = { status: 'published', sellerId: { $in: sellerIds } };
    if (query.origin) filter['route.start'] = text(query.origin);
    if (query.destination) filter['route.end'] = text(query.destination);
    if (query.date && /^\d{4}-\d{2}-\d{2}$/.test(query.date)) {
      const dayStart = new Date(`${query.date}T00:00:00.000Z`);
      const dayEnd = new Date(dayStart.getTime() + 86_400_000);
      filter.departureAt = { $gte: dayStart, $lt: dayEnd };
    }
    const minSeats = Number(query.passengers) > 0 ? Math.floor(Number(query.passengers)) : 1;
    const rides: any[] = await this.rides.find(filter).sort({ departureAt: 1 }).limit(60).lean();
    const visible = rides.filter((ride) => this.seatsLeftFor(ride) >= minSeats);
    const sellerIdsInRows = [...new Set(visible.map((r) => String(r.sellerId)))];
    const sellers: any[] = sellerIdsInRows.length
      ? await this.sellers.find({ sellerId: { $in: sellerIdsInRows } }).select('sellerId displayName type rating').lean()
      : [];
    const sellerById = new Map(sellers.map((s: any) => [String(s.sellerId), s]));
    return {
      rows: visible.map((ride) => this.publicProjection(ride, sellerById.get(String(ride.sellerId)))),
      total: visible.length,
    };
  }

  async detailPublic(id: string) {
    const or: any[] = [{ rideId: id }];
    if (/^[a-f0-9]{24}$/i.test(id)) or.push({ _id: id });
    const ride: any = await this.rides.findOne({ $or: or, status: 'published' }).lean();
    if (!ride) throw new NotFoundException('Ride not found');
    const seller: any = await this.sellers.findOne({ sellerId: ride.sellerId }).lean();
    if (!seller || seller.status !== 'approved' || !seller.marketplaceEnabled) throw new NotFoundException('Ride not found');
    const pricing = computeRidePricing({ basePrice: ride.basePrice, stops: ride.stops ?? [], extras: ride.extras ?? [] });
    return {
      ...this.publicProjection(ride, seller),
      pricing: {
        basePrice: pricing.basePrice,
        stopCosts: pricing.stopCosts,
        stopsTotal: pricing.stopsTotal,
        totalPerSeat: pricing.totalPerSeat,
        extrasTotal: pricing.extrasTotal,
      },
    };
  }
}

import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { MarketplaceSeller, MarketplaceSellerDocument } from '../schemas/marketplace-seller.schema';
import { MarketplaceListing, MarketplaceListingDocument } from '../schemas/marketplace-listing.schema';
import { Booking, BookingDocument } from '../../bookings/schemas/booking.schema';
import { Quote, QuoteDocument } from '../../bookings/schemas/quote.schema';
import { Customer, CustomerDocument } from '../../crm/schemas/customer.schema';
import { Branch, BranchDocument } from '../../settings/schemas/branch.schema';
import { Driver, DriverDocument } from '../../fleet/schemas/driver.schema';
import { assetClassLabel } from '../../catalog/taxonomy';
import { BookingsService } from '../../bookings/bookings.service';
import { CrmService } from '../../crm/crm.service';
import { MarketplaceCatalogService, MARKETPLACE_TAX_PCT } from '../catalog/marketplace-catalog.service';
import { MarketplaceLedgerService } from '../settlements/marketplace-ledger.service';
import { EventsService } from '../../events/events.service';
import { MARKETPLACE_EVENTS } from '../marketplace-events';
import { OneWayRide, OneWayRideDocument } from '../rides/schemas/one-way-ride.schema';
import {
  CreateCustomerMarketplaceBookingDto,
  CreateMarketplaceBookingDto,
  PublicCancelMarketplaceBookingDto,
} from '../dto/marketplace-catalog.dto';
import { CreateCustomerRideBookingDto, RideBookingDto } from '../dto/one-way-ride.dto';
import { evaluateCancellation, normalizeCancellationPolicy } from './cancellation-policy';
import { bookingBufferMinutes, isRangeAvailable } from '../listings/listing-availability';
import { MarketplaceMessagingService } from '../messaging/marketplace-messaging.service';
import { roleHasMarketplaceCapability } from '../../common/access/marketplace-capabilities';
import { normalizeRole } from '../../common/auth/roles';

const TERMINAL_BOOKING_STATUS = ['Cancelled', 'No Show', 'Refunded'];
/** Marketplace request bookings must be accepted by the owner within this window. */
const ACCEPT_WINDOW_HOURS = Math.max(1, Number(process.env.MARKETPLACE_ACCEPT_WINDOW_HOURS) || 12);
/** Statuses in which the booking is confirmed and contact details are revealed. */
const CONFIRMED_VISIBLE_STATUSES = [
  'Confirmed',
  'Driver Assigned',
  'Driver Accepted',
  'Driver Arrived',
  'Ride Started',
  'Ride In Progress',
  'Completed',
];
const roundMoney = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Marketplace checkout collects only pickup/drop/dates, while the underlying
 * booking templates require class-specific trip fields:
 * truck -> consignor, consignee, loadType; bus -> passenger manifest;
 * JCB/crane/equipment -> project site. Fill safe, seller-confirmable defaults
 * so every canonical asset class can be booked from the public marketplace.
 */
export function marketplaceTripForAssetClass(
  assetClass: string,
  trip: Record<string, any>,
  customer: { name?: string; phone?: string } = {},
  tripDetails: Record<string, any> = {},
): Record<string, any> {
  const out: Record<string, any> = { ...trip };
  const cls = String(assetClass || 'car');
  const customerName = String(customer.name || 'Marketplace customer').trim() || 'Marketplace customer';
  const supplied: Record<string, any> = tripDetails && typeof tripDetails === 'object' ? tripDetails : {};
  for (const key of ['consignor', 'consignee', 'loadType', 'site', 'siteName', 'projectSiteId']) {
    const value = typeof supplied[key] === 'string' ? supplied[key].trim() : supplied[key];
    if (typeof value === 'string' && value) out[key] = value;
  }
  if (Array.isArray(supplied.manifest)) {
    const manifest = supplied.manifest
      .map((row: any) =>
        typeof row === 'string'
          ? { name: row.trim() }
          : { name: String(row?.name || '').trim(), ...(row?.phone ? { phone: String(row.phone).trim() } : {}) },
      )
      .filter((row: any) => row.name);
    if (manifest.length) out.manifest = manifest;
  }
  if (cls === 'truck') {
    out.consignor = out.consignor || customerName;
    out.consignee = out.consignee || customerName;
    out.loadType = out.loadType || 'General goods (confirm with seller)';
  }
  if (cls === 'bus' && (!Array.isArray(out.manifest) || out.manifest.length === 0)) {
    out.manifest = [{ name: customerName, phone: String(customer.phone || '') }];
  }
  if (['jcb', 'crane', 'equipment'].includes(cls)) {
    out.site = out.site || out.siteName || out.siteAddress || out.drop || out.pickup || 'Pickup location';
  }
  return out;
}

/**
 * Marketplace bookings (Wave D): customer booking from a signed quote, and the
 * seller fulfilment inbox. Bookings are ordinary booking documents created
 * through BookingService from a real Quote, then stamped with marketplace
 * linkage + the frozen commission snapshot.
 */
@Injectable()
export class MarketplaceBookingService {
  constructor(
    @InjectModel(MarketplaceSeller.name) private sellers: Model<MarketplaceSellerDocument>,
    @InjectModel(MarketplaceListing.name) private listings: Model<MarketplaceListingDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Quote.name) private quotes: Model<QuoteDocument>,
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    @InjectModel(Branch.name) private branches: Model<BranchDocument>,
    @InjectModel(OneWayRide.name) private rides: Model<OneWayRideDocument>,
    @InjectModel(Driver.name) private drivers: Model<DriverDocument>,
    private readonly bookingsService: BookingsService,
    private readonly crm: CrmService,
    private readonly catalog: MarketplaceCatalogService,
    private readonly ledger: MarketplaceLedgerService,
    private readonly audit: AuditLogService,
    private readonly messaging: MarketplaceMessagingService,
    @Optional() private readonly events?: EventsService,
  ) {}

  /** Realtime + notification fan-out (seller room via payload.sellerId). */
  private publish(type: string, companyId: string, payload: Record<string, any>) {
    try {
      this.events?.publish(type, companyId, payload);
    } catch {
      /* realtime is best-effort; the booking itself already committed */
    }
  }

  private systemUser(companyId: string, branchId: string, sub: string): AuthUser {
    return {
      sub,
      email: 'system@marketplace.local',
      role: 'SYSTEM',
      companyId,
      branchIds: [branchId],
      allBranches: false,
      permissions: ['*'],
      isTenantAdmin: true,
    } as AuthUser;
  }

  private async assertAvailable(listing: any, from: Date, to: Date): Promise<void> {
    const rows: any[] = await this.bookings
      .find({
        marketplaceListingId: listing.listingId,
        status: { $nin: TERMINAL_BOOKING_STATUS },
        scheduledAt: { $ne: null },
      })
      .select('scheduledAt estimatedHours bookingNumber')
      .lean();
    const busy = rows.map((b) => ({
      from: new Date(b.scheduledAt),
      to: new Date(new Date(b.scheduledAt).getTime() + (Number(b.estimatedHours) || 4) * 3_600_000),
      ref: b.bookingNumber,
    }));
    const result = isRangeAvailable({
      blockedDates: listing.blockedDates ?? [],
      busy,
      from,
      to,
      bufferMinutes: bookingBufferMinutes(),
    });
    if (!result.available) throw new BadRequestException('The listing is no longer available for those dates');
  }

  /** Finds the tenant branch the booking belongs to (listing branch, else default). */
  private async resolveBranch(companyId: string, branchId?: string): Promise<any> {
    const branch = branchId
      ? await this.branches.findOne({ _id: branchId, companyId, active: true }).lean()
      : await this.branches
          .findOne({ companyId, active: true, status: { $ne: 'deleted' } })
          .sort({ isDefault: -1, createdAt: 1 })
          .lean();
    if (!branch) throw new NotFoundException('No active branch available for this seller');
    return branch;
  }

  private async findOrCreateCustomer(companyId: string, branchId: string, customer: { name: string; phone: string; email?: string }) {
    const phone = String(customer.phone || '').trim();
    if (!customer.name?.trim() || !/^[6-9]\d{9}$/.test(phone.replace(/\D/g, '').slice(-10))) {
      throw new BadRequestException('A valid Indian mobile number and name are required');
    }
    const email = String(customer.email || '').trim();
    const phoneOr: any[] = [{ phone }, { phone: new RegExp(phone.replace(/\D/g, '').slice(-10), 'i') }];
    if (email) phoneOr.push({ email: new RegExp(`^${email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
    let row: any = await this.customers.findOne({ companyId, $or: phoneOr }).lean();
    if (!row) {
      const system = this.systemUser(companyId, branchId, 'system:marketplace:customer');
      row = await this.crm.createCustomer(system, {
        name: String(customer.name).slice(0, 120),
        phone,
        email: customer.email ? String(customer.email).slice(0, 160) : undefined,
        branchId,
        tags: ['marketplace'],
      } as any);
    }
    return row;
  }

  async create(dto: CreateMarketplaceBookingDto) {
    if (dto.consent !== true) throw new BadRequestException('Privacy notice consent is required to create a booking');
    const payload = this.catalog.verifyQuote(dto.quoteToken);

    const listing: any = await this.listings.findOne({ listingId: payload.listingId }).lean();
    if (!listing || listing.status !== 'live') throw new NotFoundException('Listing not found');
    const seller: any = await this.sellers.findOne({ sellerId: payload.sellerId }).lean();
    if (!seller || seller.status !== 'approved' || !seller.marketplaceEnabled) throw new NotFoundException('Listing not found');

    const from = new Date(payload.from);
    const to = new Date(payload.to);
    await this.assertAvailable(listing, from, to);

    const branch = await this.resolveBranch(String(listing.ownerCompanyId), listing.branchId ? String(listing.branchId) : undefined);
    const customer: any = await this.findOrCreateCustomer(String(listing.ownerCompanyId), String(branch._id), dto.customer);

    return this.persistBooking(payload, listing, branch, customer, dto.notes, 'public', undefined, dto.tripDetails);
  }

  private async persistBooking(
    payload: any,
    listing: any,
    branch: any,
    customer: any,
    notes?: string,
    actorId = 'public',
    marketplaceCustomerUserId?: string,
    tripDetails?: Record<string, any>,
  ) {
    const from = new Date(payload.from);
    const to = new Date(payload.to);
    const quoteNumber = `MPQ-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const trip = marketplaceTripForAssetClass(
      String(listing.assetClass || 'car'),
      {
        pickup: listing.location?.city || listing.location?.area || 'Seller pickup point',
        drop: payload.dropOff || listing.location?.city || listing.location?.area || 'Seller pickup point',
        startDateTime: payload.from,
        returnAt: payload.to,
      },
      { name: customer?.name, phone: customer?.phone },
      tripDetails || {},
    );
    const quote: any = await this.quotes.create({
      quoteNumber,
      companyId: String(listing.ownerCompanyId),
      branchId: String(branch._id),
      customerId: String(customer._id),
      trip,
      ...(Array.isArray(trip.manifest) ? { manifest: trip.manifest } : {}),
      vehicleCategory: listing.assetClass,
      assetClass: listing.assetClass,
      withDriver: Boolean(listing.ratePlan?.withDriver),
      lineItems: payload.lineItems,
      subtotal: payload.subtotal,
      discount: 0,
      tax: payload.tax,
      total: payload.total,
      status: 'Accepted',
      validityUntil: new Date(payload.exp),
    });

    const estimatedHours = Math.max(1, Math.round((to.getTime() - from.getTime()) / 3_600_000));
    const system = this.systemUser(String(listing.ownerCompanyId), String(branch._id), 'system:marketplace:booking');
    let booking: any;
    try {
      booking = await this.bookingsService.createBooking(system, {
        quoteId: String(quote._id),
        customerId: String(customer._id),
        branchId: String(branch._id),
        scheduledAt: payload.from,
        estimatedHours,
        bookingType: listing.ratePlan?.withDriver ? 'chauffeur' : 'self-drive',
        withDriver: Boolean(listing.ratePlan?.withDriver),
        trip: quote.trip,
        notes: notes ? String(notes).slice(0, 500) : 'Marketplace booking',
        publicBooking: true,
      } as any);
    } catch (err) {
      await this.quotes.deleteOne({ _id: quote._id }).catch(() => null);
      throw err;
    }

    const requestedAt = new Date();
    const acceptBy = new Date(requestedAt.getTime() + ACCEPT_WINDOW_HOURS * 3_600_000);
    await this.bookings.updateOne(
      { _id: booking._id },
      {
        $set: {
          marketplace: true,
          marketplaceListingId: payload.listingId,
          sellerId: payload.sellerId,
          commissionSnapshot: payload.commissionSnapshot,
          oneWay: Boolean(payload.oneWay),
          instantBook: Boolean(listing.instantBook),
          marketplaceMode: listing.instantBook ? 'instant' : 'request',
          marketplaceRequestedAt: requestedAt,
          ...(listing.instantBook ? {} : { marketplaceAcceptBy: acceptBy }),
          marketplaceDeposit: Number(payload.deposit) || 0,
          ...(marketplaceCustomerUserId ? { marketplaceCustomerUserId } : {}),
          ...(payload.dropOff ? { dropOffLocation: { label: String(payload.dropOff) } } : {}),
        },
      },
    );
    let confirmedInstantly = false;
    if (listing.instantBook) {
      try {
        await this.bookingsService.transition(system, String(booking._id), 'Confirmed', 'Instant book — automatically confirmed');
        await this.bookings.updateOne(
          { _id: booking._id },
          { $set: { marketplaceConfirmedAt: new Date() } },
        );
        booking.status = 'Confirmed';
        confirmedInstantly = true;
      } catch {
        /* keep Pending if the transition is not allowed for this booking */
      }
    }
    await this.audit.write({
      companyId: String(listing.ownerCompanyId),
      branchId: String(branch._id),
      actorId,
      action: confirmedInstantly ? 'marketplace.booking.instant-confirm' : 'marketplace.booking.create',
      entity: 'booking',
      entityId: String(booking._id),
      after: { listingId: payload.listingId, sellerId: payload.sellerId, total: payload.total, instantBook: Boolean(listing.instantBook) },
    });
    // Instant bookings notify as "confirmed" (not a pending request); regular
    // bookings still notify sellers as a new request to review.
    this.publish(
      confirmedInstantly ? MARKETPLACE_EVENTS.bookingConfirmed : MARKETPLACE_EVENTS.bookingRequested,
      String(listing.ownerCompanyId),
      {
        sellerId: payload.sellerId,
        bookingId: String(booking._id),
        bookingNumber: booking.bookingNumber,
        customerId: String(customer._id),
        branchId: String(branch._id),
        instantBook: Boolean(listing.instantBook),
        status: booking.status,
        acceptBy: listing.instantBook ? undefined : acceptBy.toISOString(),
        message: confirmedInstantly ? 'Instant book confirmed' : 'New marketplace booking request',
        summary: confirmedInstantly
          ? `Booking ${booking.bookingNumber} is confirmed instantly.`
          : `Booking request ${booking.bookingNumber} awaits your confirmation.`,
        customerDeepLink: '/customer/marketplace',
      },
    );

    return {
      success: true,
      booking: {
        id: String(booking._id),
        bookingNumber: booking.bookingNumber,
        status: booking.status,
        instantBook: Boolean(listing.instantBook),
        scheduledAt: booking.scheduledAt,
        total: payload.total,
        deposit: payload.deposit,
      },
      quoteNumber,
      message:
        booking.status === 'Confirmed'
          ? 'Instant book confirmed — the seller will contact you for payment and handover.'
          : 'Booking request created. The seller will confirm it and contact you for payment and handover.',
    };
  }

  // ---- one-way ride seat booking (Phase 4) ---------------------------------

  /**
   * Books seats on a published one-way ride. Fare = (base + Σ stop costs) ×
   * seats + selected extras, plus GST; seats are reserved atomically and rolled
   * back if the booking pipeline fails. Creates a normal marketplace booking
   * (pending seller confirmation) visible in the seller inbox.
   */
  async createRideBooking(rideId: string, dto: RideBookingDto) {
    return this.createRideBookingInternal(rideId, dto, 'public');
  }

  /** Authenticated customer-portal ride booking: linked to the portal user across seller companies. */
  async createRideBookingForCustomer(payload: any, rideId: string, dto: CreateCustomerRideBookingDto) {
    const customer: any = await this.resolvePortalCustomer(payload);
    if (!customer) throw new BadRequestException('Customer profile not found for this portal account');
    const contact = dto.customer ?? {
      name: customer.name,
      phone: customer.phone,
      email: customer.email || undefined,
    };
    const fullDto: RideBookingDto = {
      seats: dto.seats,
      extras: dto.extras,
      notes: dto.notes,
      consent: dto.consent,
      customer: contact,
      tripDetails: dto.tripDetails,
    };
    return this.createRideBookingInternal(rideId, fullDto, String(payload.sub || 'customer'), String(payload.sub || ''));
  }

  private async createRideBookingInternal(
    rideId: string,
    dto: RideBookingDto,
    actorId = 'public',
    marketplaceCustomerUserId?: string,
  ) {
    if (dto?.consent !== true) throw new BadRequestException('Privacy notice consent is required to create a booking');
    if (!this.rides) throw new NotFoundException('Ride not found');
    const round2 = (n: number) => Math.round(n * 100) / 100;
    const or: any[] = [{ rideId: String(rideId) }];
    if (/^[a-f0-9]{24}$/i.test(String(rideId))) or.push({ _id: rideId });
    const ride: any = await this.rides.findOne({ $or: or, status: 'published' }).lean();
    if (!ride) throw new NotFoundException('Ride not found');
    const seller: any = await this.sellers.findOne({ sellerId: ride.sellerId }).lean();
    if (!seller || seller.status !== 'approved' || !seller.marketplaceEnabled) throw new NotFoundException('Ride not found');

    const departure = new Date(ride.departureAt);
    if (Number.isNaN(departure.getTime()) || departure.getTime() <= Date.now()) {
      throw new BadRequestException('This ride has already departed');
    }
    const seats = Math.max(1, Math.floor(Number(dto.seats) || 1));
    const seatsLeft = Math.max(0, Number(ride.seats || 0) - Number(ride.seatsBooked || 0));
    if (seats > seatsLeft) {
      throw new BadRequestException(`Only ${seatsLeft} seat${seatsLeft === 1 ? '' : 's'} left on this ride`);
    }

    const rideExtras: any[] = Array.isArray(ride.extras) ? ride.extras : [];
    const selectedNames = [...new Set((dto.extras ?? []).map((name) => String(name || '').trim()).filter(Boolean))];
    const extras = selectedNames.map((name) => {
      const match = rideExtras.find((extra) => String(extra?.name || '') === name);
      if (!match) throw new BadRequestException(`Unknown extra '${name}'`);
      return { name, price: Math.max(0, Number(match.price) || 0) };
    });

    // Atomic seat reservation with an upper-bound guard.
    const reserved: any = await this.rides
      .findOneAndUpdate(
        {
          _id: ride._id,
          status: 'published',
          $expr: { $lte: [{ $add: [{ $ifNull: ['$seatsBooked', 0] }, seats] }, '$seats'] },
        },
        { $inc: { seatsBooked: seats } },
        { new: true },
      )
      .lean();
    if (!reserved) throw new BadRequestException('Not enough seats available on this ride');

    try {
      const basePrice = Math.max(0, Number(ride.basePrice) || 0);
      const lineItems: { label: string; amount: number }[] = [
        {
          label: `One-way ride ${ride.route?.start} → ${ride.route?.end} - ₹${basePrice}/seat × ${seats} seat${seats === 1 ? '' : 's'}`,
          amount: round2(basePrice * seats),
        },
      ];
      for (const stop of ride.stops ?? []) {
        const stopCost = Math.max(0, Number(stop.cost) || 0);
        if (stopCost > 0) {
          lineItems.push({
            label: `Stop ${stop.place} fare - ₹${stopCost}/seat × ${seats} seat${seats === 1 ? '' : 's'}`,
            amount: round2(stopCost * seats),
          });
        }
      }
      for (const extra of extras) {
        if (extra.price > 0) {
          lineItems.push({
            label: `Extra: ${extra.name} - ₹${extra.price} × ${seats} seat${seats === 1 ? '' : 's'}`,
            amount: round2(extra.price * seats),
          });
        }
      }
      const subtotal = round2(lineItems.reduce((sum, item) => sum + item.amount, 0));
      const tax = round2((subtotal * MARKETPLACE_TAX_PCT) / 100);
      const total = round2(subtotal + tax);
      const commissionSnapshot = await this.catalog.commissionSnapshot(seller, String(ride.ownerCompanyId), subtotal);
      const payload = {
        companyId: String(ride.ownerCompanyId),
        listingId: ride.rideId,
        sellerId: ride.sellerId,
        from: departure.toISOString(),
        to: new Date(departure.getTime() + 4 * 3_600_000).toISOString(),
        days: 1,
        lineItems,
        subtotal,
        tax,
        total,
        deposit: 0,
        commissionSnapshot,
        oneWay: true,
        dropOff: ride.route?.end,
        exp: Date.now() + 15 * 60_000,
      };
      const branch = await this.resolveBranch(String(ride.ownerCompanyId), ride.branchId ? String(ride.branchId) : undefined);
      const customer: any = await this.findOrCreateCustomer(String(ride.ownerCompanyId), String(branch._id), dto.customer);
      const pseudoListing = {
        listingId: ride.rideId,
        ownerCompanyId: ride.ownerCompanyId,
        branchId: ride.branchId,
        assetClass: ride.assetClass,
        location: { city: ride.route?.start, area: ride.route?.start },
        ratePlan: { withDriver: true },
        instantBook: false,
      };
      const result = await this.persistBooking(
        payload,
        pseudoListing,
        branch,
        customer,
        dto.notes,
        actorId,
        marketplaceCustomerUserId,
        dto.tripDetails,
      );
      return {
        ...result,
        rideId: ride.rideId,
        seats,
        extras,
        subtotal,
        tax,
        total,
        message: 'Ride seats requested — the seller will confirm and contact you for payment and handover.',
      };
    } catch (err) {
      await this.rides.updateOne({ _id: ride._id }, { $inc: { seatsBooked: -seats } }).catch(() => null);
      throw err;
    }
  }

  // ---- customer portal (authenticated customer) ----------------------------

  private async resolvePortalCustomer(payload: any): Promise<any> {
    const companyId = String(payload?.companyId || '');
    if (!companyId) return null;
    const base: any[] = [];
    if (payload.customerId) base.push({ _id: String(payload.customerId) });
    if (payload.sub) base.push({ userId: String(payload.sub) });
    if (payload.email) base.push({ email: String(payload.email).toLowerCase() });
    const digits = String(payload.phone || '').replace(/\D/g, '').slice(-10);
    if (digits) base.push({ phone: new RegExp(digits, 'i') });
    if (!base.length) return null;
    return this.customers.findOne({ companyId, $or: base }).lean();
  }

  /**
   * Bookings owned by the authenticated portal user: the tenant CRM customer
   * link, or the explicit portal-user link captured for cross-workspace sellers.
   */
  private portalBookingScope(payload: any, customer?: any): Record<string, any> | null {
    const or: any[] = [];
    if (customer?._id) or.push({ customerId: String(customer._id) });
    if (payload?.sub) or.push({ marketplaceCustomerUserId: String(payload.sub) });
    return or.length ? { $or: or } : null;
  }

  async createForCustomer(payload: any, dto: CreateCustomerMarketplaceBookingDto) {
    if (dto.consent !== true) throw new BadRequestException('Privacy notice consent is required to create a booking');
    const quote = this.catalog.verifyQuote(dto.quoteToken);

    const listing: any = await this.listings.findOne({ listingId: quote.listingId }).lean();
    if (!listing || listing.status !== 'live') throw new NotFoundException('Listing not found');
    const seller: any = await this.sellers.findOne({ sellerId: quote.sellerId }).lean();
    if (!seller || seller.status !== 'approved' || !seller.marketplaceEnabled) throw new NotFoundException('Listing not found');

    const from = new Date(quote.from);
    const to = new Date(quote.to);
    await this.assertAvailable(listing, from, to);

    const portalCustomer: any = await this.resolvePortalCustomer(payload);
    if (!portalCustomer) throw new BadRequestException('Customer profile not found for this portal account');

    const branch = await this.resolveBranch(String(listing.ownerCompanyId), listing.branchId ? String(listing.branchId) : undefined);
    const contact = dto.customer ?? {
      name: portalCustomer.name,
      phone: portalCustomer.phone,
      email: portalCustomer.email || undefined,
    };
    const bookingCustomer: any = await this.findOrCreateCustomer(
      String(listing.ownerCompanyId),
      String(branch._id),
      contact,
    );
    return this.persistBooking(
      quote,
      listing,
      branch,
      bookingCustomer,
      dto.notes,
      String(payload.sub || 'customer'),
      String(payload.sub || ''),
      dto.tripDetails,
    );
  }

  async myCustomerBookings(payload: any) {
    const customer: any = await this.resolvePortalCustomer(payload);
    const scope = this.portalBookingScope(payload, customer);
    if (!scope) return [];
    const rows: any[] = await this.bookings
      .find({ ...scope, marketplace: true })
      .sort({ createdAt: -1 })
      .limit(100)
      .select('bookingNumber status scheduledAt estimatedHours assetClass marketplaceListingId sellerId pricingSnapshot paymentSummary driverId withDriver oneWay dropOffLocation instantBook createdAt marketplaceMode marketplaceAcceptBy marketplaceRequestedAt marketplaceConfirmedAt marketplaceCompletedAt marketplaceRejectedAt marketplaceCancelledAt marketplaceRejectionReason marketplaceCancelReason marketplaceDeposit')
      .lean();
    const unread = this.messaging
      ? await this.messaging.unreadCounts(rows.map((row) => String(row._id)), 'customer')
      : {};
    return rows.map((row) => ({ ...row, unreadMessages: unread[String(row._id)] || 0 }));
  }

  async cancelForCustomer(payload: any, bookingId: string, reason?: string) {
    const customer: any = await this.resolvePortalCustomer(payload);
    const scope = this.portalBookingScope(payload, customer);
    if (!scope) throw new NotFoundException('Booking not found');
    const booking: any = await this.bookings
      .findOne({ _id: bookingId, marketplace: true, ...scope })
      .lean();
    if (!booking) throw new NotFoundException('Booking not found');
    return this.cancelBooking(booking, reason, String(payload.sub || customer?._id || 'customer'));
  }

  async cancelPublic(dto: PublicCancelMarketplaceBookingDto) {
    const booking: any = await this.bookings.findOne({ bookingNumber: String(dto.bookingNumber).trim(), marketplace: true }).lean();
    if (!booking) throw new NotFoundException('Booking not found for those details');
    const customer: any = booking.customerId
      ? await this.customers.findOne({ _id: booking.customerId, companyId: booking.companyId }).lean()
      : null;
    const digits = String(dto.phone || '').replace(/\D/g, '');
    const matches = customer?.phone && digits && String(customer.phone).replace(/\D/g, '').slice(-10) === digits.slice(-10);
    if (!matches) throw new NotFoundException('Booking not found for those details');
    return this.cancelBooking(booking, dto.reason, String(customer._id));
  }

  /** Shared cancellation: seller policy decides the refund tier. */
  private async cancelBooking(booking: any, reason: string | undefined, actorId: string) {
    if (!['Pending', 'Confirmed'].includes(String(booking.status))) {
      throw new BadRequestException(`A ${booking.status} booking cannot be cancelled by the customer`);
    }
    const seller: any = await this.sellers.findOne({ sellerId: booking.sellerId }).lean();
    const pickupAt = booking.scheduledAt || booking.trip?.startDateTime || booking.trip?.pickupAt;
    const total = Number(booking.pricingSnapshot?.total ?? booking.commissionSnapshot?.baseAmount ?? 0);
    const evaluation = evaluateCancellation(seller?.cancellationPolicy, pickupAt, new Date(), total);

    const system = this.systemUser(booking.companyId, String(booking.branchId), `system:marketplace:cancel:${actorId}`);
    await this.bookingsService.transition(
      system,
      String(booking._id),
      'Cancelled',
      reason ? String(reason).slice(0, 300) : 'Cancelled by customer',
    );
    // Reverse any posted ledger entries (no-op when nothing was posted yet).
    await this.ledger.postBookingEntries(String(booking._id), 'cancel', actorId).catch(() => null);
    await this.audit.write({
      companyId: booking.companyId,
      branchId: booking.branchId ? String(booking.branchId) : undefined,
      actorId,
      action: 'marketplace.booking.customer-cancel',
      entity: 'booking',
      entityId: String(booking._id),
      after: { tier: evaluation.tier, refundPct: evaluation.refundPct, refundAmount: evaluation.refundAmount },
    });
    await this.bookings
      .updateOne(
        { _id: booking._id },
        {
          $set: {
            marketplaceCancelledAt: new Date(),
            marketplaceCancelReason: reason ? String(reason).slice(0, 300) : 'Cancelled by customer',
          },
        },
      )
      .catch(() => null);
    this.publish(MARKETPLACE_EVENTS.bookingCancelled, String(booking.companyId), {
      sellerId: booking.sellerId,
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      customerId: booking.customerId,
      branchId: booking.branchId,
      refundPct: evaluation.refundPct,
      refundAmount: evaluation.refundAmount,
      reason: reason ? String(reason).slice(0, 300) : undefined,
      summary: `Booking ${booking.bookingNumber} was cancelled. Refund tier: ${evaluation.tier} (${evaluation.refundPct}%).`,
      customerDeepLink: '/customer/marketplace',
    });
    return {
      success: true,
      status: 'Cancelled',
      tier: evaluation.tier,
      refundPct: evaluation.refundPct,
      refundAmount: evaluation.refundAmount,
      retainedAmount: evaluation.retainedAmount,
      policy: evaluation.policy,
      message: 'Booking cancelled. Any refund due is processed by the seller/payment provider per the cancellation policy.',
    };
  }

  /** Assign a chauffeur driver through the standard booking assignment rules. */
  async assignDriver(user: AuthUser, bookingId: string, driverId: string) {
    const seller: any = await this.mySeller(user);
    if (!seller) throw new NotFoundException('Seller profile not found');
    const booking: any = await this.bookings.findOne({ _id: bookingId, sellerId: seller.sellerId }).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    if (!driverId) throw new BadRequestException('driverId is required');
    const system = this.systemUser(booking.companyId, String(booking.branchId), `system:marketplace:assign:${user.sub}`);
    await this.bookingsService.assignVehicleDriver(system, bookingId, undefined, driverId);
    await this.audit.write({
      companyId: booking.companyId,
      actorId: user.sub,
      action: 'marketplace.booking.assign-driver',
      entity: 'booking',
      entityId: String(booking._id),
      after: { driverId },
    });
    this.publish('marketplace.driver_assigned', String(booking.companyId), {
      sellerId: booking.sellerId,
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      driverId,
      customerId: booking.customerId,
      branchId: booking.branchId,
    });
    const updated: any = await this.bookings.findById(bookingId).lean().catch(() => null);
    return { success: true, driverId, status: updated?.status };
  }

  // ---- seller inbox (D6) ---------------------------------------------------

  private async mySeller(user: AuthUser): Promise<any> {
    const rows: any[] = await this.sellers.find({ vendorUserIds: user.sub }).lean();
    if (rows.length) return rows[0];
    return this.sellers.findOne({ $or: [{ ownerCompanyId: user.companyId }, { tenantId: user.companyId }] }).lean();
  }

  async sellerBookings(user: AuthUser, status?: string) {
    const seller: any = await this.mySeller(user);
    if (!seller) return [];
    const filter: Record<string, any> = { sellerId: seller.sellerId };
    if (status) filter.status = status;
    const rows: any[] = await this.bookings
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(200)
      .select('bookingNumber status scheduledAt estimatedHours assetClass marketplaceListingId sellerId pricingSnapshot paymentSummary driverId withDriver oneWay dropOffLocation instantBook createdAt marketplaceMode marketplaceAcceptBy marketplaceRequestedAt marketplaceConfirmedAt marketplaceCompletedAt marketplaceRejectedAt marketplaceCancelledAt marketplaceRejectionReason marketplaceCancelReason marketplaceDeposit')
      .lean();
    const unread = this.messaging
      ? await this.messaging.unreadCounts(rows.map((row) => String(row._id)), 'seller')
      : {};
    return rows.map((row) => ({ ...row, unreadMessages: unread[String(row._id)] || 0 }));
  }

  async sellerAction(user: AuthUser, bookingId: string, action: 'confirm' | 'decline' | 'start' | 'complete', reason?: string) {
    const seller: any = await this.mySeller(user);
    if (!seller) throw new NotFoundException('Seller profile not found');
    const booking: any = await this.bookings.findOne({ _id: bookingId, sellerId: seller.sellerId }).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    const system = this.systemUser(booking.companyId, String(booking.branchId), `system:marketplace:seller:${user.sub}`);
    const transition = async (to: string, why?: string) => this.bookingsService.transition(system, bookingId, to, why);

    const now = new Date();
    const stamp: Record<string, any> = {};
    if (action === 'confirm') {
      if (booking.status !== 'Pending') throw new BadRequestException(`Cannot confirm a ${booking.status} booking`);
      if (booking.marketplaceAcceptBy && new Date(booking.marketplaceAcceptBy).getTime() < now.getTime()) {
        throw new BadRequestException('This booking request has expired - ask the customer to book again');
      }
      await transition('Confirmed', 'Confirmed by marketplace seller');
      stamp.marketplaceConfirmedAt = now;
    } else if (action === 'decline') {
      if (!['Pending', 'Confirmed'].includes(booking.status)) throw new BadRequestException(`Cannot decline a ${booking.status} booking`);
      if (
        booking.status === 'Confirmed' &&
        !roleHasMarketplaceCapability(user.role, 'marketplace.bookings.cancel')
      ) {
        throw new ForbiddenException('Missing marketplace capability: marketplace.bookings.cancel');
      }
      await transition('Cancelled', reason ? String(reason).slice(0, 300) : 'Declined by marketplace seller');
      // Reverse any money already posted for this booking (no-op when none).
      await this.ledger.postBookingEntries(bookingId, 'cancel', user.sub).catch(() => null);
      stamp.marketplaceCancelledAt = now;
      stamp.marketplaceCancelReason = reason ? String(reason).slice(0, 300) : 'Declined by marketplace seller';
      if (booking.status === 'Pending') {
        stamp.marketplaceRejectedAt = now;
        stamp.marketplaceRejectionReason = reason ? String(reason).slice(0, 300) : 'Declined by marketplace seller';
      }
    } else if (action === 'start') {
      if (booking.status !== 'Confirmed') throw new BadRequestException(`Cannot start a ${booking.status} booking`);
      await transition('Ride Started', 'Handover completed by marketplace seller');
      stamp.marketplaceStartedAt = now;
    } else if (action === 'complete') {
      if (booking.status === 'Ride Started') await transition('Ride In Progress', 'Trip in progress');
      // Marketplace fulfilment has no separate inspection desk: the seller's
      // completion action is the approved return confirmation. Keep the gate
      // enforced for every other completion path while unblocking sellers.
      if (booking.returnHandover?.status !== 'approved') {
        await this.bookings
          .updateOne(
            { _id: booking._id },
            {
              $set: {
                returnHandover: {
                  status: 'approved',
                  approvedAt: now,
                  approvedBy: user.sub,
                  source: 'marketplace-seller',
                },
              },
            },
          )
          .catch(() => null);
      }
      await transition('Completed', 'Completed by marketplace seller');
      stamp.marketplaceCompletedAt = now;
      // Post the seller payable exactly once (idempotent by booking + type).
      await this.ledger.postBookingEntries(bookingId, 'complete', user.sub);
    }
    if (Object.keys(stamp).length > 0) {
      await this.bookings.updateOne({ _id: booking._id }, { $set: stamp }).catch(() => null);
    }
    await this.audit.write({
      companyId: booking.companyId,
      actorId: user.sub,
      action: `marketplace.booking.seller-${action}`,
      entity: 'booking',
      entityId: String(booking._id),
      after: { reason: reason || undefined },
    });
    const declinedRequest = action === 'decline' && booking.status === 'Pending';
    const eventType = declinedRequest
      ? MARKETPLACE_EVENTS.bookingRejected
      : action === 'confirm'
        ? MARKETPLACE_EVENTS.bookingConfirmed
        : action === 'decline'
          ? MARKETPLACE_EVENTS.bookingCancelled
          : action === 'complete'
            ? 'marketplace.booking.completed'
            : 'booking.status_changed';
    const summary =
      action === 'confirm'
        ? `Booking ${booking.bookingNumber} was confirmed by the owner. Driver and contact details are now available.`
        : declinedRequest
          ? `Booking ${booking.bookingNumber} was declined by the owner${reason ? `: ${String(reason).slice(0, 200)}` : '.'}`
          : action === 'decline'
            ? `Booking ${booking.bookingNumber} was cancelled by the owner${reason ? `: ${String(reason).slice(0, 200)}` : '.'}`
            : action === 'complete'
              ? `Booking ${booking.bookingNumber} is completed.`
              : `Booking ${booking.bookingNumber} status updated.`;
    this.publish(eventType, String(booking.companyId), {
      sellerId: booking.sellerId,
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      customerId: booking.customerId,
      driverId: booking.driverId,
      branchId: booking.branchId,
      reason: reason ? String(reason).slice(0, 300) : undefined,
      summary,
      customerDeepLink: '/customer/marketplace',
    });
    const updated = await this.bookings.findById(bookingId).lean();
    return { success: true, status: (updated as any)?.status };
  }

  // ---- shared booking detail (Phase 5) ------------------------------------

  private async bookingDetailFor(booking: any, viewer: 'customer' | 'owner' | 'admin') {
    const now = new Date();
    const safeLean = async (promise: Promise<any>) => promise.catch(() => null);
    const [seller, customer, quote, listing, ride, driver] = await Promise.all([
      booking.sellerId ? safeLean(this.sellers.findOne({ sellerId: booking.sellerId }).lean()) : Promise.resolve(null),
      booking.customerId
        ? safeLean(this.customers.findOne({ _id: booking.customerId, companyId: booking.companyId }).lean())
        : Promise.resolve(null),
      booking.quoteId ? safeLean(this.quotes.findById(booking.quoteId).lean()) : Promise.resolve(null),
      booking.marketplaceListingId
        ? safeLean(
            this.listings
              .findOne({ listingId: booking.marketplaceListingId })
              .select('listingId title assetClass location')
              .lean(),
          )
        : Promise.resolve(null),
      booking.marketplaceListingId && this.rides
        ? safeLean(
            this.rides
              .findOne({ rideId: booking.marketplaceListingId })
              .select('rideId title assetClass route departureAt')
              .lean(),
          )
        : Promise.resolve(null),
      booking.driverId && this.drivers
        ? safeLean(this.drivers.findById(booking.driverId).select('name phone email').lean())
        : Promise.resolve(null),
    ]);

    const status = String(booking.status || 'Pending');
    const total = roundMoney(quote?.total ?? booking.pricingSnapshot?.total ?? booking.paymentSummary?.grandTotal ?? 0);
    const subtotal = roundMoney(quote?.subtotal ?? booking.pricingSnapshot?.subtotal ?? total);
    const tax = roundMoney(quote?.tax ?? booking.pricingSnapshot?.tax ?? 0);
    const policy = normalizeCancellationPolicy(seller?.cancellationPolicy);
    const pickupAt = booking.scheduledAt || quote?.trip?.startDateTime || booking.trip?.startDateTime;
    let evaluation: any = null;
    try {
      evaluation = evaluateCancellation(policy, pickupAt, now, total);
    } catch {
      evaluation = null;
    }

    const contactVisible = CONFIRMED_VISIBLE_STATUSES.includes(status);
    // Contact details are NEVER included in the payload before confirmation.
    const contact = contactVisible
      ? {
          seller: {
            displayName: seller?.displayName ?? null,
            contactName: seller?.contactName ?? null,
            phone: seller?.phone ?? null,
            email: seller?.email ?? null,
          },
          driver: driver
            ? { name: driver.name ?? null, phone: driver.phone ?? null, email: driver.email ?? null }
            : null,
        }
      : null;

    const item = ride
      ? {
          kind: 'ride',
          id: String(ride._id ?? ''),
          rideId: ride.rideId,
          title: ride.title,
          assetClass: ride.assetClass,
          route: ride.route ?? {},
          departureAt: ride.departureAt ? new Date(ride.departureAt).toISOString() : null,
        }
      : listing
        ? {
            kind: 'listing',
            id: String(listing._id ?? ''),
            listingId: listing.listingId,
            title: listing.title,
            assetClass: listing.assetClass,
            city: listing.location?.city ?? null,
            area: listing.location?.area ?? null,
          }
        : null;

    const isCancelled = TERMINAL_BOOKING_STATUS.includes(status);
    const instant = Boolean(booking.instantBook);
    const confirmedDone = Boolean(booking.marketplaceConfirmedAt) || CONFIRMED_VISIBLE_STATUSES.includes(status);
    const startedDone = Boolean(booking.marketplaceStartedAt) || ['Ride Started', 'Ride In Progress', 'Completed'].includes(status);
    const completedDone = Boolean(booking.marketplaceCompletedAt || booking.completedAt) || status === 'Completed';
    const timeline: Array<{ key: string; label: string; at: string | null; state: string; note?: string }> = [
      {
        key: 'requested',
        label: instant ? 'Instant book requested' : 'Request sent',
        at: booking.marketplaceRequestedAt ?? booking.createdAt ?? null,
        state: 'done',
      },
      {
        key: 'confirmed',
        label: instant ? 'Confirmed instantly' : 'Confirmed by owner',
        at: booking.marketplaceConfirmedAt ?? (instant && confirmedDone ? booking.createdAt ?? null : null),
        state: confirmedDone ? 'done' : isCancelled ? 'skipped' : 'current',
      },
      {
        key: 'trip',
        label: 'Handover / trip started',
        at: booking.marketplaceStartedAt ?? null,
        state: startedDone ? 'done' : isCancelled ? 'skipped' : confirmedDone ? 'current' : 'upcoming',
      },
      {
        key: 'completed',
        label: 'Completed',
        at: booking.marketplaceCompletedAt ?? booking.completedAt ?? null,
        state: completedDone ? 'done' : isCancelled ? 'skipped' : startedDone ? 'current' : 'upcoming',
      },
    ];
    if (isCancelled) {
      const rejected = Boolean(booking.marketplaceRejectedAt);
      timeline.push({
        key: rejected ? 'rejected' : 'cancelled',
        label: rejected ? 'Declined by owner' : 'Cancelled',
        at: booking.marketplaceCancelledAt ?? booking.marketplaceRejectedAt ?? null,
        state: 'cancelled',
        note: booking.marketplaceRejectionReason || booking.marketplaceCancelReason || undefined,
      });
    }

    return {
      _id: String(booking._id),
      bookingNumber: booking.bookingNumber,
      status,
      createdAt: booking.createdAt ?? null,
      scheduledAt: booking.scheduledAt ?? null,
      estimatedHours: booking.estimatedHours ?? null,
      withDriver: booking.withDriver !== false,
      oneWay: Boolean(booking.oneWay),
      instantBook: instant,
      mode: booking.marketplaceMode ?? (instant ? 'instant' : 'request'),
      acceptBy: booking.marketplaceAcceptBy ?? null,
      requestExpired:
        status === 'Pending' && booking.marketplaceAcceptBy
          ? new Date(booking.marketplaceAcceptBy).getTime() < now.getTime()
          : false,
      contactVisible,
      contact,
      ...(contactVisible
        ? {}
        : { contactNote: 'Driver and seller contact details are revealed once the booking is confirmed.' }),
      item,
      seller: {
        sellerId: booking.sellerId,
        displayName: seller?.displayName ?? null,
        type: seller?.type ?? null,
        rating: seller?.rating ?? 0,
      },
      customer: customer
        ? {
            name: customer.name ?? null,
            phone: customer.phone ?? null,
            ...(viewer !== 'customer' ? { email: customer.email ?? null } : {}),
          }
        : null,
      trip: quote?.trip ?? booking.trip ?? null,
      dropOff: booking.dropOffLocation?.label ?? booking.dropOffLocation ?? null,
      pricing: {
        lineItems: Array.isArray(quote?.lineItems) ? quote.lineItems : [],
        subtotal,
        tax,
        total,
        deposit: Number(booking.marketplaceDeposit) || 0,
      },
      cancellation: {
        policy,
        preview: evaluation
          ? {
              tier: evaluation.tier,
              refundPct: evaluation.refundPct,
              refundAmount: evaluation.refundAmount,
              retainedAmount: evaluation.retainedAmount,
              hoursBefore: evaluation.hoursBefore,
            }
          : null,
        canCancel: ['Pending', 'Confirmed'].includes(status),
        reason: booking.marketplaceRejectionReason || booking.marketplaceCancelReason || null,
      },
      timeline,
      viewer,
    };
  }

  /** Guest/customer booking lookup by booking number + phone (public tracking). */
  async publicLookup(dto: { bookingNumber: string; phone: string }) {
    const booking: any = await this.bookings
      .findOne({ bookingNumber: String(dto.bookingNumber || '').trim(), marketplace: true })
      .lean();
    if (!booking) throw new NotFoundException('Booking not found for those details');
    const customer: any = booking.customerId
      ? await this.customers.findOne({ _id: booking.customerId, companyId: booking.companyId }).lean()
      : null;
    const digits = String(dto.phone || '').replace(/\D/g, '');
    const matches = customer?.phone && digits && String(customer.phone).replace(/\D/g, '').slice(-10) === digits.slice(-10);
    if (!matches) throw new NotFoundException('Booking not found for those details');
    return this.bookingDetailFor(booking, 'customer');
  }

  /** Portal customer booking detail (ownership enforced). */
  async myCustomerBookingDetail(payload: any, id: string) {
    const customer: any = await this.resolvePortalCustomer(payload);
    if (!customer) throw new NotFoundException('Booking not found');
    const scope = this.portalBookingScope(payload, customer);
    if (!scope) throw new NotFoundException('Booking not found');
    const or: any[] = [{ bookingNumber: String(id) }];
    if (/^[a-f0-9]{24}$/i.test(String(id))) or.push({ _id: id });
    const booking: any = await this.bookings
      .findOne({ $and: [{ $or: or }, scope, { marketplace: true }] })
      .lean();
    if (!booking) throw new NotFoundException('Booking not found');
    return this.bookingDetailFor(booking, 'customer');
  }

  /** Seller/admin booking detail. Platform admins can read any marketplace booking; tenant admins are company-scoped. */
  async sellerBookingDetail(user: AuthUser, id: string) {
    const or: any[] = [{ bookingNumber: String(id) }];
    if (/^[a-f0-9]{24}$/i.test(String(id))) or.push({ _id: id });
    const isPlatform = Boolean(user.isPlatformSuperAdmin) || String(user.companyId) === 'platform_global';
    if (isPlatform) {
      const booking: any = await this.bookings.findOne({ $or: or, marketplace: true }).lean();
      if (!booking) throw new NotFoundException('Booking not found');
      return this.bookingDetailFor(booking, 'admin');
    }
    const role = normalizeRole(user.role, user.isPlatformSuperAdmin);
    if (role === 'VENDOR_ADMIN' || role === 'VENDOR_STAFF') {
      const seller: any = await this.mySeller(user);
      if (!seller) throw new NotFoundException('Seller profile not found');
      const booking: any = await this.bookings.findOne({ $or: or, sellerId: seller.sellerId, marketplace: true }).lean();
      if (!booking) throw new NotFoundException('Booking not found');
      return this.bookingDetailFor(booking, 'owner');
    }
    const booking: any = await this.bookings
      .findOne({ $or: or, marketplace: true, companyId: String(user.companyId) })
      .lean();
    if (!booking) throw new NotFoundException('Booking not found');
    return this.bookingDetailFor(booking, 'admin');
  }

  /** Customer booking analytics (Phase 5): totals, monthly spend, status mix, top vehicle types. */
  async myCustomerAnalytics(payload: any) {
    const customer: any = await this.resolvePortalCustomer(payload);
    const empty = {
      totals: { bookings: 0, upcoming: 0, completed: 0, cancelled: 0, totalSpend: 0, completedSpend: 0 },
      statusBreakdown: {},
      monthly: [],
      topVehicleTypes: [],
      oneWayShare: { count: 0, total: 0, pct: 0 },
      upcoming: [],
      items: [],
    };
    if (!customer) return empty;
    const scope = this.portalBookingScope(payload, customer);
    if (!scope) return empty;
    const rows: any[] = await this.bookings
      .find({ ...scope, marketplace: true })
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    const quoteIds = rows.map((r) => r.quoteId).filter(Boolean);
    const quotes: any[] = quoteIds.length
      ? await this.quotes.find({ _id: { $in: quoteIds } }).select('total trip lineItems').lean()
      : [];
    const quoteById = new Map(quotes.map((q: any) => [String(q._id), q]));
    const itemIds = [...new Set(rows.map((r) => r.marketplaceListingId).filter(Boolean))];
    const [listings, rides] = await Promise.all([
      itemIds.length
        ? this.listings.find({ listingId: { $in: itemIds } }).select('listingId title assetClass').lean()
        : Promise.resolve([]),
      itemIds.length && this.rides
        ? this.rides.find({ rideId: { $in: itemIds } }).select('rideId title assetClass').lean()
        : Promise.resolve([]),
    ]);
    const titleById = new Map<string, string>();
    for (const l of listings as any[]) titleById.set(String(l.listingId), l.title);
    for (const r of rides as any[]) titleById.set(String(r.rideId), r.title);

    const now = new Date();
    const monthMap = new Map<string, { month: string; label: string; total: number; count: number }>();
    const statusBreakdown: Record<string, number> = {};
    const typeCounts = new Map<string, number>();
    const items = rows.map((row) => {
      const quote: any = row.quoteId ? quoteById.get(String(row.quoteId)) : null;
      const total = roundMoney(quote?.total ?? row.pricingSnapshot?.total ?? row.paymentSummary?.grandTotal ?? 0);
      const assetClass = row.assetClass || 'car';
      const cancelled = TERMINAL_BOOKING_STATUS.includes(String(row.status));
      statusBreakdown[String(row.status || 'Pending')] = (statusBreakdown[String(row.status || 'Pending')] || 0) + 1;
      typeCounts.set(assetClass, (typeCounts.get(assetClass) || 0) + 1);
      const created = row.createdAt ? new Date(row.createdAt) : now;
      const monthKey = `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, '0')}`;
      const bucket = monthMap.get(monthKey) ?? {
        month: monthKey,
        label: created.toLocaleString('en-IN', { month: 'short', year: 'numeric' }),
        total: 0,
        count: 0,
      };
      bucket.count += 1;
      if (!cancelled) bucket.total = roundMoney(bucket.total + total);
      monthMap.set(monthKey, bucket);
      return {
        _id: String(row._id),
        bookingNumber: row.bookingNumber,
        status: row.status,
        assetClass,
        title: titleById.get(String(row.marketplaceListingId)) || assetClassLabel(assetClass),
        scheduledAt: row.scheduledAt ?? null,
        createdAt: row.createdAt ?? null,
        total,
        oneWay: Boolean(row.oneWay),
        instantBook: Boolean(row.instantBook),
        mode: row.marketplaceMode ?? (row.instantBook ? 'instant' : 'request'),
        dropOff: row.dropOffLocation?.label ?? row.dropOffLocation ?? null,
      };
    });

    const upcomingStatuses = CONFIRMED_VISIBLE_STATUSES.filter((s) => s !== 'Completed');
    const upcoming = items
      .filter(
        (item) =>
          upcomingStatuses.includes(String(item.status)) &&
          item.scheduledAt &&
          new Date(item.scheduledAt).getTime() >= now.getTime(),
      )
      .sort((a, b) => new Date(a.scheduledAt as any).getTime() - new Date(b.scheduledAt as any).getTime());
    const nonCancelled = items.filter((item) => !TERMINAL_BOOKING_STATUS.includes(String(item.status)));
    const completedItems = items.filter((item) => item.status === 'Completed');
    const oneWayCount = items.filter((item) => item.oneWay).length;
    const monthly = [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month));
    const topVehicleTypes = [...typeCounts.entries()]
      .map(([assetClass, count]) => ({ assetClass, label: assetClassLabel(assetClass), count }))
      .sort((a, b) => b.count - a.count || a.assetClass.localeCompare(b.assetClass))
      .slice(0, 5);
    return {
      totals: {
        bookings: items.length,
        upcoming: upcoming.length,
        completed: completedItems.length,
        cancelled: items.filter((item) => TERMINAL_BOOKING_STATUS.includes(String(item.status))).length,
        totalSpend: roundMoney(nonCancelled.reduce((sum, item) => sum + item.total, 0)),
        completedSpend: roundMoney(completedItems.reduce((sum, item) => sum + item.total, 0)),
      },
      statusBreakdown,
      monthly,
      topVehicleTypes,
      oneWayShare: {
        count: oneWayCount,
        total: items.length,
        pct: items.length ? Math.round((oneWayCount / items.length) * 100) : 0,
      },
      upcoming,
      items,
    };
  }
}

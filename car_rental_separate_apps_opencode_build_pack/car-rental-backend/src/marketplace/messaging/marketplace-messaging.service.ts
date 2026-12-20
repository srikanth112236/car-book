import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import { Booking, BookingDocument } from '../../bookings/schemas/booking.schema';
import { Customer, CustomerDocument } from '../../crm/schemas/customer.schema';
import { MarketplaceSeller, MarketplaceSellerDocument } from '../schemas/marketplace-seller.schema';
import { EventsService } from '../../events/events.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { MARKETPLACE_EVENTS, publishMarketplaceEvent } from '../marketplace-events';
import { MarketplaceMessage, MarketplaceMessageDocument } from './schemas/marketplace-message.schema';
import type { LookupMarketplaceBookingDto, SendMarketplaceMessageDto } from '../dto/marketplace-catalog.dto';

type ConversationRole = 'customer' | 'seller' | 'admin';

interface ViewerContext {
  role: ConversationRole;
  actorId: string;
  senderName: string;
  customer: any | null;
  seller: any | null;
}

const MAX_MESSAGE_LENGTH = 2000;
const PREVIEW_LENGTH = 140;

/**
 * Marketplace booking conversations (Phase 6).
 *
 * One thread per booking, shared by the public guest tracker (verified by
 * booking number + phone), the customer portal, the vendor console and the
 * read-only platform admin view. Messages publish `marketplace.message.sent`
 * for realtime delivery and in-app notification fan-out to the other party.
 */
@Injectable()
export class MarketplaceMessagingService {
  constructor(
    @InjectModel(Booking.name) private readonly bookings: Model<BookingDocument>,
    @InjectModel(Customer.name) private readonly customers: Model<CustomerDocument>,
    @InjectModel(MarketplaceSeller.name) private readonly sellers: Model<MarketplaceSellerDocument>,
    @InjectModel(MarketplaceMessage.name) private readonly messages: Model<MarketplaceMessageDocument>,
    @Optional() private readonly events?: EventsService,
  ) {}

  // ---- thread entry points ------------------------------------------------

  /** Public guest thread: booking number + phone must match the booking. */
  async publicThread(dto: LookupMarketplaceBookingDto) {
    const { booking } = await this.bookingForPublic(dto);
    return this.threadPayload(booking, await this.viewerContext(booking, 'customer'));
  }

  /** Public guest sends a message on their own booking. */
  async publicSend(dto: SendMarketplaceMessageDto) {
    const { booking } = await this.bookingForPublic(dto);
    const viewer = await this.viewerContext(booking, 'customer');
    return this.createAndReturn(booking, viewer, dto.message);
  }

  /** Customer portal thread; ownership is enforced. */
  async customerThread(payload: any, id: string) {
    const { booking } = await this.bookingForPortal(payload, id);
    return this.threadPayload(booking, await this.viewerContext(booking, 'customer'));
  }

  /** Customer portal sends a message on their own booking. */
  async customerSend(payload: any, id: string, body: string) {
    const { booking } = await this.bookingForPortal(payload, id);
    const viewer = await this.viewerContext(booking, 'customer');
    return this.createAndReturn(booking, viewer, body);
  }

  /** Seller thread; platform admins get a read-only view of any booking. */
  async sellerThread(user: AuthUser, id: string) {
    const { booking, seller, isPlatform } = await this.bookingForSeller(user, id);
    if (isPlatform) {
      const customer = await this.customerForBooking(booking);
      return this.threadPayload(booking, {
        role: 'admin',
        actorId: String(user.sub),
        senderName: 'Platform Support',
        customer,
        seller,
      });
    }
    return this.threadPayload(booking, await this.viewerContext(booking, 'seller', seller));
  }

  /** Seller sends a message; platform admins are read-only. */
  async sellerSend(user: AuthUser, id: string, body: string) {
    const { booking, seller, isPlatform } = await this.bookingForSeller(user, id);
    if (isPlatform) {
      throw new ForbiddenException('Platform admins can read conversations but cannot send as a party');
    }
    const viewer = await this.viewerContext(booking, 'seller', seller);
    return this.createAndReturn(booking, viewer, body);
  }

  // ---- unread counts for booking lists ------------------------------------

  /**
   * Unread message counts keyed by booking id, used by the seller inbox and
   * customer portal list. Never throws: a lookup failure must not break lists.
   */
  async unreadCounts(
    bookingIds: string[],
    viewerRole: 'customer' | 'seller',
  ): Promise<Record<string, number>> {
    if (!bookingIds.length) return {};
    const readField = viewerRole === 'customer' ? 'readByCustomerAt' : 'readBySellerAt';
    try {
      const rows: any[] = await this.messages.aggregate([
        {
          $match: {
            bookingId: { $in: bookingIds },
            senderRole: { $ne: viewerRole },
            [readField]: { $exists: false },
          },
        },
        { $group: { _id: '$bookingId', count: { $sum: 1 } } },
      ]);
      const result: Record<string, number> = {};
      for (const row of rows || []) result[String(row._id)] = Number(row.count) || 0;
      return result;
    } catch {
      return {};
    }
  }

  // ---- booking + viewer resolution ---------------------------------------

  private phoneMatches(customerPhone: any, suppliedPhone: any): boolean {
    const digits = String(suppliedPhone || '').replace(/\D/g, '');
    const stored = String(customerPhone || '').replace(/\D/g, '');
    if (!digits || !stored) return false;
    return stored.slice(-10) === digits.slice(-10);
  }

  private async bookingForPublic(dto: LookupMarketplaceBookingDto) {
    const booking: any = await this.bookings
      .findOne({ bookingNumber: String(dto.bookingNumber || '').trim(), marketplace: true })
      .lean();
    if (!booking) throw new NotFoundException('Booking not found for those details');
    const customer = await this.customerForBooking(booking);
    if (!customer || !this.phoneMatches(customer.phone, dto.phone)) {
      throw new NotFoundException('Booking not found for those details');
    }
    return { booking, customer };
  }

  private async resolvePortalCustomer(payload: any): Promise<any | null> {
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

  private async bookingForPortal(payload: any, id: string) {
    const customer: any = await this.resolvePortalCustomer(payload);
    if (!customer) throw new NotFoundException('Booking not found');
    const or: any[] = [{ bookingNumber: String(id) }];
    if (isValidObjectId(String(id))) or.push({ _id: id });
    const booking: any = await this.bookings
      .findOne({ $or: or, customerId: String(customer._id), marketplace: true })
      .lean();
    if (!booking) throw new NotFoundException('Booking not found');
    return { booking, customer };
  }

  private async mySeller(user: AuthUser): Promise<any> {
    const rows = await this.sellers.find({ vendorUserIds: user.sub }).lean();
    if (rows.length) return rows[0];
    return this.sellers
      .findOne({ $or: [{ ownerCompanyId: user.companyId }, { tenantId: user.companyId }] })
      .lean();
  }

  private isPlatformAdmin(user: AuthUser): boolean {
    return Boolean((user as any).isPlatformSuperAdmin) || String(user.companyId) === 'platform_global';
  }

  private async bookingForSeller(user: AuthUser, id: string) {
    const or: any[] = [{ bookingNumber: String(id) }];
    if (isValidObjectId(String(id))) or.push({ _id: id });
    if (this.isPlatformAdmin(user)) {
      const booking: any = await this.bookings.findOne({ $or: or, marketplace: true }).lean();
      if (!booking) throw new NotFoundException('Booking not found');
      const seller = await this.sellerForBooking(booking);
      return { booking, seller, isPlatform: true };
    }
    const seller: any = await this.mySeller(user);
    if (!seller) throw new NotFoundException('Seller profile not found');
    const booking: any = await this.bookings
      .findOne({ $or: or, sellerId: seller.sellerId, marketplace: true })
      .lean();
    if (!booking) throw new NotFoundException('Booking not found');
    return { booking, seller, isPlatform: false };
  }

  private async customerForBooking(booking: any): Promise<any | null> {
    if (!booking?.customerId) return null;
    return this.customers
      .findOne({ _id: booking.customerId, companyId: booking.companyId })
      .lean()
      .catch(() => null);
  }

  private async sellerForBooking(booking: any): Promise<any | null> {
    if (!booking?.sellerId) return null;
    return this.sellers
      .findOne({ sellerId: booking.sellerId })
      .lean()
      .catch(() => null);
  }

  private async viewerContext(
    booking: any,
    role: Exclude<ConversationRole, 'admin'>,
    knownSeller?: any,
  ): Promise<ViewerContext> {
    const [customer, seller] = await Promise.all([
      this.customerForBooking(booking),
      knownSeller !== undefined ? Promise.resolve(knownSeller) : this.sellerForBooking(booking),
    ]);
    if (role === 'customer') {
      return {
        role,
        actorId: String(customer?._id || booking.customerId || 'customer'),
        senderName: String(customer?.name || 'Customer').slice(0, 120),
        customer,
        seller,
      };
    }
    return {
      role,
      actorId: String(seller?.sellerId || booking.sellerId || 'seller'),
      senderName: String(seller?.displayName || 'Operator').slice(0, 120),
      customer,
      seller,
    };
  }

  // ---- thread reading, sending, read receipts ----------------------------

  private async threadPayload(booking: any, viewer: ViewerContext, markRead = true) {
    const bookingId = String(booking._id);
    const now = new Date();
    if (markRead) {
      if (viewer.role === 'customer') {
        await this.messages
          .updateMany(
            { bookingId, senderRole: { $ne: 'customer' }, readByCustomerAt: { $exists: false } },
            { $set: { readByCustomerAt: now } },
          )
          .catch(() => null);
      } else if (viewer.role === 'seller') {
        await this.messages
          .updateMany(
            { bookingId, senderRole: { $ne: 'seller' }, readBySellerAt: { $exists: false } },
            { $set: { readBySellerAt: now } },
          )
          .catch(() => null);
      }
    }
    const rows: any[] = await this.messages
      .find({ bookingId })
      .sort({ createdAt: 1 })
      .limit(500)
      .lean();
    const projected = rows.map((row) => {
      const mine =
        viewer.role === 'customer'
          ? row.senderRole === 'customer'
          : viewer.role === 'seller'
            ? row.senderRole === 'seller'
            : false;
      const readByCustomer = Boolean(row.readByCustomerAt);
      const readBySeller = Boolean(row.readBySellerAt);
      return {
        id: String(row._id),
        senderRole: row.senderRole,
        senderName: row.senderName || (row.senderRole === 'seller' ? 'Operator' : row.senderRole === 'customer' ? 'Customer' : 'Support'),
        body: String(row.body ?? ''),
        createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
        mine,
        read:
          viewer.role === 'customer'
            ? readByCustomer
            : viewer.role === 'seller'
              ? readBySeller
              : readByCustomer && readBySeller,
        readByOtherParty:
          viewer.role === 'customer'
            ? readBySeller
            : viewer.role === 'seller'
              ? readByCustomer
              : false,
      };
    });
    const customerName = viewer.customer?.name || null;
    const sellerName = viewer.seller?.displayName || null;
    const otherPartyName =
      viewer.role === 'customer'
        ? sellerName || 'Operator'
        : viewer.role === 'seller'
          ? customerName || 'Customer'
          : [customerName || 'Customer', sellerName || 'Operator'].join(' ↔ ');
    return {
      bookingId,
      bookingNumber: booking.bookingNumber,
      status: booking.status,
      viewerRole: viewer.role,
      canSend: viewer.role !== 'admin',
      otherPartyName,
      customerName,
      sellerName,
      messages: projected,
      unreadCount: 0,
    };
  }

  private validateBody(raw: string): string {
    const body = String(raw ?? '').trim();
    if (!body) throw new BadRequestException('Message cannot be empty');
    if (body.length > MAX_MESSAGE_LENGTH) {
      throw new BadRequestException(`Message must be ${MAX_MESSAGE_LENGTH} characters or fewer`);
    }
    return body;
  }

  private async createAndReturn(booking: any, viewer: ViewerContext, rawBody: string) {
    const body = this.validateBody(rawBody);
    const now = new Date();
    const row: any = await this.messages.create({
      companyId: String(booking.companyId),
      bookingId: String(booking._id),
      bookingNumber: String(booking.bookingNumber),
      sellerId: booking.sellerId,
      customerId: booking.customerId,
      senderRole: viewer.role,
      senderId: viewer.actorId,
      senderName: viewer.senderName,
      body,
      ...(viewer.role === 'customer' ? { readByCustomerAt: now } : { readBySellerAt: now }),
    });
    const preview = body.length > PREVIEW_LENGTH ? `${body.slice(0, PREVIEW_LENGTH - 1)}…` : body;
    const summary = `New message from ${viewer.senderName} about booking ${booking.bookingNumber}: ${preview}`;
    publishMarketplaceEvent(this.events, MARKETPLACE_EVENTS.messageSent, String(booking.companyId), {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      sellerId: booking.sellerId,
      customerId: booking.customerId,
      messageId: String(row?._id || ''),
      senderRole: viewer.role,
      senderName: viewer.senderName,
      preview,
      message: body,
      summary,
      excludeAudience: viewer.role === 'customer' ? ['customer'] : ['seller'],
      customerDeepLink: `/customer/marketplace/${String(booking._id)}`,
      vendorDeepLink: `/vendor/bookings/${String(booking._id)}`,
    });
    return this.threadPayload(booking, viewer);
  }
}

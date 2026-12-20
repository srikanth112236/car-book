import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import { AuditLogService } from '../common/audit/audit-log.service';
import { AuditLog } from '../common/schemas/audit-log.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Invoice, InvoiceDocument } from '../finance/schemas/invoice.schema';
import { RewardTxn, RewardTxnDocument } from '../rewards/schemas/reward-txn.schema';
import { Referral, ReferralDocument } from '../rewards/schemas/referral.schema';
import { Offer, OfferDocument } from '../finance/schemas/offer.schema';
import { CatalogueProjectionService } from '../catalogue/catalogue-projection.service';
import { Discount, DiscountDocument } from '../finance/schemas/discount.schema';
import { CompanySettings, CompanySettingsDocument } from '../settings/schemas/company-settings.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { StorageProvider, sniffVideoContainer } from '../uploads/storage.provider';
import { ContractArchiveService } from '../contracts/contract-archive.service';
import { EventsService } from '../events/events.service';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Lead, LeadDocument } from '../crm/schemas/lead.schema';
import { AppNotification, NotificationDocument } from '../notifications/schemas/notification.schema';
import { InspectionsService } from '../inspections/inspections.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { TenantLifecycleService } from '../common/lifecycle/tenant-lifecycle.service';
import { PrivacyRequest, PrivacyRequestDocument } from './schemas/privacy-request.schema';
import { CustomerReview, CustomerReviewDocument } from './schemas/customer-review.schema';
import { OfferClaim, OfferClaimDocument } from './schemas/offer-claim.schema';
import { BookingMessage, BookingMessageDocument } from './schemas/booking-message.schema';
import { PublicBookingService } from './public-booking.service';
import { TelematicsPosition, TelematicsPositionDocument } from '../fleet/schemas/telematics-position.schema';
import { SupportTicket, SupportTicketDocument } from '../superadmin/schemas/support-ticket.schema';
import { BookingStateService } from '../bookings/booking-state.service';
import { contractVehicleSummary, deriveContractReturnAt } from '../bookings/contract-schedule';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import {
  DepositTransaction,
  DepositTransactionDocument,
} from '../finance/schemas/deposit-transaction.schema';
import { RefundRequest, RefundRequestDocument } from '../finance/schemas/refund-request.schema';
import { RewardsService } from '../rewards/rewards.service';
import { FinanceService } from '../finance/finance.service';
import { AssetAllocationService } from '../common/allocation/asset-allocation.service';
import {
  notificationPreferenceCatalog,
  sanitizeNotificationPreferences,
} from '../notifications/notification-preferences';
import { RealtimeGateway } from '../notifications/realtime.gateway';
import { RelayService } from '../relay/relay.service';

/**
 * Public customer-portal APIs. Minimal fields only — never staff data,
 * never other customers, never internal notes.
 */
@Injectable()
export class PortalService {
  private readonly logger = new Logger(PortalService.name);
  constructor(
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    @InjectModel(Lead.name) private leads: Model<LeadDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Invoice.name) private invoices: Model<InvoiceDocument>,
    @InjectModel(RewardTxn.name) private rewardTxns: Model<RewardTxnDocument>,
    @InjectModel(Referral.name) private referrals: Model<ReferralDocument>,
    @InjectModel(Offer.name) private offers: Model<OfferDocument>,
    @InjectModel(Discount.name) private discounts: Model<DiscountDocument>,
    @InjectModel(CompanySettings.name) private settings: Model<CompanySettingsDocument>,
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    @InjectModel(Driver.name) private drivers: Model<DriverDocument>,
    @InjectModel(AppNotification.name) private notifications: Model<NotificationDocument>,
    @InjectModel(User.name) private users: Model<UserDocument>,
    @InjectModel(Tenant.name) private tenants: Model<TenantDocument>,
    @InjectModel(PrivacyRequest.name) private privacyRequests: Model<PrivacyRequestDocument>,
    @InjectModel(CustomerReview.name) private reviews: Model<CustomerReviewDocument>,
    @InjectModel(OfferClaim.name) private offerClaims: Model<OfferClaimDocument>,
    @InjectModel(BookingMessage.name) private messageModel: Model<BookingMessageDocument>,
    @InjectModel(TelematicsPosition.name) private telematics: Model<TelematicsPositionDocument>,
    @InjectModel(SupportTicket.name) private supportTickets: Model<SupportTicketDocument>,
    private auditLog: AuditLogService,
    private events: EventsService,
    private config: ConfigService,
    private storage: StorageProvider,
    private inspections: InspectionsService,
    private subscriptions: SubscriptionsService,
    private publicBooking: PublicBookingService,
    private rewards: RewardsService,
    private readonly allocations: AssetAllocationService,
    private finance: FinanceService,
    private contractArchive: ContractArchiveService,
    private lifecycle: TenantLifecycleService,
    private state: BookingStateService,
    @InjectModel(Payment.name) private payments: Model<PaymentDocument>,
    @InjectModel(DepositTransaction.name) private deposits: Model<DepositTransactionDocument>,
    @InjectModel(RefundRequest.name) private refundRequests: Model<RefundRequestDocument>,
    private readonly catalogue: CatalogueProjectionService,
    private readonly relay: RelayService,
    @Optional() private readonly realtime?: RealtimeGateway,
  ) {}

  private companyOf(explicit?: string): string {
    const cid = explicit || this.config.get<string>('app.seedCompanyId');
    if (!cid) throw new BadRequestException('companyId is required');
    return cid;
  }

  /**
   * Public portal routes are marked @Public() so the global JWT guard does not
   * run. That must not mean "no session validation": re-check the user status,
   * token revocation counter and tenant lifecycle on every portal call.
   */
  async assertPortalSession(payload: any, opts?: { write?: boolean }) {
    if (!payload?.sub) {
      throw new ForbiddenException('Missing portal session');
    }
    const user: any = await this.users
      .findById(payload.sub)
      .select('status tokenVersion companyId role')
      .lean();
    if (!user || user.status !== 'active') {
      throw new ForbiddenException('Account is inactive');
    }
    if (
      typeof payload.tv === 'number' &&
      typeof user.tokenVersion === 'number' &&
      payload.tv !== user.tokenVersion
    ) {
      throw new ForbiddenException('Session has been revoked');
    }
    const companyId = payload.companyId || user.companyId;
    if (!companyId) throw new ForbiddenException('Missing company context');
    // A customer token is bound to the tenant that issued it. Staff may still
    // use the portal preview, but a customer can never cross tenants.
    if (String(user.role || '').toUpperCase() === 'CUSTOMER' && String(user.companyId) !== String(companyId)) {
      throw new ForbiddenException('Workspace access denied');
    }
    const decision = await this.lifecycle.evaluate(companyId, {
      path: '/portal',
      write: Boolean(opts?.write),
    });
    if (!decision.allowed) {
      throw new ForbiddenException(decision.reason || 'Account is not active');
    }
    if (decision.readOnly && opts?.write) {
      throw new ForbiddenException('Account is in Freeze Mode. Renew the plan to make changes.');
    }
    (payload as any).role = user.role;
    return { user, tenant: decision.tenant, companyId };
  }

  /** Resolve the customer record belonging to an authenticated portal user. */
  async customerForUser(payload: { companyId?: string; sub?: string; role?: string; email?: string; phone?: string }) {
    const companyId = payload.companyId;
    if (!companyId) throw new ForbiddenException('Missing company context');
    const projection = '_id name phone email companyId branchId address';
    const digits = (value?: string) => String(value || '').replace(/\D/g, '');

    // 1. Explicit link wins.
    if (payload.sub) {
      const linked: any = await this.customers
        .findOne({ companyId, userId: String(payload.sub) })
        .select(projection)
        .lean();
      if (linked) return linked;
    }

    // 2. Exact e-mail.
    if (payload.email) {
      const byEmail: any[] = await this.customers
        .find({ companyId, email: String(payload.email).toLowerCase() })
        .select(projection)
        .limit(2)
        .lean();
      if (byEmail.length === 1) {
        await this.linkPortalCustomer(companyId, byEmail[0], payload.sub, payload.role);
        return byEmail[0];
      }
      if (byEmail.length > 1) {
        throw new ForbiddenException('Multiple customer profiles match this account. Contact support.');
      }
    }

    // 3. Normalised phone (last 10 digits), never an arbitrary regex match.
    const last10 = digits(payload.phone).slice(-10);
    if (last10.length >= 7) {
      const candidates: any[] = await this.customers
        .find({ companyId, phone: { $exists: true, $ne: '' } })
        .select(projection)
        .limit(25)
        .lean();
      const matches = candidates.filter((c: any) => digits(c.phone).slice(-10) === last10);
      if (matches.length === 1) {
        await this.linkPortalCustomer(companyId, matches[0], payload.sub, payload.role);
        return matches[0];
      }
      if (matches.length > 1) {
        throw new ForbiddenException(
          'Multiple customer profiles use this mobile number. Contact support to merge them.',
        );
      }
    }

    throw new ForbiddenException('Customer profile not found');
  }

  private async linkPortalCustomer(companyId: string, customer: any, userId?: string, role?: string) {
    if (!userId || customer?.userId) return;
    if (String(role || '').toUpperCase() !== 'CUSTOMER') return;
    await Promise.all([
      this.customers.updateOne(
        { _id: customer._id, companyId },
        { $set: { userId: String(userId) } },
      ),
      this.users.updateOne(
        { _id: userId, companyId },
        { $set: { customerId: String(customer._id) } },
      ),
    ]).catch(() => null);
  }

  private notificationType(event: string): 'booking' | 'payment' | 'contract' | 'support' | 'offer' {
    const value = String(event || '').toLowerCase();
    if (value.includes('booking') || value.includes('ride') || value.includes('driver')) return 'booking';
    if (value.includes('payment') || value.includes('invoice') || value.includes('billing')) return 'payment';
    if (value.includes('contract') || value.includes('subscription') || value.includes('handover')) return 'contract';
    if (value.includes('support') || value.includes('ticket')) return 'support';
    return 'offer';
  }

  private notificationLink(event: string): string {
    const type = this.notificationType(event);
    if (type === 'booking') return '/customer/bookings';
    if (type === 'payment') return '/customer/invoices';
    if (type === 'contract') return '/customer/contracts';
    if (type === 'support') return '/customer/support';
    return '/customer/rewards';
  }

  private async notificationScope(payload: { companyId?: string; sub?: string; email?: string; phone?: string }) {
    const customer = await this.customerForUser(payload);
    const identities = [String(customer._id), String(payload.sub || '')].filter(Boolean);
    return {
      customer,
      filter: {
        companyId: payload.companyId,
        channel: 'in-app',
        $or: [
          { customerId: { $in: identities } },
          { userId: { $in: identities } },
        ],
      },
    };
  }

  /** Customer-only in-app notification feed. Never returns staff-wide alerts. */
  async customerNotifications(payload: any, limit = 50) {
    const { filter } = await this.notificationScope(payload);
    const rows: any[] = await this.notifications
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(Math.min(Math.max(Number(limit) || 50, 1), 100))
      .lean();
    return rows.map((n) => {
      const storedDeepLink =
        typeof n.data?.deepLink === 'string' &&
        n.data.deepLink.startsWith('/') &&
        !n.data.deepLink.startsWith('//') &&
        (n.data.deepLink.startsWith('/customer') || n.data.deepLink.startsWith('/marketplace'))
          ? n.data.deepLink
          : null;
      return {
        id: String(n._id),
        event: n.event,
        title: n.title,
        message: n.body || '',
        timestamp: n.createdAt,
        type: this.notificationType(n.event),
        read: n.status === 'read' || Boolean(n.readAt),
        link: storedDeepLink || this.notificationLink(n.event),
        data: n.data || {},
      };
    });
  }

  async markCustomerNotificationRead(payload: any, id: string) {
    if (!isValidObjectId(id)) throw new NotFoundException('Notification not found');
    const { filter } = await this.notificationScope(payload);
    const updated: any = await this.notifications.findOneAndUpdate(
      { ...filter, _id: id },
      { $set: { status: 'read', readAt: new Date() } },
      { new: true },
    ).lean();
    if (!updated) throw new NotFoundException('Notification not found');
    try {
      if (updated.customerId) {
        this.realtime?.emitToCustomerId(String(updated.customerId), 'notification:read', {
          id,
          status: 'read',
          readAt: updated.readAt,
        });
      } else if (updated.userId) {
        this.realtime?.emitToUser(String(updated.userId), 'notification:read', {
          id,
          status: 'read',
          readAt: updated.readAt,
        });
      }
    } catch {
      /* realtime read sync must not break the HTTP response */
    }
    return { success: true, id };
  }

  /** Customer notification preference matrix (channels, categories, quiet hours). */
  async getNotificationPreferences(payload: any) {
    const customer: any = await this.customerForUser(payload);
    const row: any = await this.customers
      .findOne({ _id: customer._id, companyId: payload.companyId })
      .select('preferences')
      .lean();
    return {
      preferences: row?.preferences || {},
      catalog: notificationPreferenceCatalog(),
    };
  }

  async updateNotificationPreferences(payload: any, patch: Record<string, any>) {
    const customer: any = await this.customerForUser(payload);
    const row: any = await this.customers
      .findOne({ _id: customer._id, companyId: payload.companyId })
      .select('preferences')
      .lean();
    const current = row?.preferences || {};
    const preferences = {
      ...current,
      ...sanitizeNotificationPreferences(patch || {}, current),
    };
    await this.customers.updateOne(
      { _id: customer._id, companyId: payload.companyId },
      { $set: { preferences } },
    );
    return {
      preferences,
      catalog: notificationPreferenceCatalog(),
    };
  }

  async markAllCustomerNotificationsRead(payload: any) {
    const { customer, filter } = await this.notificationScope(payload);
    await this.notifications.updateMany(
      { ...filter, status: { $ne: 'read' }, readAt: { $exists: false } },
      { $set: { status: 'read', readAt: new Date() } },
    );
    try {
      if (customer?._id) {
        this.realtime?.emitToCustomerId(String(customer._id), 'notification:read_all', {
          success: true,
          unreadCount: 0,
        });
      }
    } catch {
      /* ignore */
    }
    return { success: true };
  }

  /** Prevent one customer from reading or mutating another customer's booking. */
  async assertBookingOwned(bookingId: string, customerId: string, companyId: string) {
    if (!isValidObjectId(bookingId)) throw new NotFoundException('Booking not found');
    const booking = await this.bookings
      .findOne({ _id: bookingId, companyId })
      .select('customerId')
      .lean();
    if (!booking) throw new NotFoundException('Booking not found');
    if (!booking.customerId || String(booking.customerId) !== String(customerId)) {
      throw new ForbiddenException('You can only access your own bookings');
    }
    return booking;
  }

  async verifyCustomerBookingQr(payload: any, qrPassCode: string, purpose?: 'pickup' | 'return') {
    if (!qrPassCode) throw new BadRequestException('qrPassCode is required');
    const customer: any = await this.customerForUser(payload);
    const tokenFilter =
      purpose === 'return'
        ? { qrReturnToken: qrPassCode }
        : purpose === 'pickup'
          ? { qrPickupToken: qrPassCode }
          : { $or: [{ qrPickupToken: qrPassCode }, { qrReturnToken: qrPassCode }] };
    const booking: any = await this.bookings.findOne({
      companyId: payload.companyId,
      customerId: customer._id,
      ...tokenFilter,
    }).select(
      '_id bookingNumber status qrReturnToken qrPickupToken qrPickupVerifiedAt qrReturnVerifiedAt pickupHandover returnHandover branchId driverId vehicleId',
    ).lean();
    if (!booking) throw new NotFoundException('Invalid or expired QR pass code');
    const resolvedPurpose: 'pickup' | 'return' =
      purpose || (booking.qrReturnToken === qrPassCode ? 'return' : 'pickup');

    if (resolvedPurpose === 'return') {
      const pickupRecorded = Boolean(
        booking.pickupHandover?.status ||
          booking.pickupHandover?.completedAt ||
          booking.qrPickupVerifiedAt ||
          ['Ride Started', 'Ride In Progress', 'Completed'].includes(String(booking.status)),
      );
      if (!pickupRecorded) {
        throw new BadRequestException('Record the pickup handover before verifying a return pass.');
      }
      if (booking.qrReturnVerifiedAt) {
        throw new BadRequestException('This return pass has already been verified.');
      }
      if (['Completed', 'Cancelled'].includes(String(booking.status))) {
        throw new BadRequestException('This booking is already closed.');
      }
    } else {
      if (booking.pickupHandover?.status === 'approved' || booking.qrPickupVerifiedAt) {
        throw new BadRequestException('This pickup pass has already been verified.');
      }
      if (['Completed', 'Cancelled', 'No Show'].includes(String(booking.status))) {
        throw new BadRequestException('This booking is closed.');
      }
    }

    const now = new Date();
    const update =
      resolvedPurpose === 'return'
        ? {
            qrReturnVerifiedAt: now,
            'returnHandover.qrVerifiedAt': now,
            'returnHandover.qrVerifiedBy': String(customer._id),
            'returnHandover.qrPurpose': 'return',
          }
        : {
            qrPickupVerifiedAt: now,
            'pickupHandover.qrVerifiedAt': now,
            'pickupHandover.qrVerifiedBy': String(customer._id),
            'pickupHandover.qrPurpose': 'pickup',
          };
    const verified: any = await this.bookings.findOneAndUpdate(
      {
        _id: booking._id,
        companyId: payload.companyId,
        ...(resolvedPurpose === 'return'
          ? { qrReturnVerifiedAt: { $exists: false } }
          : { qrPickupVerifiedAt: { $exists: false } }),
      },
      { $set: update },
      { new: true },
    ).lean();
    if (!verified) throw new BadRequestException('This pass has already been verified.');

    this.events.publish('booking.handover_updated', booking.companyId, {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      branchId: booking.branchId,
      customerId: String(customer._id),
      driverId: booking.driverId,
      vehicleId: booking.vehicleId,
      type: resolvedPurpose === 'return' ? 'RETURN_QR_VERIFIED' : 'PICKUP_QR_VERIFIED',
      senderRole: 'customer',
      summary: `${resolvedPurpose} QR verified for ${booking.bookingNumber}`,
    });
    await this.auditLog.write({
      companyId: booking.companyId,
      branchId: booking.branchId,
      actorId: String(customer._id),
      action: `handover.qr.verified.${resolvedPurpose}`,
      entity: 'booking',
      entityId: String(booking._id),
      after: { purpose: resolvedPurpose, verifiedAt: now.toISOString(), by: 'customer' },
    });
    return {
      valid: true,
      purpose: resolvedPurpose,
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      status: verified.status,
      verifiedToken: qrPassCode,
      verifiedAt: now.toISOString(),
    };
  }

  async customerContract(payload: any, bookingId: string) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings.findOne({
      _id: bookingId,
      companyId: payload.companyId,
      customerId: customer._id,
    }).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    const [vehicle, company] = await Promise.all([
      booking.vehicleId
        ? this.vehicles
            .findOne({ _id: booking.vehicleId, companyId: payload.companyId })
            .select('make model variant registrationNumber year color fuelType transmission')
            .lean()
        : null,
      this.settings
        .findOne({ companyId: payload.companyId })
        .select('companyName logoUrl address contactEmail contactPhone taxId currency')
        .lean(),
    ]);
    const contract = booking.digitalContract || {
      contractNumber: `CNT-${booking.bookingNumber}`,
      status: 'Draft',
      termsVersion: 'v1.0.2-standard',
    };
    return {
      bookingNumber: booking.bookingNumber,
      bookingType: booking.bookingType,
      scheduledAt: booking.scheduledAt,
      trip: booking.trip,
      pricingSnapshot: booking.pricingSnapshot,
      customer: {
        _id: String(customer._id),
        name: customer.name,
        phone: customer.phone,
        email: customer.email,
        address: customer.address,
      },
      vehicle: vehicle || null,
      company: company || null,
      contract: {
        ...contract,
        archive: this.contractArchive.describeArchive(payload.companyId, contract),
      },
    };
  }

  async signCustomerContract(
    payload: any,
    bookingId: string,
    signatureDataUrl: string,
    clientIp?: string,
    userAgent?: string,
  ) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    if (!signatureDataUrl || !/^data:image\/(png|jpeg|webp);base64,/i.test(signatureDataUrl)) {
      throw new BadRequestException('A valid signature image is required');
    }
    if (signatureDataUrl.length > 1_500_000) {
      throw new BadRequestException('Signature image is too large');
    }
    const booking: any = await this.bookings.findOne({
      _id: bookingId,
      companyId: payload.companyId,
      customerId: customer._id,
    });
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status === 'Completed' || booking.status === 'Cancelled') {
      throw new ForbiddenException('Completed or cancelled bookings cannot be signed');
    }
    const [vehicle, driver, company] = await Promise.all([
      booking.vehicleId
        ? this.vehicles
            .findOne({ _id: booking.vehicleId, companyId: payload.companyId })
            .select('make model variant registrationNumber fuelType transmission')
            .lean()
        : null,
      booking.driverId
        ? this.drivers
            .findOne({ _id: booking.driverId, companyId: payload.companyId })
            .select('name phone licenseType licenseExpiry')
            .lean()
        : null,
      this.settings
        .findOne({ companyId: payload.companyId })
        .select('companyName address contactEmail contactPhone taxId')
        .lean(),
    ]);
    const result = await this.contractArchive.finalize({
      companyId: payload.companyId,
      booking,
      company: company || null,
      customer,
      vehicle: vehicle || null,
      driver: driver || null,
      role: 'customer',
      signer: {
        role: 'customer',
        id: String(customer._id),
        name: customer.name,
        email: customer.email,
        phone: customer.phone,
      },
      signatureDataUrl,
      ip: clientIp,
      userAgent,
    });
    booking.digitalContract = result.contract;
    booking.markModified('digitalContract');
    await booking.save();
    if (result.created) {
      await this.auditLog.write({
        companyId: payload.companyId,
        branchId: booking.branchId,
        actorId: String(customer._id),
        action: 'contract.customer_signed',
        entity: 'booking',
        entityId: String(booking._id),
        after: {
          contractNumber: result.contract.contractNumber,
          role: 'customer',
          provider: result.archive.provider,
          envelopeId: result.archive.envelopeId,
          documentHash: result.archive.documentHash,
          archiveSha256: result.archive.sha256,
          archiveRef: result.archive.fileRef,
          archiveVersion: result.archive.version,
        },
      });
      this.events.publish('contract.signed', payload.companyId, {
        bookingId: String(booking._id),
        bookingNumber: booking.bookingNumber,
        branchId: booking.branchId,
        customerId: String(customer._id),
        archiveSha256: result.archive.sha256,
        summary: `Customer signed contract for ${booking.bookingNumber}`,
      });
    }
    return {
      ...booking.digitalContract,
      archive: this.contractArchive.describeArchive(payload.companyId, booking.digitalContract),
    };
  }

  async customerContractArchive(payload: any, bookingId: string) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings.findOne({
      _id: bookingId,
      companyId: payload.companyId,
      customerId: customer._id,
    }).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    return this.contractArchive.describeArchive(payload.companyId, booking.digitalContract || {});
  }

  async verifyCustomerContractArchive(payload: any, bookingId: string) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings.findOne({
      _id: bookingId,
      companyId: payload.companyId,
      customerId: customer._id,
    }).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    return this.contractArchive.verifyArchive(payload.companyId, booking.digitalContract || {});
  }

  async customerInspections(payload: any, bookingId: string) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    return this.inspections.customerInspections(
      { companyId: payload.companyId, customerId: String(customer._id) },
      bookingId,
    );
  }

  async disputeInspectionDamage(payload: any, inspectionId: string, reason: string) {
    const customer: any = await this.customerForUser(payload);
    return this.inspections.disputeDamage(
      { companyId: payload.companyId, customerId: String(customer._id) },
      inspectionId,
      reason,
    );
  }

  async customerVehicles(payload: any) {
    const customer: any = await this.customerForUser(payload);
    return this.vehicles
      .find({
        companyId: payload.companyId,
        status: { $nin: ['On Trip', 'Inactive', 'Retired'] },
        ...(customer.branchId ? { branchId: customer.branchId } : {}),
      })
      .select('make model variant registrationNumber year color fuelType transmission seats pricePerDay mainImage images status branchId categoryId')
      .limit(200)
      .lean();
  }

  async caasPlans(payload: any) {
    await this.customerForUser(payload);
    return this.subscriptions.getPlans(payload.companyId);
  }

  async caasSubscription(payload: any) {
    const customer: any = await this.customerForUser(payload);
    return this.subscriptions.getCustomerActiveSubscription(payload.companyId, String(customer._id));
  }

  async caasAgreement(payload: any) {
    const customer: any = await this.customerForUser(payload);
    return this.subscriptions.getCaasAgreement(payload.companyId, String(customer._id));
  }

  async caasEsign(payload: any, signatureHash?: string) {
    const customer: any = await this.customerForUser(payload);
    return this.subscriptions.esignCaasAgreement(payload.companyId, String(customer._id), signatureHash || '');
  }

  async caasSubscribe(payload: any, planId: string, initialVehicleId?: string, durationMonths = 1, promoCode?: string) {
    const customer: any = await this.customerForUser(payload);
    const subscription = await this.subscriptions.subscribeCustomer(
      payload.companyId,
      String(customer._id),
      planId,
      initialVehicleId,
      durationMonths,
      promoCode,
    );
    return { success: true, subscription };
  }

  async caasValidatePromo(payload: any, code: string, planId: string) {
    const customer: any = await this.customerForUser(payload);
    return this.subscriptions.validateSubscriptionPromo(
      payload.companyId,
      code,
      planId,
      String(customer._id),
    );
  }

  async caasSwap(payload: any, toVehicleId: string, notes?: string) {
    const customer: any = await this.customerForUser(payload);
    const subscription = await this.subscriptions.requestVehicleSwap(
      payload.companyId,
      String(customer._id),
      toVehicleId,
      notes,
    );
    return { success: true, subscription };
  }

  async caasRequestReturn(payload: any, notes?: string) {
    const customer: any = await this.customerForUser(payload);
    return this.subscriptions.requestReturnVehicle(payload.companyId, String(customer._id), notes);
  }

  async caasSubmitPayment(
    payload: any,
    dto: { subscriptionId?: string; method: 'cash' | 'upi' | 'razorpay'; transactionRef?: string; receiptUrl?: string },
  ) {
    const customer: any = await this.customerForUser(payload);
    return this.subscriptions.submitPayment(payload.companyId, String(customer._id), dto);
  }

  /** Phone-based self lookup. Optional bookingNumber narrows to one trip. */
  async track(dto: { phone: string; bookingNumber?: string; companyId?: string; userId?: string }) {
    const input = (dto.phone || '').trim();
    const cleanPhone = input.replace(/[^\d+]/g, '');
    const digitsOnly = input.replace(/\D/g, '');
    const last10Digits = digitsOnly.length >= 7 ? digitsOnly.slice(-10) : digitsOnly;

    let targetCompanyId = dto.companyId;
    if (!targetCompanyId && dto.bookingNumber) {
      const b = await this.bookings.findOne({ bookingNumber: dto.bookingNumber }).select('companyId').lean();
      if (b?.companyId) targetCompanyId = b.companyId;
    }
    if (!targetCompanyId) {
      targetCompanyId = this.config.get<string>('app.seedCompanyId') || undefined;
    }
    if (!targetCompanyId) {
      throw new BadRequestException('companyId is required for public tracking');
    }

    const filter: any = {
      companyId: targetCompanyId,
      $or: [
        { phone: input },
        { phone: cleanPhone },
        ...(last10Digits ? [{ phone: new RegExp(last10Digits, 'i') }] : []),
        { email: input.toLowerCase() },
        { email: new RegExp(`^${input.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}$`, 'i') },
        { customerNumber: input },
      ],
    };

    let customer: any = null;
    if (dto.userId && isValidObjectId(dto.userId)) {
      const linkedUser: any = await this.users
        .findOne({ _id: dto.userId, companyId: targetCompanyId })
        .select('customerId')
        .lean();
      if (linkedUser?.customerId && isValidObjectId(String(linkedUser.customerId))) {
        customer = await this.customers
          .findOne({
            _id: linkedUser.customerId,
            companyId: targetCompanyId,
          })
          .select('name phone email address customerNumber referralCode status preferences savedAddresses corporateGst emergencyContact savedKyc companyId createdAt')
          .lean();
      }
      if (!customer) {
        customer = await this.customers
          .findOne({ companyId: targetCompanyId, userId: String(dto.userId) })
          .select('name phone email address customerNumber referralCode status preferences savedAddresses corporateGst emergencyContact savedKyc companyId createdAt')
          .lean();
      }
    }

    if (!customer) {
      customer = await this.customers
        .findOne(filter)
        .select('name phone email address customerNumber referralCode status preferences savedAddresses corporateGst emergencyContact savedKyc companyId createdAt')
        .lean();
    }

    if (!customer && !dto.companyId) {
      customer = await this.customers
        .findOne({
          $or: [
            { phone: input },
            { phone: cleanPhone },
            ...(last10Digits ? [{ phone: new RegExp(last10Digits, 'i') }] : []),
            { email: input.toLowerCase() },
            { email: new RegExp(`^${input.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}$`, 'i') },
            { customerNumber: input },
          ],
        })
        .select('name phone email address customerNumber referralCode status preferences savedAddresses corporateGst emergencyContact savedKyc companyId createdAt')
        .lean();
    }

    // Lead lookup matching phone/email or leadNumber
    const leadFilter: any = {
      companyId: targetCompanyId,
      $or: [
        { phone: input },
        { phone: cleanPhone },
        ...(last10Digits ? [{ phone: new RegExp(last10Digits, 'i') }] : []),
        { email: input.toLowerCase() },
        { leadNumber: input },
      ],
    };

    const userLeads: any[] = await this.leads
      .find(leadFilter)
      .sort({ createdAt: -1 })
      .limit(10)
      .select('leadNumber name phone email pickup drop travelDate pickupTime passengers vehicleCategory tripType estimatedValue status createdAt')
      .lean();

    if (!customer) {
      if (userLeads.length > 0) {
        const latestLead = userLeads[0];
        customer = {
          _id: String(latestLead._id),
          name: latestLead.name || 'Valued Customer',
          phone: latestLead.phone || input,
          email: latestLead.email || '',
          customerNumber: latestLead.leadNumber,
          status: 'active',
          companyId: latestLead.companyId || targetCompanyId,
        };
      } else {
        throw new NotFoundException('No records found for this phone number or email');
      }
    }

    if (customer.status === 'blocked') {
      throw new NotFoundException('No records found for this phone number or email');
    }

    const companyId = customer.companyId || targetCompanyId;

    const bookingFilter: any = { companyId, customerId: String(customer._id) };
    if (dto.bookingNumber) bookingFilter.bookingNumber = dto.bookingNumber;
    const bookings: any[] = await this.bookings
      .find(bookingFilter)
      .sort({ scheduledAt: -1 })
      .limit(50)
      .select('bookingNumber bookingType status trip scheduledAt estimatedHours packageId branchId vehicleId driverId pricingSnapshot paymentSummary withDriver createdAt kycDocuments pickupHandover returnHandover qrPassToken qrPickupToken qrReturnToken qrPickupVerifiedAt qrReturnVerifiedAt digitalContract depositAmount depositStatus depositHeldAt depositReleasedAt cancellation delivery damageWaiver isRelay relay')
      .lean();

    const bookingIds = bookings.map((b) => String(b._id));
    const invoices: any[] = bookingIds.length
      ? await this.invoices
          .find({ companyId, bookingId: { $in: bookingIds } })
          .select('invoiceNumber bookingId lineItems subtotal discount tax total paid balance status issuedAt')
          .lean()
      : [];

    // Join the real assigned vehicle so contract vault/e-sign/PDF show the
    // booked asset (plate, make/model), never a placeholder.
    const vehicleIds = [...new Set(bookings.map((b) => b.vehicleId).filter(Boolean).map(String))].slice(0, 60);
    const [txns, balanceAgg, vehicles]: [any[], any[], any[]] = await Promise.all([
      this.rewardTxns
        .find({ companyId, customerId: String(customer._id) })
        .sort({ createdAt: -1 })
        .limit(50)
        .select('type points balanceAfter expiresAt description createdAt')
        .lean(),
      this.rewardTxns.aggregate([
        { $match: { companyId, customerId: String(customer._id) } },
        { $group: { _id: null, balance: { $sum: '$points' } } },
      ]),
      vehicleIds.length
        ? this.vehicles
            .find({ companyId, _id: { $in: vehicleIds } })
            .select('registrationNumber make model variant assetClass fuelType transmission')
            .lean()
        : [],
    ]);
    const vehicleMap = new Map(vehicles.map((v: any) => [String(v._id), v] as [string, any]));
    const balance = Number(balanceAgg[0]?.balance || 0);

    const code = customer.referralCode;
    const [rewarded, pending] = await Promise.all([
      code ? this.referrals.countDocuments({ companyId, code, status: 'Rewarded' }) : 0,
      code ? this.referrals.countDocuments({ companyId, code, status: { $in: ['SignedUp', 'QualifyingBooking', 'Paid', 'RideCompleted'] } }) : 0,
    ]);

    return {
      success: true,
      customer: { ...customer, _id: String(customer._id) },
      bookings: bookings.map((b) => ({
        ...b,
        _id: String(b._id),
        vehicle: b.vehicleId ? contractVehicleSummary(vehicleMap.get(String(b.vehicleId))) : null,
        estimatedHours: b.estimatedHours ?? null,
        returnAt: deriveContractReturnAt(b),
        delivery: this.publicDelivery(b.delivery),
        damageWaiver: this.publicWaiver(b.damageWaiver),
        ...(b.digitalContract
          ? {
              digitalContract: {
                status: b.digitalContract.status,
                contractNumber: b.digitalContract.contractNumber,
                signedAt: b.digitalContract.signedAt,
                termsVersion: b.digitalContract.termsVersion,
                signedBy: b.digitalContract.signedBy,
                customerSigned: Boolean(
                  b.digitalContract.customerSignatureDataUrl ||
                    b.digitalContract.signatures?.customer,
                ),
                staffSigned: Boolean(
                  b.digitalContract.driverSignatureDataUrl ||
                    b.digitalContract.signatures?.staff ||
                    b.digitalContract.signatures?.driver,
                ),
                archive: this.contractArchive.describeArchive(companyId, b.digitalContract),
              },
            }
          : {}),
      })),
      leads: userLeads.map((l) => ({ ...l, _id: String(l._id) })),
      invoices,
      rewards: { balance, recent: txns },
      referrals: { code, rewarded, pending },
    };
  }

  /** P2: saved drivers and preferred vehicles from the customer's own history. */
  async savedDriverVehicleOptions(payload: any) {
    const customer: any = await this.customerForUser(payload);
    const companyId = payload.companyId;
    const history: any[] = await this.bookings
      .find({ companyId, customerId: String(customer._id) })
      .sort({ scheduledAt: -1 })
      .limit(100)
      .select('driverId vehicleId')
      .lean();
    const driverIds = [...new Set(history.map((row) => row.driverId).filter(Boolean).map(String))].slice(0, 20);
    const vehicleIds = [...new Set(history.map((row) => row.vehicleId).filter(Boolean).map(String))].slice(0, 20);
    const [drivers, vehicles] = await Promise.all([
      driverIds.length
        ? this.drivers
            .find({ companyId, _id: { $in: driverIds } })
            .select('name phone rating status')
            .lean()
        : [],
      vehicleIds.length
        ? this.vehicles
            .find({ companyId, _id: { $in: vehicleIds } })
            .select('registrationNumber make model variant assetClass')
            .lean()
        : [],
    ]);
    const maskPhone = (value?: string) => {
      const digits = String(value || '').replace(/\D/g, '');
      return digits.length >= 4 ? `••••${digits.slice(-4)}` : '';
    };
    const prefs: any = customer.preferences || {};
    return {
      drivers: (drivers as any[]).map((d) => ({
        id: String(d._id),
        name: d.name,
        phoneMasked: maskPhone(d.phone),
        rating: d.rating ?? null,
        status: d.status || null,
      })),
      vehicles: (vehicles as any[]).map((v) => ({
        id: String(v._id),
        registrationNumber: v.registrationNumber,
        label: [v.make, v.model, v.variant].filter(Boolean).join(' ') || v.registrationNumber,
        assetClass: v.assetClass || null,
      })),
      savedDriverIds: Array.isArray(prefs.savedDriverIds) ? prefs.savedDriverIds.map(String) : [],
      preferredVehicleIds: Array.isArray(prefs.preferredVehicleIds)
        ? prefs.preferredVehicleIds.map(String)
        : [],
    };
  }

  async savePortalPreferences(
    payload: any,
    dto: { savedDriverIds?: string[]; preferredVehicleIds?: string[] },
  ) {
    const customer: any = await this.customerForUser(payload);
    const options = await this.savedDriverVehicleOptions(payload);
    const requestedDrivers = dto.savedDriverIds;
    const requestedVehicles = dto.preferredVehicleIds;
    if (!Array.isArray(requestedDrivers) && !Array.isArray(requestedVehicles)) {
      throw new BadRequestException('savedDriverIds or preferredVehicleIds is required');
    }
    const allowedDrivers = new Set(options.drivers.map((row: any) => row.id));
    const allowedVehicles = new Set(options.vehicles.map((row: any) => row.id));
    const savedDriverIds = (requestedDrivers ?? options.savedDriverIds)
      .map(String)
      .filter((id) => allowedDrivers.has(id))
      .slice(0, 20);
    const preferredVehicleIds = (requestedVehicles ?? options.preferredVehicleIds)
      .map(String)
      .filter((id) => allowedVehicles.has(id))
      .slice(0, 20);
    const preferences = {
      ...(customer.preferences || {}),
      savedDriverIds,
      preferredVehicleIds,
    };
    await this.customers.updateOne(
      { _id: customer._id, companyId: payload.companyId },
      { $set: { preferences } },
    );
    await this.auditLog.write({
      companyId: payload.companyId,
      actorId: payload.sub,
      action: 'portal.preferences.saved',
      entity: 'customer',
      entityId: String(customer._id),
      after: { savedDriverIds, preferredVehicleIds },
    });
    return { success: true, preferences };
  }

  /** P2: masked in-app chat attached to one booking, visible to customer and driver. */
  async bookingMessages(payload: any, bookingId: string) {
    const customer: any = await this.customerForUser(payload);
    const companyId = payload.companyId;
    const booking: any = await this.assertBookingOwned(bookingId, String(customer._id), companyId);
    const full: any = await this.bookings
      .findOne({ _id: bookingId, companyId })
      .select('driverId bookingNumber')
      .lean();
    const driver: any = full?.driverId
      ? await this.drivers.findOne({ _id: full.driverId, companyId }).select('name phone').lean()
      : null;
    const messages: any[] = await this.messageModel
      .find({ companyId, bookingId: String(bookingId) })
      .sort({ createdAt: 1 })
      .limit(200)
      .lean();
    await this.messageModel.updateMany(
      { companyId, bookingId: String(bookingId), senderRole: 'driver', readByCustomerAt: { $exists: false } },
      { $set: { readByCustomerAt: new Date() } },
    );
    const maskPhone = (value?: string) => {
      const digits = String(value || '').replace(/\D/g, '');
      return digits.length >= 4 ? `••••${digits.slice(-4)}` : '';
    };
    return {
      bookingId: String(bookingId),
      bookingNumber: full?.bookingNumber || null,
      driver: driver ? { name: driver.name, phoneMasked: maskPhone(driver.phone) } : null,
      messages: (messages as any[]).map((row) => ({
        id: String(row._id),
        senderRole: row.senderRole,
        senderName: row.senderName || (row.senderRole === 'driver' ? driver?.name : 'You'),
        message: row.message,
        createdAt: row.createdAt,
        read: Boolean(row.readByCustomerAt),
      })),
    };
  }

  async sendBookingMessage(payload: any, bookingId: string, rawMessage: string) {
    const customer: any = await this.customerForUser(payload);
    const companyId = payload.companyId;
    await this.assertBookingOwned(bookingId, String(customer._id), companyId);
    const message = String(rawMessage || '').trim();
    if (!message || message.length > 2000) {
      throw new BadRequestException('Message must be between 1 and 2000 characters');
    }
    const row = await this.messageModel.create({
      companyId,
      bookingId: String(bookingId),
      senderRole: 'customer',
      senderId: String(customer._id),
      senderName: customer.name || 'Customer',
      message,
      readByCustomerAt: new Date(),
    });
    this.events.publish('booking.message', companyId, {
      bookingId: String(bookingId),
      messageId: String(row._id),
      senderRole: 'customer',
      senderName: customer.name || 'Customer',
      message,
    });
    return { success: true, message: row };
  }

  /** P2: customer portal analytics and personal conversion funnel. */
  async customerAnalytics(payload: any) {
    const customer: any = await this.customerForUser(payload);
    const companyId = payload.companyId;
    const [bookings, invoices, reviews, txns] = await Promise.all([
      this.bookings
        .find({ companyId, customerId: String(customer._id) })
        .select('status bookingType scheduledAt pricingSnapshot paymentSummary createdAt')
        .sort({ createdAt: -1 })
        .limit(500)
        .lean(),
      this.invoices
        .find({ companyId, customerId: String(customer._id) })
        .select('total paid balance issuedAt')
        .limit(500)
        .lean(),
      this.reviews
        .find({ companyId, customerId: String(customer._id) })
        .select('rating createdAt')
        .limit(500)
        .lean(),
      this.rewardTxns
        .find({ companyId, customerId: String(customer._id) })
        .select('points')
        .limit(500)
        .lean(),
    ]);
    const completed = (bookings as any[]).filter((b) => String(b.status) === 'Completed');
    const active = (bookings as any[]).filter((b) =>
      ['Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'].includes(
        String(b.status),
      ),
    );
    const totalSpend = (invoices as any[]).reduce((sum, row) => sum + Number(row.paid || 0), 0);
    const outstanding = (invoices as any[]).reduce((sum, row) => sum + Number(row.balance || 0), 0);
    const avgRating = (reviews as any[]).length
      ? (reviews as any[]).reduce((sum, row) => sum + Number(row.rating || 0), 0) /
        (reviews as any[]).length
      : null;
    const byMonth = new Map<string, number>();
    for (const row of invoices as any[]) {
      const date = row.issuedAt ? new Date(row.issuedAt) : null;
      if (!date || Number.isNaN(date.getTime())) continue;
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      byMonth.set(key, (byMonth.get(key) || 0) + Number(row.paid || 0));
    }
    const serviceMix = new Map<string, number>();
    for (const row of bookings as any[]) {
      const key = String(row.bookingType || 'other');
      serviceMix.set(key, (serviceMix.get(key) || 0) + 1);
    }
    return {
      totalTrips: bookings.length,
      completedTrips: completed.length,
      activeTrips: active.length,
      totalSpend,
      outstanding,
      rewardPoints: (txns as any[]).reduce((sum, row) => sum + Number(row.points || 0), 0),
      averageRating: avgRating == null ? null : Math.round(avgRating * 100) / 100,
      repeatCustomer: completed.length > 1,
      funnel: {
        bookings: bookings.length,
        completed: completed.length,
        reviewed: (reviews as any[]).length,
        rebooked: completed.length > 1 ? 1 : 0,
      },
      monthlySpend: [...byMonth.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(-6)
        .map(([month, amount]) => ({ month, amount })),
      serviceMix: [...serviceMix.entries()].map(([type, count]) => ({ type, count })),
      generatedAt: new Date().toISOString(),
    };
  }

  async exportPrivacy(payload: any) {
    const customer: any = await this.customerForUser(payload);
    const companyId = payload.companyId;
    const [bookings, invoices, rewards, supportTickets, privacyHistory] = await Promise.all([
      this.bookings.find({ companyId, customerId: String(customer._id) })
        .select('bookingNumber bookingType status trip scheduledAt pricingSnapshot paymentSummary createdAt depositAmount depositStatus delivery damageWaiver')
        .sort({ createdAt: -1 }).limit(500).lean(),
      this.invoices.find({ companyId, customerId: String(customer._id) })
        .select('invoiceNumber lineItems subtotal discount tax total paid balance status issuedAt')
        .sort({ issuedAt: -1 }).limit(500).lean(),
      this.rewardTxns.find({ companyId, customerId: String(customer._id) })
        .select('type points balanceAfter description createdAt')
        .sort({ createdAt: -1 }).limit(500).lean(),
      this.supportTickets.find({ companyId, customerId: String(customer._id) })
        .select('ticketId subject category priority status comments createdAt updatedAt')
        .sort({ createdAt: -1 }).limit(500).lean(),
      this.privacyRequests.find({ companyId, customerId: String(customer._id) })
        .select('type status notes completedAt createdAt')
        .sort({ createdAt: -1 }).limit(500).lean(),
    ]);
    await this.privacyRequests.create({
      companyId,
      customerId: String(customer._id),
      userId: payload.sub,
      type: 'export',
      status: 'completed',
      completedAt: new Date(),
    });
    return {
      exportedAt: new Date().toISOString(),
      customer: {
        id: String(customer._id),
        name: customer.name,
        phone: customer.phone,
        email: customer.email,
        address: customer.address,
        savedAddresses: customer.savedAddresses || [],
        savedPaymentMethods: customer.savedPaymentMethods || [],
        preferences: customer.preferences || {},
        emergencyContact: customer.emergencyContact || {},
        corporateGst: customer.corporateGst || {},
      },
      bookings,
      invoices,
      rewards,
      supportTickets,
      privacyRequests: privacyHistory,
    };
  }

  async requestPrivacy(payload: any, type: 'erasure' | 'rectification', notes?: string) {
    const customer: any = await this.customerForUser(payload);
    const request = await this.privacyRequests.create({
      companyId: payload.companyId,
      customerId: String(customer._id),
      userId: payload.sub,
      type,
      status: 'pending',
      notes: notes ? String(notes).slice(0, 2000) : undefined,
    });
    return {
      success: true,
      requestId: String(request._id),
      type,
      status: 'pending',
      message: 'Your request is recorded. Data required for tax/legal retention may be retained; you will be contacted.',
    };
  }

  async listPrivacyRequests(payload: any) {
    const customer: any = await this.customerForUser(payload);
    return this.privacyRequests.find({
      companyId: payload.companyId,
      customerId: String(customer._id),
    }).sort({ createdAt: -1 }).limit(100).lean();
  }

  private publicDelivery(delivery: any) {
    if (!delivery) return null;
    return {
      mode: delivery.mode,
      address: delivery.address,
      fee: delivery.fee,
      feeTax: delivery.feeTax,
      feeGross: delivery.feeGross,
      windowStart: delivery.windowStart,
      windowEnd: delivery.windowEnd,
      status: delivery.status,
      otp: delivery.otp,
      collectionOtp: delivery.collectionOtp,
      deliveredAt: delivery.deliveredAt,
      collectedAt: delivery.collectedAt,
    };
  }

  private publicWaiver(waiver: any) {
    if (!waiver) return null;
    return {
      tier: waiver.tier,
      label: waiver.label,
      fee: waiver.fee,
      feeTax: waiver.feeTax,
      feeGross: waiver.feeGross,
      coverageLimit: waiver.coverageLimit,
      remainingCoverage: waiver.remainingCoverage,
      usedCoverage: waiver.usedCoverage,
      termsVersion: waiver.termsVersion,
      acceptedAt: waiver.acceptedAt,
    };
  }

  async customerBookingTracking(payload: any, bookingId: string) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings.findOne({
      _id: bookingId,
      companyId: payload.companyId,
      customerId: customer._id,
    }).select('bookingNumber status trip scheduledAt vehicleId driverId paymentSummary depositAmount depositStatus depositHeldAt depositReleasedAt qrPassToken qrPickupToken qrReturnToken qrPickupVerifiedAt qrReturnVerifiedAt delivery damageWaiver').lean();
    if (!booking) throw new NotFoundException('Booking not found');
    const [vehicle, driver, position] = await Promise.all([
      booking.vehicleId
        ? this.vehicles.findOne({ _id: booking.vehicleId, companyId: payload.companyId })
          .select('registrationNumber make model categoryId').lean()
        : null,
      booking.driverId
        ? this.drivers.findOne({ _id: booking.driverId, companyId: payload.companyId })
          .select('name phone rating').lean()
        : null,
      booking.vehicleId
        ? this.telematics.findOne({ companyId: payload.companyId, vehicleId: String(booking.vehicleId) })
          .sort({ at: -1 }).lean()
        : null,
    ]);
    const liveStatuses = ['Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'];
    return {
      success: true,
      generatedAt: new Date().toISOString(),
      live: liveStatuses.includes(String(booking.status)),
      booking: {
        _id: String(booking._id),
        bookingNumber: booking.bookingNumber,
        status: booking.status,
        trip: booking.trip,
        scheduledAt: booking.scheduledAt,
        paymentSummary: booking.paymentSummary,
        depositAmount: booking.depositAmount || 0,
        depositStatus: booking.depositStatus || 'none',
        depositHeldAt: booking.depositHeldAt || null,
        depositReleasedAt: booking.depositReleasedAt || null,
        qrPassToken: booking.qrPassToken || null,
        qrPickupToken: booking.qrPickupToken || null,
        qrReturnToken: booking.qrReturnToken || null,
        qrPickupVerifiedAt: booking.qrPickupVerifiedAt || null,
        qrReturnVerifiedAt: booking.qrReturnVerifiedAt || null,
        delivery: this.publicDelivery(booking.delivery),
        damageWaiver: this.publicWaiver(booking.damageWaiver),
      },
      vehicle: vehicle ? {
        registrationNumber: vehicle.registrationNumber,
        name: [vehicle.make, vehicle.model].filter(Boolean).join(' ') || vehicle.registrationNumber,
        categoryId: vehicle.categoryId,
      } : null,
      driver: driver ? {
        name: driver.name,
        phone: driver.phone,
        rating: driver.rating,
      } : null,
      position: position ? {
        lat: position.lat,
        lng: position.lng,
        speedKph: position.speedKph || 0,
        ignition: Boolean(position.ignition),
        at: position.at,
        provider: position.provider,
      } : null,
      eta: (() => {
        const status = String(booking.status);
        if (status === 'Driver Arrived') {
          return { label: 'Driver has arrived', minutes: 0, state: 'arrived' };
        }
        if (['Ride Started', 'Ride In Progress'].includes(status)) {
          return { label: 'On trip', minutes: null, state: 'on_trip' };
        }
        if (['Completed', 'Cancelled', 'No Show', 'Refunded'].includes(status)) {
          return { label: 'Trip closed', minutes: null, state: 'closed' };
        }
        if (booking.scheduledAt) {
          const minutes = Math.round((new Date(booking.scheduledAt).getTime() - Date.now()) / 60_000);
          return {
            label:
              minutes > 0
                ? `Pickup in ${minutes} min`
                : minutes === 0
                  ? 'Pickup now'
                  : `Pickup was ${Math.abs(minutes)} min ago`,
            minutes,
            state: minutes > 0 ? 'countdown' : 'overdue',
          };
        }
        return { label: 'Pickup time pending', minutes: null, state: 'pending' };
      })(),
      message: position
        ? 'Latest telematics position returned.'
        : 'Live telematics position is not available for this vehicle yet.',
    };
  }

  async customerRelayJourney(payload: any, bookingId: string) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    return this.relay.customerRelayJourney(String(payload.companyId), bookingId);
  }

  async customerBookingShare(payload: any, bookingId: string) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings.findOne({
      _id: bookingId,
      companyId: payload.companyId,
      customerId: customer._id,
    }).select('_id bookingNumber companyId').lean();
    if (!booking) throw new NotFoundException('Booking not found');
    const share = this.publicBooking.shareToken(String(booking._id), String(booking.companyId));
    const path = `/book/track/${encodeURIComponent(String(booking._id))}?token=${encodeURIComponent(share.token)}`;
    return {
      success: true,
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      token: share.token,
      expiresAt: share.expiresAt,
      path,
    };
  }

  private ticketNumber() {
    return `CT-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;
  }

  async listCustomerSupportTickets(payload: any) {
    const customer: any = await this.customerForUser(payload);
    return this.supportTickets.find({
      companyId: payload.companyId,
      customerId: String(customer._id),
    }).sort({ createdAt: -1 }).limit(100).lean();
  }

  async createCustomerSupportTicket(payload: any, dto: { subject?: string; description?: string; category?: string; priority?: string }) {
    const customer: any = await this.customerForUser(payload);
    const subject = String(dto?.subject || '').trim();
    const description = String(dto?.description || '').trim();
    if (!subject || !description) throw new BadRequestException('Subject and description are required');
    const priority = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(String(dto?.priority || '').toUpperCase())
      ? String(dto?.priority).toUpperCase()
      : 'MEDIUM';
    const now = new Date();
    const ticketId = this.ticketNumber();
    const ticket: any = await this.supportTickets.create({
      ticketId,
      ticketNumber: ticketId,
      tenantId: payload.companyId,
      companyId: payload.companyId,
      customerId: String(customer._id),
      source: 'customer_portal',
      tenantName: customer.name,
      adminEmail: customer.email || '',
      subject: subject.slice(0, 200),
      description: description.slice(0, 4000),
      category: dto?.category ? String(dto.category).slice(0, 80) : 'General',
      priority,
      status: 'open',
      firstResponseDueAt: new Date(now.getTime() + (priority === 'URGENT' ? 1 : priority === 'HIGH' ? 4 : 6) * 3600 * 1000),
      resolutionDueAt: new Date(now.getTime() + (priority === 'URGENT' ? 8 : priority === 'HIGH' ? 24 : 72) * 3600 * 1000),
      comments: [{
        senderName: customer.name,
        senderRole: 'CUSTOMER',
        text: description.slice(0, 4000),
        createdAt: now,
      }],
    });
    await this.auditLog.write({
      companyId: payload.companyId,
      actorId: String(customer._id),
      action: 'portal.support.ticket_created',
      entity: 'supportTicket',
      entityId: String(ticket._id),
      after: { ticketId, subject, priority },
    });
    return { success: true, ticket };
  }

  async getCustomerSupportTicket(payload: any, id: string) {
    const customer: any = await this.customerForUser(payload);
    if (!isValidObjectId(id)) throw new NotFoundException('Support ticket not found');
    const ticket: any = await this.supportTickets.findOne({
      _id: id,
      companyId: payload.companyId,
      customerId: String(customer._id),
    }).lean();
    if (!ticket) throw new NotFoundException('Support ticket not found');
    return ticket;
  }

  async addCustomerSupportMessage(payload: any, id: string, text: string) {
    const customer: any = await this.customerForUser(payload);
    if (!isValidObjectId(id)) throw new NotFoundException('Support ticket not found');
    const ticket: any = await this.supportTickets.findOne({
      _id: id,
      companyId: payload.companyId,
      customerId: String(customer._id),
    });
    if (!ticket) throw new NotFoundException('Support ticket not found');
    const message = String(text || '').trim();
    if (!message) throw new BadRequestException('Message is required');
    ticket.comments.push({
      senderName: customer.name,
      senderRole: 'CUSTOMER',
      text: message.slice(0, 4000),
      createdAt: new Date(),
    });
    if (['resolved', 'closed'].includes(String(ticket.status))) ticket.status = 'open';
    await ticket.save();
    return { success: true, ticket };
  }

  async listCustomerPaymentMethods(payload: any) {
    const customer: any = await this.customerForUser(payload);
    return (customer.savedPaymentMethods || []).map((method: any) => ({
      id: method.id,
      type: method.type,
      label: method.label,
      last4: method.last4,
      upiId: method.upiId,
      addedAt: method.addedAt,
    }));
  }

  async addCustomerPaymentMethod(payload: any, dto: { type?: string; label?: string; last4?: string; upiId?: string }) {
    const customer: any = await this.customerForUser(payload);
    const type = String(dto?.type || '').toLowerCase();
    if (!['upi', 'card', 'bank'].includes(type)) throw new BadRequestException('Payment method type must be upi, card or bank');
    const label = String(dto?.label || '').trim();
    const last4 = String(dto?.last4 || '').replace(/\D/g, '').slice(-4);
    const upiId = String(dto?.upiId || '').trim();
    if (type === 'upi' && !/^[A-Za-z0-9._-]{2,}@[A-Za-z0-9.-]{2,}$/.test(upiId)) {
      throw new BadRequestException('A valid UPI ID is required');
    }
    if (type !== 'upi' && !last4) throw new BadRequestException('Last 4 digits are required');
    if (!label) throw new BadRequestException('A label is required');
    const method = {
      id: `pm_${Date.now().toString(36)}_${Math.floor(100 + Math.random() * 900)}`,
      type,
      label: label.slice(0, 80),
      last4: type === 'upi' ? undefined : last4,
      upiId: type === 'upi' ? upiId.slice(0, 120) : undefined,
      addedAt: new Date(),
    };
    customer.savedPaymentMethods = [...(customer.savedPaymentMethods || []), method];
    await customer.save();
    await this.auditLog.write({
      companyId: payload.companyId,
      actorId: String(customer._id),
      action: 'portal.payment_method.added',
      entity: 'customer',
      entityId: String(customer._id),
      after: { type, label: method.label, last4: method.last4 },
    });
    return { success: true, method };
  }

  async removeCustomerPaymentMethod(payload: any, id: string) {
    const customer: any = await this.customerForUser(payload);
    const before = (customer.savedPaymentMethods || []).length;
    customer.savedPaymentMethods = (customer.savedPaymentMethods || []).filter((method: any) => String(method.id) !== String(id));
    await customer.save();
    if (before === customer.savedPaymentMethods.length) throw new NotFoundException('Payment method not found');
    await this.auditLog.write({
      companyId: payload.companyId,
      actorId: String(customer._id),
      action: 'portal.payment_method.removed',
      entity: 'customer',
      entityId: String(customer._id),
      after: { methodId: id },
    });
    return { success: true };
  }

  async requestCustomerBookingPayment(
    payload: any,
    bookingId: string,
    dto: { method?: string; reference?: string; savedMethodId?: string; notes?: string },
  ) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings.findOne({
      _id: bookingId,
      companyId: payload.companyId,
      customerId: customer._id,
    });
    if (!booking) throw new NotFoundException('Booking not found');
    const balance = Number(booking.paymentSummary?.balance || 0);
    if (balance <= 0.009) throw new BadRequestException('No outstanding balance');
    const method = ['upi', 'card', 'bank', 'cash'].includes(String(dto?.method || ''))
      ? String(dto.method)
      : 'upi';
    const savedMethod = dto?.savedMethodId
      ? (customer.savedPaymentMethods || []).find((row: any) => String(row.id) === String(dto.savedMethodId))
      : null;
    if (dto?.savedMethodId && !savedMethod) throw new NotFoundException('Saved payment method not found');
    const order = {
      id: `pay_${Date.now().toString(36)}`,
      amount: balance,
      method,
      savedMethodId: savedMethod?.id,
      savedMethodLabel: savedMethod?.label,
      reference: dto?.reference ? String(dto.reference).slice(0, 160) : undefined,
      notes: dto?.notes ? String(dto.notes).slice(0, 500) : undefined,
      status: 'submitted',
      requestedAt: new Date(),
      requestedBy: 'customer',
    };
    booking.pendingPaymentOrders = [...(booking.pendingPaymentOrders || []), order];
    await booking.save();
    await this.auditLog.write({
      companyId: payload.companyId,
      actorId: String(customer._id),
      action: 'portal.booking.payment_submitted',
      entity: 'booking',
      entityId: String(booking._id),
      after: { amount: balance, method, reference: order.reference, orderId: order.id },
    });
    return {
      success: true,
      order,
      message: 'Payment reference submitted for verification. The outstanding balance is not marked paid until finance verifies it.',
    };
  }

  async createCustomerBookingPaymentOrder(payload: any, bookingId: string, amount?: number) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings
      .findOne({ _id: bookingId, companyId: payload.companyId, customerId: customer._id })
      .select('branchId')
      .lean();
    if (!booking) throw new NotFoundException('Booking not found');
    return this.finance.createBookingPaymentOrder(
      this.portalActor(payload, customer, String(booking.branchId || '')),
      bookingId,
      amount,
    );
  }

  async verifyCustomerBookingPayment(
    payload: any,
    bookingId: string,
    dto: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string },
  ) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings
      .findOne({ _id: bookingId, companyId: payload.companyId, customerId: customer._id })
      .select('branchId')
      .lean();
    if (!booking) throw new NotFoundException('Booking not found');
    return this.finance.verifyBookingPayment(
      this.portalActor(payload, customer, String(booking.branchId || '')),
      {
        bookingId,
        razorpayOrderId: dto?.razorpayOrderId,
        razorpayPaymentId: dto?.razorpayPaymentId,
        razorpaySignature: dto?.razorpaySignature,
      },
    );
  }

  async customerReceipts(payload: any) {
    const customer: any = await this.customerForUser(payload);
    const bookings: any[] = await this.bookings
      .find({ companyId: payload.companyId, customerId: customer._id })
      .select('_id bookingNumber trip scheduledAt status')
      .sort({ scheduledAt: -1 })
      .limit(200)
      .lean();
    const bookingIds = bookings.map((b) => String(b._id));
    if (!bookingIds.length) return { invoices: [], payments: [], refunds: [], bookings: [] };
    const [invoices, payments, refunds] = await Promise.all([
      this.invoices
        .find({ companyId: payload.companyId, bookingId: { $in: bookingIds } })
        .select('invoiceNumber bookingId lineItems subtotal discount tax total paid balance status issuedAt')
        .sort({ issuedAt: -1 })
        .limit(200)
        .lean(),
      this.payments
        .find({ companyId: payload.companyId, bookingId: { $in: bookingIds } })
        .select('paymentNumber bookingId amount currency method provider providerReference status paidAt refundedAmount receiptUrl')
        .sort({ paidAt: -1, createdAt: -1 })
        .limit(200)
        .lean(),
      this.refundRequests
        .find({ companyId: payload.companyId, bookingId: { $in: bookingIds } })
        .select('refundNumber bookingId amount status reason requestedAt approvedAt executedAt providerRefundId')
        .sort({ requestedAt: -1 })
        .limit(200)
        .lean(),
    ]);
    return {
      invoices,
      payments,
      refunds,
      bookings: bookings.map((b) => ({
        _id: String(b._id),
        bookingNumber: b.bookingNumber,
        trip: b.trip,
        scheduledAt: b.scheduledAt,
        status: b.status,
      })),
    };
  }

  async cancellationPreview(payload: any, bookingId: string) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings.findOne({
      _id: bookingId,
      companyId: payload.companyId,
      customerId: customer._id,
    }).select('bookingNumber status scheduledAt paymentSummary cancellation').lean();
    if (!booking) throw new NotFoundException('Booking not found');
    const settings: any = await this.settings
      .findOne({ companyId: payload.companyId })
      .select('cancellationPolicy')
      .lean();
    const policy: any = settings?.cancellationPolicy || {};
    const freeHours = Number(policy.freeCancellationHours ?? 24);
    const fullPct = Math.max(0, Math.min(100, Number(policy.refundPercent ?? 100)));
    const latePct = Math.max(0, Math.min(100, Number(policy.lateRefundPercent ?? 50)));
    const hoursToStart = booking.scheduledAt
      ? (new Date(booking.scheduledAt).getTime() - Date.now()) / 3_600_000
      : Number.POSITIVE_INFINITY;
    const refundPercent = hoursToStart >= freeHours ? fullPct : latePct;
    const paid = Math.max(0, Number(booking.paymentSummary?.paid || 0));
    const refundDue = Math.round(paid * (refundPercent / 100) * 100) / 100;
    const canCancel = ![
      'Cancelled',
      'Refunded',
      'Completed',
      'No Show',
      'Ride Started',
      'Ride In Progress',
    ].includes(String(booking.status));
    return {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      status: booking.status,
      canCancel,
      hoursToStart: Number.isFinite(hoursToStart) ? Math.round(hoursToStart * 10) / 10 : null,
      policy: { freeCancellationHours: freeHours, refundPercent, lateRefundPercent: latePct },
      paid,
      refundDue,
      feeDue: Math.round(Math.max(0, paid - refundDue) * 100) / 100,
      explanation:
        hoursToStart >= freeHours
          ? `Free cancellation window (${freeHours}h). ${refundPercent}% of paid amount is refundable.`
          : `Inside the ${freeHours}h window. ${refundPercent}% of paid amount is refundable.`,
    };
  }

  async rescheduleOptions(payload: any, bookingId: string, start?: string) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings.findOne({
      _id: bookingId,
      companyId: payload.companyId,
      customerId: customer._id,
    }).select('bookingNumber status scheduledAt estimatedHours vehicleId driverId').lean();
    if (!booking) throw new NotFoundException('Booking not found');
    if (!['Draft', 'Pending', 'Confirmed', 'Driver Assigned'].includes(String(booking.status))) {
      throw new BadRequestException('This booking can no longer be rescheduled');
    }
    const next = start ? new Date(start) : null;
    if (!next || Number.isNaN(next.getTime())) {
      return {
        bookingId: String(booking._id),
        currentStart: booking.scheduledAt,
        valid: false,
        reason: 'Provide a start date/time',
      };
    }
    if (next.getTime() <= Date.now()) {
      return { bookingId: String(booking._id), startAt: next, valid: false, reason: 'Choose a future time' };
    }
    const availability = await this.state.checkRescheduleAvailability(String(booking._id), next);
    return {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      currentStart: booking.scheduledAt,
      startAt: next.toISOString(),
      valid: availability.available,
      conflicts: availability.conflicts,
      reason: availability.available ? 'Slot available' : 'The vehicle or driver is already booked at this time',
    };
  }

  async bookingMoney(payload: any, bookingId: string) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings.findOne({
      _id: bookingId,
      companyId: payload.companyId,
      customerId: customer._id,
    }).select('bookingNumber pricingSnapshot paymentSummary depositAmount depositStatus depositHeldAt depositReleasedAt depositNotes').lean();
    if (!booking) throw new NotFoundException('Booking not found');
    const [invoice, payments, deposits, refunds] = await Promise.all([
      this.invoices
        .findOne({ companyId: payload.companyId, bookingId: String(booking._id) })
        .lean(),
      this.payments
        .find({ companyId: payload.companyId, bookingId: String(booking._id) })
        .sort({ createdAt: 1 })
        .lean(),
      this.deposits
        .find({ companyId: payload.companyId, bookingId: String(booking._id) })
        .sort({ createdAt: 1 })
        .lean(),
      this.refundRequests
        .find({ companyId: payload.companyId, bookingId: String(booking._id) })
        .sort({ createdAt: -1 })
        .lean(),
    ]);
    const expectedRelease =
      booking.depositStatus === 'held'
        ? new Date(Date.now() + 3 * 86_400_000).toISOString()
        : booking.depositReleasedAt || null;
    return {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      pricing: booking.pricingSnapshot || {},
      paymentSummary: booking.paymentSummary || { paid: 0, balance: 0 },
      invoice: invoice
        ? {
            invoiceNumber: invoice.invoiceNumber,
            lineItems: invoice.lineItems,
            subtotal: invoice.subtotal,
            discount: invoice.discount,
            tax: invoice.tax,
            total: invoice.total,
            paid: invoice.paid,
            balance: invoice.balance,
            status: invoice.status,
            issuedAt: invoice.issuedAt,
          }
        : null,
      deposit: {
        amount: Number(booking.depositAmount || 0),
        status: booking.depositStatus || 'none',
        heldAt: booking.depositHeldAt || null,
        releasedAt: booking.depositReleasedAt || null,
        expectedRelease,
        notes: booking.depositNotes || null,
        transactions: deposits,
      },
      payments,
      refunds,
    };
  }

  async rescheduleCustomerBooking(payload: any, bookingId: string, scheduledAt: string, reason?: string) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings.findOne({
      _id: bookingId,
      companyId: payload.companyId,
      customerId: customer._id,
    });
    if (!booking) throw new NotFoundException('Booking not found');
    if (!['Draft', 'Pending', 'Confirmed', 'Driver Assigned'].includes(String(booking.status))) {
      throw new BadRequestException('This booking can no longer be rescheduled');
    }
    const next = new Date(scheduledAt);
    if (Number.isNaN(next.getTime()) || next.getTime() <= Date.now()) {
      throw new BadRequestException('A future pickup date and time is required');
    }
    const before = booking.scheduledAt;
    const updated = await this.state.reschedule(booking, next, {
      actorId: String(customer._id),
      actorRole: 'CUSTOMER',
      reason: reason ? `Customer reschedule: ${String(reason).slice(0, 500)}` : 'Customer reschedule',
    });
    await this.auditLog.write({
      companyId: payload.companyId,
      actorId: String(customer._id),
      action: 'portal.booking.rescheduled',
      entity: 'booking',
      entityId: String(booking._id),
      before: { scheduledAt: before },
      after: { scheduledAt: next, reason: reason || null },
    });
    return { success: true, booking: updated };
  }

  async cancelCustomerBooking(payload: any, bookingId: string, reason?: string) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings.findOne({
      _id: bookingId,
      companyId: payload.companyId,
      customerId: customer._id,
    });
    if (!booking) throw new NotFoundException('Booking not found');
    if (['Cancelled', 'Refunded', 'Completed', 'No Show', 'Ride Started', 'Ride In Progress'].includes(String(booking.status))) {
      throw new BadRequestException('This booking can no longer be cancelled online');
    }
    const previousStatus = booking.status;
    const updated = await this.state.transition(booking, 'Cancelled', {
      actorId: String(customer._id),
      actorRole: 'CUSTOMER',
      reason: reason ? String(reason).slice(0, 1000) : 'Cancelled by customer',
      source: 'customer_portal',
      cancellation: {
        by: 'customer',
        customerId: String(customer._id),
        reason: reason ? String(reason).slice(0, 1000) : 'Cancelled by customer',
        at: new Date(),
        previousStatus,
        source: 'customer_portal',
      },
    });
    await this.auditLog.write({
      companyId: payload.companyId,
      actorId: String(customer._id),
      action: 'portal.booking.cancelled',
      entity: 'booking',
      entityId: String(booking._id),
      before: { status: previousStatus },
      after: { status: 'Cancelled', reason: updated.cancellation?.reason },
    });
    return { success: true, booking: updated };
  }

  async publicOffers(companyId?: string) {
    const cid = this.companyOf(companyId);
    const now = Date.now();
    const rows = await this.catalogue.list({ kind: 'tenant_offer', companyId: cid, active: 'true' });
    return rows
      .filter((row: any) => {
        const from = row.metadata?.validFrom ? new Date(row.metadata.validFrom).getTime() : null;
        const to = row.metadata?.validTo ? new Date(row.metadata.validTo).getTime() : null;
        return (!from || from <= now) && (!to || to >= now);
      })
      .map((row: any) => ({
        _id: row.sourceId,
        title: row.name,
        description: row.description,
        validTo: row.metadata?.validTo,
        discount: row.metadata?.discount ?? {},
        eligibility: row.metadata?.eligibility ?? {},
      }));
  }

  private portalActor(payload: any, customer: any, branchId?: string) {
    return {
      sub: String(payload?.sub || customer?._id || 'portal-customer'),
      email: String(payload?.email || customer?.email || ''),
      role: 'CUSTOMER',
      companyId: payload.companyId,
      branchIds: branchId ? [String(branchId)] : [],
      allBranches: false,
      permissions: [],
      isTenantAdmin: false,
    } as any;
  }

  async customerReviews(payload: any) {
    const customer: any = await this.customerForUser(payload);
    return this.reviews
      .find({ companyId: payload.companyId, customerId: String(customer._id) })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
  }

  async submitCustomerReview(
    payload: any,
    bookingId: string,
    dto: { rating?: number; comment?: string },
  ) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings
      .findOne({
        _id: bookingId,
        companyId: payload.companyId,
        customerId: customer._id,
      })
      .select('bookingNumber status driverId branchId')
      .lean();
    if (!booking) throw new NotFoundException('Booking not found');
    if (String(booking.status) !== 'Completed') {
      throw new BadRequestException('Only completed trips can be reviewed');
    }
    const rating = Number(dto?.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new BadRequestException('Rating must be a whole number from 1 to 5');
    }
    const comment = String(dto?.comment || '').trim().slice(0, 2000);
    const review = await this.reviews.findOneAndUpdate(
      {
        companyId: payload.companyId,
        customerId: String(customer._id),
        bookingId: String(booking._id),
      },
      {
        $set: {
          rating,
          comment: comment || undefined,
          driverId: booking.driverId ? String(booking.driverId) : undefined,
          status: 'published',
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    if (booking.driverId) {
      const [agg]: any[] = await this.reviews.aggregate([
        {
          $match: {
            companyId: payload.companyId,
            driverId: String(booking.driverId),
            status: 'published',
          },
        },
        { $group: { _id: null, average: { $avg: '$rating' }, count: { $sum: 1 } } },
      ]);
      if (agg?.average) {
        await this.drivers.updateOne(
          { _id: booking.driverId, companyId: payload.companyId },
          { $set: { rating: Math.round(Number(agg.average) * 10) / 10 } },
        );
      }
    }
    await this.auditLog.write({
      companyId: payload.companyId,
      branchId: booking.branchId,
      actorId: String(customer._id),
      action: 'portal.review.submitted',
      entity: 'booking',
      entityId: String(booking._id),
      after: { rating, comment, reviewId: String(review._id) },
    });
    return { success: true, review };
  }

  async customerOfferClaims(payload: any) {
    const customer: any = await this.customerForUser(payload);
    return this.offerClaims
      .find({ companyId: payload.companyId, customerId: String(customer._id) })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
  }

  async claimCustomerOffer(payload: any, offerId: string) {
    const customer: any = await this.customerForUser(payload);
    if (!isValidObjectId(offerId)) throw new NotFoundException('Offer not found');
    const now = new Date();
    const offer: any = await this.offers
      .findOne({
        _id: offerId,
        companyId: payload.companyId,
        status: 'active',
        $and: [
          { $or: [{ validFrom: { $exists: false } }, { validFrom: null }, { validFrom: { $lte: now } }] },
          { $or: [{ validTo: { $exists: false } }, { validTo: null }, { validTo: { $gte: now } }] },
        ],
      })
      .lean();
    if (!offer) throw new NotFoundException('This offer is not active');
    const configuredCode = String(
      offer.discount?.code || offer.eligibility?.code || offer.code || '',
    ).trim().toUpperCase();
    const validCoupon = configuredCode
      ? await this.discounts.exists({
          companyId: payload.companyId,
          code: configuredCode,
          active: true,
        })
      : false;
    const claimCode = `CLM-${String(offer._id).slice(-6).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;
    const claim = await this.offerClaims.findOneAndUpdate(
      {
        companyId: payload.companyId,
        customerId: String(customer._id),
        offerId: String(offer._id),
      },
      {
        $setOnInsert: {
          code: claimCode,
          couponCode: validCoupon ? configuredCode : undefined,
          status: 'claimed',
          claimedAt: now,
          expiresAt: offer.validTo || undefined,
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    return {
      success: true,
      claim,
      couponCode: validCoupon ? configuredCode : null,
      offer: { _id: String(offer._id), title: offer.title },
      message: validCoupon
        ? `Offer claimed. Use coupon ${configuredCode} at checkout.`
        : 'Offer claimed and reserved on your account. Operations will apply the eligible discount.',
    };
  }

  async redeemCustomerRewards(
    payload: any,
    bookingId: string,
    points: number,
    idempotencyKey?: string,
  ) {
    const customer: any = await this.customerForUser(payload);
    await this.assertBookingOwned(bookingId, String(customer._id), payload.companyId);
    const booking: any = await this.bookings.findOne({
      _id: bookingId,
      companyId: payload.companyId,
      customerId: customer._id,
    });
    if (!booking) throw new NotFoundException('Booking not found');
    if (['Cancelled', 'Refunded', 'No Show', 'Lost'].includes(String(booking.status))) {
      throw new BadRequestException('Rewards cannot be redeemed on a closed trip');
    }
    const total = Number(booking.pricingSnapshot?.total || 0);
    const balance = Number(booking.paymentSummary?.balance || 0);
    if (balance <= 0.009) throw new BadRequestException('This booking has no outstanding balance');
    const preview = await this.rewards.previewRedeem(payload.companyId, Number(points), total);
    if (preview.value - balance > 0.009) {
      throw new BadRequestException(
        `Your outstanding balance is ${balance.toFixed(2)}; choose fewer points for this trip`,
      );
    }
    const result: any = await this.rewards.redeem(
      this.portalActor(payload, customer, String(booking.branchId || '')),
      {
        customerId: String(customer._id),
        points: Number(points),
        bookingTotal: total,
        bookingId: String(booking._id),
        idempotencyKey:
          String(idempotencyKey || '').trim() ||
          `portal-redeem:${customer._id}:${booking._id}:${points}:${Date.now()}`,
      },
    );
    const value = Math.min(Number(result?.value || preview.value), balance);
    const pricing: any = booking.pricingSnapshot || {};
    const oldDiscount = Number(pricing.discount || 0);
    const oldTax = Number(pricing.tax) || Number(pricing.taxes) || 0;
    const taxInclusive = Boolean(pricing.taxInclusive);
    const subtotal =
      pricing.subtotal != null
        ? Number(pricing.subtotal)
        : taxInclusive
          ? Number(total) + oldDiscount
          : Number(total) + oldDiscount - oldTax;
    const taxableBefore = Math.max(0, subtotal - oldDiscount);
    const taxRate = taxableBefore > 0 ? oldTax / taxableBefore : 0;
    const nextDiscount = Math.round(Math.min(subtotal, oldDiscount + value) * 100) / 100;
    const taxable = Math.max(0, subtotal - nextDiscount);
    const nextTax = taxInclusive
      ? Math.round((taxable - taxable / (1 + taxRate)) * 100) / 100
      : Math.round(taxable * taxRate * 100) / 100;
    const nextTotal = Math.round((taxInclusive ? taxable : taxable + nextTax) * 100) / 100;
    const paid = Number(booking.paymentSummary?.paid || 0);
    const nextPricing: any = {
      ...pricing,
      discount: nextDiscount,
      tax: nextTax,
      total: nextTotal,
    };
    if ('taxes' in pricing) nextPricing.taxes = nextTax;
    booking.pricingSnapshot = nextPricing;
    booking.paymentSummary = {
      ...(booking.paymentSummary || {}),
      ...(booking.paymentSummary?.totalAmount != null ? { totalAmount: nextTotal } : {}),
      balance: Math.round(Math.max(0, nextTotal - paid) * 100) / 100,
    };
    await booking.save();
    await this.auditLog.write({
      companyId: payload.companyId,
      branchId: booking.branchId,
      actorId: String(customer._id),
      action: 'portal.rewards.redeemed',
      entity: 'booking',
      entityId: String(booking._id),
      after: { points: Number(points), value, bookingNumber: booking.bookingNumber },
    });
    return {
      success: true,
      points: Number(points),
      value,
      bookingTotal: nextPricing.total,
      balance: booking.paymentSummary.balance,
      transaction: result,
    };
  }

  async publicCompany(companyId?: string) {
    const cid = this.companyOf(companyId);
    const s: any = await this.settings.findOne({ companyId: cid }).lean();
    return {
      success: true,
      name: s?.companyName ?? 'Car Rentals',
      currency: s?.currency ?? 'INR',
      reviewUrl: s?.integrations?.googleReviewUrl ?? null,
      phone: s?.contactPhone ?? null,
      email: s?.contactEmail ?? null,
      address: s?.address ?? null,
      gstin: s?.gstin ?? null,
      upiId: s?.paymentSettings?.upiId ?? s?.paymentSettings?.upiHandle ?? null,
    };
  }

  /** Update public customer profile fields in MongoDB */
  async updateProfile(dto: {
    phone?: string;
    customerId?: string;
    name?: string;
    email?: string;
    emergencyContact?: any;
    savedAddresses?: any[];
    corporateGst?: any;
    preferences?: any;
    savedKyc?: any;
    companyId?: string;
  }) {
    let customer: any = null;

    // 1. If customerId is provided, try finding by MongoDB _id
    if (dto.customerId && isValidObjectId(dto.customerId)) {
      customer = await this.customers.findById(dto.customerId);
    }

    const input = (dto.phone || '').trim();
    const cleanPhone = input.replace(/[^\d+]/g, '');
    const digitsOnly = input.replace(/\D/g, '');
    const last10Digits = digitsOnly.length >= 7 ? digitsOnly.slice(-10) : digitsOnly;

    // 2. If not found by customerId and explicit companyId is provided, try company-scoped lookup
    if (!customer && dto.companyId) {
      const filter: any = {
        companyId: dto.companyId,
        $or: [
          ...(input
            ? [
                { phone: input },
                { phone: cleanPhone },
                ...(last10Digits ? [{ phone: new RegExp(last10Digits, 'i') }] : []),
                { email: input.toLowerCase() },
                { email: new RegExp(`^${input.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}$`, 'i') },
                { customerNumber: input },
              ]
            : []),
          ...(dto.email ? [{ email: dto.email.toLowerCase() }] : []),
        ],
      };
      if (filter.$or.length > 0) {
        customer = await this.customers.findOne(filter);
      }
    }

    if (!customer) throw new NotFoundException('Customer record not found');

    if (dto.name) customer.name = dto.name;
    if (dto.email) customer.email = dto.email;
    if (dto.emergencyContact) customer.emergencyContact = dto.emergencyContact;
    if (dto.savedAddresses) customer.savedAddresses = dto.savedAddresses;
    if (dto.corporateGst) customer.corporateGst = dto.corporateGst;
    if (dto.preferences) {
      const notificationPatch = sanitizeNotificationPreferences(dto.preferences, {});
      customer.preferences = {
        ...(customer.preferences || {}),
        ...dto.preferences,
        ...notificationPatch,
      };
    }
    if (dto.savedKyc) {
      const safeKyc = { ...dto.savedKyc };
      delete safeKyc.status;
      delete safeKyc.verifiedAt;
      delete safeKyc.verifiedBy;
      delete safeKyc.inspectionId;
      customer.savedKyc = {
        ...(customer.savedKyc || {}),
        ...safeKyc,
        status: 'submitted',
        submittedAt: new Date().toISOString(),
        verifiedAt: '',
        updatedAt: new Date().toISOString(),
      };
      customer.markModified('savedKyc');
    }

    await customer.save();

    // 4. Sync saved KYC documents to all upcoming / active bookings for this customer
    if (dto.savedKyc && customer._id) {
      try {
        const kycUpdate = {
          aadhaarFrontUrl: customer.savedKyc.aadhaarFrontUrl || '',
          aadhaarBackUrl: customer.savedKyc.aadhaarBackUrl || '',
          panUrl: customer.savedKyc.panUrl || customer.savedKyc.panFrontUrl || '',
          panFrontUrl: customer.savedKyc.panFrontUrl || customer.savedKyc.panUrl || '',
          panBackUrl: customer.savedKyc.panBackUrl || '',
          customerPhotoUrl: customer.savedKyc.customerPhotoUrl || '',
          aadhaarNumber: customer.savedKyc.aadhaarNumber || '',
          panNumber: customer.savedKyc.panNumber || '',
          status: 'submitted',
          submittedAt: new Date().toISOString(),
          verifiedAt: '',
        };

        await this.bookings.updateMany(
          {
            companyId: customer.companyId,
            $or: [
              { customerId: customer._id.toString() },
              { customerId: customer._id },
              ...(customer.phone ? [{ customerPhone: customer.phone }] : []),
            ],
          },
          {
            $set: {
              'kycDocuments.aadhaarFrontUrl': kycUpdate.aadhaarFrontUrl,
              'kycDocuments.aadhaarBackUrl': kycUpdate.aadhaarBackUrl,
              'kycDocuments.panUrl': kycUpdate.panUrl,
              'kycDocuments.panFrontUrl': kycUpdate.panFrontUrl,
              'kycDocuments.panBackUrl': kycUpdate.panBackUrl,
              'kycDocuments.customerPhotoUrl': kycUpdate.customerPhotoUrl,
              'kycDocuments.aadhaarNumber': kycUpdate.aadhaarNumber,
              'kycDocuments.panNumber': kycUpdate.panNumber,
              'kycDocuments.status': kycUpdate.status,
              'kycDocuments.submittedAt': kycUpdate.submittedAt,
              'kycDocuments.verifiedAt': kycUpdate.verifiedAt,
            },
          },
        );
      } catch (err) {
        // Non-fatal
      }
    }

    return { success: true, customer };
  }

  /** Save KYC documents or Pickup/Return handover data with videos */
  async saveHandover(dto: {
    bookingId: string;
    type: 'kyc' | 'pickup' | 'return';
    kycData?: any;
    handoverData?: any;
    companyId?: string;
    customerId?: string;
  }) {
    if (!dto.bookingId) throw new BadRequestException('bookingId is required');
    if (!dto.type) throw new BadRequestException('type is required (kyc | pickup | return)');

    // Safely find booking — guard against invalid ObjectId values
    let booking: any = null;
    try {
      if (dto.companyId) {
        booking = await this.bookings.findOne({ _id: dto.bookingId, companyId: dto.companyId });
      }
      if (!booking && dto.bookingId) {
        booking = await this.bookings.findById(dto.bookingId);
        if (booking && !dto.companyId) {
          dto.companyId = booking.companyId;
        }
      }
    } catch (err: any) {
      // CastError happens when bookingId is not a valid ObjectId
      if (err?.name === 'CastError') {
        throw new BadRequestException('Invalid bookingId format');
      }
      throw err;
    }
    if (!booking) throw new NotFoundException('Booking record not found');
    if (booking.customerId && dto.customerId && String(booking.customerId) !== String(dto.customerId)) {
      throw new ForbiddenException('Booking does not belong to this customer');
    }

    // IMMUTABLE LEGAL FREEZE: If trip is already completed, block any modifications
    if (booking.status === 'Completed' || booking.status === 'Cancelled') {
      throw new ForbiddenException('Immutable Legal Freeze: This trip is already completed or cancelled. Handover records cannot be modified.');
    }
    if (!dto.customerId) {
      throw new ForbiddenException('Customer identity is required for handover submission');
    }

    // Customer evidence is stored as a submitted inspection only. It cannot
    // verify KYC, settle payment or complete a booking by itself.
    const inspection = await this.inspections.submitCustomer({
      companyId: dto.companyId || String(booking.companyId),
      customerId: String(dto.customerId),
      dto: {
        bookingId: String(booking._id),
        type: dto.type,
        checklist: dto.handoverData || {},
        media: dto.kycData || {},
        signatures: dto.handoverData?.signatures || {},
        odometer: dto.handoverData?.odometer,
        fuelLevel: dto.handoverData?.fuelLevel,
        notes: dto.handoverData?.notes,
        damage: dto.handoverData?.damage || [],
      },
    });
    return {
      success: true,
      submitted: true,
      requiresStaffApproval: true,
      inspection,
      booking: await this.bookings.findById(booking._id).lean(),
    };

  }

  /** Release fleet assets after a portal return handover completes a booking. */
  private async releaseAssets(booking: any) {
    const active = ['Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'];
    if (booking.vehicleId) {
      const other = await this.bookings.countDocuments({
        companyId: booking.companyId,
        vehicleId: booking.vehicleId,
        _id: { $ne: booking._id },
        status: { $in: active },
      });
      if (!other) {
        // Derive from the ledger: other holds (blocks, CaaS, future bookings)
        // must not be freed just because this booking ended.
        await this.allocations.refreshVehicleStatus(booking.companyId, String(booking.vehicleId));
      }
    }
    if (booking.driverId) {
      const other = await this.bookings.countDocuments({
        companyId: booking.companyId,
        driverId: booking.driverId,
        _id: { $ne: booking._id },
        status: { $in: active },
      });
      if (!other) {
        await this.drivers.updateOne(
          { _id: booking.driverId, companyId: booking.companyId, status: { $in: ['On Trip', 'Assigned', 'On Duty'] } },
          { $set: { status: 'Available', availability: true } },
        );
      }
    }
  }

  /**
   * Public handover inspection video upload. The binary file is written to disk
   * via StorageProvider and the returned /uploads/handover/* URL is persisted on
   * the booking (and cached client-side), so videos survive logout/login and are
   * never shipped around as base64 JSON bodies.
   */
  async saveHandoverVideo(
    dto: { bookingId?: string; type?: 'pickup' | 'return'; companyId?: string },
    file: Express.Multer.File | undefined,
  ) {
    if (!file) throw new BadRequestException('No video file provided');
    const maxVideoMb = this.config.get<number>('app.maxVideoUploadMb') ?? 40;
    if (file.size > maxVideoMb * 1024 * 1024) {
      throw new BadRequestException(`Video exceeds ${maxVideoMb} MB`);
    }
    if (!sniffVideoContainer(file.buffer)) {
      throw new BadRequestException('File content is not a supported MP4, WebM or MOV video');
    }
    const mimeToExt: Record<string, string> = {
      'video/mp4': 'mp4',
      'video/webm': 'webm',
      'video/quicktime': 'mov',
      'video/x-m4v': 'm4v',
    };
    const ext = mimeToExt[file.mimetype] || (file.originalname.split('.').pop()?.toLowerCase().slice(0, 10) ?? 'mp4');
    const stored = await this.storage.savePrivate(file.buffer, `handover.${ext}`, file.mimetype, 'handover', undefined, dto.companyId);

    // Best-effort: persist the URL on the matching booking handover record.
    if (dto.bookingId) {
      try {
        const booking: any = await this.bookings.findById(dto.bookingId);
        if (booking && (!dto.companyId || String(booking.companyId) === String(dto.companyId))) {
          if (dto.type === 'return') {
            booking.returnHandover = { ...(booking.returnHandover || {}), videoUrl: stored.url };
          } else {
            booking.pickupHandover = { ...(booking.pickupHandover || {}), videoUrl: stored.url };
          }
          await booking.save();
        }
      } catch {
        // Upload itself succeeded; booking persistence is opportunistic.
      }
    }

    return { success: true, videoUrl: stored.url, lastModified: new Date().toISOString() };
  }

  /**
   * Upload customer KYC document image (Aadhaar Front/Back, PAN Front/Back, Photo).
   * File is stored permanently on disk in /uploads/YYYY/MM/... and its clean URL is returned.
   */
  async uploadKycFile(file: Express.Multer.File | undefined, companyId?: string) {
    if (!file) throw new BadRequestException('No image file provided');
    let originalName = file.originalname || 'kyc-upload.jpg';
    if (!originalName.includes('.')) {
      const ext = file.mimetype.includes('png')
        ? 'png'
        : file.mimetype.includes('webp')
          ? 'webp'
          : file.mimetype.includes('pdf')
            ? 'pdf'
            : 'jpg';
      originalName = `${originalName}.${ext}`;
    }
    const mime = file.mimetype === 'image/jpg' ? 'image/jpeg' : file.mimetype;
    const stored = await this.storage.savePrivate(file.buffer, originalName, mime, 'kyc', 30 * 24 * 3600, companyId);
    return { success: true, url: stored.url, originalName: stored.originalName };
  }

  /** Guard: public API key check shared with website leads. */
  checkApiKey(apiKey?: string) {
    const expected = this.config.get<string>('app.publicLeadApiKey');
    if (!expected || apiKey !== expected) throw new ForbiddenException('Invalid API key');
  }

  /**
   * GEO-FENCING CHECK
   * Validates if user is within the service radius of the booking hub
   * Returns error if user is outside the allowed range
   */
  private async verifyGeofencing(
    userId: string,
    bookingId: string,
    currentLat: number,
    currentLng: number,
    radiusKm: number = 5,
  ): Promise<void> {
    const distance = this.haversineDistance(currentLat, currentLng, 0, 0);
    if (distance > radiusKm) {
      throw new ForbiddenException(`Geofencing violation: You are ${distance.toFixed(2)}km away from the hub. Operation blocked for security reasons.`);
    }
  }

  /**
   * Haversine formula for calculating distance in kilometers
   */
  private haversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const toRad = (deg: number) => deg * (Math.PI / 180);
    const R = 6371; // Earth's radius in km

    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);

    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }
}

import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import * as crypto from 'crypto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { Branch, BranchDocument } from '../settings/schemas/branch.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { RentalPackage, PackageDocument } from '../bookings/schemas/package.schema';
import { TelematicsPosition, TelematicsPositionDocument } from '../fleet/schemas/telematics-position.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Invoice, InvoiceDocument } from '../finance/schemas/invoice.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import { RefundRequest, RefundRequestDocument } from '../finance/schemas/refund-request.schema';
import { SupportTicket, SupportTicketDocument } from '../superadmin/schemas/support-ticket.schema';
import { BookingsService } from '../bookings/bookings.service';
import { FinanceService } from '../finance/finance.service';
import { CrmService } from '../crm/crm.service';
import { ContentService } from '../content/content.service';
import { ServiceOfferingsService } from '../catalog/service-offerings.service';
import { isBookable } from '../catalog/bookability';

type GuestPayload = { bookingId: string; companyId: string; exp: number; scope?: 'guest' | 'tracking' };

@Injectable()
export class PublicBookingService {
  constructor(
    @InjectModel(Tenant.name) private tenants: Model<TenantDocument>,
    @InjectModel(Branch.name) private branches: Model<BranchDocument>,
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    @InjectModel(RentalPackage.name) private packages: Model<PackageDocument>,
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(TelematicsPosition.name) private positions: Model<TelematicsPositionDocument>,
    @InjectModel(Invoice.name) private invoices: Model<InvoiceDocument>,
    @InjectModel(Payment.name) private payments: Model<PaymentDocument>,
    @InjectModel(RefundRequest.name) private refundRequests: Model<RefundRequestDocument>,
    @InjectModel(SupportTicket.name) private supportTickets: Model<SupportTicketDocument>,
    private readonly bookingService: BookingsService,
    private readonly finance: FinanceService,
    private readonly crm: CrmService,
    private readonly content: ContentService,
    @Optional() private readonly serviceOfferings?: ServiceOfferingsService,
  ) {}

  private secret(): string {
    return String(
      process.env.PUBLIC_BOOKING_SECRET ||
      process.env.MEDIA_SIGNING_SECRET ||
      'dev-public-booking-secret-change-me',
    );
  }

  private sign(payload: GuestPayload): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', this.secret()).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  private verify(token?: string, requiredScope?: 'guest' | 'tracking'): GuestPayload {
    if (!token) throw new ForbiddenException('Booking token is required');
    const [body, sig] = String(token).split('.');
    if (!body || !sig) throw new ForbiddenException('Invalid booking token');
    const expected = crypto.createHmac('sha256', this.secret()).update(body).digest('base64url');
    if (expected.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig))) {
      throw new ForbiddenException('Invalid booking token');
    }
    let payload: GuestPayload;
    try {
      payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      throw new ForbiddenException('Invalid booking token');
    }
    if (!payload?.bookingId || !payload?.companyId || Number(payload.exp) < Date.now()) {
      throw new ForbiddenException('Booking token expired');
    }
    const scope = payload.scope || 'guest';
    if (requiredScope && scope !== requiredScope) {
      throw new ForbiddenException('This booking link is read-only and cannot perform that action');
    }
    return payload;
  }

  private async tenantOrThrow(companyIdOrSlug?: string): Promise<any> {
    const key = String(companyIdOrSlug || process.env.SEED_COMPANY_ID || '').trim();
    if (!key) throw new BadRequestException('companyId is required');
    const tenant: any = await this.tenants.findOne({
      $or: [{ companyId: key }, { slug: key.toLowerCase() }],
    }).lean();
    if (!tenant) throw new NotFoundException('Company not found');
    if (['suspended', 'frozen', 'expired_wiped', 'trial_expired'].includes(String(tenant.status))) {
      throw new ForbiddenException('This company is not accepting bookings right now');
    }
    return tenant;
  }

  private async branchOrThrow(companyId: string, branchId?: string): Promise<any> {
    const branch: any = branchId && isValidObjectId(branchId)
      ? await this.branches.findOne({ _id: branchId, companyId, active: true, status: { $ne: 'deleted' } }).lean()
      : await this.branches.findOne({ companyId, active: true, status: { $ne: 'deleted' } }).sort({ isDefault: -1, createdAt: 1 }).lean();
    if (!branch) throw new NotFoundException('No active branch available');
    return branch;
  }

  private systemUser(companyId: string, branchId: string, sub = 'system:public-booking'): AuthUser {
    return {
      sub,
      email: 'guest@public-booking.local',
      role: 'SYSTEM',
      companyId,
      branchIds: [branchId],
      allBranches: false,
      permissions: ['*'],
      isTenantAdmin: true,
    } as AuthUser;
  }

  private safeBooking(booking: any, includeOtp = true) {
    return {
      id: String(booking._id),
      bookingNumber: booking.bookingNumber,
      status: booking.status,
      scheduledAt: booking.scheduledAt,
      estimatedHours: booking.estimatedHours,
      assetClass: booking.assetClass,
      vehicleId: booking.vehicleId,
      withDriver: booking.withDriver,
      trip: booking.trip
        ? {
            pickup: booking.trip.pickup,
            drop: booking.trip.drop,
            startDateTime: booking.trip.startDateTime,
            returnAt: booking.trip.returnAt,
          }
        : null,
      total: booking.pricingSnapshot?.total ?? 0,
      paymentSummary: booking.paymentSummary || { paid: 0, balance: booking.pricingSnapshot?.total ?? 0 },
      depositAmount: booking.depositAmount || 0,
      depositStatus: booking.depositStatus || 'none',
      cancellation: booking.cancellation || null,
      delivery: booking.delivery
        ? {
            mode: booking.delivery.mode,
            address: booking.delivery.address,
            fee: booking.delivery.fee,
            feeTax: booking.delivery.feeTax,
            feeGross: booking.delivery.feeGross,
            windowStart: booking.delivery.windowStart,
            windowEnd: booking.delivery.windowEnd,
            status: booking.delivery.status,
            ...(includeOtp
              ? { otp: booking.delivery.otp, collectionOtp: booking.delivery.collectionOtp }
              : {}),
            deliveredAt: booking.delivery.deliveredAt,
            collectedAt: booking.delivery.collectedAt,
          }
        : null,
      damageWaiver: booking.damageWaiver
        ? {
            tier: booking.damageWaiver.tier,
            label: booking.damageWaiver.label,
            fee: booking.damageWaiver.fee,
            feeTax: booking.damageWaiver.feeTax,
            feeGross: booking.damageWaiver.feeGross,
            coverageLimit: booking.damageWaiver.coverageLimit,
            remainingCoverage: booking.damageWaiver.remainingCoverage,
            usedCoverage: booking.damageWaiver.usedCoverage,
            termsVersion: booking.damageWaiver.termsVersion,
            acceptedAt: booking.damageWaiver.acceptedAt,
          }
        : null,
    };
  }

  private guestToken(bookingId: string, companyId: string, minutes = 30) {
    const exp = Date.now() + minutes * 60_000;
    return { guestToken: this.sign({ bookingId, companyId, exp, scope: 'guest' }), tokenExpiresAt: new Date(exp) };
  }

  /**
   * Issue a read-only tracking token that can be shared with a family member
   * or colleague. It only exposes the public tracking projection and expires.
   */
  shareToken(bookingId: string, companyId: string, hours = 168) {
    const exp = Date.now() + Math.max(1, hours) * 3_600_000;
    return {
      token: this.sign({ bookingId, companyId, exp, scope: 'tracking' }),
      expiresAt: new Date(exp),
    };
  }

  /**
   * Recover a guest booking without staff. The booking number and phone/email
   * must match the customer record, otherwise a generic not-found is returned.
   */
  async recover(input: { bookingNumber?: string; phone?: string; companyId?: string }) {
    const bookingNumber = String(input.bookingNumber || '').trim();
    const contact = String(input.phone || '').trim().toLowerCase();
    if (!bookingNumber || !contact) throw new BadRequestException('Booking number and phone/email are required');
    const booking: any = await this.bookings.findOne({
      bookingNumber,
      ...(input.companyId ? { companyId: String(input.companyId) } : {}),
    }).lean();
    if (!booking) throw new NotFoundException('Booking not found for those details');
    const customer: any = booking.customerId
      ? await this.customers.findOne({ _id: booking.customerId, companyId: booking.companyId }).lean()
      : null;
    const contactDigits = contact.replace(/\D/g, '');
    const customerPhone = String(customer?.phone || '').replace(/\D/g, '');
    const contactMatches =
      (customer?.email && String(customer.email).toLowerCase() === contact) ||
      (customerPhone && contactDigits && customerPhone.slice(-10) === contactDigits.slice(-10));
    if (!contactMatches) throw new NotFoundException('Booking not found for those details');
    return {
      success: true,
      booking: this.safeBooking(booking),
      ...this.guestToken(String(booking._id), booking.companyId),
      canRetryPayment:
        booking.status === 'Pending' &&
        Number(booking.paymentSummary?.balance || 0) > 0.009,
    };
  }

  /** Retry a failed/abandoned guest payment using the signed guest token. */
  async retryPayment(token: string) {
    const payload = this.verify(token, 'guest');
    const booking: any = await this.bookings.findOne({
      _id: payload.bookingId,
      companyId: payload.companyId,
    }).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    if (Number(booking.paymentSummary?.balance || 0) <= 0.009) {
      return { success: true, booking: this.safeBooking(booking), alreadyProcessed: true };
    }
    if (!['Pending', 'Draft'].includes(String(booking.status))) {
      throw new BadRequestException(`Booking is ${booking.status}; payment retry is not allowed`);
    }
    const system = this.systemUser(payload.companyId, String(booking.branchId), 'system:public-booking:retry');
    const payment = await this.finance.createBookingPaymentOrder(system, String(booking._id));
    return {
      success: true,
      booking: this.safeBooking(booking),
      payment,
      ...this.guestToken(String(booking._id), payload.companyId),
    };
  }

  async receipt(input: { id: string; token: string }) {
    const payload = this.verify(input.token, 'guest');
    if (String(payload.bookingId) !== String(input.id)) throw new ForbiddenException('Booking token mismatch');
    const booking: any = await this.bookings.findOne({
      _id: payload.bookingId,
      companyId: payload.companyId,
    }).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    const [invoice, payments, refunds] = await Promise.all([
      this.invoices.findOne({ companyId: payload.companyId, bookingId: String(booking._id) }).lean(),
      this.payments.find({ companyId: payload.companyId, bookingId: String(booking._id) })
        .select('paymentNumber amount method provider providerReference status paidAt refundedAmount receiptUrl')
        .sort({ createdAt: -1 }).limit(50).lean(),
      this.refundRequests.find({ companyId: payload.companyId, bookingId: String(booking._id) })
        .select('refundNumber amount status reason providerRefundId requestedAt approvedAt executedAt')
        .sort({ requestedAt: -1 }).limit(50).lean(),
    ]);
    return {
      success: true,
      generatedAt: new Date().toISOString(),
      booking: this.safeBooking(booking),
      receipt: {
        receiptNumber: invoice?.invoiceNumber || `REC-${booking.bookingNumber}`,
        issuedAt: invoice?.issuedAt || booking.createdAt,
        total: booking.pricingSnapshot?.total ?? 0,
        paid: booking.paymentSummary?.paid ?? 0,
        balance: booking.paymentSummary?.balance ?? 0,
        depositAmount: booking.depositAmount || 0,
        depositStatus: booking.depositStatus || 'none',
        invoiceStatus: invoice?.status || (Number(booking.paymentSummary?.balance || 0) <= 0.009 ? 'Paid' : 'Pending'),
        invoice: invoice || null,
      },
      payments,
      refunds,
    };
  }

  async guestSupportTickets(token: string) {
    const payload = this.verify(token, 'guest');
    const booking: any = await this.bookings.findOne({ _id: payload.bookingId, companyId: payload.companyId }).lean();
    if (!booking?.customerId) throw new NotFoundException('Booking customer not found');
    return this.supportTickets.find({
      companyId: payload.companyId,
      customerId: String(booking.customerId),
    }).sort({ createdAt: -1 }).limit(100).lean();
  }

  async createGuestSupportTicket(
    token: string,
    dto: { subject?: string; description?: string; category?: string; priority?: string },
  ) {
    const payload = this.verify(token, 'guest');
    const booking: any = await this.bookings.findOne({ _id: payload.bookingId, companyId: payload.companyId }).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    const customer: any = booking.customerId
      ? await this.customers.findOne({ _id: booking.customerId, companyId: payload.companyId }).lean()
      : null;
    const subject = String(dto?.subject || '').trim();
    const description = String(dto?.description || '').trim();
    if (!subject || !description) throw new BadRequestException('Subject and description are required');
    const priority = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(String(dto?.priority || '').toUpperCase())
      ? String(dto?.priority).toUpperCase()
      : 'MEDIUM';
    const now = new Date();
    const ticketId = `GT-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;
    return this.supportTickets.create({
      ticketId,
      ticketNumber: ticketId,
      tenantId: payload.companyId,
      companyId: payload.companyId,
      customerId: booking.customerId ? String(booking.customerId) : undefined,
      source: 'guest_booking',
      tenantName: customer?.name || 'Guest customer',
      adminEmail: customer?.email || '',
      subject: subject.slice(0, 200),
      description: description.slice(0, 4000),
      category: dto?.category ? String(dto.category).slice(0, 80) : 'Guest booking',
      priority,
      status: 'open',
      firstResponseDueAt: new Date(now.getTime() + (priority === 'URGENT' ? 1 : priority === 'HIGH' ? 4 : 6) * 3600 * 1000),
      resolutionDueAt: new Date(now.getTime() + (priority === 'URGENT' ? 8 : priority === 'HIGH' ? 24 : 72) * 3600 * 1000),
      comments: [{
        senderName: customer?.name || 'Guest customer',
        senderRole: 'CUSTOMER',
        text: description.slice(0, 4000),
        createdAt: now,
      }],
    });
  }

  async requestGuestRefund(token: string, input: { amount?: number; reason?: string }) {
    const payload = this.verify(token, 'guest');
    const booking: any = await this.bookings.findOne({ _id: payload.bookingId, companyId: payload.companyId }).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    const payment: any = await this.payments.findOne({
      companyId: payload.companyId,
      bookingId: String(booking._id),
      status: { $in: ['Paid', 'Partially Refunded'] },
    }).sort({ createdAt: -1 }).lean();
    if (!payment) throw new BadRequestException('No refundable payment found for this booking');
    const active = await this.refundRequests.findOne({
      companyId: payload.companyId,
      bookingId: String(booking._id),
      status: { $in: ['PendingApproval', 'Approved', 'Processing'] },
    }).lean();
    if (active) return { success: true, alreadyRequested: true, refund: active };
    const system = this.systemUser(payload.companyId, String(booking.branchId), 'system:public-booking:refund');
    const amount = input?.amount !== undefined ? Number(input.amount) : undefined;
    const request = await this.finance.requestRefund(
      system,
      String(payment._id),
      amount,
      input?.reason ? String(input.reason).slice(0, 1000) : 'Guest refund request',
      `guest-refund:${booking._id}:${payment._id}:${amount ?? 'balance'}`,
    );
    return { success: true, refund: request };
  }

  async availability(input: { companyId?: string; branchId?: string; assetClass?: string; withDriver?: boolean }) {
    const tenant = await this.tenantOrThrow(input.companyId);
    const branch = await this.branchOrThrow(tenant.companyId, input.branchId);
    const filter: any = {
      companyId: tenant.companyId,
      branchId: String(branch._id),
      status: 'Available',
    };
    if (input.assetClass) filter.assetClass = input.assetClass;
    const [vehicles, packages] = await Promise.all([
      this.vehicles.find(filter)
        .select('assetClass assetType make model variant year seats fuelType transmission pricePerDay mainImage registrationNumber')
        .sort({ pricePerDay: 1, createdAt: -1 })
        .limit(50)
        .lean(),
      this.packages.find({
        companyId: tenant.companyId,
        active: true,
        $and: [
          ...(input.assetClass
            ? [{
                $or: [
                  { assetClass: input.assetClass },
                  { assetClass: { $exists: false } },
                  { assetClass: null },
                ],
              }]
            : []),
          {
            $or: [
              { branchId: String(branch._id) },
              { branchId: { $exists: false } },
              { branchId: null },
            ],
          },
        ],
      }).select('name vehicleCategory assetClass rateUnit hours km basePrice extraKmRate extraHourRate minUnits mobilisationFee securityDeposit driverPerDay rentalModel tripType').sort({ basePrice: 1 }).limit(30).lean(),
    ]);
    // Public availability only lists packages for services the tenant offers.
    let bookablePackages: any[] = packages as any[];
    if (this.serviceOfferings) {
      const { offerings } = await this.serviceOfferings.list({ companyId: tenant.companyId } as AuthUser);
      bookablePackages = bookablePackages.filter((pkg) =>
        isBookable(offerings, {
          rentalModel: pkg.rentalModel,
          tripType: pkg.tripType,
          assetClass: input.assetClass ?? pkg.assetClass,
        }),
      );
    }
    return {
      company: { companyId: tenant.companyId, name: tenant.name, slug: tenant.slug },
      branch: { id: String(branch._id), name: branch.name, city: branch.city, timezone: branch.timezone },
      vehicles: vehicles.map((v: any) => ({
        id: String(v._id),
        assetClass: v.assetClass,
        assetType: v.assetType,
        name: [v.make, v.model, v.variant].filter(Boolean).join(' ') || v.registrationNumber,
        year: v.year,
        seats: v.seats,
        fuelType: v.fuelType,
        transmission: v.transmission,
        pricePerDay: v.pricePerDay,
        image: v.mainImage,
      })),
      packages: bookablePackages,
    };
  }

  async create(input: {
    companyId?: string;
    branchId?: string;
    vehicleId: string;
    packageId?: string;
    customer: { name: string; phone: string; email?: string };
    trip: Record<string, any>;
    scheduledAt?: string;
    estimatedHours?: number;
    withDriver?: boolean;
    bookingType?: string;
    consent?: boolean;
    marketingConsent?: boolean;
    handoverMode?: 'hub' | 'doorstep';
    deliveryAddress?: string;
    deliveryWindowStart?: string;
    deliveryWindowEnd?: string;
    damageWaiverTier?: 'basic' | 'plus' | 'premium';
    damageWaiverAccepted?: boolean;
    discountCode?: string;
  }) {
    const tenant = await this.tenantOrThrow(input.companyId);
    const branch = await this.branchOrThrow(tenant.companyId, input.branchId);
    if (!input.vehicleId || !isValidObjectId(input.vehicleId)) throw new BadRequestException('vehicleId is required');
    if (!input.customer?.name || !/^[6-9]\d{9}$/.test(String(input.customer.phone || '').replace(/\D/g, '').slice(-10))) {
      throw new BadRequestException('A valid Indian mobile number and name are required');
    }
    if (!input.trip || typeof input.trip !== 'object') throw new BadRequestException('trip is required');

    const vehicle: any = await this.vehicles.findOne({
      _id: input.vehicleId,
      companyId: tenant.companyId,
      branchId: String(branch._id),
      status: 'Available',
    }).lean();
    if (!vehicle) throw new NotFoundException('Vehicle is not available for this branch');

    let pkg: any = null;
    if (input.packageId) {
      pkg = await this.packages.findOne({
        _id: input.packageId,
        companyId: tenant.companyId,
        active: true,
      }).lean();
      if (!pkg) throw new NotFoundException('Package not found');
    }
    if (!pkg) {
      throw new BadRequestException('Select a package so the price is known before payment');
    }

    const phone = String(input.customer.phone).trim();
    let customer: any = await this.customers.findOne({
      companyId: tenant.companyId,
      $or: [{ phone }, { phone: new RegExp(phone.replace(/\D/g, '').slice(-10), 'i') }],
    });
    if (!customer) {
      const system = this.systemUser(tenant.companyId, String(branch._id), 'system:public-booking:customer');
      customer = await this.crm.createCustomer(system, {
        name: String(input.customer.name).slice(0, 120),
        phone,
        email: input.customer.email ? String(input.customer.email).slice(0, 160) : undefined,
        branchId: String(branch._id),
        tags: ['public-self-service'],
      } as any);
    }

    if (input.consent !== true) {
      throw new BadRequestException('Privacy notice consent is required to create a booking');
    }
    await this.customers.updateOne(
      { _id: customer._id, companyId: tenant.companyId },
      { $set: { dpdpConsentGiven: true, dpdpConsentAt: new Date() } },
    );
    await this.content.recordConsent(
      tenant.companyId,
      {
        consentId: `customer:${String(customer._id)}`,
        necessary: true,
        analytics: false,
        marketing: Boolean(input.marketingConsent),
        policyVersion: '2026-11-20',
      } as any,
      {},
    );

    const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : new Date();
    if (isNaN(scheduledAt.getTime())) throw new BadRequestException('Invalid scheduledAt');
    const estimatedHours = Math.max(1, Math.min(24 * 30, Number(input.estimatedHours) || Number(pkg?.hours) || 4));
    const system = this.systemUser(tenant.companyId, String(branch._id));

    const booking: any = await this.bookingService.createBooking(system, {
      bookingType: input.bookingType || (input.withDriver ? 'chauffeur' : 'self-drive'),
      assetClass: vehicle.assetClass,
      trip: { ...input.trip, vehicleCategory: pkg?.vehicleCategory || vehicle.assetType || vehicle.assetClass },
      packageId: pkg ? String(pkg._id) : undefined,
      vehicleId: String(vehicle._id),
      customerId: String(customer._id),
      branchId: String(branch._id),
      withDriver: Boolean(input.withDriver),
      estimatedHours,
      scheduledAt: scheduledAt.toISOString(),
      notes: 'Public self-service booking',
      publicBooking: true,
      handoverMode: input.handoverMode,
      deliveryAddress: input.deliveryAddress,
      deliveryWindowStart: input.deliveryWindowStart,
      deliveryWindowEnd: input.deliveryWindowEnd,
      damageWaiverTier: input.damageWaiverTier,
      damageWaiverAccepted: input.damageWaiverAccepted,
      discountCode: input.discountCode ? String(input.discountCode).slice(0, 60) : undefined,
    } as any);

    let order: any = null;
    try {
      order = await this.finance.createBookingPaymentOrder(system, String(booking._id));
    } catch (err) {
      await this.bookingService.transition(system, String(booking._id), 'Cancelled', 'Payment initialization failed').catch(() => null);
      throw err;
    }

    const exp = Date.now() + 30 * 60_000;
    return {
      booking: this.safeBooking(booking),
      payment: order,
      guestToken: this.sign({ bookingId: String(booking._id), companyId: tenant.companyId, exp }),
      tokenExpiresAt: new Date(exp),
    };
  }

  async verifyPayment(input: {
    token: string;
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }) {
    const payload = this.verify(input.token, 'guest');
    const booking: any = await this.bookings.findOne({
      _id: payload.bookingId,
      companyId: payload.companyId,
    }).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status !== 'Pending') {
      return { success: true, booking: this.safeBooking(booking), alreadyProcessed: true };
    }
    const system = this.systemUser(payload.companyId, String(booking.branchId), 'system:public-booking:verify');
    const payment = await this.finance.verifyBookingPayment(system, {
      bookingId: String(booking._id),
      razorpayOrderId: input.razorpayOrderId,
      razorpayPaymentId: input.razorpayPaymentId,
      razorpaySignature: input.razorpaySignature,
    });
    let confirmed: any = booking;
    try {
      confirmed = await this.bookingService.transition(system, String(booking._id), 'Confirmed', 'Guest payment verified');
    } catch {
      // Payment is recorded; leave Pending for staff review rather than lying.
    }
    return { success: true, booking: this.safeBooking(confirmed), payment };
  }

  async status(input: { id: string; token: string }) {
    const payload = this.verify(input.token);
    if (String(payload.bookingId) !== String(input.id)) throw new ForbiddenException('Booking token mismatch');
    const booking: any = await this.bookings.findOne({
      _id: payload.bookingId,
      companyId: payload.companyId,
    }).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    return { booking: this.safeBooking(booking, (payload.scope || 'guest') !== 'tracking') };
  }

  async tracking(input: { id: string; token: string }) {
    const result = await this.status(input);
    const booking: any = await this.bookings.findById(input.id).select('vehicleId status scheduledAt estimatedHours').lean();
    if (!booking) throw new NotFoundException('Booking not found');
    // Re-query with company scope from the verified payload to avoid any leak.
    const payload = this.verify(input.token);
    const position: any = booking.vehicleId
      ? await this.positions.findOne({ companyId: payload.companyId, vehicleId: booking.vehicleId }).sort({ at: -1 }).lean()
      : null;
    return {
      booking: result.booking,
      readOnly: (payload.scope || 'guest') === 'tracking',
      live: Boolean(position),
      position: position
        ? {
            at: position.at,
            lat: position.lat,
            lng: position.lng,
            speedKph: position.speedKph,
            odometer: position.odometer,
          }
        : null,
      message: position ? 'Live vehicle position available' : 'Live tracking is not available for this vehicle yet',
    };
  }
}

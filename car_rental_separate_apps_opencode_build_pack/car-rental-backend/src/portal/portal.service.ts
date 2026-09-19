import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Lead, LeadDocument } from '../crm/schemas/lead.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Invoice, InvoiceDocument } from '../finance/schemas/invoice.schema';
import { RewardTxn, RewardTxnDocument } from '../rewards/schemas/reward-txn.schema';
import { Referral, ReferralDocument } from '../rewards/schemas/referral.schema';
import { Offer, OfferDocument } from '../finance/schemas/offer.schema';
import { CompanySettings, CompanySettingsDocument } from '../settings/schemas/company-settings.schema';
import { StorageProvider } from '../uploads/storage.provider';

/**
 * Public customer-portal APIs. Minimal fields only — never staff data,
 * never other customers, never internal notes.
 */
@Injectable()
export class PortalService {
  constructor(
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    @InjectModel(Lead.name) private leads: Model<LeadDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Invoice.name) private invoices: Model<InvoiceDocument>,
    @InjectModel(RewardTxn.name) private rewardTxns: Model<RewardTxnDocument>,
    @InjectModel(Referral.name) private referrals: Model<ReferralDocument>,
    @InjectModel(Offer.name) private offers: Model<OfferDocument>,
    @InjectModel(CompanySettings.name) private settings: Model<CompanySettingsDocument>,
    private config: ConfigService,
    private storage: StorageProvider,
  ) {}

  private companyOf(explicit?: string): string {
    const cid = explicit || this.config.get<string>('app.seedCompanyId');
    if (!cid) throw new BadRequestException('companyId is required');
    return cid;
  }

  /** Phone-based self lookup. Optional bookingNumber narrows to one trip. */
  async track(dto: { phone: string; bookingNumber?: string; companyId?: string }) {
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
        { email: new RegExp(`^${input.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&')}$`, 'i') },
        { customerNumber: input },
      ],
    };

    let customer: any = await this.customers
      .findOne(filter)
      .select('name phone email address customerNumber referralCode status preferences savedAddresses corporateGst emergencyContact savedKyc companyId')
      .lean();

    if (!customer && !dto.companyId) {
      customer = await this.customers
        .findOne({
          $or: [
            { phone: input },
            { phone: cleanPhone },
            ...(last10Digits ? [{ phone: new RegExp(last10Digits, 'i') }] : []),
            { email: input.toLowerCase() },
            { email: new RegExp(`^${input.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&')}$`, 'i') },
            { customerNumber: input },
          ],
        })
        .select('name phone email address customerNumber referralCode status preferences savedAddresses corporateGst emergencyContact savedKyc companyId')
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
      .limit(20)
      .select('bookingNumber bookingType status trip scheduledAt vehicleId driverId pricingSnapshot paymentSummary withDriver createdAt kycDocuments pickupHandover returnHandover qrPassToken')
      .lean();

    const bookingIds = bookings.map((b) => String(b._id));
    const invoices: any[] = bookingIds.length
      ? await this.invoices
          .find({ companyId, bookingId: { $in: bookingIds } })
          .select('invoiceNumber bookingId lineItems subtotal discount tax total paid balance status issuedAt')
          .lean()
      : [];

    const txns: any[] = await this.rewardTxns
      .find({ companyId, customerId: String(customer._id) })
      .sort({ createdAt: -1 })
      .limit(50)
      .select('type points balanceAfter expiresAt description createdAt')
      .lean();
    const balance = txns.reduce((s, t) => s + (t.points ?? 0), 0);

    const code = customer.referralCode;
    const [rewarded, pending] = await Promise.all([
      code ? this.referrals.countDocuments({ companyId, code, status: 'Rewarded' }) : 0,
      code ? this.referrals.countDocuments({ companyId, code, status: { $in: ['SignedUp', 'QualifyingBooking', 'Paid', 'RideCompleted'] } }) : 0,
    ]);

    return {
      success: true,
      customer: { ...customer, _id: String(customer._id) },
      bookings: bookings.map((b) => ({ ...b, _id: String(b._id) })),
      leads: userLeads.map((l) => ({ ...l, _id: String(l._id) })),
      invoices,
      rewards: { balance, recent: txns },
      referrals: { code, rewarded, pending },
    };
  }

  async publicOffers(companyId?: string) {
    const cid = this.companyOf(companyId);
    const now = new Date();
    return this.offers
      .find({
        companyId: cid,
        status: 'active',
        $and: [
          { $or: [{ validFrom: { $exists: false } }, { validFrom: null }, { validFrom: { $lte: now } }] },
          { $or: [{ validTo: { $exists: false } }, { validTo: null }, { validTo: { $gte: now } }] },
        ],
      })
      .select('title description validTo')
      .lean();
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
                { email: new RegExp(`^${input.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&')}$`, 'i') },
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

    // 3. Fallback: match by phone or email across ANY companyId (handles seed company mismatch)
    if (!customer && (input || dto.email)) {
      const orConditions: any[] = [];
      if (input) {
        orConditions.push(
          { phone: input },
          { phone: cleanPhone },
          ...(last10Digits ? [{ phone: new RegExp(last10Digits, 'i') }] : []),
          { email: input.toLowerCase() },
          { email: new RegExp(`^${input.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&')}$`, 'i') },
          { customerNumber: input },
        );
      }
      if (dto.email) {
        orConditions.push({ email: dto.email.toLowerCase() });
      }
      if (orConditions.length > 0) {
        customer = await this.customers.findOne({ $or: orConditions });
      }
    }

    if (!customer) throw new NotFoundException('Customer record not found');

    if (dto.name) customer.name = dto.name;
    if (dto.email) customer.email = dto.email;
    if (dto.emergencyContact) customer.emergencyContact = dto.emergencyContact;
    if (dto.savedAddresses) customer.savedAddresses = dto.savedAddresses;
    if (dto.corporateGst) customer.corporateGst = dto.corporateGst;
    if (dto.preferences) customer.preferences = dto.preferences;
    if (dto.savedKyc) {
      const isComplete = Boolean(
        (dto.savedKyc.panUrl || dto.savedKyc.panFrontUrl) &&
        dto.savedKyc.aadhaarFrontUrl &&
        dto.savedKyc.aadhaarBackUrl &&
        dto.savedKyc.customerPhotoUrl
      );

      customer.savedKyc = {
        ...(customer.savedKyc || {}),
        ...dto.savedKyc,
        status: isComplete ? 'verified' : 'pending',
        verifiedAt: isComplete ? (customer.savedKyc?.verifiedAt || new Date().toISOString()) : '',
        updatedAt: new Date().toISOString(),
      };
      customer.markModified('savedKyc');
    }

    await customer.save();

    // 4. Sync saved KYC documents to all upcoming / active bookings for this customer
    if (dto.savedKyc && customer._id) {
      try {
        const isComplete = Boolean(
          (customer.savedKyc.panUrl || customer.savedKyc.panFrontUrl) &&
          customer.savedKyc.aadhaarFrontUrl &&
          customer.savedKyc.aadhaarBackUrl &&
          customer.savedKyc.customerPhotoUrl
        );

        const kycUpdate = {
          aadhaarFrontUrl: customer.savedKyc.aadhaarFrontUrl || '',
          aadhaarBackUrl: customer.savedKyc.aadhaarBackUrl || '',
          panUrl: customer.savedKyc.panUrl || customer.savedKyc.panFrontUrl || '',
          panFrontUrl: customer.savedKyc.panFrontUrl || customer.savedKyc.panUrl || '',
          panBackUrl: customer.savedKyc.panBackUrl || '',
          customerPhotoUrl: customer.savedKyc.customerPhotoUrl || '',
          aadhaarNumber: customer.savedKyc.aadhaarNumber || '',
          panNumber: customer.savedKyc.panNumber || '',
          status: isComplete ? 'verified' : 'pending',
          verifiedAt: isComplete ? (customer.savedKyc.verifiedAt || new Date().toISOString()) : '',
        };

        await this.bookings.updateMany(
          {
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

    if (dto.type === 'kyc' && dto.kycData) {
      booking.kycDocuments = { ...(booking.kycDocuments || {}), ...dto.kycData, verifiedAt: new Date() };
      // Also update customer profile savedKyc if customer exists (scoped to company)
      if (booking.customerId) {
        await this.customers.findOneAndUpdate(
          { _id: booking.customerId, companyId: dto.companyId },
          {
          $set: { savedKyc: booking.kycDocuments },
          },
        );
      }
    } else if (dto.type === 'pickup' && dto.handoverData) {
      booking.pickupHandover = { ...(booking.pickupHandover || {}), ...dto.handoverData, scannedAt: new Date() };
      if (booking.status === 'Confirmed' || booking.status === 'Driver Arrived') {
        booking.status = 'Ride Started';
      }
    } else if (dto.type === 'return' && dto.handoverData) {
      booking.returnHandover = { ...(booking.returnHandover || {}), ...dto.handoverData, scannedAt: new Date() };
      if (dto.handoverData.paymentStatus === 'paid') {
        const total = Number(booking.pricingSnapshot?.total ?? dto.handoverData.amountPaid ?? 0);
        booking.paymentSummary = { paid: total, balance: 0 };
        booking.status = 'Completed';
        booking.completedAt = new Date();
      } else if (booking.status === 'Ride Started' || booking.status === 'Ride In Progress') {
        booking.status = 'Completed';
        booking.completedAt = new Date();
      }
    }

    await booking.save();
    return { success: true, booking };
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
    const mimeToExt: Record<string, string> = {
      'video/mp4': 'mp4',
      'video/webm': 'webm',
      'video/quicktime': 'mov',
      'video/x-m4v': 'm4v',
    };
    const ext = mimeToExt[file.mimetype] || (file.originalname.split('.').pop()?.toLowerCase().slice(0, 10) ?? 'mp4');
    const stored = await this.storage.saveVideo(file.buffer, `handover.${ext}`, file.mimetype);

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
  async uploadKycFile(file: Express.Multer.File | undefined) {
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
    const stored = await this.storage.save(file.buffer, originalName, mime);
    return { success: true, url: stored.url, originalName: stored.originalName };
  }

  /** Guard: public API key check shared with website leads. */
  checkApiKey(apiKey?: string) {
    const expected = this.config.get<string>('app.publicLeadApiKey');
    if (!expected || apiKey !== expected) throw new ForbiddenException('Invalid API key');
  }
}

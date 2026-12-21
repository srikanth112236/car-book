import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as crypto from 'crypto';
import { Booking, BookingDocument } from './schemas/booking.schema';
import { EsignEnvelope, EsignEnvelopeDocument } from './schemas/esign-envelope.schema';
import { Quote, QuoteDocument } from './schemas/quote.schema';
import { RentalPackage, PackageDocument } from './schemas/package.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { CreateBookingDto, CreatePackageDto, CreateQuoteDto } from './dto/booking.dto';
import { PricingService } from './pricing.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import {
  applyBranchFence,
  assertBranchAccess,
  assertResourceBranch,
  assertSameCompany,
  branchFenceOr,
  canAccessAnyBranch,
  toPaged,
} from '../common/utils/scope.util';
import { CounterService } from '../common/utils/counter.service';
import { withTransaction } from '../common/utils/transaction.util';
import { EventsService } from '../events/events.service';
import { AuditLogService } from '../common/audit/audit-log.service';
import { round2 } from '../common/utils/money.util';
import { asUtc } from '../common/utils/timezone.util';
import { withAssetLock } from '../common/utils/asset-lock.util';
import {
  AvailabilityReservation,
  cleanupExpiredAvailabilitySlots,
  ensureAvailabilitySlotIndexes,
  listBookingAvailabilitySlots,
  markAvailabilitySlotsBooked,
  releaseAvailabilityReservation,
  releaseBookingSlotsExcept,
  reserveAvailabilitySlots,
} from '../common/utils/availability-slot.util';
import { QuotaService } from '../common/utils/quota.service';
import { ContractArchiveService } from '../contracts/contract-archive.service';
import { deriveContractReturnAt } from './contract-schedule';

import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Lead, LeadDocument } from '../crm/schemas/lead.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Branch, BranchDocument } from '../settings/schemas/branch.schema';
import { CompanySettings, CompanySettingsDocument } from '../settings/schemas/company-settings.schema';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { PlatformSettings, PlatformSettingsDocument } from '../superadmin/schemas/platform-settings.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import { FleetComplianceService } from '../fleet/fleet-compliance.service';
import { RateCardService } from './rate-card.service';
import { BookingTemplateService } from './booking-templates.service';
import { evaluateVehicleFit } from '../fleet/asset-class-operations';
import { WaitlistService } from './waitlist.service';
import { AssetAllocationService } from '../common/allocation/asset-allocation.service';
import { BookingStateService } from './booking-state.service';
import { StorageProvider } from '../uploads/storage.provider';
import { BranchConfigService } from '../settings/branch-config.service';
import { LocaleResolverService } from '../settings/locale-resolver.service';
import { VehicleBlock, VehicleBlockDocument } from '../fleet/schemas/vehicle-block.schema';
import { ProjectSite, ProjectSiteDocument } from '../fleet/schemas/project-site.schema';
import { Discount, DiscountDocument } from '../finance/schemas/discount.schema';
import { DepositTransaction, DepositTransactionDocument } from '../finance/schemas/deposit-transaction.schema';
import { ServiceOfferingsService } from '../catalog/service-offerings.service';
import type { BookabilityInput, BookabilityResolution } from '../catalog/bookability';
import { RidePassEntitlementService } from '../rides/pass/ride-pass-entitlement.service';
import { RIDE_PASS_RENTAL_COUPON_CODE } from '../rides/pass/ride-pass.rules';
import { mergeDedicatedTripDetails, sanitizeDedicatedTripDetails } from '../catalog/trip-details';
import {
  defaultEventChecklist,
  eventChecklistProgress,
  isEventBooking,
  mergeDefaultEventChecklist,
  sanitizeEventChecklist,
} from './event-checklist';

const ACTIVE_BOOKING_STATUSES = [
  'Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted',
  'Driver Arrived', 'Ride Started', 'Ride In Progress',
];

@Injectable()
export class BookingsService implements OnModuleInit {
  private readonly logger = new Logger(BookingsService.name);

  constructor(
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(EsignEnvelope.name) private esignEnvelopes: Model<EsignEnvelopeDocument>,
    @InjectModel(Quote.name) private quotes: Model<QuoteDocument>,
    @InjectModel(RentalPackage.name) private packages: Model<PackageDocument>,
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    @InjectModel(Driver.name) private drivers: Model<DriverDocument>,
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    @InjectModel(Lead.name) private leads: Model<LeadDocument>,
    @InjectModel(User.name) private users: Model<UserDocument>,
    @InjectModel(Branch.name) private branches: Model<BranchDocument>,
    @InjectModel(CompanySettings.name) private companySettings: Model<CompanySettingsDocument>,
    @InjectModel(Tenant.name) private tenantModel: Model<TenantDocument>,
    @InjectModel(PlatformSettings.name) private platformSettingsModel: Model<PlatformSettingsDocument>,
    @InjectModel(Payment.name) private payments: Model<PaymentDocument>,
    @InjectModel(Discount.name) private discounts: Model<DiscountDocument>,
    @InjectModel(DepositTransaction.name) private depositTxns: Model<DepositTransactionDocument>,
    @InjectModel(VehicleBlock.name) private blocks: Model<VehicleBlockDocument>,
    @InjectModel(ProjectSite.name) private projectSites: Model<ProjectSiteDocument>,
    private pricing: PricingService,
    private counters: CounterService,
    private events: EventsService,
    private auditLog: AuditLogService,
    private compliance: FleetComplianceService,
    private rateCards: RateCardService,
    private templates: BookingTemplateService,
    private branchConfig: BranchConfigService,
    private quotas: QuotaService,
    private contractArchive: ContractArchiveService,
    private waitlist: WaitlistService,
    private allocations: AssetAllocationService,
    private readonly state: BookingStateService,
    private readonly storage: StorageProvider,
    private readonly localeResolver: LocaleResolverService,
    @Optional() private readonly serviceOfferings?: ServiceOfferingsService,
    @Optional() private readonly passEntitlements?: RidePassEntitlementService,
  ) {}

  async onModuleInit() {
    try {
      await ensureAvailabilitySlotIndexes(this.bookings.db);
    } catch (error: any) {
      // The first reservation retries index creation; do not prevent startup
      // because a transient index build failed.
      this.logger.error(`Could not ensure availability slot indexes: ${error?.message ?? error}`);
    }
  }

  async cleanupExpiredAvailabilityReservations(): Promise<number> {
    return cleanupExpiredAvailabilitySlots(this.bookings.db);
  }

  // ---- Packages ----
  /**
   * GST is a server-side compliance value: never trust a client-supplied rate.
   * BranchConfig overrides CompanySettings; values may be stored as percent
   * (18) or fraction (0.18) and are normalised to a decimal rate.
   */
  /**
   * Place of supply for GST: customer state vs branch state. If the customer
   * has no GST/state, treat the branch state as the place of supply (intrastate).
   */
  private async taxContext(companyId: string, branchId?: string, customerId?: string) {
    let stateCode: string | undefined;
    try {
      const config = await this.branchConfig.resolve(companyId, branchId);
      stateCode = config.effective?.stateCode || undefined;
    } catch {
      stateCode = undefined;
    }
    if (!stateCode && branchId) {
      const branch: any = await this.branches.findOne({ _id: branchId, companyId }).select('stateCode').lean();
      stateCode = branch?.stateCode;
    }
    if (!stateCode) {
      const settings: any = await this.companySettings.findOne({ companyId }).select('stateCode').lean();
      stateCode = settings?.stateCode;
    }

    let customerState: string | undefined;
    if (customerId && /^[a-f0-9]{24}$/i.test(String(customerId))) {
      const customer: any = await this.customers
        .findOne({ _id: customerId, companyId })
        .select('corporateGst')
        .lean();
      customerState =
        customer?.corporateGst?.stateCode ||
        String(customer?.corporateGst?.gstin || '').slice(0, 2) ||
        undefined;
    }

    const placeOfSupply = customerState || stateCode;
    return {
      isInterstate: Boolean(stateCode && customerState && String(stateCode) !== String(customerState)),
      placeOfSupplyStateCode: placeOfSupply,
    };
  }

  private async serverTaxRate(companyId: string, branchId?: string): Promise<number> {
    try {
      const config = await this.branchConfig.resolve(companyId, branchId);
      const raw = Number(config.effective?.taxRate);
      if (Number.isFinite(raw) && raw >= 0) {
        const percent = raw > 1 ? raw : raw * 100;
        return Math.min(0.28, percent / 100);
      }
    } catch {
      /* fall back to company settings */
    }
    const settings: any = await this.companySettings.findOne({ companyId }).select('taxRate').lean();
    const rate = Number(settings?.taxRate);
    if (Number.isFinite(rate) && rate > 0) {
      return Math.min(0.28, rate > 1 ? rate / 100 : rate);
    }
    return 0.18;
  }

  /**
   * The only place a discount amount is allowed to enter a quote or booking.
   * The client may send a coupon code; it may never send the amount.
   */
  /**
   * WheelHouse Pass rental coupon hook (Phase 6.2): reserved coupon code for
   * pass holders, Rs 100 off one eligible rental > Rs 1,500 per IST month.
   * Server-authoritative; quoted read-only here, consumed once per booking.
   */
  private async resolvePassRentalCouponDiscount(
    companyId: string,
    subtotal: number,
    ctx: { customerId?: string },
  ): Promise<{ discount: number; snapshot?: Record<string, any> }> {
    const customerId = String(ctx?.customerId || '').trim();
    if (!this.passEntitlements || !customerId) {
      throw new BadRequestException(
        'WheelHouse Pass rental coupon requires a signed-in customer with an active pass',
      );
    }
    const amount = Number(subtotal);
    const subtotalPaise = Math.round(amount * 100);
    if (!Number.isFinite(amount) || !Number.isSafeInteger(subtotalPaise) || subtotalPaise < 0) {
      throw new BadRequestException('Invalid booking subtotal for pass rental coupon');
    }
    const result = await this.passEntitlements.evaluateRentalCoupon({
      companyId,
      customerId,
      bookingSubtotalPaise: subtotalPaise,
      env: process.env,
    });
    if (!result.evaluation.allowed) {
      throw new BadRequestException(
        `WheelHouse Pass rental coupon is not eligible (${result.evaluation.reasonCode || 'PASS_COUPON_NOT_ELIGIBLE'})`,
      );
    }
    const discount = round2(result.evaluation.discountPaise / 100);
    if (discount <= 0) {
      throw new BadRequestException('WheelHouse Pass rental coupon has no discount configured');
    }
    return {
      discount,
      snapshot: {
        code: RIDE_PASS_RENTAL_COUPON_CODE,
        source: 'wheelhouse_pass',
        kind: 'fixed',
        value: discount,
        computedAmount: discount,
        subtotal: amount,
        passId: result.evaluation.passId,
        istMonthKey: result.evaluation.istMonthKey,
        planId: result.evaluation.planId,
        resolvedAt: new Date().toISOString(),
      },
    };
  }

  private async resolveCouponDiscount(
    companyId: string,
    code: string | undefined,
    subtotal: number,
    ctx: { customerId?: string; vehicleCategory?: string; packageId?: string },
  ): Promise<{ discount: number; snapshot?: Record<string, any> }> {
    const normalized = String(code || '').trim().toUpperCase();
    if (!normalized) return { discount: 0 };
    if (normalized === RIDE_PASS_RENTAL_COUPON_CODE) {
      return this.resolvePassRentalCouponDiscount(companyId, subtotal, ctx);
    }
    const d: any = await this.discounts
      .findOne({ companyId, code: normalized, active: true })
      .lean();
    if (!d) throw new BadRequestException('Invalid coupon code');
    const now = new Date();
    if (d.validFrom && now < new Date(d.validFrom)) {
      throw new BadRequestException('Coupon is not yet valid');
    }
    if (d.validTo && now > new Date(d.validTo)) {
      throw new BadRequestException('Coupon has expired');
    }
    if (d.usageLimit && Number(d.usedCount ?? 0) >= Number(d.usageLimit)) {
      throw new BadRequestException('Coupon usage limit reached');
    }
    if (d.minAmount && subtotal < Number(d.minAmount)) {
      throw new BadRequestException(`Coupon requires a minimum amount of ${d.minAmount}`);
    }
    if (d.customerId && String(d.customerId) !== String(ctx.customerId || '')) {
      throw new BadRequestException('Coupon is not valid for this customer');
    }
    if (d.vehicleCategory && String(d.vehicleCategory) !== String(ctx.vehicleCategory || '')) {
      throw new BadRequestException('Coupon is not valid for this vehicle category');
    }
    if (d.packageId && String(d.packageId) !== String(ctx.packageId || '')) {
      throw new BadRequestException('Coupon is not valid for this package');
    }
    if (ctx.customerId) {
      const used = await this.payments.countDocuments({
        companyId,
        customerId: String(ctx.customerId),
        status: 'Paid',
        couponCode: normalized,
      });
      if (used >= Number(d.perCustomerLimit ?? 1)) {
        throw new BadRequestException('Per-customer coupon limit reached');
      }
    }
    let value = d.kind === 'percentage'
      ? (subtotal * Number(d.value)) / 100
      : Number(d.value);
    if (d.maxDiscount) value = Math.min(value, Number(d.maxDiscount));
    value = round2(Math.max(0, Math.min(value, subtotal)));
    return {
      discount: value,
      snapshot: {
        code: normalized,
        discountId: String(d._id),
        kind: d.kind,
        value: Number(d.value),
        computedAmount: value,
        subtotal,
        resolvedAt: new Date().toISOString(),
      },
    };
  }

  private assertNoUnvalidatedDiscount(dto: { discount?: number; discountCode?: string; quoteId?: string }) {
    // A converted quote already carries a server-computed snapshot; the echoed
    // amount is ignored and cannot change the price.
    if (dto.quoteId) return;
    if (Number(dto.discount || 0) > 0 && !String(dto.discountCode || '').trim()) {
      throw new BadRequestException(
        'Discounts must be applied with a valid coupon code. The server calculates the amount.',
      );
    }
  }

  /** Strict catalogue gate; optional injection keeps legacy unit harnesses working. */
  private async assertBookableOrSkip(companyId: string, input: BookabilityInput): Promise<BookabilityResolution> {
    if (!this.serviceOfferings) return { rentalModel: undefined, tripType: undefined, assetClass: undefined };
    return this.serviceOfferings.assertBookable(companyId, input);
  }

  /**
   * Single pricing resolver shared by quotes and bookings (staff, express,
   * portal, public and recurring flows all funnel through these two).
   */
  private async resolveDocumentPricing(params: {
    user: AuthUser;
    branchId: string;
    assetClass: string;
    customerId?: string;
    package: any | null;
    card: any | null;
    dto: any;
    routeStops: number;
    routeKm: number;
    couponMeta: Record<string, any>;
    rentalModel?: string;
    tripType?: string;
  }): Promise<{ priced: any; coupon: any; usageTerms: any }> {
    const { user, branchId, assetClass, customerId, package: pkg, card, dto, routeStops, routeKm, couponMeta, rentalModel, tripType } = params;
    const taxRate = await this.serverTaxRate(user.companyId, branchId);
    const compute = (discount: number): any =>
      card
        ? this.rateCards.quote({
            companyId: user.companyId,
            branchId,
            assetClass,
            customerId,
            rateCardId: String(card._id),
            rateUnit: dto.rateUnit,
            rentalModel,
            tripType,
            units: dto.units,
            estimatedKm: dto.estimatedKm,
            estimatedHours: dto.estimatedHours,
            driverDays: dto.driverDays,
            toll: dto.toll,
            parking: dto.parking,
            nightCharge: dto.nightCharge,
            routeStops,
            routeKm,
            discount,
            taxRate,
          }, card)
        : this.pricing.calculate({
            packageBasePrice: pkg?.basePrice ?? 0,
            includedKm: pkg?.km ?? 0,
            includedHours: pkg?.hours ?? 0,
            extraKmRate: pkg?.extraKmRate ?? 0,
            extraHourRate: pkg?.extraHourRate ?? 0,
            estimatedKm: dto.estimatedKm ?? pkg?.km ?? 0,
            estimatedHours: dto.estimatedHours ?? pkg?.hours ?? 0,
            rateUnit: pkg?.rateUnit as any,
            units: dto.units,
            minUnits: pkg?.minUnits,
            mobilisationFee: pkg?.mobilisationFee,
            driverCharge: dto.driverCharge ?? pkg?.driverAllowance ?? 0,
            driverPerDay: pkg?.driverPerDay ?? 0,
            driverDays: dto.driverDays ?? 0,
            withDriver: dto.withDriver !== false,
            toll: dto.toll,
            parking: dto.parking,
            airportFee: dto.airportFee,
            nightCharge: dto.nightCharge,
            routeStops,
            perStopFee: pkg?.perStopFee ?? 0,
            routeKm,
            routeKmRate: pkg?.routeKmRate ?? 0,
            customCharges: dto.customCharges,
            discount,
            taxRate,
          });
    const pricedBase = compute(0);
    const coupon = await this.resolveCouponDiscount(user.companyId, dto.discountCode, pricedBase.subtotal, couponMeta);
    const priced = coupon.discount > 0 ? compute(coupon.discount) : pricedBase;
    const usageTerms = card
      ? (priced as any).usageTerms || (pricedBase as any).usageTerms
      : pkg
        ? {
            source: 'package',
            unit: pkg.rateUnit,
            includedKm: Number(pkg.km) || 0,
            includedHours: Number(pkg.hours) || 0,
            extraKmRate: Number(pkg.extraKmRate) || 0,
            extraHourRate: Number(pkg.extraHourRate) || 0,
          }
        : null;
    return { priced, coupon, usageTerms };
  }

  private packageBookabilityInput(pkg: any, patch: Partial<CreatePackageDto> = {}): BookabilityInput {
    return {
      rentalModel: patch.rentalModel ?? pkg?.rentalModel,
      tripType: patch.tripType ?? pkg?.tripType,
      assetClass: patch.assetClass ?? pkg?.assetClass ?? 'car',
    };
  }

  async createPackage(user: AuthUser, dto: CreatePackageDto) {
    const branchId = dto.branchId || (!user.allBranches ? user.branchIds?.[0] : undefined);
    if (branchId) assertBranchAccess(user, branchId);
    const bookability = await this.assertBookableOrSkip(user.companyId, this.packageBookabilityInput(null, dto));
    return this.packages.create({
      ...dto,
      rentalModel: bookability.rentalModel ?? dto.rentalModel,
      branchId,
      companyId: user.companyId,
      driverAllowance: dto.driverAllowance ?? 0,
    });
  }
  async listPackages(user: AuthUser, branchId?: string) {
    const filter: any = { companyId: user.companyId, active: true };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      // Company-wide catalogue rows (no branch) remain visible by design.
      filter.$or = [{ branchId }, { branchId: { $exists: false } }, { branchId: null }];
    } else if (!user.allBranches) {
      applyBranchFence(filter, user);
    }
    return this.packages.find(filter).lean();
  }
  async listAllPackages(user: AuthUser, branchId?: string) {
    const filter: any = { companyId: user.companyId };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      filter.$or = [{ branchId }, { branchId: { $exists: false } }, { branchId: null }];
    } else if (!user.allBranches) {
      applyBranchFence(filter, user);
    }
    return this.packages.find(filter).sort({ createdAt: -1 }).lean();
  }
  private async loadPackageForWrite(user: AuthUser, id: string) {
    const p: any = await this.packages.findOne({ _id: id, companyId: user.companyId });
    if (!p) throw new NotFoundException('Package not found');
    assertResourceBranch(user, p.branchId);
    return p;
  }
  async updatePackage(user: AuthUser, id: string, dto: Partial<CreatePackageDto> & { active?: boolean }) {
    const p = await this.loadPackageForWrite(user, id);
    if (dto.branchId && dto.branchId !== p.branchId) assertBranchAccess(user, dto.branchId);
    const checkCombination =
      dto.rentalModel !== undefined || dto.tripType !== undefined || dto.assetClass !== undefined || dto.active !== false;
    if (checkCombination) {
      const bookability = await this.assertBookableOrSkip(user.companyId, this.packageBookabilityInput(p, dto));
      if (bookability.rentalModel) p.rentalModel = bookability.rentalModel;
    }
    Object.assign(p, dto);
    await p.save();
    return p;
  }

  async removePackage(user: AuthUser, id: string) {
    // Quotes/bookings keep immutable snapshots, so removing a plan is safe.
    const p = await this.loadPackageForWrite(user, id);
    await p.deleteOne();
    return { success: true };
  }

  // ---- Quotes (server-side pricing) ----
  private quoteSecret(): string {
    const secret =
      process.env.QUOTE_SIGNING_SECRET ||
      process.env.MEDIA_SIGNING_SECRET ||
      process.env.JWT_ACCESS_SECRET;
    if (!secret) {
      if ((process.env.NODE_ENV || '').toLowerCase() === 'production') {
        throw new Error('QUOTE_SIGNING_SECRET/MEDIA_SIGNING_SECRET is required in production');
      }
      return 'dev-quote-signing-secret';
    }
    return secret;
  }

  /** Signed, expiring public quote token (binds quote + tenant + expiry). */
  quotePublicToken(quote: any): string {
    const exp = quote?.validityUntil
      ? new Date(quote.validityUntil).getTime()
      : Date.now() + 30 * 24 * 3600 * 1000;
    const payload = `${String(quote._id)}:${String(quote.companyId)}:${exp}`;
    const sig = crypto.createHmac('sha256', this.quoteSecret()).update(payload).digest('base64url');
    return `${exp}.${sig}`;
  }

  private verifyQuotePublicToken(quote: any, token?: string): boolean {
    if (!token) return false;
    const [expRaw, sig] = String(token).split('.');
    const exp = Number(expRaw);
    if (!Number.isFinite(exp) || exp < Date.now() || !sig) return false;
    const payload = `${String(quote._id)}:${String(quote.companyId)}:${exp}`;
    const expected = crypto.createHmac('sha256', this.quoteSecret()).update(payload).digest('base64url');
    return expected.length === sig.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
  }

  private quotePublicUrl(quote: any): string {
    const base = (process.env.WEB_URL || 'http://localhost:5173').split(',')[0].trim();
    return `${base}/quotes/view/${String(quote._id)}?token=${encodeURIComponent(this.quotePublicToken(quote))}`;
  }

  async createQuote(user: AuthUser, dto: CreateQuoteDto) {
    this.assertNoUnvalidatedDiscount(dto);
    let pkg: any = null;
    if (dto.packageId) {
      pkg = await this.packages.findOne({ _id: dto.packageId, companyId: user.companyId }).lean();
      if (!pkg) throw new NotFoundException('Package not found');
    }
    let customerId = dto.customerId;
    const lead: any = dto.leadId
      ? await this.leads.findOne({ _id: dto.leadId, companyId: user.companyId }).lean()
      : null;
    if (dto.leadId && !lead) throw new NotFoundException('Lead not found');
    if (!customerId && lead?.customerId) {
      customerId = String(lead.customerId);
    }
    const customer: any = customerId
      ? await this.customers.findOne({ _id: customerId, companyId: user.companyId }).select('branchId').lean()
      : null;
    const relatedBranchId = pkg?.branchId || lead?.branchId || customer?.branchId;
    const targetBranchId =
      dto.branchId && dto.branchId !== 'all'
        ? dto.branchId
        : (!user.allBranches ? user.branchIds?.[0] : relatedBranchId) || relatedBranchId;
    if (!targetBranchId) throw new BadRequestException('A branch is required to create a quote');
    assertBranchAccess(user, targetBranchId);
    const quoteBranch: any = await this.branches.findOne({
      _id: targetBranchId,
      companyId: user.companyId,
      status: { $ne: 'deleted' },
      active: true,
    }).lean();
    if (!quoteBranch) throw new BadRequestException('Quote branch is invalid or inactive');
    if (relatedBranchId && String(relatedBranchId) !== String(targetBranchId)) {
      throw new BadRequestException('Quote branch does not match the selected package, lead or customer');
    }
    if (dto.projectSiteId) {
      const site: any = await this.projectSites.findOne({
        _id: dto.projectSiteId,
        companyId: user.companyId,
        active: true,
      }).lean();
      if (!site) throw new BadRequestException('Project site not found');
      if (site.branchId && String(site.branchId) !== String(targetBranchId)) {
        throw new BadRequestException('Project site belongs to a different branch');
      }
    }

    const assetClass = dto.assetClass || pkg?.assetClass ||
      this.templates.classFromCategory(pkg?.vehicleCategory || dto.vehicleCategory);
    const bookability = await this.assertBookableOrSkip(user.companyId, {
      rentalModel: dto.rentalModel ?? pkg?.rentalModel,
      tripType: dto.tripType ?? (dto.trip as any)?.tripType ?? pkg?.tripType,
      assetClass,
      bookingType: dto.bookingType,
    });
    const template = this.templates.validate(assetClass, dto);
    const branchCfg = await this.branchConfig.resolve(user.companyId, targetBranchId);
    const configuredCardId =
      branchCfg.effective?.defaultRateCardIds?.[assetClass] || undefined;
    let card: any = null;
    if (dto.rateCardId || !dto.packageId) {
      try {
        card = await this.rateCards.findFor({
          companyId: user.companyId,
          branchId: targetBranchId,
          assetClass,
          customerId,
          rateCardId: dto.rateCardId || configuredCardId,
          rentalModel: bookability.rentalModel,
          tripType: bookability.tripType,
        });
      } catch (e) {
        if (dto.rateCardId) throw e;
        // A stale branch default must not block quoting; fall back to auto-selection.
        card = await this.rateCards.findFor({
          companyId: user.companyId,
          branchId: targetBranchId,
          assetClass,
          customerId,
          rentalModel: bookability.rentalModel,
          tripType: bookability.tripType,
        });
      }
    }
    const quoteStops: any[] = dto.stops ?? dto.trip?.stops ?? [];
    const routeStops = Array.isArray(quoteStops) ? quoteStops.length : 0;
    const routeKm = Array.isArray(quoteStops)
      ? quoteStops.reduce((sum: number, stop: any) => sum + Math.max(0, Number(stop?.distanceKm ?? stop?.km ?? 0)), 0)
      : 0;
    const { priced, coupon, usageTerms } = await this.resolveDocumentPricing({
      user,
      branchId: targetBranchId,
      assetClass,
      customerId,
      package: pkg,
      card,
      dto,
      routeStops,
      routeKm,
      couponMeta: { customerId, vehicleCategory: dto.vehicleCategory, packageId: dto.packageId },
      rentalModel: bookability.rentalModel,
      tripType: bookability.tripType,
    });

    const quoteTaxCtx = await this.taxContext(user.companyId, targetBranchId, customerId);
    let maxExisting = 0;
    const existingQuotes = await this.quotes.find({ companyId: user.companyId }).select('quoteNumber').lean();
    for (const eq of existingQuotes) {
      const match = eq.quoteNumber?.match(/QT-(\d+)/i);
      if (match) {
        const n = parseInt(match[1], 10);
        if (!isNaN(n) && n > maxExisting) maxExisting = n;
      }
    }

    let quoteNumber = '';
    for (let attempt = 0; attempt < 30; attempt++) {
      quoteNumber = await this.counters.next(`quote:${user.companyId}`, 'QT-', 6);
      const seqNum = parseInt(quoteNumber.replace(/\D/g, ''), 10) || 0;
      if (seqNum <= maxExisting) {
        quoteNumber = `QT-${String(maxExisting + attempt + 1).padStart(6, '0')}`;
      }
      const exists = await this.quotes.exists({ companyId: user.companyId, quoteNumber });
      if (!exists) break;
    }
    const quoteLocale = await this.localeResolver.resolve(user.companyId, String(targetBranchId));
    const createdQuote = await this.quotes.create({
      quoteNumber,
      currency: quoteLocale.currency,
      locale: quoteLocale.locale,
      companyId: user.companyId,
      branchId: targetBranchId,
      customerId,
      leadId: dto.leadId,
      trip: mergeDedicatedTripDetails(dto.trip, sanitizeDedicatedTripDetails(dto.trip)),
      vehicleCategory: dto.vehicleCategory,
      assetClass,
      rentalModel: bookability.rentalModel,
      tripType: bookability.tripType,
      templateCode: template.code,
      rateCardId: card ? String(card._id) : undefined,
      stops: dto.stops ?? dto.trip?.stops ?? [],
      manifest: dto.manifest ?? dto.trip?.manifest ?? [],
      projectSiteId: dto.projectSiteId,
      loadDetails: dto.loadDetails,
      packageId: dto.packageId,
      usageTerms,
      withDriver: dto.withDriver !== false,
      lineItems: priced.lineItems,
      subtotal: priced.subtotal,
      discount: priced.discount,
      discountCode: coupon.snapshot?.code,
      discountSnapshot: coupon.snapshot,
      tax: priced.tax,
      total: priced.total,
      taxInclusive: Boolean((priced as any).taxInclusive),
      isInterstate: quoteTaxCtx.isInterstate,
      placeOfSupplyStateCode: quoteTaxCtx.placeOfSupplyStateCode,
      validityUntil: dto.validityUntil ? new Date(dto.validityUntil) : undefined,
      status: 'Draft',
    });

    if (dto.leadId) {
      await this.leads.updateOne(
        { _id: dto.leadId, companyId: user.companyId },
        {
          $set: { status: 'Quote Sent' },
          $push: { tags: `Quote ${quoteNumber}` },
        },
      );
    }

    return {
      ...createdQuote.toObject(),
      publicToken: this.quotePublicToken(createdQuote),
      publicUrl: this.quotePublicUrl(createdQuote),
    };
  }

  async listQuotes(user: AuthUser, branchId?: string): Promise<any[]> {
    const filter: any = { companyId: user.companyId };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      filter.branchId = branchId;
    } else {
      applyBranchFence(filter, user);
    }
    const quotes = await this.quotes.find(filter).sort({ createdAt: -1 }).limit(100).lean();

    const customerIds = quotes.map((q) => q.customerId).filter(Boolean);
    const leadIds = quotes.map((q) => q.leadId).filter(Boolean);

    const [customers, leads] = await Promise.all([
      customerIds.length ? this.customers.find({ _id: { $in: customerIds } }).select('name phone email customerNumber').lean() : [],
      leadIds.length ? this.leads.find({ _id: { $in: leadIds } }).select('leadNumber name phone email').lean() : [],
    ]);

    const custMap = new Map((customers as any[]).map((c) => [String(c._id), c]));
    const leadMap = new Map((leads as any[]).map((l) => [String(l._id), l]));

    return quotes.map((q) => ({
      ...q,
      customer: q.customerId ? custMap.get(String(q.customerId)) : null,
      lead: q.leadId ? leadMap.get(String(q.leadId)) : null,
    }));
  }

  async getQuote(user: AuthUser, id: string): Promise<any> {
    const quote: any = await this.quotes.findOne({ _id: id, companyId: user.companyId }).lean();
    if (!quote) throw new NotFoundException('Quote not found');
    assertResourceBranch(user, quote.branchId);

    let customer: any = null;
    if (quote.customerId) {
      customer = await this.customers.findOne({ _id: quote.customerId, companyId: user.companyId }).lean();
    }

    let lead: any = null;
    if (quote.leadId) {
      lead = await this.leads.findOne({ _id: quote.leadId, companyId: user.companyId }).lean();
      if (lead?.assignedUserId) {
        const assignedUser = await this.users.findOne({ _id: lead.assignedUserId }).select('name email phone role').lean();
        lead.assignedUser = assignedUser;
      }
    }

    let pkg: any = null;
    if (quote.packageId) {
      pkg = await this.packages.findOne({ _id: quote.packageId, companyId: user.companyId }).lean();
    }

    let branch: any = null;
    if (quote.branchId) {
      branch = await this.branches.findOne({ _id: quote.branchId, companyId: user.companyId }).lean();
    }

    const company = await this.companySettings.findOne({ companyId: user.companyId }).lean();

    return {
      ...quote,
      customer,
      lead,
      package: pkg,
      branch,
      publicToken: this.quotePublicToken(quote),
      publicUrl: this.quotePublicUrl(quote),
      company: company || {
        companyName: 'WheelHouse Ops Car Rentals',
        contactEmail: 'support@wheelhouse.com',
        contactPhone: '+91 98480 22334',
        currency: 'INR',
      },
    };
  }

  async sendQuoteEmail(user: AuthUser, id: string, recipientEmail?: string) {
    const enriched = await this.getQuote(user, id);
    const targetEmail = recipientEmail || enriched.customer?.email || enriched.lead?.email;
    if (!targetEmail) {
      throw new BadRequestException('No email address available for this quotation recipient.');
    }

    if (enriched.status === 'Draft') {
      await this.quotes.updateOne({ _id: id, companyId: user.companyId }, { $set: { status: 'Sent' } });
      this.events.publish('quote.sent', user.companyId, {
        quoteId: id,
        quoteNumber: enriched.quoteNumber,
        summary: `Quote ${enriched.quoteNumber} emailed to ${targetEmail}`,
      });
    }

    return {
      success: true,
      quoteNumber: enriched.quoteNumber,
      sentTo: targetEmail,
      publicUrl: enriched.publicUrl,
      message: `Quotation ${enriched.quoteNumber} successfully dispatched to ${targetEmail}`,
    };
  }

  async getPublicQuote(id: string, token?: string) {
    const quote: any = await this.quotes.findOne({ _id: id }).lean();
    // Public access requires a signed, expiring token bound to this quote.
    if (!quote || !this.verifyQuotePublicToken(quote, token)) {
      throw new NotFoundException('Quotation not found or link expired.');
    }
    if (quote.validityUntil && new Date(quote.validityUntil).getTime() < Date.now()) {
      throw new NotFoundException('Quotation has expired.');
    }

    const company = await this.companySettings.findOne({ companyId: quote.companyId })
      .select('companyName logoUrl contactEmail contactPhone taxId currency').lean();

    let customer: any = null;
    if (quote.customerId) {
      // Minimal public fields only — no address, GSTIN or contact details.
      customer = await this.customers
        .findOne({ _id: quote.customerId, companyId: quote.companyId })
        .select('name customerNumber').lean();
    }

    let branch: any = null;
    if (quote.branchId) {
      branch = await this.branches
        .findOne({ _id: quote.branchId, companyId: quote.companyId })
        .select('name city').lean();
    }

    return {
      _id: quote._id,
      quoteNumber: quote.quoteNumber,
      status: quote.status,
      trip: quote.trip,
      vehicleCategory: quote.vehicleCategory,
      withDriver: quote.withDriver,
      lineItems: quote.lineItems,
      subtotal: quote.subtotal,
      discount: quote.discount,
      tax: quote.tax,
      total: quote.total,
      validityUntil: quote.validityUntil,
      createdAt: quote.createdAt,
      customer,
      branch,
      company: company || { currency: 'INR' },
    };
  }

  async customerRespondQuote(id: string, action: 'accept' | 'reject', feedback?: string, token?: string) {
    const quote: any = await this.quotes.findById(id);
    if (!quote || !this.verifyQuotePublicToken(quote, token)) {
      throw new NotFoundException('Quotation not found or link expired.');
    }
    if (quote.validityUntil && new Date(quote.validityUntil).getTime() < Date.now()) {
      throw new BadRequestException('Quotation has expired.');
    }
    if (['Converted', 'Expired'].includes(quote.status)) {
      throw new BadRequestException(`Quotation cannot be updated because its status is already ${quote.status}.`);
    }

    if (action === 'accept') {
      quote.status = 'Accepted';
      await quote.save();

      if (quote.leadId) {
        await this.leads.updateOne(
          { _id: quote.leadId },
          {
            $set: { status: 'Confirmed' },
            $push: {
              tags: 'Quote Accepted',
            },
          },
        );
      }

      this.events.publish('quote.accepted', quote.companyId, {
        quoteId: String(quote._id),
        quoteNumber: quote.quoteNumber,
        summary: `Customer accepted quote ${quote.quoteNumber}`,
      });

      // Cleanup alternate unconfirmed quotes for the same lead or customer
      await this.cleanupAlternateQuotes(quote);
    } else {
      quote.status = 'Rejected';
      await quote.save();

      if (quote.leadId) {
        await this.leads.updateOne(
          { _id: quote.leadId },
          {
            $push: {
              tags: 'Quote Declined',
            },
          },
        );
      }

      this.events.publish('quote.sent', quote.companyId, {
        quoteId: String(quote._id),
        quoteNumber: quote.quoteNumber,
        summary: `Customer declined quote ${quote.quoteNumber}: ${feedback || 'No reason provided'}`,
      });
    }

    return {
      success: true,
      quoteNumber: quote.quoteNumber,
      status: quote.status,
      message: action === 'accept' ? 'Quotation accepted successfully!' : 'Feedback recorded. Thank you.',
    };
  }

  /**
   * When a quote is confirmed/accepted/converted, remove all alternate exploratory
   * quotes for that same lead/customer so only the confirmed quotation remains.
   */
  async cleanupAlternateQuotes(confirmedQuote: any, session?: any) {
    if (!confirmedQuote) return;
    const deleteFilters: any[] = [];
    if (confirmedQuote.leadId) {
      deleteFilters.push({
        leadId: confirmedQuote.leadId,
        companyId: confirmedQuote.companyId,
        _id: { $ne: confirmedQuote._id },
        status: { $nin: ['Accepted', 'Converted'] },
      });
    }
    if (confirmedQuote.customerId) {
      deleteFilters.push({
        customerId: confirmedQuote.customerId,
        companyId: confirmedQuote.companyId,
        _id: { $ne: confirmedQuote._id },
        status: { $nin: ['Accepted', 'Converted'] },
      });
    }

    for (const filter of deleteFilters) {
      await this.quotes.deleteMany(filter, session ? { session } : {});
    }
  }

  /** Quote lifecycle: Draft → Sent → Accepted/Rejected/Expired. Converted is set automatically on booking. */
  async updateQuoteStatus(user: AuthUser, id: string, to: string) {
    const allowed: Record<string, string[]> = {
      Draft: ['Sent', 'Accepted', 'Expired'],
      Sent: ['Accepted', 'Rejected', 'Expired'],
      Accepted: ['Expired'],
      Rejected: [],
      Expired: [],
      Converted: [],
    };
    const q: any = await this.quotes.findOne({ _id: id, companyId: user.companyId });
    if (!q) throw new NotFoundException('Quote not found');
    assertResourceBranch(user, q.branchId);
    if (!(allowed[q.status] ?? []).includes(to)) {
      throw new BadRequestException(`Invalid quote transition ${q.status} -> ${to}`);
    }
    q.status = to;
    await q.save();

    if (to === 'Accepted') {
      await this.cleanupAlternateQuotes(q);
      if (q.leadId) {
        await this.leads.updateOne(
          { _id: q.leadId },
          {
            $set: { status: 'Confirmed' },
            $push: { tags: 'Quote Accepted' },
          },
        );
      }
    }

    this.events.publish(to === 'Accepted' ? 'quote.accepted' : 'quote.sent', user.companyId, {
      quoteId: String(q._id),
      quoteNumber: q.quoteNumber,
      summary: `Quote ${q.quoteNumber} ${to.toLowerCase()}`,
    });
    return q;
  }

  // ---- Availability ----
  private overlapWindow(scheduledAt?: Date, estimatedHours?: number) {
    // Phase 3: interval overlap on [scheduledAt, scheduledAt+estimatedHours).
    const start = scheduledAt ? new Date(scheduledAt) : new Date();
    const hrs = Number.isFinite(Number(estimatedHours)) && Number(estimatedHours) > 0
      ? Math.min(72, Number(estimatedHours)) : 4;
    const end = new Date(start.getTime() + hrs * 3600 * 1000);
    return { start, end };
  }

  /** Interval overlap: existing [s, s+dur) overlaps [start, end) iff s < end && s+dur > start. */
  private async findIntervalClash(base: any, resourceKey: 'vehicleId' | 'driverId', resourceId: string, start: Date, end: Date, session?: any) {
    const candidates: any[] = await this.bookings.find({
      ...base, [resourceKey]: resourceId, scheduledAt: { $lt: end },
    }).sort({ scheduledAt: 1 }).setOptions(session ? { session } : {}).lean();
    for (const c of candidates) {
      const s = c.scheduledAt ? new Date(c.scheduledAt).getTime() : 0;
      const durHrs = Number(c.estimatedHours ?? c.trip?.estimatedHours ?? 4) || 4;
      const e = s + Math.min(72, Math.max(0.5, durHrs)) * 3600 * 1000;
      if (s < end.getTime() && e > start.getTime()) return c;
    }
    return null;
  }

  async checkAvailability(companyId: string, vehicleId?: string, driverId?: string, scheduledAt?: Date, excludeBookingId?: string, estimatedHours?: number, session?: any, user?: AuthUser) {
    let vehicleDoc: any = null;
    let driverDoc: any = null;
    if (vehicleId) {
      vehicleDoc = await this.vehicles.findOne({ _id: vehicleId, companyId }).lean();
      if (!vehicleDoc) throw new NotFoundException('Vehicle not found');
      if (user) assertResourceBranch(user, vehicleDoc.branchId);
    }
    if (driverId) {
      driverDoc = await this.drivers.findOne({ _id: driverId, companyId }).lean();
      if (!driverDoc) throw new NotFoundException('Driver not found');
      if (user) {
        const branches = [driverDoc.branchId, ...(driverDoc.branchIds ?? [])].filter(Boolean).map(String);
        if (!user.allBranches && !branches.some((id) => (user.branchIds ?? []).includes(id))) {
          throw new ForbiddenException('Driver branch access denied');
        }
      }
    }
    const { start, end } = this.overlapWindow(scheduledAt, estimatedHours);
    const settings: any = await this.companySettings.findOne({ companyId }).select('bookingRules').lean();
    let availabilityConfig: any = null;
    try {
      const configBranchId = vehicleDoc?.branchId || driverDoc?.branchId || driverDoc?.branchIds?.[0];
      availabilityConfig = await this.branchConfig.resolve(companyId, configBranchId);
    } catch {
      availabilityConfig = null;
    }
    const effective = availabilityConfig?.effective ?? {};
    const bufferMinutes = Math.min(
      240,
      Math.max(
        0,
        Number(effective.turnaroundMinutes ?? settings?.bookingRules?.turnaroundMinutes ?? 0),
      ),
    );
    const vehicleStart = new Date(start.getTime() - bufferMinutes * 60000);
    const vehicleEnd = new Date(end.getTime() + bufferMinutes * 60000);
    const conflicts: any[] = [];

    // Branch operating hours and weekly-off enforcement.
    const openTime = String(effective.openTime || '00:00');
    const closeTime = String(effective.closeTime || '23:59');
    const weeklyOff: number[] = Array.isArray(effective.weeklyOff) ? effective.weeklyOff : [];
    if ((openTime !== '00:00' || closeTime !== '23:59' || weeklyOff.length > 0) && scheduledAt) {
      const tz = String(effective.timezone || 'Asia/Kolkata');
      let weekday = start.getDay();
      let minutes = start.getHours() * 60 + start.getMinutes();
      try {
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: tz,
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).formatToParts(start);
        const wd = parts.find((p) => p.type === 'weekday')?.value ?? '';
        const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
        const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
        weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wd);
        if (weekday < 0) weekday = start.getDay();
        minutes = (hour % 24) * 60 + minute;
      } catch {
        /* fallback to server local time */
      }
      const toMin = (value: string) => {
        const [h, m] = value.split(':').map(Number);
        return (Number(h) || 0) * 60 + (Number(m) || 0);
      };
      const open = toMin(openTime);
      const close = toMin(closeTime);
      const outside =
        weeklyOff.includes(weekday) ||
        (open <= close ? minutes < open || minutes > close : minutes < open && minutes > close);
      if (outside) {
        conflicts.push({
          resource: 'branch',
          message: `Outside branch operating hours (${openTime}–${closeTime}${weeklyOff.length ? `, weekly off ${weeklyOff.join(',')}` : ''})`,
          operatingHours: { openTime, closeTime, weeklyOff, timezone: tz },
        });
      }
    }

    const base: any = { companyId, status: { $in: ACTIVE_BOOKING_STATUSES } };
    if (excludeBookingId) base._id = { $ne: excludeBookingId };
    if (vehicleId) {
      const clash: any = await this.findIntervalClash(base, 'vehicleId', vehicleId, vehicleStart, vehicleEnd, session);
      if (clash) {
        conflicts.push({
          resource: 'vehicle',
          vehicleId,
          bookingId: String(clash._id),
          bookingNumber: clash.bookingNumber,
          status: clash.status,
          scheduledAt: clash.scheduledAt,
          trip: clash.trip,
          message: `Vehicle already booked in window (${clash.bookingNumber}, ${clash.status})`,
        });
      }
      if (!vehicleDoc) conflicts.push({ resource: 'vehicle', message: 'Vehicle not found in company' });
      else if (
        ['Maintenance', 'Inactive', 'Retired'].includes(vehicleDoc.status) ||
        (!excludeBookingId && ['Assigned', 'On Trip', 'Reserved'].includes(vehicleDoc.status))
      ) {
        // Assigned/On Trip/Reserved usually means a CaaS lease or another
        // active allocation. Do not offer that asset to a new rental. When
        // re-checking an existing booking (excludeBookingId set), its own
        // Assigned status must not block confirmation/assignment.
        conflicts.push({ resource: 'vehicle', message: `Vehicle ${vehicleDoc.status}` });
      } else {
        const comp = await this.compliance.evaluateVehicle(companyId, vehicleDoc);
        if (!comp.allowed) {
          conflicts.push({
            resource: 'vehicle',
            vehicleId,
            message: `Compliance blocked: ${[
              comp.missing.length ? `missing ${comp.missing.join(', ')}` : '',
              comp.expired.length ? `expired ${comp.expired.join(', ')}` : '',
            ].filter(Boolean).join('; ')}`,
            compliance: comp,
          });
        }
        const allocationConflicts = await this.allocations.conflicts(
          companyId,
          vehicleId,
          vehicleStart,
          vehicleEnd,
          excludeBookingId,
        );
        for (const row of allocationConflicts) {
          if (row.source === 'booking' && String(row.sourceId) === String(excludeBookingId || '')) continue;
          conflicts.push({
            resource: 'vehicle',
            vehicleId,
            allocationId: String(row._id),
            source: row.source,
            message: `Vehicle has an active ${row.source} allocation from ${new Date(row.startAt).toLocaleString()} to ${new Date(row.endAt).toLocaleString()}`,
          });
        }
      }
      // Always surface the specific block, even when the vehicle status already
      // reads Reserved/Assigned because of it — otherwise users only see the
      // generic status conflict and never the block type/reason/window.
      const block: any = await this.blocks.findOne({
        companyId,
        vehicleId,
        startAt: { $lt: end },
        endAt: { $gt: start },
      }).lean();
      if (block) {
        conflicts.push({
          resource: 'vehicle',
          vehicleId,
          message: `Vehicle blocked (${block.type}) from ${new Date(block.startAt).toLocaleString()} to ${new Date(block.endAt).toLocaleString()}${block.reason ? ` — ${block.reason}` : ''}`,
          block: { id: String(block._id), type: block.type, startAt: block.startAt, endAt: block.endAt, reason: block.reason },
        });
      }
    }
    if (driverId) {
      const clash: any = await this.findIntervalClash(base, 'driverId', driverId, start, end, session);
      if (clash) {
        conflicts.push({
          resource: 'driver',
          driverId,
          bookingId: String(clash._id),
          bookingNumber: clash.bookingNumber,
          status: clash.status,
          scheduledAt: clash.scheduledAt,
          trip: clash.trip,
          message: `Driver already booked in window (${clash.bookingNumber}, ${clash.status})`,
        });
      }
      if (!driverDoc) conflicts.push({ resource: 'driver', message: 'Driver not found in company' });
      else if (['Off Duty', 'Leave', 'Inactive'].includes(driverDoc.status)) {
        conflicts.push({ resource: 'driver', message: `Driver ${driverDoc.status}` });
      } else if (vehicleDoc) {
        const qualification = this.compliance.evaluateDriver(vehicleDoc.assetClass || 'car', driverDoc);
        if (!qualification.allowed) {
          conflicts.push({
            resource: 'driver',
            driverId,
            message: `Driver qualification: ${qualification.reasons.join('; ')}`,
            qualification,
          });
        }
      }
      // Fatigue / duty limits. These are branch policy values; 0 or missing
      // means “no limit configured”, not “unlimited by accident”.
      const maxTrips = Math.max(0, Number(effective.maxTripsPerDriverPerDay ?? 0));
      const maxDuty = Math.max(0, Number(effective.maxDutyHours ?? 0));
      if (maxTrips > 0 || maxDuty > 0) {
        const dayStart = new Date(start);
        dayStart.setHours(0, 0, 0, 0);
        const dayEnd = new Date(dayStart.getTime() + 86400000);
        const dayBookings: any[] = await this.bookings.find({
          companyId,
          driverId,
          status: { $in: ACTIVE_BOOKING_STATUSES },
          scheduledAt: { $gte: dayStart, $lt: dayEnd },
          ...(excludeBookingId ? { _id: { $ne: excludeBookingId } } : {}),
        }).select('estimatedHours').lean();
        if (maxTrips > 0 && dayBookings.length + 1 > maxTrips) {
          conflicts.push({
            resource: 'driver',
            driverId,
            message: `Driver duty limit: max ${maxTrips} trips/day (already ${dayBookings.length})`,
          });
        }
        if (maxDuty > 0) {
          const dutySoFar = dayBookings.reduce(
            (sum, b) => sum + Math.max(0, Number(b.estimatedHours ?? 4) || 4),
            0,
          );
          const requestedHours = Math.max(0, Number(estimatedHours ?? 4) || 4);
          if (dutySoFar + requestedHours > maxDuty) {
            conflicts.push({
              resource: 'driver',
              driverId,
              message: `Driver duty limit: max ${maxDuty}h/day (already ${dutySoFar}h, requested ${requestedHours}h)`,
            });
          }
        }
      }

      if (driverDoc?.shiftStart && driverDoc?.shiftEnd) {
        const toMin = (value: string) => {
          const [h, m] = String(value).split(':');
          return Number(h) * 60 + Number(m);
        };
        const shiftTz = String(effective.timezone || 'Asia/Kolkata');
        let bookingMin = start.getHours() * 60 + start.getMinutes();
        try {
          const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: shiftTz,
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          }).formatToParts(start);
          const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
          const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
          bookingMin = (hour % 24) * 60 + minute;
        } catch {
          /* fall back to server-local time */
        }
        const from = toMin(driverDoc.shiftStart);
        const to = toMin(driverDoc.shiftEnd);
        const inShift = from <= to
          ? bookingMin >= from && bookingMin <= to
          : bookingMin >= from || bookingMin <= to; // overnight shift
        if (!inShift) {
          conflicts.push({
            resource: 'driver',
            driverId,
            message: `Driver is off shift (${driverDoc.shiftStart}–${driverDoc.shiftEnd}) at the requested time`,
          });
        }
      }
    }
    return { available: conflicts.length === 0, conflicts, window: { start, end } };
  }

  /** Record a refundable security deposit hold/release (no gateway capture). */
  async setBookingDeposit(
    user: AuthUser,
    id: string,
    action: 'hold' | 'release' | 'forfeit',
    amount?: number,
    notes?: string,
  ) {
    const b: any = await this.bookings.findById(id);
    if (!b) throw new NotFoundException('Booking not found');
    assertSameCompany(user, b.companyId);
    assertResourceBranch(user, b.branchId);
    if (action === 'hold') {
      const value = Number(amount ?? b.depositAmount ?? 0);
      if (!Number.isFinite(value) || value < 0) throw new BadRequestException('Invalid deposit amount');
      b.depositAmount = value;
      b.depositStatus = 'held';
      b.depositHeldAt = new Date();
    } else if (action === 'release') {
      if (b.depositStatus !== 'held') throw new BadRequestException('No deposit is currently held');
      b.depositStatus = 'released';
      b.depositReleasedAt = new Date();
    } else {
      if (b.depositStatus !== 'held') throw new BadRequestException('No deposit is currently held');
      b.depositStatus = 'forfeited';
      b.depositReleasedAt = new Date();
    }
    if (notes) b.depositNotes = String(notes).slice(0, 500);
    const ledgerAmount =
      action === 'hold' ? Number(b.depositAmount || 0) : Number(b.depositAmount || 0);
    await b.save();
    if (ledgerAmount > 0 || action === 'hold') {
      await this.depositTxns.create({
        companyId: b.companyId,
        branchId: b.branchId,
        bookingId: String(b._id),
        type: action,
        amount: round2(Math.max(0, ledgerAmount)),
        method: 'manual',
        status: 'completed',
        notes: notes ? String(notes).slice(0, 500) : undefined,
        createdBy: user.sub,
      });
    }
    await this.auditLog.write({
      companyId: b.companyId,
      actorId: user.sub,
      action: `booking.deposit.${action}`,
      entity: 'booking',
      entityId: String(b._id),
      after: { depositAmount: b.depositAmount, depositStatus: b.depositStatus, notes },
    });
    return b;
  }

  async getAvailabilityDashboard(user: AuthUser, from: Date, to: Date, branchId?: string) {
    const companyId = user.companyId;
    // 1. Base filter: OPEN trips that could overlap the range. A trip that
    // STARTED BEFORE `from` but is still running (vehicle "On Trip") must be
    // included — filtering scheduledAt >= from hid ongoing trips and made
    // busy resources look "100% available". The active-status set is
    // inherently bounded (finished trips leave it), so no lower date bound.
    const bookingFilter: any = {
      companyId,
      status: { $in: ACTIVE_BOOKING_STATUSES },
      scheduledAt: { $lte: to },
    };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      bookingFilter.branchId = branchId;
    } else {
      applyBranchFence(bookingFilter, user);
    }

    // 2. Fetch candidates, then keep those whose [start, start+duration)
    // window actually overlaps [from, to].
    const candidates = await this.bookings.find(bookingFilter).sort({ scheduledAt: 1 }).lean();
    const fromMs = new Date(from).getTime();
    const bookings = (candidates as any[]).filter((b) => {
      const s = b.scheduledAt ? new Date(b.scheduledAt).getTime() : NaN;
      if (!Number.isFinite(s)) return true;
      const durHrs = Math.min(72, Math.max(0.5, Number(b.estimatedHours ?? b.trip?.estimatedHours ?? 4) || 4));
      return s + durHrs * 3600 * 1000 >= fromMs;
    });

    // 3. Fetch all drivers and vehicles for the company (with optional branch filter)
    const driverFilter: any = { companyId, status: { $ne: 'deleted' } };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      driverFilter.branchIds = branchId;
    } else if (!user.allBranches) {
      const or = branchFenceOr(user, ['branchId', 'branchIds']);
      if (or) driverFilter.$or = or;
    }
    const allDrivers = await this.drivers.find(driverFilter).lean();

    const vehicleFilter: any = { companyId };
    if (branchId && branchId !== 'all') {
      assertBranchAccess(user, branchId);
      vehicleFilter.branchId = branchId;
    } else {
      applyBranchFence(vehicleFilter, user);
    }
    const allVehicles = await this.vehicles.find(vehicleFilter).lean();

    // 4. Build driver map and vehicle map for quick lookup
    const driverMap = new Map(allDrivers.map((d: any) => [String(d._id), d]));
    const vehicleMap = new Map(allVehicles.map((v: any) => [String(v._id), v]));

    // 5. Group bookings by driverId
    const driverBookings = new Map<string, any[]>();
    const vehicleBookings = new Map<string, any[]>();

    for (const b of bookings as any[]) {
      if (b.driverId) {
        const key = String(b.driverId);
        if (!driverBookings.has(key)) driverBookings.set(key, []);
        driverBookings.get(key)!.push(b);
      }
      if (b.vehicleId) {
        const key = String(b.vehicleId);
        if (!vehicleBookings.has(key)) vehicleBookings.set(key, []);
        vehicleBookings.get(key)!.push(b);
      }
    }

    // 6. Build driver schedule array
    const drivers = allDrivers.map((d: any) => {
      const id = String(d._id);
      const bks = driverBookings.get(id) || [];
      const totalHours = bks.reduce((sum: number, b: any) => sum + (Number(b.estimatedHours) || 4), 0);
      // Unique vehicles
      const vMap = new Map<string, { vehicleId: string; registrationNumber: string; count: number }>();
      for (const b of bks) {
        if (b.vehicleId) {
          const vid = String(b.vehicleId);
          const v = vehicleMap.get(vid);
          if (vMap.has(vid)) { vMap.get(vid)!.count++; }
          else { vMap.set(vid, { vehicleId: vid, registrationNumber: (v as any)?.registrationNumber || vid, count: 1 }); }
        }
      }
      return {
        _id: id,
        name: d.name,
        phone: d.phone,
        status: d.status,
        preferredShift: d.preferredShift,
        licenseExpiry: d.licenseExpiry,
        bookingCount: bks.length,
        totalBookedHours: totalHours,
        vehicles: Array.from(vMap.values()),
        bookings: bks.map((b: any) => {
          const v = b.vehicleId ? vehicleMap.get(String(b.vehicleId)) : null;
          return {
            bookingId: String(b._id),
            bookingNumber: b.bookingNumber,
            status: b.status,
            scheduledAt: b.scheduledAt,
            estimatedHours: b.estimatedHours || 4,
            vehicleId: b.vehicleId ? String(b.vehicleId) : null,
            vehicleReg: (v as any)?.registrationNumber || null,
            trip: b.trip || {},
          };
        }),
      };
    });

    // 7. Build vehicle schedule array
    const vehicles = allVehicles.map((v: any) => {
      const id = String(v._id);
      const bks = vehicleBookings.get(id) || [];
      const totalHours = bks.reduce((sum: number, b: any) => sum + (Number(b.estimatedHours) || 4), 0);
      // Unique drivers
      const dMap = new Map<string, { driverId: string; name: string; count: number }>();
      for (const b of bks) {
        if (b.driverId) {
          const did = String(b.driverId);
          const dr = driverMap.get(did);
          if (dMap.has(did)) { dMap.get(did)!.count++; }
          else { dMap.set(did, { driverId: did, name: (dr as any)?.name || did, count: 1 }); }
        }
      }
      return {
        _id: id,
        registrationNumber: v.registrationNumber,
        make: v.make,
        model: v.model,
        status: v.status,
        bookingCount: bks.length,
        totalBookedHours: totalHours,
        drivers: Array.from(dMap.values()),
        bookings: bks.map((b: any) => {
          const dr = b.driverId ? driverMap.get(String(b.driverId)) : null;
          return {
            bookingId: String(b._id),
            bookingNumber: b.bookingNumber,
            status: b.status,
            scheduledAt: b.scheduledAt,
            estimatedHours: b.estimatedHours || 4,
            driverId: b.driverId ? String(b.driverId) : null,
            driverName: (dr as any)?.name || null,
            trip: b.trip || {},
          };
        }),
      };
    });

    // 8. Summary stats
    const driverSummary = {
      total: allDrivers.length,
      available: allDrivers.filter((d: any) => d.status === 'Available').length,
      onDuty: allDrivers.filter((d: any) => ['Assigned', 'On Duty'].includes(d.status)).length,
      offDuty: allDrivers.filter((d: any) => ['Off Duty', 'On Leave', 'Leave', 'Inactive'].includes(d.status)).length,
    };
    const vehicleSummary = {
      total: allVehicles.length,
      available: allVehicles.filter((v: any) => v.status === 'Available').length,
      onTrip: allVehicles.filter((v: any) => ['Reserved', 'Assigned', 'On Trip'].includes(v.status)).length,
      maintenance: allVehicles.filter((v: any) => v.status === 'Maintenance').length,
      inactive: allVehicles.filter((v: any) => ['Inactive', 'Retired'].includes(v.status)).length,
    };

    return { period: { from, to }, driverSummary, vehicleSummary, drivers, vehicles };
  }

  // ---- Bookings ----
  async createBooking(user: AuthUser, dto: CreateBookingDto) {
    this.assertNoUnvalidatedDiscount(dto);
    // Central plan/trial quota: period-scoped bookings, not a lifetime count.
    if (!user.isPlatformSuperAdmin && user.companyId) {
      await this.quotas.assertCanAdd(user.companyId, 'booking');
    }

    let targetBranchId =
      dto.branchId && dto.branchId !== 'all'
        ? dto.branchId
        : !user.allBranches && user.branchIds?.length
          ? user.branchIds[0]
          : undefined;
    if (targetBranchId) assertBranchAccess(user, targetBranchId);
    if (dto.projectSiteId) {
      const site: any = await this.projectSites.findOne({
        _id: dto.projectSiteId,
        companyId: user.companyId,
        active: true,
      }).lean();
      if (!site) throw new BadRequestException('Project site not found');
      if (site.branchId && targetBranchId && String(site.branchId) !== String(targetBranchId)) {
        throw new BadRequestException('Project site belongs to a different branch');
      }
    }
    let pricingSnapshot: any;
    let discountSnapshot: any;
    let quote: any = null;
    let selectedPackage: any = null;
    let bookingAssetClass = dto.assetClass || 'car';
    let bookingRentalModel: string | undefined;
    let bookingTripType: string | undefined;
    let bookingTemplateCode: string | undefined;
    let bookingRateCardId: string | undefined;
    const earlyVehicle: any = dto.vehicleId
      ? await this.vehicles.findOne({ _id: dto.vehicleId, companyId: user.companyId }).select('assetClass branchId').lean()
      : null;
    if (dto.quoteId) {
      quote = await this.quotes.findOne({ _id: dto.quoteId, companyId: user.companyId }).lean();
      if (!quote) throw new NotFoundException('Quote not found');
      // Quote must be usable — Draft, Sent, or Accepted, unexpired, same customer, single-use.
      const convertibleStatuses = ['Draft', 'Sent', 'Accepted'];
      if (!convertibleStatuses.includes(quote.status)) {
        throw new BadRequestException(`Quote ${quote.quoteNumber} is ${quote.status}, only active quotes (Draft, Sent, Accepted) can convert`);
      }
      if (quote.validityUntil && new Date(quote.validityUntil).getTime() < Date.now()) {
        throw new BadRequestException(`Quote ${quote.quoteNumber} expired`);
      }
      if (dto.customerId && quote.customerId && String(quote.customerId) !== String(dto.customerId)) {
        throw new BadRequestException('Quote customer does not match booking customer');
      }
      pricingSnapshot = {
        lineItems: quote.lineItems, subtotal: quote.subtotal,
        discount: quote.discount, tax: quote.tax, total: quote.total,
        taxInclusive: Boolean((quote as any).taxInclusive),
        isInterstate: Boolean((quote as any).isInterstate),
        placeOfSupplyStateCode: (quote as any).placeOfSupplyStateCode,
        quoteId: dto.quoteId,
        ...((quote as any).usageTerms ? { usageTerms: (quote as any).usageTerms } : {}),
      };
      if (Number(quote.discount || 0) > 0) {
        discountSnapshot = (quote as any).discountSnapshot || {
          code: (quote as any).discountCode,
          discount: quote.discount,
          source: 'quote',
        };
      }
      bookingAssetClass = quote.assetClass || dto.assetClass ||
        this.templates.classFromCategory(quote.vehicleCategory);
      bookingTemplateCode = quote.templateCode || this.templates.forAssetClass(bookingAssetClass).code;
      bookingRateCardId = quote.rateCardId;
      const quoteBookability = await this.assertBookableOrSkip(user.companyId, {
        rentalModel: dto.rentalModel ?? (quote as any).rentalModel,
        tripType: dto.tripType ?? (quote as any).tripType ?? (quote.trip as any)?.tripType,
        assetClass: bookingAssetClass,
        bookingType: dto.bookingType,
      });
      bookingRentalModel = quoteBookability.rentalModel;
      bookingTripType = quoteBookability.tripType;
      this.templates.validate(bookingAssetClass, {
        ...dto,
        trip: { ...(quote.trip ?? {}), ...(dto.trip ?? {}) },
        manifest: dto.manifest ?? quote.manifest,
        stops: dto.stops ?? quote.stops,
        projectSiteId: dto.projectSiteId ?? quote.projectSiteId,
      });
    } else {
      let pkg: any = null;
      if (dto.packageId) {
        pkg = await this.packages.findOne({ _id: dto.packageId, companyId: user.companyId }).lean();
        if (!pkg) throw new NotFoundException('Package not found');
        selectedPackage = pkg;
      }
      bookingAssetClass = dto.assetClass || earlyVehicle?.assetClass || pkg?.assetClass ||
        this.templates.classFromCategory(pkg?.vehicleCategory || dto.trip?.vehicleCategory);
      const bookability = await this.assertBookableOrSkip(user.companyId, {
        rentalModel: dto.rentalModel ?? pkg?.rentalModel,
        tripType: dto.tripType ?? (dto.trip as any)?.tripType ?? pkg?.tripType,
        assetClass: bookingAssetClass,
        bookingType: dto.bookingType,
      });
      bookingRentalModel = bookability.rentalModel;
      bookingTripType = bookability.tripType;
      const template = this.templates.validate(bookingAssetClass, dto);
      bookingTemplateCode = template.code;
      const branchCfg = await this.branchConfig.resolve(user.companyId, targetBranchId);
      const configuredCardId = branchCfg.effective?.defaultRateCardIds?.[bookingAssetClass] || undefined;
      let card: any = null;
      if (dto.rateCardId || !dto.packageId) {
        try {
          card = await this.rateCards.findFor({
            companyId: user.companyId,
            branchId: targetBranchId,
            assetClass: bookingAssetClass,
            customerId: dto.customerId,
            rateCardId: dto.rateCardId || configuredCardId,
            rentalModel: bookability.rentalModel,
            tripType: bookability.tripType,
          });
        } catch (e) {
          if (dto.rateCardId) throw e;
          card = await this.rateCards.findFor({
            companyId: user.companyId,
            branchId: targetBranchId,
            assetClass: bookingAssetClass,
            customerId: dto.customerId,
            rentalModel: bookability.rentalModel,
            tripType: bookability.tripType,
          });
        }
      }
      const bookingStops: any[] = dto.stops ?? dto.trip?.stops ?? quote?.stops ?? [];
      const routeStops = Array.isArray(bookingStops) ? bookingStops.length : 0;
      const routeKm = Array.isArray(bookingStops)
        ? bookingStops.reduce((sum: number, stop: any) => sum + Math.max(0, Number(stop?.distanceKm ?? stop?.km ?? 0)), 0)
        : 0;
      const { priced, coupon, usageTerms: bookingUsageTerms } = await this.resolveDocumentPricing({
        user,
        branchId: targetBranchId,
        assetClass: bookingAssetClass,
        customerId: dto.customerId,
        package: pkg,
        card,
        dto,
        routeStops,
        routeKm,
        couponMeta: {
          customerId: dto.customerId,
          vehicleCategory: pkg?.vehicleCategory || dto.trip?.vehicleCategory || bookingAssetClass,
          packageId: dto.packageId,
        },
        rentalModel: bookingRentalModel,
        tripType: bookingTripType,
      });
      if (coupon.snapshot) discountSnapshot = coupon.snapshot;
      bookingRateCardId = card ? String(card._id) : undefined;
      pricingSnapshot = priced;
      if (bookingUsageTerms) pricingSnapshot.usageTerms = bookingUsageTerms;
    }

    // Phase 6.2: WheelHouse Pass rental coupon pre-validation. The coupon
    // snapshot must originate from the pass entitlement hook (never a client
    // echo); quota consumption happens once inside the booking transaction.
    let passRentalCouponContext:
      | { customerId: string; subtotalPaise: number; referenceId: string }
      | undefined;
    if (
      discountSnapshot &&
      String(discountSnapshot.code || '').trim().toUpperCase() === RIDE_PASS_RENTAL_COUPON_CODE
    ) {
      if (String(discountSnapshot.source || '') !== 'wheelhouse_pass') {
        throw new BadRequestException('WheelHouse Pass rental coupon snapshot is invalid');
      }
      const appliedCustomerId = String(dto.customerId ?? (quote as any)?.customerId ?? '').trim();
      if (!appliedCustomerId) {
        throw new BadRequestException('WheelHouse Pass rental coupon requires a customer');
      }
      if (!this.passEntitlements) {
        throw new BadRequestException('WheelHouse Pass rental coupon is not available');
      }
      const subtotalPaise = Math.round(
        Number(discountSnapshot.subtotal ?? pricingSnapshot.subtotal ?? 0) * 100,
      );
      if (!Number.isSafeInteger(subtotalPaise) || subtotalPaise < 0) {
        throw new BadRequestException('Invalid booking subtotal for pass rental coupon');
      }
      const eligibility = await this.passEntitlements.evaluateRentalCoupon({
        companyId: user.companyId,
        customerId: appliedCustomerId,
        bookingSubtotalPaise: subtotalPaise,
        env: process.env,
      });
      if (!eligibility.evaluation.allowed) {
        throw new BadRequestException(
          `WheelHouse Pass rental coupon is not eligible (${eligibility.evaluation.reasonCode || 'PASS_COUPON_NOT_ELIGIBLE'})`,
        );
      }
      passRentalCouponContext = {
        customerId: appliedCustomerId,
        subtotalPaise,
        referenceId: quote
          ? `quote:${String(quote._id)}`
          : `booking_intent:${crypto.randomBytes(8).toString('hex')}`,
      };
    }

    // Doorstep handover and damage waiver are server-priced add-ons. Both are
    // taxable services, so keep subtotal, tax and total consistent for invoices.
    const rentalSubtotal = Number(pricingSnapshot.subtotal || 0);
    const addPaidAddon = (fee: number, label: string, kind: string) => {
      const amount = round2(Math.max(0, Number(fee) || 0));
      if (amount <= 0) return { net: 0, tax: 0, gross: 0 };
      const taxableBase = Math.max(
        0,
        Number(pricingSnapshot.subtotal || 0) - Number(pricingSnapshot.discount || 0),
      );
      const rate = taxableBase > 0 ? Math.max(0, Number(pricingSnapshot.tax || 0) / taxableBase) : 0;
      const inclusive = Boolean(pricingSnapshot.taxInclusive);
      const addTax = inclusive
        ? round2(rate > 0 ? amount - amount / (1 + rate) : 0)
        : round2(amount * rate);
      pricingSnapshot.lineItems = [
        ...(pricingSnapshot.lineItems || []),
        { label, amount, kind, taxable: true },
      ];
      pricingSnapshot.subtotal = round2(Number(pricingSnapshot.subtotal || 0) + amount);
      pricingSnapshot.tax = round2(Number(pricingSnapshot.tax || 0) + addTax);
      pricingSnapshot.total = round2(
        Number(pricingSnapshot.total || 0) + (inclusive ? amount : amount + addTax),
      );
      return { net: amount, tax: addTax, gross: round2(amount + addTax) };
    };

    let delivery: any;
    if (dto.handoverMode === 'doorstep') {
      const address = String(dto.deliveryAddress || '').trim().slice(0, 500);
      if (!address) {
        throw new BadRequestException('A doorstep address is required for doorstep handover');
      }
      const settings: any = await this.companySettings
        .findOne({ companyId: user.companyId })
        .select('doorstepFee')
        .lean();
      const configuredFee =
        settings?.doorstepFee === undefined || settings?.doorstepFee === null
          ? NaN
          : Number(settings.doorstepFee);
      const packageCoversDoorstep = (pricingSnapshot.lineItems || []).some((line: any) =>
        /mobilis|mobiliz/i.test(String(line?.label || '')),
      );
      const fee = packageCoversDoorstep
        ? 0
        : round2(Number.isFinite(configuredFee) && configuredFee >= 0 ? configuredFee : 499);
      const priced = addPaidAddon(fee, 'Doorstep delivery & collection', 'delivery');
      if (priced.net > 0) {
        pricingSnapshot.deliveryFee = priced.net;
        pricingSnapshot.deliveryFeeTax = priced.tax;
      }
      const windowStart = dto.deliveryWindowStart ? new Date(dto.deliveryWindowStart) : undefined;
      const windowEnd = dto.deliveryWindowEnd ? new Date(dto.deliveryWindowEnd) : undefined;
      if (windowStart && Number.isNaN(windowStart.getTime())) {
        throw new BadRequestException('Invalid delivery window start');
      }
      if (windowEnd && Number.isNaN(windowEnd.getTime())) {
        throw new BadRequestException('Invalid delivery window end');
      }
      if (windowStart && windowEnd && windowEnd <= windowStart) {
        throw new BadRequestException('Delivery window end must be after the start');
      }
      delivery = {
        mode: 'doorstep',
        address,
        fee: priced.net,
        feeTax: priced.tax,
        feeGross: priced.gross,
        windowStart,
        windowEnd,
        status: 'pending',
        otp: String(crypto.randomInt(1000, 10000)),
        collectionOtp: String(crypto.randomInt(1000, 10000)),
        createdAt: new Date(),
      };
    }

    let damageWaiver: any;
    if (dto.damageWaiverTier) {
      if (dto.damageWaiverAccepted !== true) {
        throw new BadRequestException('Damage waiver terms must be accepted explicitly');
      }
      const tiers: Record<string, { pct: number; coverage: number; label: string }> = {
        basic: { pct: 0.05, coverage: 15000, label: 'Basic waiver' },
        plus: { pct: 0.09, coverage: 35000, label: 'Plus waiver' },
        premium: { pct: 0.14, coverage: 60000, label: 'Premium waiver' },
      };
      const tier = tiers[String(dto.damageWaiverTier)];
      if (!tier) throw new BadRequestException('Unknown damage waiver tier');
      const netFee = round2(rentalSubtotal * tier.pct);
      const priced = addPaidAddon(
        netFee,
        `${tier.label} — covers up to ₹${tier.coverage.toLocaleString()}`,
        'waiver',
      );
      if (priced.net > 0) pricingSnapshot.waiverFee = priced.net;
      damageWaiver = {
        tier: String(dto.damageWaiverTier),
        label: tier.label,
        fee: priced.net,
        feeTax: priced.tax,
        feeGross: priced.gross,
        coverageLimit: tier.coverage,
        termsVersion: '2026-11',
        acceptedAt: new Date(),
        acceptedBy: user.sub,
      };
    }

    // Resolve and validate the branch before touching availability or counters.
    // A booking must never be created branchless just because the admin was in
    // "All Cities"; infer it from the selected resources, otherwise fail closed.
    const [vehicleDoc, driverDoc] = await Promise.all([
      dto.vehicleId
        ? this.vehicles.findOne({ _id: dto.vehicleId, companyId: user.companyId }).lean()
        : null,
      dto.driverId
        ? this.drivers.findOne({ _id: dto.driverId, companyId: user.companyId }).lean()
        : null,
    ]);
    if (dto.vehicleId && !vehicleDoc) throw new NotFoundException('Vehicle not found');
    if (dto.driverId && !driverDoc) throw new NotFoundException('Driver not found');
    if (vehicleDoc?.assetClass) {
      if (dto.assetClass && dto.assetClass !== vehicleDoc.assetClass) {
        throw new BadRequestException(
          `Selected vehicle is a ${vehicleDoc.assetClass}, but the booking is for ${dto.assetClass}`,
        );
      }
      bookingAssetClass = vehicleDoc.assetClass;
      bookingTemplateCode = this.templates.validate(bookingAssetClass, {
        ...dto,
        trip: { ...(quote?.trip ?? {}), ...(dto.trip ?? {}) },
        manifest: dto.manifest ?? quote?.manifest,
        stops: dto.stops ?? quote?.stops,
        projectSiteId: dto.projectSiteId ?? quote?.projectSiteId,
      }).code;
    }
    if (vehicleDoc) {
      const fit = evaluateVehicleFit(
        {
          assetClass: bookingAssetClass,
          trip: { ...(quote?.trip ?? {}), ...(dto.trip ?? {}) },
          manifest: dto.manifest ?? quote?.manifest ?? [],
          loadDetails: dto.loadDetails ?? quote?.loadDetails ?? dto.trip?.loadDetails,
          projectSiteId: dto.projectSiteId ?? quote?.projectSiteId ?? dto.trip?.siteId,
        },
        vehicleDoc,
      );
      if (!fit.allowed) {
        throw new BadRequestException(
          `Selected vehicle is not suitable for this booking: ${fit.reasons.join('; ')}`,
        );
      }
      await this.compliance.assertVehicleDispatchable(user.companyId, vehicleDoc);
    }
    if (driverDoc) {
      this.compliance.assertDriverEligible(vehicleDoc?.assetClass || 'car', driverDoc);
    }
    const relatedBranchId =
      quote?.branchId ||
      selectedPackage?.branchId ||
      (vehicleDoc as any)?.branchId ||
      (Array.isArray((driverDoc as any)?.branchIds) ? (driverDoc as any).branchIds[0] : undefined);
    if (targetBranchId && relatedBranchId && String(targetBranchId) !== String(relatedBranchId)) {
      throw new BadRequestException('Booking branch does not match the selected quote, package, vehicle or driver');
    }
    targetBranchId = targetBranchId || relatedBranchId || (!user.allBranches ? user.branchIds?.[0] : undefined);
    if (!targetBranchId) {
      throw new BadRequestException('A branch is required to create a booking. Select an active branch or a branch-owned vehicle/package.');
    }
    assertBranchAccess(user, targetBranchId);
    const bookingBranch: any = await this.branches.findOne({
      _id: targetBranchId,
      companyId: user.companyId,
      status: { $ne: 'deleted' },
      active: true,
    }).lean();
    if (!bookingBranch) throw new BadRequestException('Booking branch is invalid or inactive');
    if ((vehicleDoc as any)?.branchId && String((vehicleDoc as any).branchId) !== String(targetBranchId)) {
      throw new BadRequestException('Selected vehicle belongs to another branch');
    }
    const driverBranches = (driverDoc as any)?.branchIds ?? [];
    if (driverBranches.length && !driverBranches.map(String).includes(String(targetBranchId))) {
      throw new BadRequestException('Selected driver is not assigned to this branch');
    }
    const taxCtx = await this.taxContext(
      user.companyId,
      targetBranchId,
      dto.customerId ?? (quote as any)?.customerId,
    );
    pricingSnapshot.isInterstate = taxCtx.isInterstate;
    pricingSnapshot.placeOfSupplyStateCode = taxCtx.placeOfSupplyStateCode;
    const scheduledAt = asUtc(dto.scheduledAt ? new Date(dto.scheduledAt) : new Date())!;
    const force = dto.force === true;
    const estimatedHours = Number((dto as any).estimatedHours ?? (quote as any)?.estimatedHours ?? 4) || 4;
    // Self-heal the counter using the indexed bookingNumber, not a full scan.
    // Seeded/manual BK numbers can sit ahead of the counter; loading every
    // booking on every create is an O(n) hot spot that breaks at scale.
    try {
      const last: any = await this.bookings
        .findOne({ companyId: user.companyId, bookingNumber: { $regex: /^BK-\d+$/i } })
        .sort({ bookingNumber: -1 })
        .select('bookingNumber')
        .lean();
      const match = String(last?.bookingNumber ?? '').match(/BK-(\d+)/i);
      const maxExisting = match ? parseInt(match[1], 10) : 0;
      if (maxExisting > 0) {
        const healed = await this.counters.ensureMin(`booking:${user.companyId}`, maxExisting + 1);
        if (healed > 1) {
          this.logger.log(`booking counter for ${user.companyId}: max=${maxExisting} counter=${healed}`);
        }
      }
    } catch {
      /* counter self-heal is best-effort; retry loop below still protects */
    }
    // Phase 3: availability check + create must be atomic (mongoose transaction when supported).
    // Retry on duplicate bookingNumber races so bookings never 409 for the user.
    const isDupNumber = (e: any) => {
      if (!e) return false;
      if (e?.code === 11000) {
        const msg = String(e?.message ?? e?.response?.message ?? '');
        const kp = (e?.keyPattern ?? e?.response?.conflicts ?? {}) as any;
        return msg.includes('bookingNumber') || kp?.bookingNumber !== undefined || msg.includes('BK-');
      }
      const status = e?.status ?? e?.response?.statusCode;
      const code = e?.response?.code ?? e?.code;
      const msg = String(e?.message ?? e?.response?.message ?? '');
      return status === 409 && (code === 'DUPLICATE_ENTRY' || msg.includes('bookingNumber'));
    };
    let lastErr: any = null;
    const runCreate = async () => {
    for (let attempt = 0; attempt < 12; attempt++) {
    try {
    return await withTransaction(this.bookings.db, async (session) => {
      let forcedConflicts: any[] = [];
      if (dto.vehicleId || dto.driverId) {
        const avail = await this.checkAvailability(user.companyId, dto.vehicleId, dto.driverId, scheduledAt, undefined, estimatedHours, session);
        if (!avail.available && !force) {
          throw new BadRequestException({ message: 'Availability conflict', conflicts: avail.conflicts });
        }
        forcedConflicts = avail.conflicts;
      }
      if (force && targetBranchId && forcedConflicts.length > 0) {
        const cfg: any = await this.branchConfig.resolve(user.companyId, targetBranchId).catch(() => null);
        const cap = Number(cfg?.effective?.overbookingCap);
        if (Number.isFinite(cap) && cap >= 0) {
          const dayStart = new Date(scheduledAt ?? new Date());
          dayStart.setHours(0, 0, 0, 0);
          const dayEnd = new Date(dayStart.getTime() + 86400000);
          const used = await this.bookings.countDocuments({
            companyId: user.companyId,
            branchId: targetBranchId,
            scheduledAt: { $gte: dayStart, $lt: dayEnd },
            'assignmentOverride.conflicts.0': { $exists: true },
          });
          if (used >= cap) {
            throw new BadRequestException(
              `Overbooking cap reached for this branch (${used}/${cap} forced conflicts today)`,
            );
          }
        }
      }

      // C2: durable exact-start uniqueness. The asset mutex serialises live
      // writers; this row also survives a crash and blocks a second writer on
      // another API instance. A forced booking may explicitly override a slot,
      // which is recorded on assignmentOverride below.
      const slotAssets = [
        ...(dto.vehicleId
          ? [{ assetType: 'vehicle' as const, assetId: String(dto.vehicleId) }]
          : []),
        ...(dto.driverId
          ? [{ assetType: 'driver' as const, assetId: String(dto.driverId) }]
          : []),
      ];
      let slotReservation: AvailabilityReservation = { reservationId: null, count: 0 };
      try {
        slotReservation = await reserveAvailabilitySlots(
          this.bookings.db,
          {
            companyId: user.companyId,
            branchId: targetBranchId,
            startAt: scheduledAt,
            endAt: new Date(scheduledAt.getTime() + estimatedHours * 3_600_000),
            assets: slotAssets,
          },
          session,
        );
      } catch (error) {
        if (force && error instanceof ConflictException) {
          const response: any = error.getResponse();
          forcedConflicts = [...forcedConflicts, ...(response?.conflicts ?? [])];
          slotReservation = { reservationId: null, count: 0 };
        } else {
          throw error;
        }
      }

      try {
      const bookingNumber = await this.counters.next(`booking:${user.companyId}`, 'BK-', 6);
      const rawSignature = `${user.companyId}:${bookingNumber}:${Date.now()}`;
      const hmac = crypto.createHmac('sha256', process.env.JWT_ACCESS_SECRET || 'wh-handshake-secret')
        .update(rawSignature)
        .digest('hex')
        .substring(0, 16);
      const pickupHmac = crypto.createHmac('sha256', process.env.JWT_ACCESS_SECRET || 'wh-handshake-secret')
        .update(`${rawSignature}:pickup`)
        .digest('hex')
        .substring(0, 16);
      const returnHmac = crypto.createHmac('sha256', process.env.JWT_ACCESS_SECRET || 'wh-handshake-secret')
        .update(`${rawSignature}:return`)
        .digest('hex')
        .substring(0, 16);
      const qrPickupToken = `PU-${bookingNumber}-${pickupHmac}`;
      const qrReturnToken = `RU-${bookingNumber}-${returnHmac}`;
      // General display pass. It is deliberately NOT accepted by the pickup or
      // return verifiers; those require the purpose-bound token above.
      const qrPassToken = `PASS-${bookingNumber}-${hmac}`;

      if (passRentalCouponContext && this.passEntitlements) {
        const consumed = await this.passEntitlements.consumeRentalCoupon({
          companyId: user.companyId,
          customerId: passRentalCouponContext.customerId,
          bookingSubtotalPaise: passRentalCouponContext.subtotalPaise,
          referenceId: passRentalCouponContext.referenceId,
          env: process.env,
          actorId: user.sub,
          now: new Date(),
        });
        if (!consumed.allowed) {
          throw new BadRequestException(
            `WheelHouse Pass rental coupon is not eligible (${consumed.reasonCode || 'PASS_COUPON_NOT_ELIGIBLE'})`,
          );
        }
      }
      const bookingLocale = await this.localeResolver.resolve(user.companyId, String(targetBranchId));
      const [booking] = await this.bookings.create([{
        bookingNumber,
        companyId: user.companyId,
        branchId: targetBranchId,
        customerId: dto.customerId ?? (quote as any)?.customerId,
        leadId: dto.leadId,
        quoteId: dto.quoteId,
        bookingType: dto.bookingType,
        assetClass: bookingAssetClass,
        rentalModel: bookingRentalModel,
        tripType: bookingTripType,
        templateCode: bookingTemplateCode,
        trip: mergeDedicatedTripDetails(
          { ...(quote?.trip ?? {}), ...(dto.trip ?? {}) },
          sanitizeDedicatedTripDetails({ ...(quote?.trip ?? {}), ...(dto.trip ?? {}) }),
        ),
        stops: dto.stops ?? quote?.stops ?? dto.trip?.stops ?? [],
        manifest: dto.manifest ?? quote?.manifest ?? dto.trip?.manifest ?? [],
        eventChecklist: isEventBooking({ rentalModel: bookingRentalModel, tripType: bookingTripType })
          ? defaultEventChecklist()
          : [],
        projectSiteId: dto.projectSiteId ?? quote?.projectSiteId ?? dto.trip?.siteId,
        loadDetails: dto.loadDetails ?? quote?.loadDetails ?? dto.trip?.loadDetails,
        vehicleId: dto.vehicleId,
        driverId: dto.driverId,
        withDriver: dto.withDriver ?? (quote as any)?.withDriver ?? true,
        packageId: dto.packageId,
        rateCardId: bookingRateCardId ?? dto.rateCardId,
        pricingSnapshot,
        currency: bookingLocale.currency,
        locale: bookingLocale.locale,
        discountSnapshot: discountSnapshot ?? { discount: 0 },
        paymentSummary: { paid: 0, balance: round2(pricingSnapshot.total) },
      depositAmount: Math.max(0, Number((selectedPackage as any)?.securityDeposit || (vehicleDoc as any)?.depositAmount || 0)),
      depositStatus: 'none',
        // Staff bookings land Confirmed so dispatch can act immediately.
        // Guest self-service bookings stay Pending until payment is verified.
        status: dto.publicBooking ? 'Pending' : 'Confirmed',
        statusVersion: 0,
        publicBooking: dto.publicBooking === true,
        delivery,
        damageWaiver,
        evidenceChain: [],
        qrPassToken,
        qrPickupToken,
        qrReturnToken,
        assignmentOverride: force && forcedConflicts.length
          ? { by: user.sub, at: new Date(), conflicts: forcedConflicts }
          : undefined,
        notes: dto.notes,
        scheduledAt,
        estimatedHours,
      }], session ? { session } : {});
      if (dto.vehicleId) {
        await this.vehicles.updateOne(
          { _id: dto.vehicleId, companyId: user.companyId, status: 'Available' },
          { $set: { status: 'Assigned' } },
          session ? { session } : {},
        );
        await this.allocations.reserve({
          companyId: user.companyId,
          branchId: targetBranchId,
          assetId: String(dto.vehicleId),
          source: 'booking',
          sourceId: String(booking._id),
          startAt: scheduledAt ?? new Date(),
          endAt: new Date((scheduledAt ?? new Date()).getTime() + estimatedHours * 3600_000),
          metadata: { bookingNumber: booking.bookingNumber, status: booking.status },
          session,
        });
      }
      if (dto.driverId) {
        await this.drivers.updateOne(
          { _id: dto.driverId, companyId: user.companyId, status: 'Available' },
          { $set: { status: 'Assigned', availability: false } },
          session ? { session } : {},
        );
      }
      if (quote) {
        // Single-use: atomically flip active quote -> Converted inside the same txn.
        const conv = await this.quotes.updateOne(
          { _id: quote._id, companyId: user.companyId, status: { $in: ['Draft', 'Sent', 'Accepted'] } },
          { $set: { status: 'Converted' } },
          session ? { session } : {},
        );
        if ((conv.modifiedCount ?? conv['nModified'] ?? 0) === 0) {
          throw new BadRequestException(`Quote ${quote.quoteNumber} already used or cannot be converted`);
        }
        await this.cleanupAlternateQuotes(quote, session);
      }
      if (dto.leadId) {
        await this.leads.updateOne(
          { _id: dto.leadId, companyId: user.companyId },
          {
            $set: { status: 'Confirmed' },
            $addToSet: { tags: `Booking ${bookingNumber}` },
          },
          session ? { session } : {},
        );
      }
      await markAvailabilitySlotsBooked(
        this.bookings.db,
        slotReservation.reservationId,
        String(booking._id),
        session,
      );
      this.events.publish('booking.created', user.companyId, {
        bookingId: String(booking._id), bookingNumber, branchId: booking.branchId,
        customerId: booking.customerId, driverId: booking.driverId, vehicleId: booking.vehicleId,
        summary: `Booking ${bookingNumber} created`,
      });
      return booking;
      } catch (error) {
        await releaseAvailabilityReservation(
          this.bookings.db,
          slotReservation.reservationId,
          session,
        ).catch(() => undefined);
        throw error;
      }
    });
    } catch (e: any) {
      lastErr = e;
      if (isDupNumber(e) && attempt < 11) {
        this.logger.warn(
          `bookingNumber collision for company ${user.companyId} (attempt ${attempt + 1}) — retrying with next reference`,
        );
        continue;
      }
      throw e;
    }
    }
    throw lastErr;
    };

    // Ensure the unique index exists before opening the transaction. This is
    // cached after the first call and keeps index creation out of the txn.
    await ensureAvailabilitySlotIndexes(this.bookings.db);
    // Serialise writes for the same vehicle and driver across API instances.
    // Locks are always acquired vehicle -> driver, so there is no lock cycle.
    const created = await this.withBookingAssetLocks(user.companyId, dto.vehicleId, dto.driverId, runCreate);
    if (dto.vehicleId) {
      await this.allocations.refreshVehicleStatus(user.companyId, String(dto.vehicleId)).catch(() => null);
    }
    return created;
  }

  private withBookingAssetLocks<T>(
    companyId: string,
    vehicleId: string | undefined,
    driverId: string | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    const runDriver = () =>
      driverId
        ? withAssetLock(this.bookings.db, companyId, `driver:${driverId}`, fn)
        : fn();
    return vehicleId
      ? withAssetLock(this.bookings.db, companyId, vehicleId, runDriver)
      : runDriver();
  }

  private isDriverUser(user: AuthUser) {
    return Boolean((user as any).isDriver) || user.role === 'DRIVER';
  }

  private hasPermission(user: AuthUser, permission: string) {
    return (
      user.isTenantAdmin === true ||
      (user.permissions || []).includes('*') ||
      (user.permissions || []).includes(permission)
    );
  }

  private canSeeKyc(user: AuthUser) {
    return this.hasPermission(user, 'kyc.view');
  }

  private canSeeInspection(user: AuthUser) {
    return this.hasPermission(user, 'inspection.view') || this.hasPermission(user, 'inspection.manage');
  }

  private canSeeQr(user: AuthUser) {
    return (
      this.isDriverUser(user) ||
      this.hasPermission(user, 'bookings.edit') ||
      this.hasPermission(user, 'inspection.manage')
    );
  }

  private sanitizeCustomerForUser(user: AuthUser, customer: any) {
    if (!customer) return customer;
    const out = { ...customer };
    if (!this.canSeeKyc(user)) {
      delete out.savedKyc;
      delete out.kycDocuments;
      delete out.aadhaarNumber;
      delete out.panNumber;
      delete out.passportNumber;
    }
    return out;
  }

  /** Field-level projection for booking/contract payloads. */
  private sanitizeBookingForUser(user: AuthUser, booking: any) {
    if (!booking) return booking;
    const out = { ...booking };
    const signHandover = (handover: any) => {
      if (!handover || typeof handover !== 'object') return handover;
      const decorated = { ...handover };
      if (typeof decorated.videoRef === 'string' && decorated.videoRef.startsWith('private/')) {
        decorated.videoUrl = this.storage.signedPrivateUrl(decorated.videoRef, undefined, booking.companyId);
      }
      if (Array.isArray(decorated.photoRefs)) {
        decorated.photos = decorated.photoRefs
          .filter((ref: any) => typeof ref === 'string')
          .map((ref: string) => (ref.startsWith('private/') ? this.storage.signedPrivateUrl(ref, undefined, booking.companyId) : ref));
      }
      return decorated;
    };
    out.pickupHandover = signHandover(out.pickupHandover);
    out.returnHandover = signHandover(out.returnHandover);
    if (!this.canSeeKyc(user)) {
      delete out.kycDocuments;
    }
    if (!this.canSeeInspection(user)) {
      delete out.pickupHandover;
      delete out.returnHandover;
      delete out.digitalContract?.preTripChecklist;
      delete out.digitalContract?.postTripChecklist;
      delete out.digitalContract?.signatureDataUrl;
      delete out.digitalContract?.driverSignatureDataUrl;
      delete out.digitalContract?.customerSignatureDataUrl;
    }
    if (!this.canSeeQr(user)) {
      delete out.qrPassToken;
      delete out.qrPassCode;
      delete out.qrPickupToken;
      delete out.qrReturnToken;
    }
    if (out.customer) out.customer = this.sanitizeCustomerForUser(user, out.customer);
    if (out.delivery && this.isDriverUser(user)) {
      const delivery = { ...out.delivery };
      delete delivery.otp;
      delete delivery.collectionOtp;
      out.delivery = delivery;
    }
    return out;
  }

  private async ownDriverId(user: AuthUser): Promise<string | null> {
    if (!this.isDriverUser(user)) return null;
    const or: any[] = [];
    if (user.sub) or.push({ userId: String(user.sub) });
    if (user.email) or.push({ email: user.email.toLowerCase() });
    if (!or.length) return null;
    const driver: any = await this.drivers.findOne({
      companyId: user.companyId,
      $or: or,
    }).select('_id').lean();
    return driver ? String(driver._id) : null;
  }

  /**
   * Contract store: paginated booking + signature summary computed on the
   * server so every browser sees the same state.
   */
  async listContracts(user: AuthUser, q: any) {
    const page = Math.max(1, parseInt(q.page ?? '1', 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(q.limit ?? '25', 10) || 25));
    const filter: any = { companyId: user.companyId };
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }

    const term = String(q.search ?? '').trim();
    if (term) {
      const rx = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 80), 'i');
      const [customerIds, vehicleIds] = await Promise.all([
        this.customers
          .find({ companyId: user.companyId, $or: [{ name: rx }, { phone: rx }, { email: rx }] })
          .distinct('_id'),
        this.vehicles
          .find({ companyId: user.companyId, $or: [{ registrationNumber: rx }, { make: rx }, { model: rx }] })
          .distinct('_id'),
      ]);
      filter.$or = [
        { bookingNumber: rx },
        { customerId: { $in: customerIds.map(String) } },
        { vehicleId: { $in: vehicleIds.map(String) } },
        { 'digitalContract.contractNumber': rx },
      ];
    }

    const baseFilter = filter;
    const signedConditions = [
      { 'digitalContract.signatures.customer': { $exists: true } },
      { 'digitalContract.signatures.staff': { $exists: true } },
      {
        $or: [
          { withDriver: { $ne: true } },
          { 'digitalContract.signatures.driver': { $exists: true } },
        ],
      },
    ];
    const statusFilter =
      q.status === 'signed'
        ? { $and: signedConditions }
        : q.status === 'pending'
          ? { $nor: [{ $and: signedConditions }] }
          : {};
    const listFilter = { ...baseFilter, ...statusFilter };

    const [items, total, countAll, countSigned] = await Promise.all([
      this.bookings.find(listFilter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.bookings.countDocuments(listFilter),
      this.bookings.countDocuments(baseFilter),
      this.bookings.countDocuments({ ...baseFilter, $and: signedConditions }),
    ]);

    const customerIds = [...new Set(items.map((b: any) => b.customerId).filter(Boolean))];
    const vehicleIds = [...new Set(items.map((b: any) => b.vehicleId).filter(Boolean))];
    const driverIds = [...new Set(items.map((b: any) => b.driverId).filter(Boolean))];
    const [customers, vehicles, drivers] = await Promise.all([
      customerIds.length
        ? this.customers.find({ _id: { $in: customerIds } }).select('name phone email').lean()
        : [],
      vehicleIds.length
        ? this.vehicles.find({ _id: { $in: vehicleIds } }).select('make model variant registrationNumber assetClass meterType').lean()
        : [],
      driverIds.length
        ? this.drivers.find({ _id: { $in: driverIds } }).select('name phone').lean()
        : [],
    ]);
    const customerMap = new Map<string, any>(customers.map((c: any) => [String(c._id), c] as [string, any]));
    const vehicleMap = new Map<string, any>(vehicles.map((v: any) => [String(v._id), v] as [string, any]));
    const driverMap = new Map<string, any>(drivers.map((d: any) => [String(d._id), d] as [string, any]));

    const data = items.map((booking: any) => {
      const contract = booking.digitalContract || {};
      const signatures = contract.signatures && typeof contract.signatures === 'object' ? contract.signatures : {};
      const customerSigned = Boolean(signatures.customer || contract.customerSignatureDataUrl);
      const driverSigned = Boolean(signatures.driver || contract.driverSignatureDataUrl);
      const staffSigned = Boolean(signatures.staff || contract.staffSignatureDataUrl);
      const requiresDriver = booking.withDriver === true;
      const fullySigned = customerSigned && staffSigned && (!requiresDriver || driverSigned);
      const anySignature = customerSigned || driverSigned || staffSigned || contract.status === 'Signed';
      return {
        _id: String(booking._id),
        bookingNumber: booking.bookingNumber,
        status: booking.status,
        assetClass: booking.assetClass || vehicleMap.get(String(booking.vehicleId))?.assetClass,
        withDriver: requiresDriver,
        scheduledAt: booking.scheduledAt,
        estimatedHours: booking.estimatedHours ?? null,
        returnAt: deriveContractReturnAt(booking),
        pricingSnapshot: booking.pricingSnapshot || null,
        trip: {
          pickup: booking.trip?.pickup ?? null,
          drop: booking.trip?.drop ?? null,
          returnAt: booking.trip?.returnAt ?? null,
        },
        customer: booking.customerId ? customerMap.get(String(booking.customerId)) || null : null,
        vehicle: booking.vehicleId ? vehicleMap.get(String(booking.vehicleId)) || null : null,
        driver: booking.driverId ? driverMap.get(String(booking.driverId)) || null : null,
        contractNumber: contract.contractNumber || null,
        archiveVersion: contract.latestArchiveVersion || null,
        signedAt: contract.signedAt || null,
        signatures: {
          customer: customerSigned,
          driver: driverSigned,
          staff: staffSigned,
        },
        stage: fullySigned ? 'fully_signed' : anySignature ? 'partially_signed' : 'not_started',
        pickupVerifiedAt: booking.qrPickupVerifiedAt || booking.pickupHandover?.qrVerifiedAt || null,
        returnVerifiedAt: booking.qrReturnVerifiedAt || booking.returnHandover?.qrVerifiedAt || null,
      };
    });

    return {
      success: true,
      data,
      meta: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit) || 1,
        counts: {
          all: countAll,
          signed: countSigned,
          pending: Math.max(0, countAll - countSigned),
        },
      },
    };
  }

  async listBookings(user: AuthUser, q: any) {
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);
    const filter: any = { companyId: user.companyId };
    if (this.isDriverUser(user)) {
      const ownDriverId = await this.ownDriverId(user);
      if (!ownDriverId) return toPaged([], 0, page, limit);
      filter.driverId = ownDriverId;
    }
    const scope = String(q.scope || '').trim();
    if (q.status) filter.status = q.status;
    if (!q.status && scope === 'active') filter.status = { $in: ACTIVE_BOOKING_STATUSES };
    if (!q.status && scope === 'driver_open') {
      filter.status = {
        $in: ['Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'],
      };
    }
    if (!q.status && scope === 'history') {
      filter.status = { $in: ['Completed', 'Cancelled', 'No Show', 'Refunded'] };
    }
    if (q.customerId) filter.customerId = q.customerId;
    if (q.leadId) filter.leadId = q.leadId;
    if (q.leadIds) {
      const ids = Array.isArray(q.leadIds) ? q.leadIds : String(q.leadIds).split(',').map((s: string) => s.trim()).filter(Boolean);
      filter.leadId = { $in: ids };
    }
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    const sort =
      String(q.sort || '') === 'scheduledAt'
        ? { scheduledAt: 1 as const, createdAt: -1 as const }
        : { createdAt: -1 as const };
    const [items, total] = await Promise.all([
      this.bookings.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
      this.bookings.countDocuments(filter),
    ]);

    const customerIds = [...new Set(items.map((b: any) => b.customerId).filter(Boolean))];
    const vehicleIds = [...new Set(items.map((b: any) => b.vehicleId).filter(Boolean))];
    const driverIds = [...new Set(items.map((b: any) => b.driverId).filter(Boolean))];

    const [customerList, vehicleList, driverList] = await Promise.all([
      customerIds.length ? this.customers.find({ _id: { $in: customerIds } }).select('name phone email address customerNumber corporateGst savedKyc').lean() : [],
      vehicleIds.length ? this.vehicles.find({ _id: { $in: vehicleIds } }).select('make model variant registrationNumber currentKm status fuelType transmission assetClass meterType').lean() : [],
      driverIds.length ? this.drivers.find({ _id: { $in: driverIds } }).select('name phone email licenseType licenseExpiry rating').lean() : [],
    ]);

    const customerMap = new Map<string, any>();
    for (const c of customerList) customerMap.set(String((c as any)._id), c);
    const vehicleMap = new Map<string, any>();
    for (const v of vehicleList) vehicleMap.set(String((v as any)._id), v);
    const driverMap = new Map<string, any>();
    for (const d of driverList) driverMap.set(String((d as any)._id), d);

    const enrichedItems = items.map((b: any) =>
      this.sanitizeBookingForUser(user, {
        ...b,
        customer: b.customerId ? customerMap.get(String(b.customerId)) || b.customer || null : b.customer || null,
        vehicle: b.vehicleId ? vehicleMap.get(String(b.vehicleId)) || b.vehicle || null : b.vehicle || null,
        driver: b.driverId ? driverMap.get(String(b.driverId)) || b.driver || null : b.driver || null,
      }),
    );

    return toPaged(enrichedItems, total, page, limit);
  }

  async exceptionQueue(user: AuthUser) {
    const filter: any = {
      companyId: user.companyId,
      status: { $in: ACTIVE_BOOKING_STATUSES },
    };
    applyBranchFence(filter, user);
    const [active, pendingInspections] = await Promise.all([
      this.bookings
        .find(filter)
        .select('bookingNumber status scheduledAt trip vehicleId driverId customerId paymentSummary branchId')
        .sort({ scheduledAt: 1 })
        .limit(300)
        .lean(),
      this.bookings.db
        .collection('inspections')
        .find({ companyId: user.companyId, status: 'submitted' })
        .sort({ createdAt: 1 })
        .limit(200)
        .toArray(),
    ]);
    const now = Date.now();
    const overduePickup = (active as any[]).filter(
      (b) =>
        ['Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived'].includes(b.status) &&
        b.scheduledAt &&
        new Date(b.scheduledAt).getTime() < now - 60 * 60 * 1000,
    );
    const unpaidReturn = (active as any[]).filter((b) => {
      const returnAt = b.trip?.returnAt || b.trip?.returnDate;
      return (
        b.status === 'Ride In Progress' &&
        returnAt &&
        new Date(returnAt).getTime() < now &&
        Number(b.paymentSummary?.balance || 0) > 0.009
      );
    });
    const unassigned = (active as any[]).filter(
      (b) => ['Pending', 'Confirmed'].includes(b.status) && (!b.vehicleId || !b.driverId),
    );
    return {
      summary: {
        overduePickup: overduePickup.length,
        unpaidReturn: unpaidReturn.length,
        unassigned: unassigned.length,
        pendingInspectionApproval: pendingInspections.length,
      },
      overduePickup,
      unpaidReturn,
      unassigned,
      pendingInspectionApproval: pendingInspections.map((i: any) => ({
        inspectionId: String(i._id),
        bookingId: i.bookingId,
        type: i.type,
        createdAt: i.createdAt,
        branchId: i.branchId,
      })),
    };
  }

  /**
   * One read model for the whole booking story. The UI renders this as a
   * single timeline instead of stitching five screens together.
   */
  async bookingTimeline(user: AuthUser, id: string) {
    const booking: any = await this.bookings.findById(id).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    if (this.isDriverUser(user)) {
      const ownDriverId = await this.ownDriverId(user);
      if (!ownDriverId || String(booking.driverId) !== ownDriverId) {
        throw new NotFoundException('Booking not found');
      }
    }

    const db = this.bookings.db;
    const [lead, quote, customer, driver, vehicle, inspections, payments, invoices, refunds, audits] =
      await Promise.all([
        booking.leadId
          ? db.collection('leads').findOne({ _id: this.toObjectId(booking.leadId), companyId: booking.companyId } as any)
          : null,
        booking.quoteId
          ? db.collection('quotes').findOne({ _id: this.toObjectId(booking.quoteId), companyId: booking.companyId } as any)
          : null,
        booking.customerId
          ? this.customers.findOne({ _id: booking.customerId, companyId: booking.companyId }).select('name phone email').lean()
          : null,
        booking.driverId
          ? this.drivers.findOne({ _id: booking.driverId, companyId: booking.companyId }).select('name phone').lean()
          : null,
        booking.vehicleId
          ? this.vehicles.findOne({ _id: booking.vehicleId, companyId: booking.companyId }).select('make model registrationNumber').lean()
          : null,
        db.collection('inspections').find({ companyId: booking.companyId, bookingId: String(booking._id) }).toArray(),
        this.payments.find({ companyId: booking.companyId, bookingId: String(booking._id) }).sort({ paidAt: 1 }).lean(),
        db.collection('invoices').find({ companyId: booking.companyId, bookingId: String(booking._id) }).toArray(),
        db.collection('refundrequests').find({ companyId: booking.companyId, bookingId: String(booking._id) }).toArray(),
        db.collection('auditlogs').find({
          companyId: booking.companyId,
          entity: 'booking',
          entityId: String(booking._id),
        }).sort({ createdAt: 1 }).limit(200).toArray(),
      ]);

    const events: any[] = [];
    const push = (at: any, type: string, title: string, detail?: string, actor?: string, role?: string) => {
      if (!at) return;
      const time = new Date(at).getTime();
      if (!Number.isFinite(time)) return;
      events.push({
        at: new Date(time).toISOString(),
        type,
        title,
        detail: detail || null,
        actor: actor || null,
        role: role || null,
      });
    };

    if (lead) {
      push(lead.createdAt, 'lead.created', 'Lead created', lead.name || lead.leadNumber);
      if (lead.status) push(lead.updatedAt || lead.createdAt, 'lead.status', `Lead ${lead.status}`);
    }
    if (quote) {
      push(quote.createdAt, 'quote.created', `Quote ${quote.quoteNumber} created`);
      push(quote.updatedAt || quote.createdAt, 'quote.status', `Quote ${quote.status}`);
    }
    push(booking.createdAt, 'booking.created', `Booking ${booking.bookingNumber} created`, booking.bookingType);
    if (booking.scheduledAt) {
      push(booking.scheduledAt, 'booking.scheduled', 'Scheduled pickup', new Date(booking.scheduledAt).toLocaleString());
    }
    for (const inspection of inspections as any[]) {
      push(
        inspection.submittedAt || inspection.createdAt,
        `inspection.${inspection.type}.submitted`,
        `${String(inspection.type).toUpperCase()} submission`,
        inspection.status,
        inspection.submittedById,
        inspection.submittedByRole,
      );
      if (inspection.approvedAt) {
        push(
          inspection.approvedAt,
          `inspection.${inspection.type}.approved`,
          `${String(inspection.type).toUpperCase()} approved`,
          inspection.status,
          inspection.approvedBy,
          'staff',
        );
      }
    }
    for (const payment of payments as any[]) {
      push(
        payment.paidAt || payment.createdAt,
        Number(payment.amount) < 0 ? 'payment.refunded' : 'payment.received',
        `${Number(payment.amount) < 0 ? 'Refund' : 'Payment'} ${payment.paymentNumber}`,
        `₹${Math.abs(Number(payment.amount || 0)).toLocaleString()} · ${payment.status}`,
        payment.createdBy,
        'staff',
      );
    }
    for (const invoice of invoices as any[]) {
      push(invoice.issuedAt || invoice.createdAt, 'invoice.created', `Invoice ${invoice.invoiceNumber}`, `₹${Number(invoice.total || 0).toLocaleString()} · ${invoice.status}`);
    }
    for (const refund of refunds as any[]) {
      push(refund.executedAt || refund.createdAt, 'refund.requested', `Refund ${refund.status}`, `₹${Number(refund.amount || 0).toLocaleString()}${refund.reason ? ` · ${refund.reason}` : ''}`);
    }
    for (const audit of audits as any[]) {
      if (!String(audit.action || '').startsWith('booking.')) continue;
      const after = audit.after || {};
      push(
        audit.createdAt,
        audit.action,
        String(audit.action).replace(/^booking\./, '').replace(/_/g, ' '),
        after.status ? `Status: ${after.status}` : after.reason || null,
        audit.actorId,
        audit.actorRole,
      );
    }

    events.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
    return {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      status: booking.status,
      scheduledAt: booking.scheduledAt,
      customer: customer ? { name: customer.name, phone: customer.phone, email: customer.email } : null,
      driver: driver ? { name: driver.name, phone: driver.phone } : null,
      vehicle: vehicle
        ? {
            name: `${(vehicle as any).make || ''} ${(vehicle as any).model || ''}`.trim(),
            registrationNumber: (vehicle as any).registrationNumber,
          }
        : null,
      events,
    };
  }

  private toObjectId(value: string): any {
    try {
      return new Types.ObjectId(value);
    } catch {
      return value;
    }
  }

  /** Assignment options + impact preview for the reassignment UI. */
  async assignmentOptions(user: AuthUser, id: string) {
    const booking: any = await this.bookings.findById(id).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    const branchFilter: any = { companyId: user.companyId };
    if (booking.branchId) branchFilter.branchId = booking.branchId;
    applyBranchFence(branchFilter, user);
    const [vehicles, drivers] = await Promise.all([
      this.vehicles
        .find({
          ...branchFilter,
          status: 'Available',
          assetClass: booking.assetClass || 'car',
        })
        .select('make model registrationNumber assetClass pricePerDay currentKm meterType attrs seats')
        .limit(50)
        .lean(),
      this.drivers
        .find({
          companyId: user.companyId,
          status: 'Available',
          ...(booking.branchId ? { branchIds: booking.branchId } : {}),
        })
        .select('name phone rating hourlyRate assetClasses')
        .limit(50)
        .lean(),
    ]);
    const eligibleVehicles = (vehicles as any[]).filter(
      (vehicle) => evaluateVehicleFit(booking, vehicle).allowed,
    );
    return {
      bookingId: String(booking._id),
      current: { vehicleId: booking.vehicleId || null, driverId: booking.driverId || null },
      vehicles: eligibleVehicles,
      drivers,
    };
  }

  async assignmentImpact(
    user: AuthUser,
    id: string,
    vehicleId?: string,
    driverId?: string,
  ) {
    const booking: any = await this.bookings.findById(id).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    const targetVehicleId = vehicleId || booking.vehicleId;
    const targetDriverId = driverId || booking.driverId;
    const availability = await this.checkAvailability(
      booking.companyId,
      targetVehicleId,
      targetDriverId,
      booking.scheduledAt,
      String(booking._id),
      Number(booking.estimatedHours || 4),
    );
    const hours = Math.max(1, Number(booking.estimatedHours || 4));
    const weekEnd = new Date(Date.now() + 7 * 86_400_000);
    const [vehicle, driver, driverTrips, vehicleTrips] = await Promise.all([
      targetVehicleId
        ? this.vehicles.findOne({ _id: targetVehicleId, companyId: booking.companyId }).select('make model registrationNumber pricePerDay').lean()
        : null,
      targetDriverId
        ? this.drivers.findOne({ _id: targetDriverId, companyId: booking.companyId }).select('name hourlyRate rating').lean()
        : null,
      targetDriverId
        ? this.bookings
            .find({
              companyId: booking.companyId,
              driverId: targetDriverId,
              _id: { $ne: booking._id },
              status: { $in: ACTIVE_BOOKING_STATUSES },
              scheduledAt: { $lte: weekEnd },
            })
            .select('estimatedHours scheduledAt')
            .lean()
        : [],
      targetVehicleId
        ? this.bookings
            .find({
              companyId: booking.companyId,
              vehicleId: targetVehicleId,
              _id: { $ne: booking._id },
              status: { $in: ACTIVE_BOOKING_STATUSES },
              scheduledAt: { $lte: weekEnd },
            })
            .select('estimatedHours scheduledAt')
            .lean()
        : [],
    ]);
    const driverHours = (driverTrips as any[]).reduce(
      (sum, row) => sum + Math.max(1, Number(row.estimatedHours || 4)),
      0,
    );
    const vehicleBookings = (vehicleTrips as any[]).length;
    return {
      bookingId: String(booking._id),
      available: availability.available,
      conflicts: availability.conflicts,
      proposed: {
        vehicle: vehicle
          ? {
              id: String((vehicle as any)._id),
              name: `${(vehicle as any).make || ''} ${(vehicle as any).model || ''}`.trim(),
              registrationNumber: (vehicle as any).registrationNumber,
              pricePerDay: Number((vehicle as any).pricePerDay || 0),
            }
          : null,
        driver: driver
          ? {
              id: String((driver as any)._id),
              name: (driver as any).name,
              rating: (driver as any).rating,
              hourlyRate: Number((driver as any).hourlyRate || 0),
            }
          : null,
      },
      impact: {
        estimatedHours: hours,
        driverBookedHoursNext7d: driverHours,
        vehicleBookingsNext7d: vehicleBookings,
        estimatedDriverCost: Number((driver as any)?.hourlyRate || 0) * hours,
        estimatedVehicleCost: Number((vehicle as any)?.pricePerDay || 0),
        bookingTotal: Number(booking.pricingSnapshot?.total || 0),
      },
    };
  }

  async deliveryAction(
    user: AuthUser,
    id: string,
    action: string,
    otp?: string,
    notes?: string,
  ) {
    const booking: any = await this.bookings.findById(id);
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    if (this.isDriverUser(user)) {
      const ownDriverId = await this.ownDriverId(user);
      if (!ownDriverId || String(booking.driverId) !== ownDriverId) {
        throw new NotFoundException('Booking not found');
      }
    }
    const delivery: any = booking.delivery || {};
    if (delivery.mode !== 'doorstep') {
      throw new BadRequestException('This booking is not a doorstep handover');
    }
    if (['Completed', 'Cancelled', 'No Show', 'Refunded'].includes(String(booking.status))) {
      throw new BadRequestException(`Doorstep actions are closed for a ${booking.status} booking`);
    }
    const current = String(delivery.status || 'pending');
    const allowed: Record<string, string[]> = {
      assign: ['pending'],
      en_route: ['pending', 'assigned'],
      delivered: ['en_route'],
      collected: ['delivered'],
    };
    if (!allowed[action]) throw new BadRequestException('Unknown delivery action');
    if (!allowed[action].includes(current)) {
      throw new BadRequestException(`Delivery is ${current}; cannot ${action}`);
    }
    if (delivery.otpLockedUntil && new Date(delivery.otpLockedUntil).getTime() > Date.now()) {
      throw new BadRequestException('Too many OTP attempts. Try again later.');
    }
    const otpRequired = action === 'delivered' || action === 'collected';
    const expectedOtp = action === 'delivered' ? delivery.otp : delivery.collectionOtp;
    if (otpRequired && String(otp || '') !== String(expectedOtp || '')) {
      const attempts = Number(delivery.otpAttempts || 0) + 1;
      await this.bookings.updateOne(
        { _id: booking._id, companyId: booking.companyId },
        {
          $set: {
            'delivery.otpAttempts': attempts,
            'delivery.otpLockedUntil': attempts >= 5 ? new Date(Date.now() + 15 * 60_000) : null,
          },
        },
      );
      throw new BadRequestException(
        attempts >= 5 ? 'Too many OTP attempts. Try again in 15 minutes.' : 'Invalid OTP',
      );
    }
    const nextStatus =
      action === 'assign' ? 'assigned' : action === 'en_route' ? 'en_route' : action;
    const patch: any = {
      'delivery.status': nextStatus,
      'delivery.updatedAt': new Date(),
      'delivery.otpAttempts': 0,
      'delivery.otpLockedUntil': null,
      ...(notes ? { 'delivery.notes': String(notes).slice(0, 500) } : {}),
      ...(action === 'assign'
        ? { 'delivery.assignedAt': new Date(), 'delivery.assignedBy': user.sub }
        : {}),
      ...(action === 'delivered'
        ? { 'delivery.deliveredAt': new Date(), 'delivery.deliveredBy': user.sub }
        : {}),
      ...(action === 'collected'
        ? { 'delivery.collectedAt': new Date(), 'delivery.collectedBy': user.sub }
        : {}),
    };
    const updated: any = await this.bookings.findOneAndUpdate(
      {
        _id: booking._id,
        companyId: booking.companyId,
        ...(current === 'pending'
          ? { $or: [{ 'delivery.status': 'pending' }, { 'delivery.status': { $exists: false } }] }
          : { 'delivery.status': current }),
      },
      { $set: patch },
      { new: true },
    ).lean();
    if (!updated) {
      throw new ConflictException('Doorstep status changed. Refresh and try again.');
    }
    await this.auditLog.write({
      companyId: booking.companyId,
      branchId: booking.branchId,
      actorId: user.sub,
      action: `booking.delivery.${action}`,
      entity: 'booking',
      entityId: String(booking._id),
      after: { status: nextStatus, notes },
    });
    this.events.publish('booking.delivery_updated', booking.companyId, {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      branchId: booking.branchId,
      customerId: booking.customerId,
      driverId: booking.driverId,
      vehicleId: booking.vehicleId,
      status: nextStatus,
      summary: `Doorstep ${nextStatus} for ${booking.bookingNumber}`,
    });
    return this.sanitizeBookingForUser(user, updated);
  }

  async evidenceChain(user: AuthUser, id: string) {
    const booking: any = await this.bookings
      .findById(id)
      .select('bookingNumber companyId branchId evidenceChain')
      .lean();
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    const entries = Array.isArray(booking.evidenceChain) ? booking.evidenceChain : [];
    let prev = 'GENESIS';
    let valid = true;
    for (const entry of entries) {
      if (String(entry.prevHash || '') !== prev) {
        valid = false;
        break;
      }
      if (!entry.payloadDigest) {
        valid = false;
        break;
      }
      const expected = crypto
        .createHash('sha256')
        .update(`${prev}|${entry.payloadDigest}`)
        .digest('hex');
      if (String(entry.hash || '') !== expected) {
        valid = false;
        break;
      }
      prev = String(entry.hash || '');
    }
    return {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      entries,
      valid,
      genesis: prev === 'GENESIS' ? null : entries[0]?.prevHash || 'GENESIS',
      generatedAt: new Date().toISOString(),
    };
  }

  async getBooking(user: AuthUser, id: string) {
    const b: any = await this.bookings.findById(id).lean();
    if (!b) throw new NotFoundException('Booking not found');
    assertSameCompany(user, b.companyId);
    if (this.isDriverUser(user)) {
      const ownDriverId = await this.ownDriverId(user);
      if (!ownDriverId || String(b.driverId) !== ownDriverId) {
        throw new NotFoundException('Booking not found');
      }
    }
    assertResourceBranch(user, b.branchId);

    const [customer, vehicle, driver, company] = await Promise.all([
      b.customerId ? this.customers.findById(b.customerId).select('name phone email address customerNumber corporateGst savedKyc').lean() : null,
      b.vehicleId ? this.vehicles.findById(b.vehicleId).select('make model variant registrationNumber currentKm status fuelType transmission').lean() : null,
      b.driverId ? this.drivers.findById(b.driverId).select('name phone email licenseType licenseExpiry rating').lean() : null,
      this.companySettings.findOne({ companyId: b.companyId }).lean(),
    ]);

    return this.sanitizeBookingForUser(user, {
      ...b,
      customer: customer || b.customer || null,
      vehicle: vehicle || b.vehicle || null,
      driver: driver || b.driver || null,
      company: company || null,
    });
  }

  async updateManifest(
    user: AuthUser,
    id: string,
    manifest: Record<string, any>[],
    note?: string,
  ) {
    const booking: any = await this.bookings.findById(id);
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    if (['Completed', 'Cancelled', 'No Show', 'Refunded'].includes(String(booking.status))) {
      throw new BadRequestException('Manifest cannot be changed after the booking is closed');
    }
    if (!Array.isArray(manifest)) throw new BadRequestException('manifest must be an array');
    if (manifest.length > 200) throw new BadRequestException('Manifest cannot exceed 200 passengers');
    const declaredPassengers = Number(booking.trip?.passengers ?? booking.trip?.pax);
    if (Number.isFinite(declaredPassengers) && declaredPassengers > 0 && manifest.length !== declaredPassengers) {
      throw new BadRequestException(
        `Passenger manifest has ${manifest.length} entries but ${declaredPassengers} passengers were declared`,
      );
    }
    if (booking.vehicleId) {
      const vehicle: any = await this.vehicles
        .findOne({ _id: booking.vehicleId, companyId: booking.companyId })
        .select('assetClass meterType attrs seats')
        .lean();
      if (vehicle) {
        const fit = evaluateVehicleFit({ ...booking.toObject?.(), manifest }, vehicle);
        if (!fit.allowed) {
          throw new BadRequestException(`Manifest cannot be applied: ${fit.reasons.join('; ')}`);
        }
      }
    }

    const previous = Array.isArray(booking.manifest) ? booking.manifest : [];
    const entry = {
      at: new Date(),
      by: user.sub,
      note: note ? String(note).slice(0, 500) : undefined,
      previous,
      next: manifest,
    };
    booking.manifest = manifest;
    booking.manifestHistory = [...(booking.manifestHistory || []), entry].slice(-50);
    await booking.save();
    await this.auditLog.write({
      companyId: booking.companyId,
      branchId: booking.branchId,
      actorId: user.sub,
      action: 'booking.manifest.updated',
      entity: 'booking',
      entityId: String(booking._id),
      before: { manifest: previous },
      after: { manifest, note },
    });
    return booking;
  }

  // ---- Wedding & events checklist ----
  private async loadEventBooking(user: AuthUser, id: string, forWrite = false): Promise<any> {
    const booking: any = forWrite
      ? await this.bookings.findById(id)
      : await this.bookings.findById(id).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    if (!isEventBooking(booking)) {
      throw new BadRequestException('Event checklist is only available for Wedding & events bookings');
    }
    return booking;
  }

  async getEventChecklist(user: AuthUser, id: string) {
    const booking = await this.loadEventBooking(user, id);
    const items = Array.isArray(booking.eventChecklist) ? booking.eventChecklist : [];
    return { items, progress: eventChecklistProgress(items), defaults: defaultEventChecklist() };
  }

  async saveEventChecklist(user: AuthUser, id: string, itemsInput: unknown) {
    const booking = await this.loadEventBooking(user, id, true);
    if (['Cancelled', 'No Show', 'Refunded'].includes(String(booking.status))) {
      throw new BadRequestException('Event checklist cannot be changed after the booking is closed');
    }
    const before = Array.isArray(booking.eventChecklist) ? booking.eventChecklist : [];
    const items = sanitizeEventChecklist(itemsInput, before, user.sub);
    booking.eventChecklist = items;
    await booking.save();
    await this.auditLog.write({
      companyId: booking.companyId,
      branchId: booking.branchId,
      actorId: user.sub,
      action: 'booking.event_checklist.updated',
      entity: 'booking',
      entityId: String(booking._id),
      before: { items: before },
      after: { items },
    });
    return { items, progress: eventChecklistProgress(items), defaults: defaultEventChecklist() };
  }

  async resetEventChecklist(user: AuthUser, id: string) {
    const booking = await this.loadEventBooking(user, id, true);
    if (['Cancelled', 'No Show', 'Refunded'].includes(String(booking.status))) {
      throw new BadRequestException('Event checklist cannot be changed after the booking is closed');
    }
    const before = Array.isArray(booking.eventChecklist) ? booking.eventChecklist : [];
    const items = mergeDefaultEventChecklist(before);
    booking.eventChecklist = items;
    await booking.save();
    await this.auditLog.write({
      companyId: booking.companyId,
      branchId: booking.branchId,
      actorId: user.sub,
      action: 'booking.event_checklist.defaults_loaded',
      entity: 'booking',
      entityId: String(booking._id),
      before: { items: before },
      after: { items },
    });
    return { items, progress: eventChecklistProgress(items), defaults: defaultEventChecklist() };
  }

  /**
   * Mark confirmed bookings as No Show after the configured grace window.
   * Runs from the scheduler; idempotent because it only selects active statuses.
   */
  async markOverdueNoShows(graceMinutes = Number(process.env.NO_SHOW_GRACE_MINUTES || 120)): Promise<number> {
    return this.state.markNoShows(graceMinutes);
  }

  async sweepAbandonedBookings(ttlMinutes = 30): Promise<number> {
    return this.state.sweepAbandonedBookings(ttlMinutes);
  }

  async reconcileAssets() {
    return this.state.reconcileAll();
  }

  async transition(user: AuthUser, id: string, to: string, reason?: string, clientActionId?: string) {
    const b: any = await this.bookings.findById(id);
    if (!b) throw new NotFoundException('Booking not found');
    assertSameCompany(user, b.companyId);
    // Idempotent replay: an offline action retried with the same key must not
    // transition twice (mirrors the ride action endpoint).
    if (clientActionId && b.lastClientActionId === clientActionId) {
      const plain = typeof b.toObject === 'function' ? b.toObject() : b;
      return this.isDriverUser(user) ? this.sanitizeBookingForUser(user, plain) : plain;
    }
    if (this.isDriverUser(user)) {
      const ownDriverId = await this.ownDriverId(user);
      if (!ownDriverId || String(b.driverId) !== ownDriverId) {
        throw new NotFoundException('Booking not found');
      }
    }
    assertResourceBranch(user, b.branchId);
    if (b.isRelay) {
      throw new BadRequestException(
        'Relay journeys are progressed through their relay legs; use the relay journey actions',
      );
    }
    // Re-check availability at final confirmation.
    if (b.status === 'Pending' && to === 'Confirmed') {
      const avail = await this.checkAvailability(b.companyId, b.vehicleId, b.driverId, b.scheduledAt, String(b._id));
      if (!avail.available) {
        throw new BadRequestException({
          message: 'Availability conflict at confirmation',
          conflicts: avail.conflicts,
        });
      }
    }
    const result: any = await this.state.transition(b, to, {
      actorId: user.sub,
      actorRole: user.role,
      reason,
      source: 'staff',
    });
    if (clientActionId) {
      await this.bookings.updateOne({ _id: b._id }, { $set: { lastClientActionId: clientActionId } });
    }
    if (this.isDriverUser(user)) {
      const plain = typeof result?.toObject === 'function' ? result.toObject() : result;
      return this.sanitizeBookingForUser(user, plain);
    }
    return result;
  }

  /**
   * Kept as a thin wrapper for existing call sites. The release matrix now
   * lives in BookingStateService so every role uses the same rules.
   */
  private async releaseAssetsIfIdle(booking: any) {
    return this.state.release(booking, 'release_assets_if_idle');
  }

  async assignVehicleDriver(user: AuthUser, id: string, vehicleId?: string, driverId?: string, force = false) {
    if (this.isDriverUser(user)) {
      throw new ForbiddenException('Drivers cannot reassign bookings');
    }
    if (force && !(user.permissions ?? []).includes('*') && !(user.permissions ?? []).includes('bookings.confirm')) {
      throw new ForbiddenException('Overriding availability conflicts requires booking confirmation permission');
    }
    const runAssign = () => withTransaction(this.bookings.db, async (session) => {
      const query = this.bookings.findById(id);
      const b: any = session ? await query.session(session) : await query;
      if (!b) throw new NotFoundException('Booking not found');
      assertSameCompany(user, b.companyId);
      assertResourceBranch(user, b.branchId);
      if (b.isRelay) {
        throw new BadRequestException('Assign vehicles and drivers per relay leg, not on the parent journey');
      }
      if (vehicleId) {
        const v: any = await this.vehicles.findOne({ _id: vehicleId, companyId: b.companyId }).lean();
        if (!v) throw new NotFoundException('Vehicle not found');
        if (v.branchId && String(v.branchId) !== String(b.branchId)) {
          throw new BadRequestException('Vehicle belongs to another branch');
        }
      }
      if (driverId) {
        const d: any = await this.drivers.findOne({ _id: driverId, companyId: b.companyId }).lean();
        if (!d) throw new NotFoundException('Driver not found');
        const dbranches = (d.branchIds ?? []).map(String);
        if (dbranches.length && !dbranches.includes(String(b.branchId))) {
          throw new BadRequestException('Driver is not assigned to this branch');
        }
      }
      const estHrs = Number((b as any).estimatedHours ?? b.trip?.estimatedHours ?? 4) || 4;
    const targetVehicle: any = (vehicleId ?? b.vehicleId)
      ? await this.vehicles.findOne({ _id: vehicleId ?? b.vehicleId, companyId: b.companyId }).lean()
      : null;
    const targetDriver: any = (driverId ?? b.driverId)
      ? await this.drivers.findOne({ _id: driverId ?? b.driverId, companyId: b.companyId }).lean()
      : null;
    if (targetVehicle) {
      const fit = evaluateVehicleFit(b, targetVehicle);
      if (!fit.allowed) {
        throw new BadRequestException(
          `Selected vehicle is not suitable for this booking: ${fit.reasons.join('; ')}`,
        );
      }
      await this.compliance.assertVehicleDispatchable(b.companyId, targetVehicle);
    }
    if (targetDriver) {
      this.compliance.assertDriverEligible(
        targetVehicle?.assetClass || b.assetClass || 'car',
        targetDriver,
      );
    }
      const avail = await this.checkAvailability(b.companyId, vehicleId ?? b.vehicleId, driverId ?? b.driverId, b.scheduledAt, String(b._id), estHrs, session);
      if (!avail.available && !force) {
        throw new BadRequestException({ message: 'Availability conflict', conflicts: avail.conflicts });
      }
      const previousVehicleId = b.vehicleId;
      const previousDriverId = b.driverId;
      if (vehicleId) b.vehicleId = vehicleId;
      if (driverId) b.driverId = driverId;

      const nextSlotAssets = [
        ...(b.vehicleId
          ? [{ assetType: 'vehicle' as const, assetId: String(b.vehicleId) }]
          : []),
        ...(b.driverId
          ? [{ assetType: 'driver' as const, assetId: String(b.driverId) }]
          : []),
      ];
      const existingSlots = await listBookingAvailabilitySlots(
        this.bookings.db,
        String(b._id),
        session,
      );
      const existingKeys = new Set(
        existingSlots.map((slot) => `${slot.assetType}:${slot.assetId}`),
      );
      const missingSlotAssets = nextSlotAssets.filter(
        (asset) => !existingKeys.has(`${asset.assetType}:${asset.assetId}`),
      );
      let slotReservation: AvailabilityReservation = { reservationId: null, count: 0 };
      let forceSlotConflicts: any[] = [];
      try {
        if (missingSlotAssets.length) {
          slotReservation = await reserveAvailabilitySlots(
            this.bookings.db,
            {
              companyId: b.companyId,
              branchId: b.branchId,
              startAt: b.scheduledAt ?? new Date(),
              endAt: new Date(
                new Date(b.scheduledAt ?? new Date()).getTime() + estHrs * 3_600_000,
              ),
              assets: missingSlotAssets,
            },
            session,
          );
        }
      } catch (error) {
        if (force && error instanceof ConflictException) {
          const response: any = error.getResponse();
          forceSlotConflicts = response?.conflicts ?? [];
          slotReservation = { reservationId: null, count: 0 };
        } else {
          throw error;
        }
      }

      const overrideConflicts = [...avail.conflicts, ...forceSlotConflicts];
      if (force && overrideConflicts.length) {
        b.assignmentOverride = {
          by: user.sub,
          at: new Date(),
          conflicts: overrideConflicts,
        };
      }

      try {
        // auto-move Confirmed -> Driver Assigned when both set
        if (b.status === 'Confirmed' && b.vehicleId && b.driverId) {
          b.status = 'Driver Assigned';
          b.statusVersion = Number(b.statusVersion ?? 0) + 1;
        }
        if (session) {
          await b.save({ session });
        } else {
          await b.save();
        }
        await markAvailabilitySlotsBooked(
          this.bookings.db,
          slotReservation.reservationId,
          String(b._id),
          session,
        );
        await releaseBookingSlotsExcept(this.bookings.db, String(b._id), nextSlotAssets, session);
        // Keep dispatch/availability status coherent at assignment time.
        if (b.vehicleId) {
          await this.vehicles.updateOne(
            { _id: b.vehicleId, companyId: b.companyId, status: 'Available' },
            { $set: { status: 'Assigned' } },
            session ? { session } : {},
          );
        }
        if (b.driverId) {
          await this.drivers.updateOne(
            { _id: b.driverId, companyId: b.companyId, status: 'Available' },
            { $set: { status: 'Assigned', availability: false } },
            session ? { session } : {},
          );
        }
        if (b.vehicleId) {
          await this.allocations.reserve({
            companyId: b.companyId,
            branchId: b.branchId,
            assetId: String(b.vehicleId),
            source: 'booking',
            sourceId: String(b._id),
            startAt: b.scheduledAt ?? new Date(),
            endAt: new Date(new Date(b.scheduledAt ?? new Date()).getTime() + estHrs * 3_600_000),
            metadata: { bookingNumber: b.bookingNumber, status: b.status },
            session,
          });
        }
        if (previousVehicleId && String(previousVehicleId) !== String(b.vehicleId)) {
          // Never release every allocation for the old vehicle — other
          // bookings may still be using it. Re-derive from the ledger.
          await this.allocations
            .refreshVehicleStatus(b.companyId, String(previousVehicleId))
            .catch(() => null);
        }
        if (previousDriverId && String(previousDriverId) !== String(b.driverId)) {
          await this.state
            .releaseDriverIfIdle({
              companyId: b.companyId,
              driverId: previousDriverId,
              _id: b._id,
            })
            .catch(() => null);
        }
        if (force) {
          await this.auditLog.write({ companyId: b.companyId, actorId: user.sub, action: 'booking.force_assign', entity: 'booking', entityId: String(b._id), after: { vehicleId: b.vehicleId, driverId: b.driverId, conflicts: overrideConflicts } });
        }
        if (driverId) {
          this.events.publish('driver.assigned', b.companyId, {
            bookingId: String(b._id), bookingNumber: b.bookingNumber, branchId: b.branchId,
            driverId, vehicleId: b.vehicleId, customerId: b.customerId,
            summary: `Driver assigned to ${b.bookingNumber}`,
          });
        }
        return b;
      } catch (error) {
        await releaseAvailabilityReservation(
          this.bookings.db,
          slotReservation.reservationId,
          session,
        ).catch(() => undefined);
        throw error;
      }
    });

    await ensureAvailabilitySlotIndexes(this.bookings.db);
    return this.withBookingAssetLocks(user.companyId, vehicleId, driverId, runAssign);
  }

  /**
   * Generates a structural PDF data dump for the rental contract
   */
  async startEsign(user: AuthUser, bookingId: string) {
    const booking: any = await this.bookings.findById(bookingId);
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    if (['Cancelled', 'No Show', 'Refunded'].includes(String(booking.status))) {
      throw new BadRequestException('A closed booking cannot be sent for signature');
    }
    const details: any = await this.getContractDetails(user, bookingId);
    const documentHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(details?.data ?? details ?? {}))
      .digest('hex');
    const envelope = await this.esignEnvelopes.create({
      companyId: booking.companyId,
      bookingId: String(booking._id),
      customerId: booking.customerId,
      provider: 'internal',
      status: 'sent',
      documentHash,
      metadata: { bookingNumber: booking.bookingNumber },
    });
    await this.auditLog.write({
      companyId: booking.companyId,
      branchId: booking.branchId,
      actorId: user.sub,
      action: 'contract.esign.started',
      entity: 'booking',
      entityId: String(booking._id),
      after: { envelopeId: String(envelope._id), documentHash },
    });
    return envelope;
  }

  async completeEsign(
    user: AuthUser,
    bookingId: string,
    signatureDataUrl: string,
    meta: { ip?: string; userAgent?: string; otpVerified?: boolean } = {},
  ) {
    if (!signatureDataUrl || !/^data:image\/(png|jpeg|webp);base64,/i.test(signatureDataUrl)) {
      throw new BadRequestException('A valid signature image is required');
    }
    if (signatureDataUrl.length > 1_500_000) throw new BadRequestException('Signature image is too large');
    const booking: any = await this.bookings.findById(bookingId);
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    const envelope: any = await this.esignEnvelopes
      .findOne({ companyId: booking.companyId, bookingId: String(booking._id), status: { $ne: 'declined' } })
      .sort({ createdAt: -1 });
    if (!envelope) throw new BadRequestException('Start the e-sign envelope first');
    const signatureHash = crypto.createHash('sha256').update(signatureDataUrl).digest('hex');
    envelope.status = 'signed';
    envelope.signatureHash = signatureHash;
    envelope.signedAt = new Date();
    envelope.signedIp = meta.ip;
    envelope.signedUserAgent = meta.userAgent;
    envelope.otpVerified = Boolean(meta.otpVerified);
    await envelope.save();
    booking.digitalContract = {
      ...(booking.digitalContract || {}),
      status: 'Signed',
      signedAt: envelope.signedAt,
      signedBy: user.sub,
      signatureHash,
      envelopeId: String(envelope._id),
      otpVerified: envelope.otpVerified,
    };
    await booking.save();
    await this.auditLog.write({
      companyId: booking.companyId,
      branchId: booking.branchId,
      actorId: user.sub,
      action: 'contract.esign.completed',
      entity: 'booking',
      entityId: String(booking._id),
      after: { envelopeId: String(envelope._id), signatureHash },
    });
    return { success: true, envelope, bookingId: String(booking._id) };
  }

  async getEsign(user: AuthUser, bookingId: string) {
    const booking: any = await this.bookings.findById(bookingId).select('companyId branchId').lean();
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    return this.esignEnvelopes
      .find({ companyId: booking.companyId, bookingId: String(bookingId) })
      .sort({ createdAt: -1 })
      .lean();
  }

  async generateContractPdf(user: AuthUser, bookingId: string) {
    const data = await this.getContractDetails(user, bookingId);
    // Return a structured PDF data model for the frontend to render/print
    return {
      success: true,
      data,
      generatedAt: new Date().toISOString(),
      template: 'STANDARD_V1',
    };
  }

  // ---- Digital Contracts & Handover Checklist ----
  async updateContractChecklist(user: AuthUser, bookingId: string, checklist: Record<string, any>) {
    const b: any = await this.bookings.findById(bookingId);
    if (!b) throw new NotFoundException('Booking not found');
    assertSameCompany(user, b.companyId);
    assertResourceBranch(user, b.branchId);

    // LEGAL FREEZE: Block modifications to completed contracts
    if (b.status === 'Completed' || b.digitalContract?.status === 'Signed') {
       throw new ForbiddenException('Cannot modify a completed or signed contract.');
    }

    const existingContract = b.digitalContract || {};
    // Never fabricate legal handover readings: fall back to the vehicle's
    // recorded odometer, and fail if no real reading exists.
    let odometerKm = Number(checklist.odometerKm);
    if (!Number.isFinite(odometerKm) || odometerKm < 0) {
      const vehicle: any = b.vehicleId
        ? await this.vehicles.findOne({ _id: b.vehicleId, companyId: b.companyId }).select('currentKm').lean()
        : null;
      odometerKm = Number(vehicle?.currentKm);
    }
    if (!Number.isFinite(odometerKm) || odometerKm < 0) {
      throw new BadRequestException('A real odometer reading is required for the handover checklist');
    }
    const fuelLevelPct = checklist.fuelLevelPct;
    if (fuelLevelPct !== undefined && (!Number.isFinite(Number(fuelLevelPct)) || Number(fuelLevelPct) < 0 || Number(fuelLevelPct) > 100)) {
      throw new BadRequestException('fuelLevelPct must be between 0 and 100');
    }
    b.digitalContract = {
      ...existingContract,
      contractNumber: existingContract.contractNumber || `CNT-${b.bookingNumber}`,
      status: existingContract.status || 'PendingSignature',
      preTripChecklist: {
        fuelLevelPct: fuelLevelPct === undefined ? null : Number(fuelLevelPct),
        odometerKm,
        exteriorScratches: checklist.exteriorScratches || [],
        interiorClean: checklist.interiorClean ?? true,
        inspectedBy: user.sub,
        inspectedAt: new Date(),
        notes: checklist.notes || '',
      },
    };
    await b.save();
    return b.digitalContract;
  }

  async signContract(
    user: AuthUser,
    bookingId: string,
    signatureDataUrl: string,
    clientIp: string,
    userAgent?: string,
  ) {
    if (!signatureDataUrl || typeof signatureDataUrl !== 'string') {
      throw new BadRequestException('Valid signatureDataUrl is required');
    }
    if (signatureDataUrl.length > 2_000_000) {
      throw new BadRequestException('Signature data URL exceeds 2MB limit');
    }
    const isDriver = this.isDriverUser(user);
    const b: any = await this.bookings.findById(bookingId);
    if (!b) throw new NotFoundException('Booking not found');
    assertSameCompany(user, b.companyId);
    assertResourceBranch(user, b.branchId);
    // Chauffeur bookings need the assigned driver's signature in addition to
    // the customer and staff ones. Self-drive bookings never take a driver
    // signature, and a driver can only sign their own assigned trip.
    let signingRole: 'staff' | 'driver' = 'staff';
    if (isDriver) {
      const ownDriverId = await this.ownDriverId(user);
      if (!ownDriverId || String(b.driverId || '') !== ownDriverId) {
        throw new ForbiddenException('Drivers can only sign the contract for their own assigned booking');
      }
      if (b.withDriver !== true) {
        throw new ForbiddenException('Self-drive bookings do not require a driver signature');
      }
      if (['Cancelled', 'No Show', 'Refunded'].includes(String(b.status))) {
        throw new BadRequestException('A closed booking contract cannot be signed');
      }
      signingRole = 'driver';
    }

    const [customer, vehicle, driver, company] = await Promise.all([
      b.customerId
        ? this.customers.findById(b.customerId).select('name phone email address').lean()
        : null,
      b.vehicleId
        ? this.vehicles.findById(b.vehicleId).select('make model variant registrationNumber fuelType transmission').lean()
        : null,
      b.driverId
        ? this.drivers.findById(b.driverId).select('name phone licenseType licenseExpiry').lean()
        : null,
      this.companySettings.findOne({ companyId: b.companyId }).lean(),
    ]);

    const result = await this.contractArchive.finalize({
      companyId: b.companyId,
      booking: b,
      company: company || b.company || null,
      customer: customer || b.customer || null,
      vehicle: vehicle || b.vehicle || null,
      driver: driver || b.driver || null,
      role: signingRole,
      signer: {
        role: signingRole,
        id: String(user.sub),
        name: user.name || user.email,
        email: user.email,
      },
      signatureDataUrl,
      ip: clientIp,
      userAgent,
    });
    b.digitalContract = result.contract;
    b.markModified('digitalContract');
    await b.save();

    if (result.created) {
      await this.auditLog.write({
        companyId: b.companyId,
        branchId: b.branchId,
        actorId: user.sub,
        action: 'contract.signed',
        entity: 'booking',
        entityId: String(b._id),
        after: {
          contractNumber: result.contract.contractNumber,
          role: signingRole,
          provider: result.archive.provider,
          envelopeId: result.archive.envelopeId,
          documentHash: result.archive.documentHash,
          archiveSha256: result.archive.sha256,
          archiveRef: result.archive.fileRef,
          archiveVersion: result.archive.version,
        },
      });
      this.events.publish('contract.signed', b.companyId, {
        bookingId: String(b._id),
        bookingNumber: b.bookingNumber,
        signedAt: result.contract.signedAt,
        archiveSha256: result.archive.sha256,
      });
    }

    return {
      ...b.digitalContract,
      archive: this.contractArchive.describeArchive(b.companyId, b.digitalContract),
    };
  }

  async getContractDetails(user: AuthUser, bookingId: string) {
    const b: any = await this.bookings.findById(bookingId).lean();
    if (!b) throw new NotFoundException('Booking not found');
    assertSameCompany(user, b.companyId);
    assertResourceBranch(user, b.branchId);

    const [customer, vehicle, driver, company] = await Promise.all([
      b.customerId ? this.customers.findById(b.customerId).select('name phone email address customerNumber corporateGst savedKyc').lean() : null,
      b.vehicleId ? this.vehicles.findById(b.vehicleId).select('make model variant registrationNumber currentKm status fuelType transmission').lean() : null,
      b.driverId ? this.drivers.findById(b.driverId).select('name phone email licenseType licenseExpiry rating').lean() : null,
      this.companySettings.findOne({ companyId: b.companyId }).lean(),
    ]);

    const contract = { ...(b.digitalContract || {
      contractNumber: `CNT-${b.bookingNumber}`,
      status: 'Draft',
      termsVersion: 'v1.0.2-standard',
    }) };
    if (!this.canSeeInspection(user)) {
      delete contract.preTripChecklist;
      delete contract.postTripChecklist;
      delete contract.signatureDataUrl;
      delete contract.driverSignatureDataUrl;
      delete contract.customerSignatureDataUrl;
      if (contract.signatures && typeof contract.signatures === 'object') {
        for (const signature of Object.values(contract.signatures) as any[]) {
          if (signature && typeof signature === 'object') {
            delete signature.signatureDataUrl;
          }
        }
      }
    }
    const archive = this.contractArchive.describeArchive(b.companyId, contract);
    return {
      bookingNumber: b.bookingNumber,
      bookingType: b.bookingType,
      scheduledAt: b.scheduledAt,
      estimatedHours: b.estimatedHours ?? null,
      returnAt: deriveContractReturnAt(b),
      trip: b.trip,
      pricingSnapshot: b.pricingSnapshot,
      customer: this.sanitizeCustomerForUser(user, customer || b.customer || null),
      vehicle: vehicle || b.vehicle || null,
      driver: driver || b.driver || null,
      company: company || null,
      contract: { ...contract, archive },
    };
  }

  async getContractArchive(user: AuthUser, bookingId: string) {
    const b: any = await this.bookings.findById(bookingId).lean();
    if (!b) throw new NotFoundException('Booking not found');
    assertSameCompany(user, b.companyId);
    assertResourceBranch(user, b.branchId);
    const contract = b.digitalContract || {};
    return this.contractArchive.describeArchive(b.companyId, contract);
  }

  async verifyContractArchive(user: AuthUser, bookingId: string) {
    const b: any = await this.bookings.findById(bookingId).lean();
    if (!b) throw new NotFoundException('Booking not found');
    assertSameCompany(user, b.companyId);
    assertResourceBranch(user, b.branchId);
    return this.contractArchive.verifyArchive(b.companyId, b.digitalContract || {});
  }

  async verifyQrPass(user: AuthUser, qrPassCode: string, purpose?: 'pickup' | 'return') {
    const code = String(qrPassCode || '').trim();
    if (!code) throw new BadRequestException('QR pass code is required');

    // Purpose-bound tokens only. The general qrPassToken is display-only and
    // can never be used to verify a pickup or return.
    const tokenFilter =
      purpose === 'return'
        ? { qrReturnToken: code }
        : purpose === 'pickup'
          ? { qrPickupToken: code }
          : { $or: [{ qrPickupToken: code }, { qrReturnToken: code }] };

    const booking: any = await this.bookings
      .findOne({ companyId: user.companyId, ...tokenFilter })
      .lean();

    if (!booking) {
      throw new NotFoundException('This pass code is not valid for this booking.');
    }

    const resolvedPurpose: 'pickup' | 'return' =
      purpose || (booking.qrReturnToken && booking.qrReturnToken === code ? 'return' : 'pickup');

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

    if (this.isDriverUser(user)) {
      const ownDriverId = await this.ownDriverId(user);
      if (!ownDriverId || String(booking.driverId) !== ownDriverId) {
        throw new NotFoundException('Booking not found');
      }
    }
    assertResourceBranch(user, booking.branchId);

    const now = new Date();
    const update =
      resolvedPurpose === 'return'
        ? {
            qrReturnVerifiedAt: now,
            'returnHandover.qrVerifiedAt': now,
            'returnHandover.qrVerifiedBy': user.sub,
            'returnHandover.qrPurpose': 'return',
          }
        : {
            qrPickupVerifiedAt: now,
            'pickupHandover.qrVerifiedAt': now,
            'pickupHandover.qrVerifiedBy': user.sub,
            'pickupHandover.qrPurpose': 'pickup',
          };
    await this.bookings.updateOne({ _id: booking._id, companyId: user.companyId }, { $set: update });

    await this.auditLog.write({
      companyId: booking.companyId,
      branchId: booking.branchId,
      actorId: user.sub,
      action: `handover.qr.verified.${resolvedPurpose}`,
      entity: 'booking',
      entityId: String(booking._id),
      after: { purpose: resolvedPurpose, verifiedAt: now.toISOString() },
    });

    // vehicleId/driverId/customerId are string references, not Mongoose refs;
    // resolve them explicitly and tenant-scope every lookup.
    const [vehicle, driver, customer] = await Promise.all([
      booking.vehicleId
        ? this.vehicles.findOne({ _id: booking.vehicleId, companyId: user.companyId })
            .select('make model registrationNumber currentKm meterType').lean()
        : null,
      booking.driverId
        ? this.drivers.findOne({ _id: booking.driverId, companyId: user.companyId })
            .select('name phone').lean()
        : null,
      booking.customerId
        ? this.customers.findOne({ _id: booking.customerId, companyId: user.companyId })
            .select('name phone email').lean()
        : null,
    ]);

    return {
      valid: true,
      purpose: resolvedPurpose,
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      status: booking.status,
      qrPassToken: booking.qrPassToken,
      customer: {
        id: customer?._id,
        name: customer?.name || 'Customer',
        phone: customer?.phone || '',
        email: customer?.email || '',
      },
      vehicle: vehicle ? {
        id: vehicle._id,
        name: `${(vehicle as any).make || ''} ${(vehicle as any).model || ''}`.trim(),
        registrationNumber: (vehicle as any).registrationNumber,
        odometer: (vehicle as any).currentKm,
        meterType: (vehicle as any).meterType,
      } : null,
      driver: driver ? {
        id: driver._id,
        name: driver.name,
        phone: driver.phone,
      } : null,
      pickupHandover: booking.pickupHandover,
      returnHandover: booking.returnHandover,
      scheduledAt: booking.scheduledAt,
      verifiedAt: now.toISOString(),
    };
  }
}


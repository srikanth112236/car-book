import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as crypto from 'crypto';
import { Booking, BookingDocument, canTransition } from './schemas/booking.schema';
import { Quote, QuoteDocument } from './schemas/quote.schema';
import { RentalPackage, PackageDocument } from './schemas/package.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { CreateBookingDto, CreatePackageDto, CreateQuoteDto } from './dto/booking.dto';
import { PricingService } from './pricing.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess, assertSameCompany, toPaged } from '../common/utils/scope.util';
import { CounterService } from '../common/utils/counter.service';
import { withTransaction } from '../common/utils/transaction.util';
import { EventsService } from '../events/events.service';
import { AuditLogService } from '../common/audit/audit-log.service';
import { round2 } from '../common/utils/money.util';
import { asUtc } from '../common/utils/timezone.util';

import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Lead, LeadDocument } from '../crm/schemas/lead.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Branch, BranchDocument } from '../settings/schemas/branch.schema';
import { CompanySettings, CompanySettingsDocument } from '../settings/schemas/company-settings.schema';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { PlatformSettings, PlatformSettingsDocument } from '../superadmin/schemas/platform-settings.schema';

const ACTIVE_BOOKING_STATUSES = [
  'Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted',
  'Driver Arrived', 'Ride Started', 'Ride In Progress',
];

@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);

  constructor(
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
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
    private pricing: PricingService,
    private counters: CounterService,
    private events: EventsService,
    private auditLog: AuditLogService,
  ) {}

  // ---- Packages ----
  createPackage(companyId: string, dto: CreatePackageDto) {
    return this.packages.create({ ...dto, companyId, driverAllowance: dto.driverAllowance ?? 0 });
  }
  listPackages(companyId: string, branchId?: string) {
    const filter: any = { companyId, active: true };
    if (branchId && branchId !== 'all') {
      filter.$or = [{ branchId }, { branchId: { $exists: false } }, { branchId: null }];
    }
    return this.packages.find(filter).lean();
  }
  listAllPackages(companyId: string, branchId?: string) {
    const filter: any = { companyId };
    if (branchId && branchId !== 'all') {
      filter.$or = [{ branchId }, { branchId: { $exists: false } }, { branchId: null }];
    }
    return this.packages.find(filter).sort({ createdAt: -1 }).lean();
  }
  async updatePackage(companyId: string, id: string, dto: Partial<CreatePackageDto> & { active?: boolean }) {
    const p = await this.packages.findOneAndUpdate(
      { _id: id, companyId },
      { $set: dto },
      { new: true },
    );
    if (!p) throw new NotFoundException('Package not found');
    return p;
  }

  async removePackage(companyId: string, id: string) {
    // Quotes/bookings keep immutable snapshots, so removing a plan is safe.
    const p = await this.packages.findOneAndDelete({ _id: id, companyId });
    if (!p) throw new NotFoundException('Package not found');
    return { success: true };
  }

  // ---- Quotes (server-side pricing) ----
  async createQuote(user: AuthUser, dto: CreateQuoteDto) {
    let pkg: any = null;
    if (dto.packageId) {
      pkg = await this.packages.findOne({ _id: dto.packageId, companyId: user.companyId }).lean();
      if (!pkg) throw new NotFoundException('Package not found');
    }
    const priced = this.pricing.calculate({
      packageBasePrice: pkg?.basePrice ?? 0,
      includedKm: pkg?.km ?? 0,
      includedHours: pkg?.hours ?? 0,
      extraKmRate: pkg?.extraKmRate ?? 0,
      extraHourRate: pkg?.extraHourRate ?? 0,
      estimatedKm: dto.estimatedKm ?? pkg?.km ?? 0,
      estimatedHours: dto.estimatedHours ?? pkg?.hours ?? 0,
      driverCharge: dto.driverCharge ?? pkg?.driverAllowance ?? 0,
      driverPerDay: pkg?.driverPerDay ?? 0,
      driverDays: dto.driverDays ?? 0,
      withDriver: dto.withDriver !== false,
      toll: dto.toll, parking: dto.parking, airportFee: dto.airportFee,
      nightCharge: dto.nightCharge, customCharges: dto.customCharges,
      discount: dto.discount, taxRate: dto.taxRate ?? 0,
    });
    let customerId = dto.customerId;
    if (!customerId && dto.leadId) {
      const lead = await this.leads.findOne({ _id: dto.leadId, companyId: user.companyId }).lean();
      if (lead?.customerId) {
        customerId = String(lead.customerId);
      }
    }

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
    const createdQuote = await this.quotes.create({
      quoteNumber,
      companyId: user.companyId,
      branchId: dto.branchId,
      customerId,
      leadId: dto.leadId,
      trip: dto.trip,
      vehicleCategory: dto.vehicleCategory,
      packageId: dto.packageId,
      withDriver: dto.withDriver !== false,
      lineItems: priced.lineItems,
      subtotal: priced.subtotal,
      discount: priced.discount,
      tax: priced.tax,
      total: priced.total,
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

    return createdQuote;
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

  async getQuote(companyId: string, id: string): Promise<any> {
    const quote: any = await this.quotes.findOne({ _id: id, companyId }).lean();
    if (!quote) throw new NotFoundException('Quote not found');

    let customer: any = null;
    if (quote.customerId) {
      customer = await this.customers.findOne({ _id: quote.customerId, companyId }).lean();
    }

    let lead: any = null;
    if (quote.leadId) {
      lead = await this.leads.findOne({ _id: quote.leadId, companyId }).lean();
      if (lead?.assignedUserId) {
        const assignedUser = await this.users.findOne({ _id: lead.assignedUserId }).select('name email phone role').lean();
        lead.assignedUser = assignedUser;
      }
    }

    let pkg: any = null;
    if (quote.packageId) {
      pkg = await this.packages.findOne({ _id: quote.packageId, companyId }).lean();
    }

    let branch: any = null;
    if (quote.branchId) {
      branch = await this.branches.findOne({ _id: quote.branchId, companyId }).lean();
    }

    const company = await this.companySettings.findOne({ companyId }).lean();

    return {
      ...quote,
      customer,
      lead,
      package: pkg,
      branch,
      company: company || {
        companyName: 'WheelHouse Ops Car Rentals',
        contactEmail: 'support@wheelhouse.com',
        contactPhone: '+91 98480 22334',
        currency: 'INR',
      },
    };
  }

  async sendQuoteEmail(user: AuthUser, id: string, recipientEmail?: string) {
    const enriched = await this.getQuote(user.companyId, id);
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
      message: `Quotation ${enriched.quoteNumber} successfully dispatched to ${targetEmail}`,
    };
  }

  async getPublicQuote(id: string) {
    const quote: any = await this.quotes.findById(id).lean();
    if (!quote) throw new NotFoundException('Quotation not found or expired.');

    const company = await this.companySettings.findOne({ companyId: quote.companyId }).select('companyName logoUrl address contactEmail contactPhone taxId currency').lean();
    
    let customer: any = null;
    if (quote.customerId) {
      customer = await this.customers.findById(quote.customerId).select('name phone email address customerNumber corporateGst').lean();
    }

    let branch: any = null;
    if (quote.branchId) {
      branch = await this.branches.findById(quote.branchId).select('name city address phone').lean();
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
      company: company || {
        companyName: 'WheelHouse Ops Car Rentals',
        contactEmail: 'support@wheelhouse.com',
        contactPhone: '+91 98480 22334',
        currency: 'INR',
      },
    };
  }

  async customerRespondQuote(id: string, action: 'accept' | 'reject', feedback?: string) {
    const quote: any = await this.quotes.findById(id);
    if (!quote) throw new NotFoundException('Quotation not found.');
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

  async checkAvailability(companyId: string, vehicleId?: string, driverId?: string, scheduledAt?: Date, excludeBookingId?: string, estimatedHours?: number, session?: any) {
    const { start, end } = this.overlapWindow(scheduledAt, estimatedHours);
    const conflicts: any[] = [];
    const base: any = { companyId, status: { $in: ACTIVE_BOOKING_STATUSES } };
    if (excludeBookingId) base._id = { $ne: excludeBookingId };
    if (vehicleId) {
      const clash: any = await this.findIntervalClash(base, 'vehicleId', vehicleId, start, end, session);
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
      const v: any = await this.vehicles.findById(vehicleId).lean();
      if (!v || v.companyId !== companyId) conflicts.push({ resource: 'vehicle', message: 'Vehicle not found in company' });
      else if (['Maintenance', 'Inactive', 'Retired'].includes(v.status)) conflicts.push({ resource: 'vehicle', message: `Vehicle ${v.status}` });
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
      const d: any = await this.drivers.findById(driverId).lean();
      if (!d || d.companyId !== companyId) conflicts.push({ resource: 'driver', message: 'Driver not found in company' });
      else if (['Off Duty', 'Leave', 'Inactive'].includes(d.status)) conflicts.push({ resource: 'driver', message: `Driver ${d.status}` });
    }
    return { available: conflicts.length === 0, conflicts, window: { start, end } };
  }

  async getAvailabilityDashboard(companyId: string, from: Date, to: Date, branchId?: string) {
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
    if (branchId && branchId !== 'all') bookingFilter.branchId = branchId;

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
    if (branchId && branchId !== 'all') driverFilter.branchIds = branchId;
    const allDrivers = await this.drivers.find(driverFilter).lean();

    const vehicleFilter: any = { companyId };
    if (branchId && branchId !== 'all') vehicleFilter.branchId = branchId;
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
    // SuperAdmin Dynamic Free Trial Booking Limit Enforcement
    if (!user.isPlatformSuperAdmin && user.companyId) {
      const tenant = await this.tenantModel.findOne({ companyId: user.companyId }).lean();
      if (tenant) {
        const isPaid = tenant.status === 'active' || (tenant.subscriptionExpiresAt && new Date(tenant.subscriptionExpiresAt).getTime() > Date.now());
        const isTrial = !isPaid && (tenant.status === 'trial_active' || tenant.status === 'trial_pending_payment' || !tenant.currentPlanId || tenant.currentPlanId === 'trial');

        if (isTrial) {
          const globalConfig = await this.platformSettingsModel.findOne({ configKey: 'global_config' }).lean();
          const trialLimit = tenant.customTrialBookingLimit ?? globalConfig?.trialBookingLimit ?? 10;

          if (trialLimit > 0) {
            const currentBookingsCount = await this.bookings.countDocuments({ companyId: user.companyId });
            if (currentBookingsCount >= trialLimit) {
              throw new ForbiddenException(
                `Free trial booking limit reached (${trialLimit}/${trialLimit}). Please upgrade your subscription plan to create additional bookings.`
              );
            }
          }
        }
      }
    }

    const targetBranchId =
      dto.branchId && dto.branchId !== 'all'
        ? dto.branchId
        : !user.allBranches && user.branchIds?.length
          ? user.branchIds[0]
          : undefined;
    if (targetBranchId) assertBranchAccess(user, targetBranchId);
    let pricingSnapshot: any;
    let quote: any = null;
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
        quoteId: dto.quoteId,
      };
    } else {
      let pkg: any = null;
      if (dto.packageId) {
        pkg = await this.packages.findOne({ _id: dto.packageId, companyId: user.companyId }).lean();
      }
      const priced = this.pricing.calculate({
        packageBasePrice: pkg?.basePrice ?? 0,
        includedKm: pkg?.km ?? 0, includedHours: pkg?.hours ?? 0,
        extraKmRate: pkg?.extraKmRate ?? 0, extraHourRate: pkg?.extraHourRate ?? 0,
        estimatedKm: dto.estimatedKm ?? 0, estimatedHours: dto.estimatedHours ?? 0,
        driverPerDay: pkg?.driverPerDay ?? 0, driverDays: 0,
        withDriver: dto.withDriver !== false,
        discount: dto.discount, taxRate: dto.taxRate ?? 0,
      });
      pricingSnapshot = priced;
    }
    const scheduledAt = asUtc(dto.scheduledAt ? new Date(dto.scheduledAt) : new Date())!;
    const force = dto.force === true;
    const estimatedHours = Number((dto as any).estimatedHours ?? (quote as any)?.estimatedHours ?? 4) || 4;
    // Self-heal the counter: seeded/manual BK numbers can sit ahead of the
    // counter (which would then re-issue an existing number -> 409
    // DUPLICATE_ENTRY). Atomically raise it past the max before creating.
    // Runs unconditionally (not only when a clash is seen) so the very first
    // attempt already uses a fresh reference.
    try {
      const existing = await this.bookings
        .find({ companyId: user.companyId })
        .select('bookingNumber')
        .lean();
      let maxExisting = 0;
      for (const b of existing as any[]) {
        const m = String(b.bookingNumber ?? '').match(/BK-(\d+)/i);
        if (m) {
          const n = parseInt(m[1], 10);
          if (!isNaN(n) && n > maxExisting) maxExisting = n;
        }
      }
      const healed = await this.counters.ensureMin(`booking:${user.companyId}`, maxExisting + 1);
      if (healed > 1 || maxExisting > 0) {
        this.logger.log(`booking counter for ${user.companyId}: max=${maxExisting} counter=${healed}`);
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
      const bookingNumber = await this.counters.next(`booking:${user.companyId}`, 'BK-', 6);
      const rawSignature = `${user.companyId}:${bookingNumber}:${Date.now()}`;
      const hmac = crypto.createHmac('sha256', process.env.JWT_ACCESS_SECRET || 'wh-handshake-secret')
        .update(rawSignature)
        .digest('hex')
        .substring(0, 16);
      const qrPassToken = `QR-${bookingNumber}-${hmac}`;

      const [booking] = await this.bookings.create([{
        bookingNumber,
        companyId: user.companyId,
        branchId: targetBranchId,
        customerId: dto.customerId ?? (quote as any)?.customerId,
        leadId: dto.leadId,
        quoteId: dto.quoteId,
        bookingType: dto.bookingType,
        trip: dto.trip,
        vehicleId: dto.vehicleId,
        driverId: dto.driverId,
        withDriver: dto.withDriver ?? (quote as any)?.withDriver ?? true,
        packageId: dto.packageId,
        pricingSnapshot,
        discountSnapshot: { discount: dto.discount ?? 0 },
        paymentSummary: { paid: 0, balance: round2(pricingSnapshot.total) },
        // Admin/staff bookings land as Confirmed so dispatch can act immediately
        status: 'Confirmed',
        qrPassToken,
        assignmentOverride: force && forcedConflicts.length
          ? { by: user.sub, at: new Date(), conflicts: forcedConflicts }
          : undefined,
        notes: dto.notes,
        scheduledAt,
        estimatedHours,
      }], session ? { session } : {});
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
      this.events.publish('booking.created', user.companyId, {
        bookingId: String(booking._id), bookingNumber,
        customerId: booking.customerId, summary: `Booking ${bookingNumber} created`,
      });
      return booking;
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
  }

  async listBookings(user: AuthUser, q: any) {
    const page = parseInt(q.page ?? '1', 10) || 1;
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, 100);
    const filter: any = { companyId: user.companyId };
    if (q.status) filter.status = q.status;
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
    const [items, total] = await Promise.all([
      this.bookings.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.bookings.countDocuments(filter),
    ]);

    const customerIds = [...new Set(items.map((b: any) => b.customerId).filter(Boolean))];
    const vehicleIds = [...new Set(items.map((b: any) => b.vehicleId).filter(Boolean))];
    const driverIds = [...new Set(items.map((b: any) => b.driverId).filter(Boolean))];

    const [customerList, vehicleList, driverList] = await Promise.all([
      customerIds.length ? this.customers.find({ _id: { $in: customerIds } }).select('name phone email address customerNumber corporateGst savedKyc').lean() : [],
      vehicleIds.length ? this.vehicles.find({ _id: { $in: vehicleIds } }).select('make model variant registrationNumber currentKm status fuelType transmission').lean() : [],
      driverIds.length ? this.drivers.find({ _id: { $in: driverIds } }).select('name phone email licenseNumber rating').lean() : [],
    ]);

    const customerMap = new Map<string, any>();
    for (const c of customerList) customerMap.set(String((c as any)._id), c);
    const vehicleMap = new Map<string, any>();
    for (const v of vehicleList) vehicleMap.set(String((v as any)._id), v);
    const driverMap = new Map<string, any>();
    for (const d of driverList) driverMap.set(String((d as any)._id), d);

    const enrichedItems = items.map((b: any) => ({
      ...b,
      customer: b.customerId ? customerMap.get(String(b.customerId)) || b.customer || null : b.customer || null,
      vehicle: b.vehicleId ? vehicleMap.get(String(b.vehicleId)) || b.vehicle || null : b.vehicle || null,
      driver: b.driverId ? driverMap.get(String(b.driverId)) || b.driver || null : b.driver || null,
    }));

    return toPaged(enrichedItems, total, page, limit);
  }

  async getBooking(user: AuthUser, id: string) {
    const b: any = await this.bookings.findById(id).lean();
    if (!b) throw new NotFoundException('Booking not found');
    assertSameCompany(user, b.companyId);

    const [customer, vehicle, driver, company] = await Promise.all([
      b.customerId ? this.customers.findById(b.customerId).select('name phone email address customerNumber corporateGst savedKyc').lean() : null,
      b.vehicleId ? this.vehicles.findById(b.vehicleId).select('make model variant registrationNumber currentKm status fuelType transmission').lean() : null,
      b.driverId ? this.drivers.findById(b.driverId).select('name phone email licenseNumber rating').lean() : null,
      this.companySettings.findOne({ companyId: b.companyId }).lean(),
    ]);

    return {
      ...b,
      customer: customer || b.customer || null,
      vehicle: vehicle || b.vehicle || null,
      driver: driver || b.driver || null,
      company: company || null,
    };
  }

  async transition(user: AuthUser, id: string, to: string, reason?: string) {
    const b: any = await this.bookings.findById(id);
    if (!b) throw new NotFoundException('Booking not found');
    assertSameCompany(user, b.companyId);
    const before = b.status;
    if (!canTransition(b.status, to)) {
      throw new BadRequestException(`Invalid transition ${b.status} -> ${to}`);
    }
    // Re-check availability at final confirmation
    if (b.status === 'Pending' && to === 'Confirmed') {
      const avail = await this.checkAvailability(b.companyId, b.vehicleId, b.driverId, b.scheduledAt, String(b._id));
      if (!avail.available) throw new BadRequestException({ message: 'Availability conflict at confirmation', conflicts: avail.conflicts });
    }
    b.status = to;
    if (to === 'Cancelled') b.cancellation = { reason, cancelledAt: new Date(), by: user.sub };
    if (to === 'Completed') b.completedAt = new Date();
    await b.save();
    await this.auditLog.write({ companyId: b.companyId, actorId: user.sub, action: 'booking.transition', entity: 'booking', entityId: String(b._id), before: { status: before }, after: { status: to, reason } });
    if (to === 'Confirmed') {
      this.events.publish('booking.confirmed', b.companyId, {
        bookingId: String(b._id), bookingNumber: b.bookingNumber,
        vehicleId: b.vehicleId, driverId: b.driverId,
        summary: `Booking ${b.bookingNumber} confirmed`,
      });
    } else if (to === 'Cancelled') {
      this.events.publish('booking.cancelled', b.companyId, {
        bookingId: String(b._id), bookingNumber: b.bookingNumber,
        reason, summary: `Booking ${b.bookingNumber} cancelled`,
      });
    }
    return b;
  }

  async assignVehicleDriver(user: AuthUser, id: string, vehicleId?: string, driverId?: string, force = false) {
    return withTransaction(this.bookings.db, async (session) => {
      const query = this.bookings.findById(id);
      const b: any = session ? await query.session(session) : await query;
      if (!b) throw new NotFoundException('Booking not found');
      assertSameCompany(user, b.companyId);
      const estHrs = Number((b as any).estimatedHours ?? b.trip?.estimatedHours ?? 4) || 4;
      const avail = await this.checkAvailability(b.companyId, vehicleId ?? b.vehicleId, driverId ?? b.driverId, b.scheduledAt, String(b._id), estHrs, session);
      if (!avail.available && !force) {
        throw new BadRequestException({ message: 'Availability conflict', conflicts: avail.conflicts });
      }
      if (vehicleId) b.vehicleId = vehicleId;
      if (driverId) b.driverId = driverId;
      if (force && avail.conflicts.length) {
        b.assignmentOverride = { by: user.sub, at: new Date(), conflicts: avail.conflicts };
      }
      // auto-move Confirmed -> Driver Assigned when both set
      if (b.status === 'Confirmed' && b.vehicleId && b.driverId) b.status = 'Driver Assigned';
      if (session) {
        await b.save({ session });
      } else {
        await b.save();
      }
      if (force) {
        await this.auditLog.write({ companyId: b.companyId, actorId: user.sub, action: 'booking.force_assign', entity: 'booking', entityId: String(b._id), after: { vehicleId: b.vehicleId, driverId: b.driverId, conflicts: avail.conflicts } });
      }
      if (driverId) {
        this.events.publish('driver.assigned', b.companyId, {
          bookingId: String(b._id), bookingNumber: b.bookingNumber,
          driverId, vehicleId: b.vehicleId,
          summary: `Driver assigned to ${b.bookingNumber}`,
        });
      }
      return b;
    });
  }

  // ---- Digital Contracts & Handover Checklist ----
  async updateContractChecklist(user: AuthUser, bookingId: string, checklist: Record<string, any>) {
    const b: any = await this.bookings.findById(bookingId);
    if (!b) throw new NotFoundException('Booking not found');
    assertSameCompany(user, b.companyId);

    const existingContract = b.digitalContract || {};
    b.digitalContract = {
      ...existingContract,
      contractNumber: existingContract.contractNumber || `CNT-${b.bookingNumber}`,
      status: existingContract.status || 'PendingSignature',
      preTripChecklist: {
        fuelLevelPct: checklist.fuelLevelPct ?? 100,
        odometerKm: checklist.odometerKm ?? 15000,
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

  async signContract(user: AuthUser, bookingId: string, signatureDataUrl: string, clientIp: string) {
    if (!signatureDataUrl || typeof signatureDataUrl !== 'string') {
      throw new BadRequestException('Valid signatureDataUrl is required');
    }
    if (signatureDataUrl.length > 500 * 1024) {
      throw new BadRequestException('Signature data URL exceeds 500KB limit');
    }
    const b: any = await this.bookings.findById(bookingId);
    if (!b) throw new NotFoundException('Booking not found');
    assertSameCompany(user, b.companyId);

    const existingContract = b.digitalContract || {};
    b.digitalContract = {
      ...existingContract,
      contractNumber: existingContract.contractNumber || `CNT-${b.bookingNumber}`,
      status: 'Signed',
      signatureDataUrl,
      signedAt: new Date(),
      signedIp: clientIp,
      termsVersion: 'v1.0.2-standard',
    };
    await b.save();

    this.events.publish('contract.signed', b.companyId, {
      bookingId: String(b._id),
      bookingNumber: b.bookingNumber,
      signedAt: b.digitalContract.signedAt,
    });

    return b.digitalContract;
  }

  async getContractDetails(user: AuthUser, bookingId: string) {
    const b: any = await this.bookings.findById(bookingId).lean();
    if (!b) throw new NotFoundException('Booking not found');
    assertSameCompany(user, b.companyId);

    const [customer, vehicle, driver, company] = await Promise.all([
      b.customerId ? this.customers.findById(b.customerId).select('name phone email address customerNumber corporateGst savedKyc').lean() : null,
      b.vehicleId ? this.vehicles.findById(b.vehicleId).select('make model variant registrationNumber currentKm status fuelType transmission').lean() : null,
      b.driverId ? this.drivers.findById(b.driverId).select('name phone email licenseNumber rating').lean() : null,
      this.companySettings.findOne({ companyId: b.companyId }).lean(),
    ]);

    return {
      bookingNumber: b.bookingNumber,
      bookingType: b.bookingType,
      scheduledAt: b.scheduledAt,
      trip: b.trip,
      pricingSnapshot: b.pricingSnapshot,
      customer: customer || b.customer || null,
      vehicle: vehicle || b.vehicle || null,
      driver: driver || b.driver || null,
      company: company || null,
      contract: b.digitalContract || {
        contractNumber: `CNT-${b.bookingNumber}`,
        status: 'Draft',
        termsVersion: 'v1.0.2-standard',
      },
    };
  }

  async verifyQrPass(companyId: string, qrPassCode: string) {
    const booking: any = await this.bookings
      .findOne({ companyId, qrPassToken: qrPassCode })
      .populate('vehicleId', 'make model registrationNumber currentOdometer currentFuelLevel')
      .populate('driverId', 'name phone')
      .populate('customerId', 'name phone email')
      .exec();

    if (!booking) {
      throw new NotFoundException(`Booking QR Pass code '${qrPassCode}' is invalid or does not belong to your company.`);
    }

    const vehicle: any = booking.vehicleId;
    const driver: any = booking.driverId;
    const customer: any = booking.customerId;

    return {
      valid: true,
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
        name: `${vehicle.make || ''} ${vehicle.model || ''}`.trim(),
        registrationNumber: vehicle.registrationNumber,
        odometer: vehicle.currentOdometer,
        fuelLevel: vehicle.currentFuelLevel,
      } : null,
      driver: driver ? {
        id: driver._id,
        name: driver.name,
        phone: driver.phone,
      } : null,
      pickupHandover: booking.pickupHandover,
      returnHandover: booking.returnHandover,
      scheduledAt: booking.scheduledAt,
      verifiedAt: new Date().toISOString(),
    };
  }
}


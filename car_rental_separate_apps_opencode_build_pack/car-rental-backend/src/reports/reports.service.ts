import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Lead, LeadDocument } from '../crm/schemas/lead.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { FollowUp, FollowUpDocument } from '../crm/schemas/followup.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { FLEET_RIDE_MODEL, Ride, RideDocument } from '../fleet/schemas/ride.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import { Invoice, InvoiceDocument } from '../finance/schemas/invoice.schema';
import { Expense, ExpenseDocument } from '../finance/schemas/expense.schema';
import { RewardTxn, RewardTxnDocument } from '../rewards/schemas/reward-txn.schema';
import { Referral, ReferralDocument } from '../rewards/schemas/referral.schema';
import { CustomerSubscription, CustomerSubscriptionDocument } from '../subscriptions/schemas/customer-subscription.schema';
import { Branch, BranchDocument } from '../settings/schemas/branch.schema';
import { MaintenanceOrder, MaintenanceOrderDocument } from '../fleet/schemas/maintenance-order.schema';
import { FuelLog, FuelLogDocument } from '../fleet/schemas/fuel-log.schema';
import { Tyre, TyreDocument } from '../fleet/schemas/tyre.schema';
import { VehicleIncident, VehicleIncidentDocument } from '../fleet/schemas/vehicle-incident.schema';
import { FleetComplianceService } from '../fleet/fleet-compliance.service';
import { opsProfile } from '../fleet/asset-class-operations';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess, assertResourceBranch, mergeOrFilter } from '../common/utils/scope.util';

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const MAX_REPORT_DAYS = 90;
const MAX_REPORT_LIMIT = 100;

function dates(q: any) {
  const out: any = {};
  let from: Date | undefined;
  let to: Date | undefined;
  if (q.from) {
    from = new Date(q.from);
    if (isNaN(from.getTime())) throw new BadRequestException('Invalid from date');
    out.$gte = from;
  }
  if (q.to) {
    to = new Date(q.to);
    if (isNaN(to.getTime())) throw new BadRequestException('Invalid to date');
    out.$lte = to;
  }
  // Phase 5 harden: cap reporting window to 90 days.
  if (from && to && to.getTime() - from.getTime() > MAX_REPORT_DAYS * 86400000) {
    throw new BadRequestException(`Date window exceeds ${MAX_REPORT_DAYS} days`);
  }
  return Object.keys(out).length ? out : undefined;
}

function paged(items: any[], total: number, page: number, limit: number) {
  return { success: true, data: items, meta: { total, page, limit, pages: Math.ceil(total / Math.max(limit, 1)) } };
}

function round2(value: number) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

/** Cash/accounting cost of owning or leasing an asset for a reporting window. */
export function assetCostFor(vehicle: any, q: any) {
  const f = vehicle?.financials ?? {};
  const n = (v: any) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);
  const purchaseDate = f.purchaseDate ? new Date(f.purchaseDate) : vehicle?.createdAt ? new Date(vehicle.createdAt) : new Date();
  const now = new Date();
  const from = q.from ? new Date(q.from) : undefined;
  const to = q.to ? new Date(q.to) : undefined;
  const start = from ?? purchaseDate;
  const end = to ?? now;
  const dayMs = 86400000;
  const days = Math.max(0, (end.getTime() - start.getTime()) / dayMs);
  const months = days / 30.4375;
  const ownership = String(vehicle?.ownership || 'owned');
  const financeType =
    f.financeType ||
    (ownership === 'leased' || n(f.leaseRent) > 0
      ? 'lease'
      : n(f.emiAmount) > 0
        ? 'loan'
        : 'owned');

  let depreciation = 0;
  let emi = 0;
  let lease = 0;

  const overlapDays = (a?: Date, b?: Date) => {
    if (!a) return 0;
    const s = Math.max(a.getTime(), start.getTime());
    const e = Math.min((b ?? now).getTime(), end.getTime());
    return Math.max(0, (e - s) / dayMs);
  };

  if (financeType === 'owned' && ownership !== 'vendor') {
    const monthly = n(f.depreciationPerMonth);
    if (monthly > 0) {
      depreciation = monthly * months;
    } else {
      const price = n(f.purchasePrice);
      const residual = n(f.residualValue);
      const lifeYears = n(f.usefulLifeYears) || 5;
      const depreciable = Math.max(0, price - residual);
      const daily = depreciable / (lifeYears * 365);
      depreciation = daily * overlapDays(purchaseDate, undefined);
      depreciation = Math.min(depreciation, depreciable);
    }
  } else if (financeType === 'loan') {
    const monthly = n(f.emiAmount);
    const tenor = n(f.emiTenorMonths) || 60;
    const financeStart = f.financeStart ? new Date(f.financeStart) : purchaseDate;
    const elapsedMonths = Math.min(tenor, Math.max(0, (end.getTime() - financeStart.getTime()) / (30.4375 * dayMs)));
    const startMonths = from
      ? Math.min(tenor, Math.max(0, (from.getTime() - financeStart.getTime()) / (30.4375 * dayMs)))
      : 0;
    emi = monthly * Math.max(0, elapsedMonths - startMonths);
  } else if (financeType === 'lease') {
    const monthly = n(f.leaseRent);
    const leaseStart = f.leaseStart ? new Date(f.leaseStart) : purchaseDate;
    const leaseEnd = f.leaseEnd ? new Date(f.leaseEnd) : undefined;
    lease = (monthly / 30.4375) * overlapDays(leaseStart, leaseEnd);
  }

  const assetCost = round2(depreciation + emi + lease);
  return {
    financeType,
    depreciation: round2(depreciation),
    emi: round2(emi),
    lease: round2(lease),
    assetCost,
  };
}

@Injectable()
export class ReportsService {
  constructor(
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Lead.name) private leads: Model<LeadDocument>,
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    @InjectModel(FollowUp.name) private followups: Model<FollowUpDocument>,
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    @InjectModel(Driver.name) private drivers: Model<DriverDocument>,
    @InjectModel(FLEET_RIDE_MODEL) private rides: Model<RideDocument>,
    @InjectModel(Payment.name) private payments: Model<PaymentDocument>,
    @InjectModel(Invoice.name) private invoices: Model<InvoiceDocument>,
    @InjectModel(RewardTxn.name) private rewardTxns: Model<RewardTxnDocument>,
    @InjectModel(Referral.name) private referrals: Model<ReferralDocument>,
    @InjectModel(CustomerSubscription.name) private subscriptions: Model<CustomerSubscriptionDocument>,
    @InjectModel(Expense.name) private expenses: Model<ExpenseDocument>,
    @InjectModel(Branch.name) private branches: Model<BranchDocument>,
    @InjectModel(MaintenanceOrder.name) private workOrders: Model<MaintenanceOrderDocument>,
    @InjectModel(FuelLog.name) private fuelLogs: Model<FuelLogDocument>,
    @InjectModel(Tyre.name) private tyres: Model<TyreDocument>,
    @InjectModel(VehicleIncident.name) private incidents: Model<VehicleIncidentDocument>,
    private compliance: FleetComplianceService,
  ) {}

  private scope(user: AuthUser, q: any, dateField = 'createdAt') {
    const filter: any = {
      companyId: user.companyId,
      // Reports show REAL operational data only — seeded demo rows
      // (stamped demoSeed by migration/seed script) are always excluded.
      demoSeed: { $ne: true },
    };
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    const d = dates(q);
    if (d) filter[dateField] = d;
    return filter;
  }

  private async query(model: Model<any>, filter: any, q: any, sort: any = { createdAt: -1 }) {
    const page = Math.min(Math.max(parseInt(q.page ?? '1', 10) || 1, 1), 1000);
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, MAX_REPORT_LIMIT);
    const [items, total] = await Promise.all([
      model.find(filter).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
      model.countDocuments(filter),
    ]);
    return paged(items, total, page, limit);
  }

  bookingsReport(user: AuthUser, q: any) {
    const filter = this.scope(user, q);
    if (q.status) filter.status = q.status;
    if (q.customerId) filter.customerId = q.customerId;
    return this.query(this.bookings, filter, q);
  }

  async revenueReport(user: AuthUser, q: any) {
    const filter = this.scope(user, q, 'paidAt');
    // collected revenue: fully paid + net of partially refunded
    filter.status = { $in: ['Paid', 'Partially Refunded'] };
    const page = Math.min(Math.max(parseInt(q.page ?? '1', 10) || 1, 1), 1000);
    const limit = Math.min(parseInt(q.limit ?? '20', 10) || 20, MAX_REPORT_LIMIT);
    const [items, total, summary] = await Promise.all([
      this.payments.find(filter).sort({ paidAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      this.payments.countDocuments(filter),
      this.payments.aggregate([
        { $match: filter },
        { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
      ]),
    ]);
    const res: any = paged(items, total, page, limit);
    res.summary = summary[0] ?? { total: 0, count: 0 };
    return res;
  }

  leadsReport(user: AuthUser, q: any) {
    const filter = this.scope(user, q);
    if (q.status) filter.status = q.status;
    if (q.source) filter.source = q.source;
    return this.query(this.leads, filter, q);
  }

  async leadConversion(user: AuthUser, q: any) {
    const filter = this.scope(user, q);
    const agg: any[] = await this.leads.aggregate([
      { $match: filter },
      { $group: { _id: '$status', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]);
    const total = agg.reduce((s, r) => s + r.count, 0);
    const converted = agg.find((r) => r._id === 'Confirmed')?.count ?? 0;
    return { success: true, data: agg, summary: { total, converted, rate: total ? converted / total : 0 } };
  }

  async fleetUtilization(user: AuthUser, q: any) {
    const vFilter = this.scope(user, q);
    const vehicles = await this.vehicles.find(vFilter).lean();
    const activeStatuses = ['Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'];
    const onTripFilter: any = { companyId: user.companyId, demoSeed: { $ne: true }, status: { $in: activeStatuses } };
    applyBranchFence(onTripFilter, user);
    const onTrip = await this.bookings.countDocuments(onTripFilter);
    const byStatus: Record<string, number> = {};
    for (const v of vehicles as any[]) byStatus[v.status] = (byStatus[v.status] ?? 0) + 1;
    return { success: true, data: { total: vehicles.length, byStatus, activeBookings: onTrip } };
  }

  async gstSummary(user: AuthUser, q: any) {
    const filter = this.scope(user, q, 'issuedAt');
    filter.status = { $ne: 'Cancelled' };
    const agg: any[] = await this.invoices.aggregate([
      { $match: filter },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$issuedAt' } },
          invoices: { $sum: 1 },
          taxable: { $sum: { $subtract: ['$subtotal', '$discount'] } },
          cgst: { $sum: '$cgst' },
          sgst: { $sum: '$sgst' },
          igst: { $sum: '$igst' },
          tax: { $sum: '$tax' },
          total: { $sum: '$total' },
        },
      },
      { $sort: { _id: 1 } },
    ]);
    const summary = agg.reduce(
      (s, r) => ({
        invoices: s.invoices + r.invoices,
        taxable: s.taxable + r.taxable,
        cgst: s.cgst + r.cgst,
        sgst: s.sgst + r.sgst,
        igst: s.igst + r.igst,
        tax: s.tax + r.tax,
        total: s.total + r.total,
      }),
      { invoices: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0, total: 0 },
    );
    return { success: true, data: agg, summary };
  }

  async gstr1Export(user: AuthUser, q: any) {
    const filter = this.scope(user, q, 'issuedAt');
    filter.status = { $ne: 'Cancelled' };
    const rows: any[] = await this.invoices
      .find(filter)
      .select('invoiceNumber bookingId gstin placeOfSupply placeOfSupplyStateCode isInterstate subtotal discount cgst sgst igst total issuedAt')
      .sort({ issuedAt: 1 })
      .limit(5000)
      .lean();
    const b2b = rows.filter((r) => r.gstin);
    const b2c = rows.filter((r) => !r.gstin);
    return {
      success: true,
      period: { from: q?.from, to: q?.to },
      b2b: b2b.map((r) => ({
        invoiceNumber: r.invoiceNumber,
        bookingId: r.bookingId,
        gstin: r.gstin,
        placeOfSupply: r.placeOfSupply || r.placeOfSupplyStateCode,
        taxableValue: Math.max(0, Number(r.subtotal || 0) - Number(r.discount || 0)),
        cgst: Number(r.cgst || 0),
        sgst: Number(r.sgst || 0),
        igst: Number(r.igst || 0),
        invoiceValue: Number(r.total || 0),
        invoiceDate: r.issuedAt,
      })),
      b2c: b2c.map((r) => ({
        invoiceNumber: r.invoiceNumber,
        placeOfSupply: r.placeOfSupply || r.placeOfSupplyStateCode,
        taxableValue: Math.max(0, Number(r.subtotal || 0) - Number(r.discount || 0)),
        cgst: Number(r.cgst || 0),
        sgst: Number(r.sgst || 0),
        igst: Number(r.igst || 0),
        invoiceValue: Number(r.total || 0),
        invoiceDate: r.issuedAt,
      })),
      summary: {
        invoices: rows.length,
        taxableValue: rows.reduce((s, r) => s + Math.max(0, Number(r.subtotal || 0) - Number(r.discount || 0)), 0),
        cgst: rows.reduce((s, r) => s + Number(r.cgst || 0), 0),
        sgst: rows.reduce((s, r) => s + Number(r.sgst || 0), 0),
        igst: rows.reduce((s, r) => s + Number(r.igst || 0), 0),
        total: rows.reduce((s, r) => s + Number(r.total || 0), 0),
      },
    };
  }

  async assetClassUtilization(user: AuthUser, q: any) {
    const filter = this.scope(user, q);
    const vehicles: any[] = await this.vehicles
      .find(filter)
      .select('assetClass status meterType')
      .lean();
    const activeStatuses = ['Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'];
    const bookingFilter: any = {
      companyId: user.companyId,
      status: { $in: activeStatuses },
    };
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      bookingFilter.branchId = q.branchId;
    } else {
      applyBranchFence(bookingFilter, user);
    }
    const days = Math.min(Math.max(Number(q.days) || 30, 1), 365);
    const since = new Date(Date.now() - days * 86400000);
    const completedFilter: any = {
      companyId: user.companyId,
      demoSeed: { $ne: true },
      status: 'Completed',
      completedAt: { $gte: since },
    };
    if (q.branchId && q.branchId !== 'all') {
      completedFilter.branchId = q.branchId;
    } else {
      applyBranchFence(completedFilter, user);
    }
    const [activeBookings, completedBookings] = await Promise.all([
      this.bookings.find(bookingFilter).select('assetClass vehicleId').lean(),
      this.bookings
        .find(completedFilter)
        .select('assetClass vehicleId pricingSnapshot usageSettlement')
        .lean(),
    ]);
    const vehicleClassById = new Map<string, string>();
    for (const v of vehicles) {
      vehicleClassById.set(String(v._id), String(v.assetClass || 'car'));
    }
    const busy = new Set(activeBookings.map((b) => String(b.vehicleId)).filter(Boolean));

    type ClassOpsRow = {
      assetClass: string;
      meterType: 'km' | 'hours';
      meterLabel: string;
      total: number;
      available: number;
      onTrip: number;
      maintenance: number;
      activeBookings: number;
      completedTrips: number;
      revenue: number;
      usedUnits: number;
      extraUnits: number;
      extraAmount: number;
    };
    const map = new Map<string, ClassOpsRow>();
    const ensureRow = (key: string): ClassOpsRow => {
      let row = map.get(key);
      if (!row) {
        const profile = opsProfile(key);
        row = {
          assetClass: key,
          meterType: profile.meterType,
          meterLabel: profile.meterType === 'hours' ? 'Engine hours' : 'Kilometres',
          total: 0,
          available: 0,
          onTrip: 0,
          maintenance: 0,
          activeBookings: 0,
          completedTrips: 0,
          revenue: 0,
          usedUnits: 0,
          extraUnits: 0,
          extraAmount: 0,
        };
        map.set(key, row);
      }
      return row;
    };
    for (const v of vehicles) {
      const key = String(v.assetClass || 'car');
      const row = ensureRow(key);
      row.total += 1;
      if (v.status === 'Available' && !busy.has(String(v._id))) row.available += 1;
      if (v.status === 'On Trip' || v.status === 'Assigned' || busy.has(String(v._id))) row.onTrip += 1;
      if (v.status === 'Maintenance') row.maintenance += 1;
    }
    for (const b of activeBookings as any[]) {
      const key =
        String(b.assetClass || '') ||
        vehicleClassById.get(String(b.vehicleId)) ||
        'car';
      ensureRow(key).activeBookings += 1;
    }
    for (const b of completedBookings as any[]) {
      const key =
        String(b.assetClass || '') ||
        vehicleClassById.get(String(b.vehicleId)) ||
        'car';
      const row = ensureRow(key);
      row.completedTrips += 1;
      row.revenue = round2(row.revenue + Number(b.pricingSnapshot?.total || 0));
      const settlement = b.usageSettlement;
      if (settlement && Number.isFinite(Number(settlement.usedUnits))) {
        row.usedUnits = round2(row.usedUnits + Number(settlement.usedUnits || 0));
        row.extraUnits = round2(row.extraUnits + Number(settlement.extraUnits || 0));
        row.extraAmount = round2(row.extraAmount + Number(settlement.extraAmount || 0));
      }
    }
    const data = [...map.values()].map((r) => ({
      ...r,
      utilizationPct: r.total ? Math.round(((r.onTrip + r.maintenance) / r.total) * 100) : 0,
    }));
    return {
      success: true,
      data,
      summary: {
        assetClasses: data.length,
        total: vehicles.length,
        activeBookings: data.reduce((s, r) => s + r.activeBookings, 0),
        completedTrips: data.reduce((s, r) => s + r.completedTrips, 0),
        revenue: round2(data.reduce((s, r) => s + r.revenue, 0)),
        usedUnits: round2(data.reduce((s, r) => s + r.usedUnits, 0)),
        extraUnits: round2(data.reduce((s, r) => s + r.extraUnits, 0)),
        extraAmount: round2(data.reduce((s, r) => s + r.extraAmount, 0)),
        windowDays: days,
      },
    };
  }

  private branchFilter(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId, status: { $ne: 'deleted' }, active: true };
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter._id = q.branchId;
    } else if (!user.allBranches) {
      filter._id = { $in: user.branchIds ?? [] };
    }
    return filter;
  }

  /** Per-branch P&L. The consolidated total is the sum of these rows. */
  async branchPnl(user: AuthUser, q: any) {
    const branches: any[] = await this.branches
      .find(this.branchFilter(user, q))
      .sort({ name: 1 })
      .lean();

    const buildRow = (branch: any, pnlRows: any[], vehicleCount: number) => {
      const sum = (key: string) => round2(pnlRows.reduce((s, row) => s + Number(row[key] ?? 0), 0));
      const sumNested = (key: string) =>
        round2(pnlRows.reduce((s, row) => s + Number(row.costBreakdown?.[key] ?? 0), 0));
      const revenue = sum('revenue');
      const operatingExpenses = sum('operatingExpenses');
      const assetCost = sum('assetCost');
      const netProfit = round2(revenue - operatingExpenses - assetCost);
      const utilisationPct = pnlRows.length
        ? Math.round(pnlRows.reduce((s, row) => s + Number(row.utilisationPct ?? 0), 0) / pnlRows.length)
        : 0;
      return {
        branchId: branch ? String(branch._id) : null,
        branchName: branch?.name ?? 'Unassigned',
        city: branch?.city ?? null,
        revenue,
        operatingExpenses,
        assetCost,
        totalCost: round2(operatingExpenses + assetCost),
        netProfit,
        marginPct: revenue > 0 ? Math.round((netProfit / revenue) * 100) : null,
        bookings: pnlRows.reduce((s, row) => s + Number(row.bookings ?? 0), 0),
        vehicles: vehicleCount,
        maintenance: sumNested('maintenance'),
        fuel: sumNested('fuel'),
        tyres: sumNested('tyres'),
        breakdown: sumNested('breakdown'),
        utilisationPct,
      };
    };

    const data: any[] = [];
    if (branches.length === 0) {
      const [pnl, vehicleCount]: any[] = await Promise.all([
        this.vehiclePnl(user, { ...q, limit: 500 }),
        this.vehicles.countDocuments({ companyId: user.companyId }),
      ]);
      data.push(buildRow(null, pnl.data ?? [], vehicleCount));
    } else {
      // Independent per-branch aggregations: run them concurrently. Promise.all
      // preserves the branch order, so the report rows stay sorted by name.
      const rows = await Promise.all(
        branches.map(async (branch) => {
          const [pnl, vehicleCount] = await Promise.all([
            this.vehiclePnl(user, {
              ...q,
              branchId: String(branch._id),
              limit: 500,
            }),
            this.vehicles.countDocuments({ companyId: user.companyId, branchId: String(branch._id) }),
          ]);
          return buildRow(branch, (pnl as any).data ?? [], vehicleCount);
        }),
      );
      data.push(...rows);
    }

    const totals = data.reduce(
      (acc, row) => ({
        revenue: round2(acc.revenue + row.revenue),
        operatingExpenses: round2(acc.operatingExpenses + row.operatingExpenses),
        assetCost: round2(acc.assetCost + row.assetCost),
        totalCost: round2(acc.totalCost + row.totalCost),
        netProfit: round2(acc.netProfit + row.netProfit),
        bookings: acc.bookings + row.bookings,
        vehicles: acc.vehicles + row.vehicles,
        maintenance: round2(acc.maintenance + row.maintenance),
        fuel: round2(acc.fuel + row.fuel),
        tyres: round2(acc.tyres + row.tyres),
        breakdown: round2(acc.breakdown + row.breakdown),
      }),
      {
        revenue: 0,
        operatingExpenses: 0,
        assetCost: 0,
        totalCost: 0,
        netProfit: 0,
        bookings: 0,
        vehicles: 0,
        maintenance: 0,
        fuel: 0,
        tyres: 0,
        breakdown: 0,
      },
    );
    return {
      success: true,
      data,
      summary: {
        ...totals,
        branches: data.length,
        marginPct: totals.revenue > 0 ? Math.round((totals.netProfit / totals.revenue) * 100) : null,
      },
      meta: { consolidated: true, branchTotalsEqualConsolidated: true },
    };
  }

  async complianceExpiry(user: AuthUser, q: any) {
    const filter = this.scope(user, q);
    if (q.assetClass) filter.assetClass = q.assetClass;
    if (q.vehicleId) filter._id = q.vehicleId;
    const vehicles: any[] = await this.vehicles.find(filter).lean();
    const lookupCache = new Map<string, any>();
    const rows = await Promise.all(
      vehicles.map(async (vehicle) => {
        const result = await this.compliance.evaluateVehicle(user.companyId, vehicle, lookupCache);
        const status = !result.allowed
          ? 'blocked'
          : result.expiring.length
            ? 'expiring'
            : 'ok';
        return {
          vehicleId: String(vehicle._id),
          registration: vehicle.registrationNumber,
          assetClass: vehicle.assetClass || 'car',
          branchId: vehicle.branchId ?? null,
          status,
          enforced: result.enforced,
          allowed: result.allowed,
          missing: result.missing,
          expired: result.expired,
          expiring: result.expiring,
          required: result.required,
        };
      }),
    );
    const summary = {
      vehicles: rows.length,
      blocked: rows.filter((r) => r.status === 'blocked').length,
      expiring: rows.filter((r) => r.status === 'expiring').length,
      ok: rows.filter((r) => r.status === 'ok').length,
    };
    return { success: true, data: rows, summary };
  }

  private computeFuelRows(vehicles: any[], logs: any[]) {
    const byVehicle = new Map<string, any[]>();
    for (const log of logs) {
      const key = String(log.vehicleId);
      if (!byVehicle.has(key)) byVehicle.set(key, []);
      byVehicle.get(key)!.push(log);
    }
    return vehicles
      .map((vehicle) => {
        const rows = (byVehicle.get(String(vehicle._id)) ?? [])
          .filter((log) => log.fullTank !== false)
          .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
        let distance = 0;
        let consumed = 0;
        const entries: any[] = [];
        for (let i = 1; i < rows.length; i++) {
          const delta = Number(rows[i].odometer || 0) - Number(rows[i - 1].odometer || 0);
          if (delta > 0 && Number(rows[i].litres) > 0) {
            distance += delta;
            consumed += Number(rows[i].litres);
            entries.push({
              from: rows[i - 1].date,
              to: rows[i].date,
              distanceKm: round2(delta),
              litres: Number(rows[i].litres),
              kmPerLitre: round2(delta / Number(rows[i].litres)),
            });
          }
        }
        const all = byVehicle.get(String(vehicle._id)) ?? [];
        return {
          vehicleId: String(vehicle._id),
          registration: vehicle.registrationNumber,
          assetClass: vehicle.assetClass ?? 'car',
          branchId: vehicle.branchId ?? null,
          logs: all.length,
          totalDistanceKm: round2(distance),
          totalLitres: round2(consumed),
          kmPerLitre: consumed > 0 ? round2(distance / consumed) : null,
          fuelAmount: round2(all.reduce((s, log) => s + Number(log.amount ?? 0), 0)),
          lastOdometer: all.length ? Math.max(...all.map((log) => Number(log.odometer ?? 0))) : 0,
          entries,
        };
      })
      .filter((row) => row.logs > 0);
  }

  async fuelEfficiencyReport(user: AuthUser, q: any) {
    const filter = this.scope(user, q);
    if (q.vehicleId) filter._id = q.vehicleId;
    if (q.assetClass) filter.assetClass = q.assetClass;
    const vehicles: any[] = await this.vehicles
      .find(filter)
      .select('registrationNumber assetClass branchId')
      .lean();
    if (!vehicles.length) return { success: true, data: [], summary: { vehicles: 0, litres: 0 } };
    const logs: any[] = await this.fuelLogs
      .find({
        companyId: user.companyId,
        vehicleId: { $in: vehicles.map((v) => String(v._id)) },
      })
      .lean();
    const data = this.computeFuelRows(vehicles, logs);
    const summary = {
      vehicles: data.length,
      logs: logs.length,
      litres: round2(data.reduce((s, row) => s + row.totalLitres, 0)),
      amount: round2(data.reduce((s, row) => s + row.fuelAmount, 0)),
      avgKmPerLitre:
        data.length && data.some((row) => row.kmPerLitre !== null)
          ? round2(
              data.reduce((s, row) => s + Number(row.kmPerLitre ?? 0), 0) /
                data.filter((row) => row.kmPerLitre !== null).length,
            )
          : null,
    };
    return { success: true, data, summary };
  }

  async maintenanceCost(user: AuthUser, q: any) {
    const filter = this.scope(user, q);
    if (q.vehicleId) filter._id = q.vehicleId;
    const vehicles: any[] = await this.vehicles
      .find(filter)
      .select('registrationNumber assetClass branchId')
      .lean();
    if (!vehicles.length) return { success: true, data: [], summary: {} };
    const ids = vehicles.map((v) => String(v._id));
    const d = dates(q);
    const expenseFilter: any = { companyId: user.companyId, vehicleId: { $in: ids } };
    if (d) expenseFilter.date = d;
    const expenseAgg: any[] = await this.expenses.aggregate([
      { $match: expenseFilter },
      { $group: { _id: { vehicleId: '$vehicleId', category: '$category' }, amount: { $sum: '$amount' } } },
    ]);
    const workFilter: any = { companyId: user.companyId, vehicleId: { $in: ids } };
    if (d) workFilter.createdAt = d;
    const workAgg: any[] = await this.workOrders.aggregate([
      { $match: workFilter },
      { $group: { _id: '$vehicleId', workOrders: { $sum: 1 }, workOrderCost: { $sum: '$cost' } } },
    ]);
    const byVehicle = new Map<string, Record<string, number>>();
    for (const row of expenseAgg) {
      const id = String(row._id.vehicleId);
      const category = String(row._id.category);
      const rowMap = byVehicle.get(id) ?? {};
      rowMap[category] = (rowMap[category] ?? 0) + Number(row.amount ?? 0);
      byVehicle.set(id, rowMap);
    }
    const workByVehicle = new Map(workAgg.map((row) => [String(row._id), row]));
    const data = vehicles
      .map((vehicle) => {
        const categories = byVehicle.get(String(vehicle._id)) ?? {};
        const work = workByVehicle.get(String(vehicle._id));
        const sum = (...keys: string[]) =>
          round2(keys.reduce((s, key) => s + Number(categories[key] ?? 0), 0));
        const maintenance = sum('vehicle_servicing', 'vendor');
        const fuel = sum('fuel_tolls', 'fastag');
        const tyres = sum('tyres');
        const breakdown = sum('breakdown');
        return {
          vehicleId: String(vehicle._id),
          registration: vehicle.registrationNumber,
          assetClass: vehicle.assetClass ?? 'car',
          branchId: vehicle.branchId ?? null,
          workOrders: Number(work?.workOrders ?? 0),
          workOrderCost: round2(Number(work?.workOrderCost ?? 0)),
          maintenance,
          fuel,
          tyres,
          breakdown,
          totalOperating: round2(maintenance + fuel + tyres + breakdown),
        };
      })
      .filter((row) => row.totalOperating > 0 || row.workOrders > 0);
    const summary = data.reduce(
      (acc, row) => ({
        workOrders: acc.workOrders + row.workOrders,
        workOrderCost: round2(acc.workOrderCost + row.workOrderCost),
        maintenance: round2(acc.maintenance + row.maintenance),
        fuel: round2(acc.fuel + row.fuel),
        tyres: round2(acc.tyres + row.tyres),
        breakdown: round2(acc.breakdown + row.breakdown),
        totalOperating: round2(acc.totalOperating + row.totalOperating),
      }),
      { workOrders: 0, workOrderCost: 0, maintenance: 0, fuel: 0, tyres: 0, breakdown: 0, totalOperating: 0 },
    );
    return { success: true, data, summary };
  }

  async asset360(user: AuthUser, q: any) {
    if (!q.vehicleId) throw new BadRequestException('vehicleId is required');
    const vehicle: any = await this.vehicles.findOne({ _id: q.vehicleId, companyId: user.companyId }).lean();
    if (!vehicle) throw new NotFoundException('Vehicle not found');
    assertResourceBranch(user, vehicle.branchId);
    const branchId = vehicle.branchId || (q.branchId !== 'all' ? q.branchId : undefined);
    const pnl: any = await this.vehiclePnl(user, { ...q, branchId, limit: 500 });
    const pnlRow =
      (pnl.data ?? []).find((row: any) => String(row.vehicleId) === String(vehicle._id)) ?? {
        vehicleId: String(vehicle._id),
        registration: vehicle.registrationNumber,
        model: [vehicle.make, vehicle.model].filter(Boolean).join(' ') || '—',
        assetClass: vehicle.assetClass ?? 'car',
        branchId: vehicle.branchId ?? null,
        status: vehicle.status,
        revenue: 0,
        operatingExpenses: 0,
        assetCost: 0,
        totalCost: 0,
        netProfit: 0,
        marginPct: null,
        bookings: 0,
        utilisationPct: 0,
        costBreakdown: { maintenance: 0, fuel: 0, tyres: 0, breakdown: 0, insurance: 0, other: 0 },
      };
    const [compliance, fuel, maintenance, tyreRows, incidentRows, workOrders, upcomingBookings] =
      await Promise.all([
        this.compliance.evaluateVehicle(user.companyId, vehicle),
        this.fuelEfficiencyReport(user, { ...q, vehicleId: String(vehicle._id) }),
        this.maintenanceCost(user, { ...q, vehicleId: String(vehicle._id) }),
        this.tyres.find({ companyId: user.companyId, vehicleId: String(vehicle._id) }).sort({ position: 1 }).lean(),
        this.incidents.find({ companyId: user.companyId, vehicleId: String(vehicle._id) }).sort({ reportedAt: -1 }).limit(20).lean(),
        this.workOrders.find({ companyId: user.companyId, vehicleId: String(vehicle._id) }).sort({ createdAt: -1 }).limit(20).lean(),
        this.bookings
          .find({
            companyId: user.companyId,
            vehicleId: String(vehicle._id),
            status: { $in: ['Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress'] },
            scheduledAt: { $gte: new Date() },
          })
          .sort({ scheduledAt: 1 })
          .limit(10)
          .lean(),
      ]);
    return {
      success: true,
      data: {
        vehicle,
        pnl: pnlRow,
        compliance,
        fuel: fuel.data?.[0] ?? null,
        maintenance: maintenance.data?.[0] ?? null,
        tyres: tyreRows,
        incidents: incidentRows,
        workOrders,
        upcomingBookings,
      },
    };
  }

  async operator360(user: AuthUser, q: any) {
    if (!q.driverId) throw new BadRequestException('driverId is required');
    const driver: any = await this.drivers.findOne({ _id: q.driverId, companyId: user.companyId }).lean();
    if (!driver) throw new NotFoundException('Driver not found');
    assertResourceBranch(user, driver.branchId);
    const classes = Array.isArray(driver.assetClasses) && driver.assetClasses.length
      ? driver.assetClasses
      : ['car'];
    const eligibility = classes.map((assetClass: string) => ({
      assetClass,
      ...this.compliance.evaluateDriver(assetClass, driver),
    }));
    const d = dates(q);
    const rideMatch: any = { companyId: user.companyId, driverId: String(driver._id), status: 'Completed' };
    if (d) rideMatch.endedAt = d;
    const bookingMatch: any = {
      companyId: user.companyId,
      driverId: String(driver._id),
      status: { $nin: ['Cancelled', 'Draft', 'No Show'] },
    };
    if (d) bookingMatch.createdAt = d;
    const [rideAgg, bookingAgg, recentBookings, upcomingBookings] = await Promise.all([
      this.rides.aggregate([
        { $match: rideMatch },
        { $group: { _id: null, rides: { $sum: 1 }, toll: { $sum: '$toll' }, parking: { $sum: '$parking' } } },
      ]),
      this.bookings.aggregate([
        { $match: bookingMatch },
        { $group: { _id: null, bookings: { $sum: 1 }, revenue: { $sum: { $ifNull: ['$pricingSnapshot.total', 0] } } } },
      ]),
      this.bookings
        .find({ companyId: user.companyId, driverId: String(driver._id) })
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      this.bookings
        .find({
          companyId: user.companyId,
          driverId: String(driver._id),
          status: { $in: ['Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived'] },
          scheduledAt: { $gte: new Date() },
        })
        .sort({ scheduledAt: 1 })
        .limit(10)
        .lean(),
    ]);
    const safeDriver = {
      _id: driver._id,
      name: driver.name,
      phone: driver.phone,
      email: driver.email,
      branchId: driver.branchId,
      branchIds: driver.branchIds,
      status: driver.status,
      licenseNumber: driver.licenseNumber,
      licenseType: driver.licenseType,
      licenseClass: driver.licenseClass,
      licenseExpiry: driver.licenseExpiry,
      badgeExpiry: driver.badgeExpiry,
      medicalExpiry: driver.medicalExpiry,
      policeVerificationStatus: driver.policeVerificationStatus,
      assetClasses: driver.assetClasses,
      operatorCertifications: driver.operatorCertifications,
      preferredShift: driver.preferredShift,
      shiftStart: driver.shiftStart,
      shiftEnd: driver.shiftEnd,
    };
    return {
      success: true,
      data: {
        driver: safeDriver,
        eligibility,
        performance: {
          rides: Number(rideAgg?.[0]?.rides ?? 0),
          toll: round2(Number(rideAgg?.[0]?.toll ?? 0)),
          parking: round2(Number(rideAgg?.[0]?.parking ?? 0)),
          bookings: Number(bookingAgg?.[0]?.bookings ?? 0),
          revenue: round2(Number(bookingAgg?.[0]?.revenue ?? 0)),
        },
        recentBookings,
        upcomingBookings,
      },
    };
  }

  async consolidatedDashboard(user: AuthUser, q: any) {
    const [branches, assetClasses, compliance, fuel, maintenance, gst, fleet] = await Promise.all([
      this.branchPnl(user, q),
      this.assetClassUtilization(user, q),
      this.complianceExpiry(user, q),
      this.fuelEfficiencyReport(user, q),
      this.maintenanceCost(user, q),
      this.gstSummary(user, q),
      this.fleetUtilization(user, q),
    ]);
    return {
      success: true,
      data: {
        branches: branches.data,
        branchTotals: branches.summary,
        assetClasses: assetClasses.data,
        compliance: compliance.summary,
        fuel: fuel.summary,
        maintenance: maintenance.summary,
        gst: gst.summary,
        fleet: fleet.data,
      },
      meta: {
        scope: user.allBranches ? 'consolidated' : 'branch',
        branchTotalsEqualConsolidated: true,
      },
    };
  }

  async driverPerformance(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId };
    const d = dates(q);
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.$or = [{ branchId: q.branchId }, { branchIds: q.branchId }];
    } else {
      applyBranchFence(filter, user, ['branchId', 'branchIds']);
    }
    const drivers = await this.drivers.find(filter).lean();
    const scopedDriverIds = new Set((drivers as any[]).map((x) => String(x._id)));

    const match: any = { companyId: user.companyId, demoSeed: { $ne: true }, status: 'Completed' };
    if (d) match.endedAt = d;
    if (q.driverId) {
      match.driverId = String(q.driverId);
      // Fail-closed: a requested driver outside the user's branch scope returns nothing.
      if (scopedDriverIds.size && !scopedDriverIds.has(String(q.driverId))) {
        return { success: true, data: [] };
      }
    } else if (scopedDriverIds.size > 0) {
      match.driverId = { $in: [...scopedDriverIds] };
    } else {
      return { success: true, data: [] };
    }
    const agg: any[] = await this.rides.aggregate([
      { $match: match },
      { $group: { _id: '$driverId', rides: { $sum: 1 }, toll: { $sum: '$toll' }, parking: { $sum: '$parking' } } },
      { $sort: { rides: -1 } },
    ]);
    const names = new Map((drivers as any[]).map((x) => [String(x._id), x.name]));
    return {
      success: true,
      data: agg.map((r) => ({ driverId: r._id, driverName: names.get(String(r._id)) ?? 'Unknown', ...r })),
    };
  }

  customersReport(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId, demoSeed: { $ne: true } };
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    if (q.search) {
      // Phase 5 harden: escape regex + cap search length at 100 chars.
      const s = String(q.search).slice(0, 100);
      const rx = new RegExp(escapeRegExp(s), 'i');
      mergeOrFilter(filter, [{ name: rx }, { phone: rx }]);
    }
    if (q.status) filter.status = q.status;
    return this.query(this.customers, filter, q);
  }

  rewardsReport(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId, demoSeed: { $ne: true } };
    if (q.type) filter.type = q.type;
    if (q.customerId) filter.customerId = q.customerId;
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    const d = dates(q);
    if (d) filter.createdAt = d;
    return this.query(this.rewardTxns, filter, q);
  }

  referralsReport(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId, demoSeed: { $ne: true } };
    if (q.status) filter.status = q.status;
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    return this.query(this.referrals, filter, q);
  }

  followupsDue(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId, demoSeed: { $ne: true }, status: 'pending', dueAt: { $lte: q.before ? new Date(q.before) : new Date() } };
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    return this.query(this.followups, filter, q, { dueAt: 1 });
  }

  /**
   * Revenue + utilisation per vehicle, computed from real bookings only.
   * Used by the dashboard's fleet performance table.
   *
   * NOTE: operational expenses are not yet stored server-side, so `expenses`
   * is reported as `null` and `netProfit` stays `null` rather than silently
   * pretending revenue == profit.
   */
  async vehiclePnl(user: AuthUser, q: any) {
    const vehicleFilter: any = { companyId: user.companyId };
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      vehicleFilter.branchId = q.branchId;
    } else {
      applyBranchFence(vehicleFilter, user);
    }
    const vehicles = await this.vehicles.find(vehicleFilter).lean();
    if (!vehicles.length) return { success: true, data: [] };

    const bookingFilter: any = {
      companyId: user.companyId,
      demoSeed: { $ne: true },
      vehicleId: { $in: vehicles.map((v: any) => String(v._id)) },
      status: { $nin: ['Cancelled', 'Draft', 'No Show'] },
    };
    const d = dates(q);
    if (d) bookingFilter.createdAt = d;
    if (q.branchId && q.branchId !== 'all') bookingFilter.branchId = q.branchId;
    else applyBranchFence(bookingFilter, user);

    const agg: any[] = await this.bookings.aggregate([
      { $match: bookingFilter },
      {
        $group: {
          _id: '$vehicleId',
          revenue: { $sum: { $ifNull: ['$pricingSnapshot.total', 0] } },
          bookings: { $sum: 1 },
          rentedHours: { $sum: { $ifNull: ['$estimatedHours', 4] } },
        },
      },
    ]);

    const expenseFilter: any = {
      companyId: user.companyId,
      vehicleId: { $in: vehicles.map((v: any) => String(v._id)) },
    };
    if (q.branchId && q.branchId !== 'all') expenseFilter.branchId = q.branchId;
    else applyBranchFence(expenseFilter, user);
    if (d) expenseFilter.date = d;
    const expenseAgg: any[] = await this.expenses.aggregate([
      { $match: expenseFilter },
      {
        $group: {
          _id: { vehicleId: '$vehicleId', category: '$category' },
          amount: { $sum: '$amount' },
        },
      },
    ]);
    const expensesByVehicle = new Map<string, number>();
    const categoryByVehicle = new Map<string, Record<string, number>>();
    for (const row of expenseAgg) {
      const vehicleId = String(row._id?.vehicleId ?? '');
      const category = String(row._id?.category ?? 'other');
      const amount = Number(row.amount ?? 0);
      expensesByVehicle.set(vehicleId, (expensesByVehicle.get(vehicleId) ?? 0) + amount);
      const categories = categoryByVehicle.get(vehicleId) ?? {};
      categories[category] = (categories[category] ?? 0) + amount;
      categoryByVehicle.set(vehicleId, categories);
    }

    const byVehicle = new Map<string, any>(agg.map((r) => [String(r._id), r]));
    const data = vehicles
      .map((v: any) => {
        const stat = byVehicle.get(String(v._id));
        const revenue = round2(stat?.revenue ?? 0);
        const expenses = round2(expensesByVehicle.get(String(v._id)) ?? 0);
        const categories = categoryByVehicle.get(String(v._id)) ?? {};
        const categoryTotal = (...keys: string[]) =>
          round2(keys.reduce((sum, key) => sum + Number(categories[key] ?? 0), 0));
        const costBreakdown = {
          maintenance: categoryTotal('vehicle_servicing', 'vendor'),
          fuel: categoryTotal('fuel_tolls', 'fastag'),
          tyres: categoryTotal('tyres'),
          breakdown: categoryTotal('breakdown'),
          insurance: categoryTotal('insurance'),
          other: categoryTotal('hub_rent', 'marketing'),
        };
        const finance = assetCostFor(v, q);
        const totalCost = round2(expenses + finance.assetCost);
        const netProfit = round2(revenue - totalCost);
        // Bookings store estimated hours, not a return timestamp. Convert to a
        // 30-day-equivalent utilisation figure and clamp it to 100%.
        const rentedDays = Math.min(30, (stat?.rentedHours ?? 0) / 24);
        return {
          vehicleId: String(v._id),
          registration: v.registrationNumber ?? '—',
          model: [v.make, v.model].filter(Boolean).join(' ') || '—',
          assetClass: v.assetClass ?? 'car',
          branchId: v.branchId ?? null,
          status: v.status ?? 'Unknown',
          revenue,
          operatingExpenses: expenses,
          expenses,
          assetCost: finance.assetCost,
          depreciation: finance.depreciation,
          emi: finance.emi,
          lease: finance.lease,
          financeType: finance.financeType,
          totalCost,
          costBreakdown,
          netProfit,
          marginPct: revenue > 0 ? Math.round((netProfit / revenue) * 100) : null,
          bookings: stat?.bookings ?? 0,
          utilisationPct: Math.round((rentedDays / 30) * 100),
        };
      })
      .filter((r) => r.bookings > 0 || r.expenses > 0 || r.status === 'Available')
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, Math.min(Number(q.limit) || 10, 500));
    return {
      success: true,
      data,
      meta: {
        expensesTracked: true,
        assetCostTracked: true,
        costBasis: q.from || q.to ? 'reporting-window' : 'lifetime-to-date',
      },
    };
  }

  /**
   * Small, real-money summary for the dashboard finance widget.
   * Every number is derived from stored records — no placeholders.
   */
  async financialSummary(user: AuthUser, q: any) {
    const scoped = (extra: any = {}) => {
      const filter: any = { companyId: user.companyId, ...extra };
      if (q.branchId && q.branchId !== 'all') {
        assertBranchAccess(user, q.branchId);
        filter.branchId = q.branchId;
      } else {
        applyBranchFence(filter, user);
      }
      return filter;
    };

    const since = new Date(Date.now() - 30 * 86400000);
    const paymentFilter: any = scoped({
      demoSeed: { $ne: true },
      status: { $in: ['Paid', 'Partially Refunded'] },
      paidAt: { $gte: since },
    });

    const [subs, payments, vehicles, expenseRows] = await Promise.all([
      this.subscriptions.find(scoped({ status: 'Active' })).select('monthlyFee billingType').lean(),
      this.payments.find(paymentFilter).select('amount').lean(),
      this.vehicles.find(scoped()).select('status').lean(),
      this.expenses.find(scoped({ date: { $gte: since } })).select('amount').lean(),
    ]);

    const mrr = subs.reduce((sum: number, s: any) => {
      const fee = Number(s.monthlyFee ?? 0);
      if (!fee) return sum;
      return sum + (s.billingType === 'annual' ? fee / 12 : fee);
    }, 0);
    const collected30d = payments.reduce((sum: number, p: any) => sum + Number(p.amount ?? 0), 0);
    const expenses30d = expenseRows.reduce((sum: number, e: any) => sum + Number(e.amount ?? 0), 0);
    const netProfit30d = Math.round((collected30d - expenses30d) * 100) / 100;
    const avgDailyYield = collected30d / 30;
    const totalVehicles = vehicles.length;
    const onRent = vehicles.filter((v: any) => ['On Trip', 'Assigned'].includes(String(v.status ?? ''))).length;
    const utilisationPct = totalVehicles ? Math.round((onRent / totalVehicles) * 100) : 0;

    return {
      success: true,
      data: {
        mrr: Math.round(mrr * 100) / 100,
        avgDailyYield: Math.round(avgDailyYield * 100) / 100,
        collected30d: Math.round(collected30d * 100) / 100,
        expenses30d: Math.round(expenses30d * 100) / 100,
        netProfit30d,
        totalVehicles,
        onRent,
        utilisationPct,
        activeSubscriptions: subs.length,
      },
    };
  }
}

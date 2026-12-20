import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as ExcelJS from 'exceljs';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Lead, LeadDocument } from '../crm/schemas/lead.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import { Invoice, InvoiceDocument } from '../finance/schemas/invoice.schema';
import { Expense, ExpenseDocument } from '../finance/schemas/expense.schema';
import { Quote, QuoteDocument } from '../bookings/schemas/quote.schema';
import { Branch, BranchDocument } from './schemas/branch.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { CustomerSubscription, CustomerSubscriptionDocument } from '../subscriptions/schemas/customer-subscription.schema';
import { Offer, OfferDocument } from '../finance/schemas/offer.schema';
import { Referral, ReferralDocument } from '../rewards/schemas/referral.schema';
import { MarketplaceSeller, MarketplaceSellerDocument } from '../marketplace/schemas/marketplace-seller.schema';
import { MarketplaceLedgerEntry, MarketplaceLedgerEntryDocument } from '../marketplace/schemas/marketplace-ledger-entry.schema';
import { MarketplaceDisputeCase, MarketplaceDisputeCaseDocument } from '../marketplace/schemas/marketplace-dispute-case.schema';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { applyBranchFence, assertBranchAccess } from '../common/utils/scope.util';

export interface ExportFilterQuery {
  format?: 'xlsx' | 'json';
  range?: 'weekly' | 'monthly' | 'quarterly' | '6months' | 'yearly' | 'custom' | 'all';
  from?: string;
  to?: string;
  branchId?: string;
}

@Injectable()
export class ExportService {
  private readonly logger = new Logger(ExportService.name);

  constructor(
    @InjectModel(Booking.name) private bookingModel: Model<BookingDocument>,
    @InjectModel(Customer.name) private customerModel: Model<CustomerDocument>,
    @InjectModel(Lead.name) private leadModel: Model<LeadDocument>,
    @InjectModel(Vehicle.name) private vehicleModel: Model<VehicleDocument>,
    @InjectModel(Driver.name) private driverModel: Model<DriverDocument>,
    @InjectModel(Payment.name) private paymentModel: Model<PaymentDocument>,
    @InjectModel(Invoice.name) private invoiceModel: Model<InvoiceDocument>,
    @InjectModel(Expense.name) private expenseModel: Model<ExpenseDocument>,
    @InjectModel(Quote.name) private quoteModel: Model<QuoteDocument>,
    @InjectModel(Branch.name) private branchModel: Model<BranchDocument>,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(Role.name) private roleModel: Model<RoleDocument>,
    @InjectModel(CustomerSubscription.name) private subscriptionModel: Model<CustomerSubscriptionDocument>,
    @InjectModel(Offer.name) private offerModel: Model<OfferDocument>,
    @InjectModel(Referral.name) private referralModel: Model<ReferralDocument>,
    @InjectModel(MarketplaceSeller.name) private marketplaceSellerModel: Model<MarketplaceSellerDocument>,
    @InjectModel(MarketplaceLedgerEntry.name) private marketplaceLedgerModel: Model<MarketplaceLedgerEntryDocument>,
    @InjectModel(MarketplaceDisputeCase.name) private marketplaceDisputeModel: Model<MarketplaceDisputeCaseDocument>,
  ) {}

  /** Build a branch-safe base filter for every exported collection. */
  private baseScope(user: AuthUser, query: ExportFilterQuery) {
    const filter: any = { companyId: user.companyId };
    if (query.branchId && query.branchId !== 'all') {
      assertBranchAccess(user, query.branchId);
      filter.branchId = query.branchId;
    } else {
      applyBranchFence(filter, user, ['branchId', 'branchIds']);
    }
    return filter;
  }

  /**
   * Resolve date filter boundary based on presets
   */
  private getDateBoundary(query: ExportFilterQuery): { fromDate?: Date; toDate?: Date } {
    const now = Date.now();
    let fromDate: Date | undefined;
    let toDate: Date | undefined = new Date();

    if (query.range === 'weekly') {
      fromDate = new Date(now - 7 * 86400000);
    } else if (query.range === 'monthly') {
      fromDate = new Date(now - 30 * 86400000);
    } else if (query.range === 'quarterly') {
      fromDate = new Date(now - 90 * 86400000);
    } else if (query.range === '6months') {
      fromDate = new Date(now - 180 * 86400000);
    } else if (query.range === 'yearly') {
      fromDate = new Date(now - 365 * 86400000);
    } else if (query.range === 'custom') {
      if (query.from) fromDate = new Date(query.from);
      if (query.to) toDate = new Date(query.to);
    } else if (query.range === 'all') {
      fromDate = undefined;
      toDate = undefined;
    } else {
      // Default to last 30 days
      fromDate = new Date(now - 30 * 86400000);
    }

    return { fromDate, toDate };
  }

  /**
   * Get counts of all collections ready for export
   */
  async getExportSummary(user: AuthUser, query: ExportFilterQuery) {
    const { fromDate, toDate } = this.getDateBoundary(query);
    const dateClause = fromDate || toDate ? { createdAt: { ...(fromDate ? { $gte: fromDate } : {}), ...(toDate ? { $lte: toDate } : {}) } } : {};

    const baseFilter = this.baseScope(user, query);

    const [bookings, customers, leads, vehicles, drivers, payments, invoices, expenses, quotes, branches, staff, roles, subscriptions, offers, referrals, mSellers, mLedger, mDisputes] = await Promise.all([
      this.bookingModel.countDocuments({ ...baseFilter, ...dateClause }),
      this.customerModel.countDocuments({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }),
      this.leadModel.countDocuments({ ...baseFilter, ...dateClause }),
      this.vehicleModel.countDocuments(baseFilter),
      this.driverModel.countDocuments(baseFilter),
      this.paymentModel.countDocuments({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }),
      this.invoiceModel.countDocuments({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }),
      this.expenseModel.countDocuments({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }),
      this.quoteModel.countDocuments({ ...baseFilter, ...dateClause }),
      this.branchModel.countDocuments({ companyId: user.companyId, status: { $ne: 'deleted' } }),
      this.userModel.countDocuments({ companyId: user.companyId, role: { $ne: 'CUSTOMER' } }),
      this.roleModel.countDocuments({ companyId: user.companyId, status: { $ne: 'deleted' } }),
      this.subscriptionModel.countDocuments(baseFilter),
      this.offerModel.countDocuments({ companyId: user.companyId }),
      this.referralModel.countDocuments({ companyId: user.companyId }),
      this.marketplaceSellerModel.countDocuments({ ownerCompanyId: user.companyId }),
      this.marketplaceLedgerModel.countDocuments({ ownerCompanyId: user.companyId }),
      this.marketplaceDisputeModel.countDocuments({ ownerCompanyId: user.companyId }),
    ]);

    return {
      dateRange: query.range || 'monthly',
      fromDate,
      toDate,
      counts: { bookings, customers, leads, vehicles, drivers, payments, invoices, expenses, quotes, branches, staff, roles, subscriptions, offers, referrals, marketplaceSellers: mSellers, marketplaceLedger: mLedger, marketplaceDisputes: mDisputes },
      totalBookings: bookings,
      totalCustomers: customers,
      totalLeads: leads,
      totalFleet: vehicles,
      totalDrivers: drivers,
      totalPayments: payments,
      totalInvoices: invoices,
      totalExpenses: expenses,
      totalQuotes: quotes,
      totalBranches: branches,
      totalStaff: staff,
      totalRoles: roles,
      totalSubscriptions: subscriptions,
      totalOffers: offers,
      totalReferrals: referrals,
      totalRecords: bookings + customers + leads + vehicles + drivers + payments + invoices + expenses + quotes + branches + staff + roles + subscriptions + offers + referrals + mSellers + mLedger + mDisputes,
      companyId: user.companyId,
    };
  }

  /**
   * Export all collections as a multi-sheet Excel workbook buffer
   */
  async exportExcelBuffer(user: AuthUser, query: ExportFilterQuery): Promise<Buffer> {
    const { fromDate, toDate } = this.getDateBoundary(query);
    const dateClause = fromDate || toDate ? { createdAt: { ...(fromDate ? { $gte: fromDate } : {}), ...(toDate ? { $lte: toDate } : {}) } } : {};

    const baseFilter = this.baseScope(user, query);

    // Fetch all collections in parallel
    const [bookings, customers, leads, vehicles, drivers, payments, invoices, expenses, quotes, branches, staff, roles, subscriptions, offers, referrals, mSellers, mLedger, mDisputes] = await Promise.all([
      this.bookingModel.find({ ...baseFilter, ...dateClause }).sort({ createdAt: -1 }).lean(),
      this.customerModel.find({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }).sort({ createdAt: -1 }).lean(),
      this.leadModel.find({ ...baseFilter, ...dateClause }).sort({ createdAt: -1 }).lean(),
      this.vehicleModel.find(baseFilter).sort({ createdAt: -1 }).lean(),
      this.driverModel.find(baseFilter).sort({ createdAt: -1 }).lean(),
      this.paymentModel.find({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }).sort({ createdAt: -1 }).lean(),
      this.invoiceModel.find({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }).sort({ createdAt: -1 }).lean(),
      this.expenseModel.find({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }).sort({ createdAt: -1 }).lean(),
      this.quoteModel.find({ ...baseFilter, ...dateClause }).sort({ createdAt: -1 }).lean(),
      this.branchModel.find({ companyId: user.companyId, status: { $ne: 'deleted' } }).sort({ createdAt: -1 }).lean(),
      this.userModel.find({ companyId: user.companyId, role: { $ne: 'CUSTOMER' } }).select('-passwordHash').sort({ createdAt: -1 }).lean(),
      this.roleModel.find({ companyId: user.companyId, status: { $ne: 'deleted' } }).sort({ name: 1 }).lean(),
      this.subscriptionModel.find(baseFilter).sort({ createdAt: -1 }).lean(),
      this.offerModel.find({ companyId: user.companyId }).sort({ createdAt: -1 }).lean(),
      this.referralModel.find({ companyId: user.companyId }).sort({ createdAt: -1 }).lean(),
      this.marketplaceSellerModel.find({ ownerCompanyId: user.companyId }).lean(),
      this.marketplaceLedgerModel.find({ ownerCompanyId: user.companyId }).lean(),
      this.marketplaceDisputeModel.find({ ownerCompanyId: user.companyId }).lean(),
    ]);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Car Rental SaaS Platform';
    workbook.created = new Date();

    const headerStyle: Partial<ExcelJS.Style> = {
      font: { bold: true, color: { argb: 'FFFFFFFF' } },
      fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } },
      alignment: { vertical: 'middle', horizontal: 'center' },
    };

    // Sheet 1: Bookings
    const bookingSheet = workbook.addWorksheet('Bookings');
    bookingSheet.columns = [
      { header: 'Booking #', key: 'bookingNumber', width: 18 },
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Booking Type', key: 'bookingType', width: 16 },
      { header: 'Customer ID', key: 'customerId', width: 22 },
      { header: 'Vehicle Category', key: 'vehicleCategory', width: 18 },
      { header: 'Pickup Location', key: 'pickup', width: 24 },
      { header: 'Dropoff Location', key: 'dropoff', width: 24 },
      { header: 'Status', key: 'status', width: 15 },
      { header: 'Total (INR)', key: 'total', width: 15 },
      { header: 'Paid (INR)', key: 'paid', width: 15 },
      { header: 'Balance (INR)', key: 'balance', width: 15 },
    ];
    bookingSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const b of bookings as any[]) {
      bookingSheet.addRow({
        bookingNumber: b.bookingNumber,
        date: b.scheduledAt ? new Date(b.scheduledAt).toISOString().split('T')[0] : '',
        bookingType: b.bookingType || 'Standard',
        customerId: b.customerId || '',
        vehicleCategory: b.vehicleCategory || b.trip?.vehicleCategory || '',
        pickup: b.trip?.pickupLocation || b.trip?.pickup || '',
        dropoff: b.trip?.dropoffLocation || b.trip?.destination || '',
        status: b.status,
        total: b.pricingSnapshot?.total || b.pricingSnapshot?.grandTotal || 0,
        paid: b.paymentSummary?.paid || 0,
        balance: b.paymentSummary?.balance || 0,
      });
    }

    // Sheet 2: Customers
    const customerSheet = workbook.addWorksheet('Customers');
    customerSheet.columns = [
      { header: 'Customer #', key: 'customerNumber', width: 18 },
      { header: 'Name', key: 'name', width: 22 },
      { header: 'Phone', key: 'phone', width: 16 },
      { header: 'Email', key: 'email', width: 26 },
      { header: 'City', key: 'city', width: 16 },
      { header: 'Address', key: 'address', width: 28 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Created Date', key: 'createdAt', width: 14 },
    ];
    customerSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const c of customers as any[]) {
      customerSheet.addRow({
        customerNumber: c.customerNumber || '',
        name: c.name,
        phone: c.phone,
        email: c.email || '',
        city: c.city || '',
        address: c.address || '',
        status: c.status,
        createdAt: c.createdAt ? new Date(c.createdAt).toISOString().split('T')[0] : '',
      });
    }

    // Sheet 3: Leads
    const leadSheet = workbook.addWorksheet('Leads');
    leadSheet.columns = [
      { header: 'Lead #', key: 'leadNumber', width: 18 },
      { header: 'Name', key: 'name', width: 22 },
      { header: 'Phone', key: 'phone', width: 16 },
      { header: 'Email', key: 'email', width: 26 },
      { header: 'Source', key: 'source', width: 16 },
      { header: 'Status', key: 'status', width: 16 },
      { header: 'Estimated Value', key: 'value', width: 16 },
      { header: 'Created Date', key: 'createdAt', width: 14 },
    ];
    leadSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const l of leads as any[]) {
      leadSheet.addRow({
        leadNumber: l.leadNumber || '',
        name: l.name,
        phone: l.phone,
        email: l.email || '',
        source: l.source || 'Direct',
        status: l.status,
        value: l.estimatedValue || 0,
        createdAt: l.createdAt ? new Date(l.createdAt).toISOString().split('T')[0] : '',
      });
    }

    // Sheet 4: Fleet Vehicles
    const vehicleSheet = workbook.addWorksheet('Fleet');
    vehicleSheet.columns = [
      { header: 'Reg Number', key: 'regNumber', width: 18 },
      { header: 'Make', key: 'make', width: 16 },
      { header: 'Model', key: 'model', width: 18 },
      { header: 'Year', key: 'year', width: 12 },
      { header: 'Category', key: 'category', width: 16 },
      { header: 'Status', key: 'status', width: 15 },
      { header: 'Mileage (Km)', key: 'mileage', width: 15 },
    ];
    vehicleSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const v of vehicles as any[]) {
      vehicleSheet.addRow({
        regNumber: v.registrationNumber,
        make: v.make,
        model: v.model,
        year: v.year || '',
        category: v.category || '',
        status: v.status,
        mileage: v.currentOdometer || v.mileage || 0,
      });
    }

    // Sheet 5: Drivers
    const driverSheet = workbook.addWorksheet('Drivers');
    driverSheet.columns = [
      { header: 'Name', key: 'name', width: 22 },
      { header: 'Phone', key: 'phone', width: 16 },
      { header: 'License #', key: 'license', width: 20 },
      { header: 'Status', key: 'status', width: 15 },
      { header: 'Shift', key: 'shift', width: 14 },
      { header: 'License Expiry', key: 'expiry', width: 14 },
    ];
    driverSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const d of drivers as any[]) {
      driverSheet.addRow({
        name: d.name,
        phone: d.phone,
        license: d.licenseNumber || '',
        status: d.status,
        shift: d.preferredShift || 'General',
        expiry: d.licenseExpiry ? new Date(d.licenseExpiry).toISOString().split('T')[0] : '',
      });
    }

    // Sheet 6: Payments
    const paymentSheet = workbook.addWorksheet('Payments');
    paymentSheet.columns = [
      { header: 'Payment ID', key: 'id', width: 24 },
      { header: 'Amount (INR)', key: 'amount', width: 16 },
      { header: 'Mode', key: 'mode', width: 14 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Booking ID', key: 'bookingId', width: 24 },
      { header: 'Date', key: 'date', width: 14 },
    ];
    paymentSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const p of payments as any[]) {
      paymentSheet.addRow({
        id: String(p._id),
        amount: p.amount || 0,
        mode: p.method || p.mode || 'Online',
        status: p.status,
        bookingId: p.bookingId || '',
        date: p.createdAt ? new Date(p.createdAt).toISOString().split('T')[0] : '',
      });
    }

    // Sheet 7: Quotes
    const quoteSheet = workbook.addWorksheet('Quotes');
    quoteSheet.columns = [
      { header: 'Quote #', key: 'quoteNumber', width: 18 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Vehicle Category', key: 'vehicleCategory', width: 18 },
      { header: 'Total (INR)', key: 'total', width: 16 },
      { header: 'Validity', key: 'validity', width: 14 },
      { header: 'Created Date', key: 'createdAt', width: 14 },
    ];
    quoteSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const q of quotes as any[]) {
      quoteSheet.addRow({
        quoteNumber: q.quoteNumber,
        status: q.status,
        vehicleCategory: q.vehicleCategory || '',
        total: q.total || 0,
        validity: q.validityUntil ? new Date(q.validityUntil).toISOString().split('T')[0] : '',
        createdAt: q.createdAt ? new Date(q.createdAt).toISOString().split('T')[0] : '',
      });
    }

    // Sheet 8: Invoices
    const invoiceSheet = workbook.addWorksheet('Invoices');
    invoiceSheet.columns = [
      { header: 'Invoice #', key: 'invoiceNumber', width: 18 },
      { header: 'Booking ID', key: 'bookingId', width: 24 },
      { header: 'Status', key: 'status', width: 15 },
      { header: 'Total (INR)', key: 'total', width: 15 },
      { header: 'Paid (INR)', key: 'paid', width: 15 },
      { header: 'Balance (INR)', key: 'balance', width: 15 },
      { header: 'Issued', key: 'issuedAt', width: 14 },
    ];
    invoiceSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const inv of invoices as any[]) {
      invoiceSheet.addRow({
        invoiceNumber: inv.invoiceNumber,
        bookingId: inv.bookingId || '',
        status: inv.status,
        total: inv.total || 0,
        paid: inv.paid || 0,
        balance: inv.balance || 0,
        issuedAt: inv.issuedAt ? new Date(inv.issuedAt).toISOString().split('T')[0] : '',
      });
    }

    // Sheet 9: Expenses
    const expenseSheet = workbook.addWorksheet('Expenses');
    expenseSheet.columns = [
      { header: 'Expense #', key: 'expenseRef', width: 18 },
      { header: 'Title', key: 'title', width: 30 },
      { header: 'Category', key: 'category', width: 18 },
      { header: 'Status', key: 'status', width: 15 },
      { header: 'Amount (INR)', key: 'amount', width: 15 },
      { header: 'Date', key: 'date', width: 14 },
    ];
    expenseSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const exp of expenses as any[]) {
      expenseSheet.addRow({
        expenseRef: exp.expenseRef || '',
        title: exp.title,
        category: exp.category || '',
        status: exp.status || '',
        amount: exp.amount || 0,
        date: exp.date ? new Date(exp.date).toISOString().split('T')[0] : '',
      });
    }

    // Sheet 10: Branches and hierarchy
    const branchSheet = workbook.addWorksheet('Branches');
    branchSheet.columns = [
      { header: 'Branch Name', key: 'name', width: 26 },
      { header: 'Code', key: 'code', width: 14 },
      { header: 'City', key: 'city', width: 18 },
      { header: 'Timezone', key: 'timezone', width: 20 },
      { header: 'Parent Branch ID', key: 'parentBranchId', width: 26 },
      { header: 'Invoice Prefix', key: 'invoicePrefix', width: 18 },
      { header: 'Status', key: 'status', width: 12 },
    ];
    branchSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const b of branches as any[]) {
      branchSheet.addRow({
        name: b.name,
        code: b.code || '',
        city: b.city || '',
        timezone: b.timezone || '',
        parentBranchId: b.parentBranchId || '',
        invoicePrefix: b.invoicePrefix || '',
        status: b.active === false ? 'inactive' : b.status || 'active',
      });
    }

    // Sheet 11: Staff (never include password hashes)
    const staffSheet = workbook.addWorksheet('Staff');
    staffSheet.columns = [
      { header: 'Name', key: 'name', width: 24 },
      { header: 'Email', key: 'email', width: 28 },
      { header: 'Phone', key: 'phone', width: 16 },
      { header: 'Role Marker', key: 'role', width: 18 },
      { header: 'All Branches', key: 'allBranches', width: 14 },
      { header: 'Branch IDs', key: 'branchIds', width: 40 },
      { header: 'Status', key: 'status', width: 12 },
    ];
    staffSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const u of staff as any[]) {
      staffSheet.addRow({
        name: u.name,
        email: u.email,
        phone: u.phone || '',
        role: u.role || '',
        allBranches: u.allBranches ? 'Yes' : 'No',
        branchIds: (u.branchIds || []).join(', '),
        status: u.status || 'active',
      });
    }

    // Sheet 12: Roles and permissions
    const roleSheet = workbook.addWorksheet('Roles');
    roleSheet.columns = [
      { header: 'Role Name', key: 'name', width: 24 },
      { header: 'Description', key: 'description', width: 40 },
      { header: 'System Role', key: 'isSystem', width: 14 },
      { header: 'Permissions', key: 'permissions', width: 80 },
    ];
    roleSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const r of roles as any[]) {
      roleSheet.addRow({
        name: r.name,
        description: r.description || '',
        isSystem: r.isSystem ? 'Yes' : 'No',
        permissions: (r.permissions || []).join(', '),
      });
    }

    // Sheet 13: CaaS subscriptions
    const subscriptionSheet = workbook.addWorksheet('CaaS Subscriptions');
    subscriptionSheet.columns = [
      { header: 'Subscription ID', key: 'id', width: 26 },
      { header: 'Customer', key: 'customerName', width: 24 },
      { header: 'Plan', key: 'planName', width: 22 },
      { header: 'Branch ID', key: 'branchId', width: 26 },
      { header: 'Status', key: 'status', width: 16 },
      { header: 'Monthly Fee', key: 'monthlyFee', width: 14 },
      { header: 'Payment Status', key: 'paymentStatus', width: 16 },
      { header: 'Period End', key: 'periodEnd', width: 14 },
    ];
    subscriptionSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const s of subscriptions as any[]) {
      subscriptionSheet.addRow({
        id: String(s._id),
        customerName: s.customerName || s.customerId || '',
        planName: s.planName || '',
        branchId: s.branchId || '',
        status: s.status || '',
        monthlyFee: s.monthlyFee || 0,
        paymentStatus: s.paymentStatus || '',
        periodEnd: s.currentPeriodEnd ? new Date(s.currentPeriodEnd).toISOString().split('T')[0] : '',
      });
    }

    // Sheet 14: Offers
    const offerSheet = workbook.addWorksheet('Offers');
    offerSheet.columns = [
      { header: 'Title', key: 'title', width: 30 },
      { header: 'Code', key: 'code', width: 16 },
      { header: 'Discount', key: 'discount', width: 14 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Valid Until', key: 'validUntil', width: 14 },
    ];
    offerSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const o of offers as any[]) {
      offerSheet.addRow({
        title: o.title || o.name || '',
        code: o.code || '',
        discount: o.discountValue ?? o.discount ?? 0,
        status: o.status || (o.active === false ? 'inactive' : 'active'),
        validUntil: o.validUntil ? new Date(o.validUntil).toISOString().split('T')[0] : '',
      });
    }

    // Sheet 15: Referrals
    const referralSheet = workbook.addWorksheet('Referrals');
    referralSheet.columns = [
      { header: 'Referral Code', key: 'code', width: 18 },
      { header: 'Referrer', key: 'referrerName', width: 24 },
      { header: 'Referred Customer', key: 'referredName', width: 24 },
      { header: 'Status', key: 'status', width: 16 },
      { header: 'Reward', key: 'reward', width: 14 },
      { header: 'Created', key: 'createdAt', width: 14 },
    ];
    referralSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const r of referrals as any[]) {
      referralSheet.addRow({
        code: r.code || '',
        referrerName: r.referrerName || r.referrerCustomerId || '',
        referredName: r.referredName || r.referredCustomerId || '',
        status: r.status || '',
        reward: r.rewardAmount ?? r.reward ?? 0,
        createdAt: r.createdAt ? new Date(r.createdAt).toISOString().split('T')[0] : '',
      });
    }

    // Sheet 16: Marketplace sellers (DPDP export)
    const sellerSheet = workbook.addWorksheet('Marketplace Sellers');
    sellerSheet.columns = [
      { header: 'Seller ID', key: 'sellerId', width: 20 },
      { header: 'Display Name', key: 'displayName', width: 26 },
      { header: 'Type', key: 'type', width: 14 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'GSTIN', key: 'gstin', width: 18 },
      { header: 'Payout Method', key: 'payoutMethod', width: 14 },
      { header: 'Rating', key: 'rating', width: 10 },
      { header: 'Created', key: 'createdAt', width: 14 },
    ];
    sellerSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const s of mSellers as any[]) {
      sellerSheet.addRow({
        sellerId: s.sellerId,
        displayName: s.displayName,
        type: s.type,
        status: s.status,
        gstin: s.gstin || '',
        payoutMethod: s.payoutMethod || '',
        rating: s.rating ?? 0,
        createdAt: s.createdAt ? new Date(s.createdAt).toISOString().split('T')[0] : '',
      });
    }

    // Sheet 17: Marketplace ledger (append-only money rows)
    const ledgerSheet = workbook.addWorksheet('Marketplace Ledger');
    ledgerSheet.columns = [
      { header: 'Entry ID', key: 'entryId', width: 22 },
      { header: 'Seller ID', key: 'sellerId', width: 20 },
      { header: 'Booking', key: 'bookingNumber', width: 18 },
      { header: 'Type', key: 'type', width: 12 },
      { header: 'Direction', key: 'direction', width: 10 },
      { header: 'Amount (INR)', key: 'amount', width: 14 },
      { header: 'Settlement', key: 'settlementId', width: 22 },
      { header: 'Date', key: 'createdAt', width: 14 },
    ];
    ledgerSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const l of mLedger as any[]) {
      ledgerSheet.addRow({
        entryId: l.entryId,
        sellerId: l.sellerId,
        bookingNumber: l.bookingNumber || '',
        type: l.type,
        direction: l.direction,
        amount: l.amount,
        settlementId: l.settlementId || '',
        createdAt: l.createdAt ? new Date(l.createdAt).toISOString().split('T')[0] : '',
      });
    }

    // Sheet 18: Marketplace disputes
    const disputeSheet = workbook.addWorksheet('Marketplace Disputes');
    disputeSheet.columns = [
      { header: 'Case ID', key: 'caseId', width: 18 },
      { header: 'Seller ID', key: 'sellerId', width: 20 },
      { header: 'Type', key: 'type', width: 14 },
      { header: 'Status', key: 'status', width: 12 },
      { header: 'Claimed (INR)', key: 'claimedAmount', width: 14 },
      { header: 'Deduction (INR)', key: 'deductionAmount', width: 16 },
      { header: 'Refund (INR)', key: 'refundAmount', width: 14 },
      { header: 'Created', key: 'createdAt', width: 14 },
    ];
    disputeSheet.getRow(1).eachCell((cell) => Object.assign(cell, headerStyle));
    for (const d of mDisputes as any[]) {
      disputeSheet.addRow({
        caseId: d.caseId,
        sellerId: d.sellerId,
        type: d.type,
        status: d.status,
        claimedAmount: d.claimedAmount || 0,
        deductionAmount: d.deductionAmount || 0,
        refundAmount: d.refundAmount || 0,
        createdAt: d.createdAt ? new Date(d.createdAt).toISOString().split('T')[0] : '',
      });
    }

    const uint8Array = await workbook.xlsx.writeBuffer();
    return Buffer.from(uint8Array);
  }

  /**
   * Export all collections as a full structured JSON document
   */
  async exportJson(user: AuthUser, query: ExportFilterQuery) {
    const { fromDate, toDate } = this.getDateBoundary(query);
    const dateClause = fromDate || toDate ? { createdAt: { ...(fromDate ? { $gte: fromDate } : {}), ...(toDate ? { $lte: toDate } : {}) } } : {};

    const baseFilter = this.baseScope(user, query);

    const [bookings, customers, leads, vehicles, drivers, payments, invoices, expenses, quotes, branches, staff, roles, subscriptions, offers, referrals, mSellers, mLedger, mDisputes] = await Promise.all([
      this.bookingModel.find({ ...baseFilter, ...dateClause }).lean(),
      this.customerModel.find({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }).lean(),
      this.leadModel.find({ ...baseFilter, ...dateClause }).lean(),
      this.vehicleModel.find(baseFilter).lean(),
      this.driverModel.find(baseFilter).lean(),
      this.paymentModel.find({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }).lean(),
      this.invoiceModel.find({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }).lean(),
      this.expenseModel.find({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }).lean(),
      this.quoteModel.find({ ...baseFilter, ...dateClause }).lean(),
      this.branchModel.find({ companyId: user.companyId, status: { $ne: 'deleted' } }).lean(),
      this.userModel.find({ companyId: user.companyId, role: { $ne: 'CUSTOMER' } }).select('-passwordHash').lean(),
      this.roleModel.find({ companyId: user.companyId, status: { $ne: 'deleted' } }).lean(),
      this.subscriptionModel.find(baseFilter).lean(),
      this.offerModel.find({ companyId: user.companyId }).lean(),
      this.referralModel.find({ companyId: user.companyId }).lean(),
      this.marketplaceSellerModel.find({ ownerCompanyId: user.companyId }).lean(),
      this.marketplaceLedgerModel.find({ ownerCompanyId: user.companyId }).lean(),
      this.marketplaceDisputeModel.find({ ownerCompanyId: user.companyId }).lean(),
    ]);

    return {
      companyId: user.companyId,
      exportedAt: new Date().toISOString(),
      dateRange: query.range || 'monthly',
      fromDate,
      toDate,
      counts: {
        bookings: bookings.length,
        customers: customers.length,
        leads: leads.length,
        vehicles: vehicles.length,
        drivers: drivers.length,
        payments: payments.length,
        invoices: invoices.length,
        expenses: expenses.length,
        quotes: quotes.length,
        branches: branches.length,
        staff: staff.length,
        roles: roles.length,
        subscriptions: subscriptions.length,
        offers: offers.length,
        referrals: referrals.length,
        marketplaceSellers: mSellers.length,
        marketplaceLedger: mLedger.length,
        marketplaceDisputes: mDisputes.length,
      },
      data: {
        bookings,
        customers,
        leads,
        vehicles,
        drivers,
        payments,
        invoices,
        expenses,
        quotes,
        branches,
        staff,
        roles,
        subscriptions,
        offers,
        referrals,
        marketplace: { sellers: mSellers, ledger: mLedger, disputes: mDisputes },
      },
    };
  }
}

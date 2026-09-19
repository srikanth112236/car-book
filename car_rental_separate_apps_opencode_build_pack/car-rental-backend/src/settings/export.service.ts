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
import { Quote, QuoteDocument } from '../bookings/schemas/quote.schema';
import { AuthUser } from '../common/decorators/current-user.decorator';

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
    @InjectModel(Quote.name) private quoteModel: Model<QuoteDocument>,
  ) {}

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

    const baseFilter: any = { companyId: user.companyId };
    if (query.branchId && query.branchId !== 'all') {
      baseFilter.branchId = query.branchId;
    }

    const [bookings, customers, leads, vehicles, drivers, payments, quotes] = await Promise.all([
      this.bookingModel.countDocuments({ ...baseFilter, ...dateClause }),
      this.customerModel.countDocuments({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }),
      this.leadModel.countDocuments({ ...baseFilter, ...dateClause }),
      this.vehicleModel.countDocuments(baseFilter),
      this.driverModel.countDocuments(baseFilter),
      this.paymentModel.countDocuments({ companyId: user.companyId, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }),
      this.quoteModel.countDocuments({ ...baseFilter, ...dateClause }),
    ]);

    return {
      dateRange: query.range || 'monthly',
      fromDate,
      toDate,
      counts: { bookings, customers, leads, vehicles, drivers, payments, quotes },
      totalBookings: bookings,
      totalCustomers: customers,
      totalLeads: leads,
      totalFleet: vehicles,
      totalDrivers: drivers,
      totalPayments: payments,
      totalQuotes: quotes,
      totalRecords: bookings + customers + leads + vehicles + drivers + payments + quotes,
      companyId: user.companyId,
    };
  }

  /**
   * Export all collections as a multi-sheet Excel workbook buffer
   */
  async exportExcelBuffer(user: AuthUser, query: ExportFilterQuery): Promise<Buffer> {
    const { fromDate, toDate } = this.getDateBoundary(query);
    const dateClause = fromDate || toDate ? { createdAt: { ...(fromDate ? { $gte: fromDate } : {}), ...(toDate ? { $lte: toDate } : {}) } } : {};

    const baseFilter: any = { companyId: user.companyId };
    if (query.branchId && query.branchId !== 'all') {
      baseFilter.branchId = query.branchId;
    }

    // Fetch all collections in parallel
    const [bookings, customers, leads, vehicles, drivers, payments, quotes] = await Promise.all([
      this.bookingModel.find({ ...baseFilter, ...dateClause }).sort({ createdAt: -1 }).lean(),
      this.customerModel.find({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }).sort({ createdAt: -1 }).lean(),
      this.leadModel.find({ ...baseFilter, ...dateClause }).sort({ createdAt: -1 }).lean(),
      this.vehicleModel.find(baseFilter).sort({ createdAt: -1 }).lean(),
      this.driverModel.find(baseFilter).sort({ createdAt: -1 }).lean(),
      this.paymentModel.find({ companyId: user.companyId, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }).sort({ createdAt: -1 }).lean(),
      this.quoteModel.find({ ...baseFilter, ...dateClause }).sort({ createdAt: -1 }).lean(),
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

    const uint8Array = await workbook.xlsx.writeBuffer();
    return Buffer.from(uint8Array);
  }

  /**
   * Export all collections as a full structured JSON document
   */
  async exportJson(user: AuthUser, query: ExportFilterQuery) {
    const { fromDate, toDate } = this.getDateBoundary(query);
    const dateClause = fromDate || toDate ? { createdAt: { ...(fromDate ? { $gte: fromDate } : {}), ...(toDate ? { $lte: toDate } : {}) } } : {};

    const baseFilter: any = { companyId: user.companyId };
    if (query.branchId && query.branchId !== 'all') {
      baseFilter.branchId = query.branchId;
    }

    const [bookings, customers, leads, vehicles, drivers, payments, quotes] = await Promise.all([
      this.bookingModel.find({ ...baseFilter, ...dateClause }).lean(),
      this.customerModel.find({ ...baseFilter, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }).lean(),
      this.leadModel.find({ ...baseFilter, ...dateClause }).lean(),
      this.vehicleModel.find(baseFilter).lean(),
      this.driverModel.find(baseFilter).lean(),
      this.paymentModel.find({ companyId: user.companyId, ...(fromDate ? { createdAt: { $gte: fromDate } } : {}) }).lean(),
      this.quoteModel.find({ ...baseFilter, ...dateClause }).lean(),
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
        quotes: quotes.length,
      },
      data: {
        bookings,
        customers,
        leads,
        vehicles,
        drivers,
        payments,
        quotes,
      },
    };
  }
}

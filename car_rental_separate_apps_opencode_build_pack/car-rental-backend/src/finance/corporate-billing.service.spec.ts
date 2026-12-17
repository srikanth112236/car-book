import { BadRequestException } from '@nestjs/common';
import { FinanceService } from './finance.service';

function query(rows: any) {
  const q: any = {
    select: () => q,
    lean: async () => rows,
    catch: (handler: any) => Promise.resolve(rows).catch(handler),
  };
  return q;
}

function buildService(data: {
  bookings?: any[];
  invoices?: any[];
  customers?: any[];
  settings?: any;
  create?: any;
}) {
  const created: any[] = [];
  const svc: any = Object.create(FinanceService.prototype);
  svc.bookings = { find: jest.fn(() => query(data.bookings ?? [])) };
  svc.invoices = {
    find: jest.fn(() => query(data.invoices ?? [])),
    create: jest.fn(async (doc: any) => {
      const row = { _id: data.create?._id ?? 'inv-new', ...doc };
      created.push(row);
      return row;
    }),
  };
  svc.customers = {
    find: jest.fn(() => query(data.customers ?? [])),
    findOne: jest.fn(() => query((data.customers ?? [])[0] ?? null)),
  };
  svc.companySettings = { findOne: jest.fn(() => query(data.settings ?? null)) };
  svc.counters = { next: jest.fn(async (_key: string, prefix: string) => `${prefix}0001`) };
  svc.audit = jest.fn(async () => undefined);
  svc.auditLog = { write: jest.fn(async () => undefined) };
  svc.events = { publish: jest.fn() };
  return { svc, created };
}

const actor: any = {
  sub: 'u-owner',
  companyId: 'comp-1',
  permissions: ['*'],
  allBranches: true,
  branchIds: [],
  roleIds: [],
};

const corporateBooking = (overrides: Record<string, any> = {}) => ({
  _id: 'b1',
  bookingNumber: 'BK-001001',
  customerId: 'aaaaaaaaaaaaaaaaaaaaaaa1',
  branchId: 'br-1',
  rentalModel: 'corporate',
  tripType: 'corporate-daily',
  status: 'Confirmed',
  scheduledAt: '2026-12-18T09:00:00.000Z',
  trip: { pickup: 'Hitec City', drop: 'Gachibowli' },
  pricingSnapshot: { subtotal: 5000, discount: 0, tax: 900, total: 5900 },
  ...overrides,
});

const customer = {
  _id: 'aaaaaaaaaaaaaaaaaaaaaaa1',
  name: 'Acme Corp',
  corporateGst: { gstin: '36AAACA1234A1Z5' },
};

describe('FinanceService corporate monthly billing (Phase 9)', () => {
  it('summarises corporate bookings by customer and separates billed rows', async () => {
    const { svc } = buildService({
      customers: [customer],
      bookings: [
        corporateBooking({ _id: 'b1', bookingNumber: 'BK-001001' }),
        corporateBooking({
          _id: 'b2',
          bookingNumber: 'BK-001002',
          scheduledAt: '2026-12-19T09:00:00.000Z',
          pricingSnapshot: { subtotal: 3000, discount: 0, tax: 540, total: 3540 },
        }),
        corporateBooking({ _id: 'b3', status: 'Cancelled' }),
        corporateBooking({
          _id: 'b4',
          rentalModel: 'selfDrive',
          tripType: 'daily',
          customerId: 'aaaaaaaaaaaaaaaaaaaaaaa2',
        }),
        corporateBooking({ _id: 'b5', scheduledAt: '2026-11-30T09:00:00.000Z' }),
      ],
      invoices: [
        {
          _id: 'inv-existing',
          invoiceNumber: 'CORP-202612-0001',
          customerId: customer._id,
          invoiceKind: 'corporate_monthly',
          billingPeriod: '2026-12',
          bookingIds: ['b1'],
          total: 5900,
          status: 'Issued',
          issuedAt: '2026-12-10T00:00:00.000Z',
        },
      ],
      settings: { gstin: '36SETTINGSGSTIN', stateCode: '36' },
    });
    const summary: any = await svc.corporateBillingSummary(actor, '2026-12');
    expect(summary.period).toBe('2026-12');
    expect(summary.customers).toHaveLength(1);
    const row = summary.customers[0];
    expect(row).toEqual(
      expect.objectContaining({
        customerId: customer._id,
        customerName: 'Acme Corp',
        gstin: '36AAACA1234A1Z5',
        bookingCount: 2,
        unbilledCount: 1,
        billedCount: 1,
        billedTotal: 5900,
      }),
    );
    expect(row.unbilled).toEqual(
      expect.objectContaining({ subtotal: 3000, discount: 0, tax: 540, total: 3540 }),
    );
    expect(row.unbilled.lineItems).toHaveLength(1);
    expect(row.unbilled.lineItems[0].bookingId).toBe('b2');
    expect(row.invoices).toEqual([
      expect.objectContaining({
        _id: 'inv-existing',
        invoiceNumber: 'CORP-202612-0001',
        total: 5900,
        bookingCount: 1,
      }),
    ]);
    expect(summary.totals).toEqual({
      customers: 1,
      bookings: 2,
      unbilledBookings: 1,
      unbilledTotal: 3540,
      billedTotal: 5900,
    });
  });

  it('generates a consolidated corporate monthly GST invoice and audits it', async () => {
    const { svc, created } = buildService({
      customers: [customer],
      bookings: [
        corporateBooking({ _id: 'b1' }),
        corporateBooking({
          _id: 'b2',
          bookingNumber: 'BK-001002',
          scheduledAt: '2026-12-19T09:00:00.000Z',
          pricingSnapshot: { subtotal: 3000, discount: 0, tax: 540, total: 3540 },
        }),
      ],
      invoices: [],
      settings: { gstin: '36SETTINGSGSTIN', stateCode: '36' },
    });
    const invoice: any = await svc.generateCorporateInvoice(actor, {
      customerId: customer._id,
      period: '2026-12',
    });
    expect(invoice).toEqual(
      expect.objectContaining({
        invoiceNumber: 'CORP-202612-0001',
        companyId: 'comp-1',
        customerId: customer._id,
        invoiceKind: 'corporate_monthly',
        billingPeriod: '2026-12',
        bookingIds: ['b1', 'b2'],
        subtotal: 8000,
        discount: 0,
        taxableValue: 8000,
        tax: 1440,
        cgst: 720,
        sgst: 720,
        igst: 0,
        total: 9440,
        balance: 9440,
        paid: 0,
        status: 'Issued',
        gstin: '36AAACA1234A1Z5',
        branchId: 'br-1',
      }),
    );
    expect(invoice.lineItems).toHaveLength(2);
    expect(invoice.dueDate).toBeInstanceOf(Date);
    expect(created).toHaveLength(1);
    expect(svc.counters.next).toHaveBeenCalledWith('corporate-invoice:comp-1:2026-12', 'CORP-202612-', 4);
    expect(svc.auditLog.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'invoice.corporate_monthly_generated',
        entityId: 'inv-new',
        after: expect.objectContaining({ period: '2026-12', bookingIds: ['b1', 'b2'], total: 9440 }),
      }),
    );
    expect(svc.events.publish).toHaveBeenCalledWith(
      'invoice.created',
      'comp-1',
      expect.objectContaining({ invoiceNumber: 'CORP-202612-0001', total: 9440 }),
    );
  });

  it('rejects missing customers, invalid periods, empty months and already-billed bookings', async () => {
    const { svc } = buildService({ customers: [customer], bookings: [], invoices: [] });
    await expect(svc.generateCorporateInvoice(actor, { period: '2026-12' })).rejects.toThrow(/customerId is required/);
    await expect(
      svc.generateCorporateInvoice(actor, { customerId: 'not-an-id', period: '2026-12' }),
    ).rejects.toThrow(/Invalid customerId/);
    await expect(
      svc.generateCorporateInvoice(actor, { customerId: customer._id, period: '2026-13' }),
    ).rejects.toThrow(/YYYY-MM/);
    await expect(
      svc.generateCorporateInvoice(actor, { customerId: customer._id, period: '2026-12' }),
    ).rejects.toThrow(/No corporate bookings found/);

    const billed = buildService({
      customers: [customer],
      bookings: [corporateBooking({ _id: 'b1' })],
      invoices: [
        {
          _id: 'inv-1',
          customerId: customer._id,
          invoiceKind: 'corporate_monthly',
          billingPeriod: '2026-12',
          bookingIds: ['b1'],
        },
      ],
    });
    await expect(
      billed.svc.generateCorporateInvoice(actor, { customerId: customer._id, period: '2026-12' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      billed.svc.generateCorporateInvoice(actor, { customerId: customer._id, period: '2026-12' }),
    ).rejects.toThrow(/already invoiced/);
  });
});

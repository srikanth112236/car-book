import { FinanceService } from './finance.service';

function chain(value: any) {
  const q: any = { sort: () => q, lean: async () => value };
  return q;
}

describe('accounting export', () => {
  it('builds invoice, payment and expense rows with escaped CSV', async () => {
    const svc: any = Object.create(FinanceService.prototype);
    const date = new Date('2026-12-01T00:00:00.000Z');
    svc.invoices = { find: jest.fn(() => chain([{ invoiceNumber: 'INV-1', customerId: 'cust', subtotal: 100, tax: 18, total: 118, issuedAt: date }])) };
    svc.payments = { find: jest.fn(() => chain([{ paymentNumber: 'PAY-1', customerId: 'cust', amount: 118, refundedAmount: 0, method: 'upi', paidAt: date }])) };
    svc.expenses = { find: jest.fn(() => chain([{ expenseRef: 'EXP-1', title: 'Fuel, tolls', category: 'fuel_tolls', amount: 50, date }])) };

    const result = await svc.accountingExport(
      { companyId: 'comp1', permissions: ['reports.export'] } as any,
      { from: '2026-12-01', to: '2026-12-31', provider: 'tally' },
    );

    expect(result.count).toBe(3);
    expect(result.rows[0]).toMatchObject({ type: 'invoice', debitAccount: 'Accounts Receivable', total: 118 });
    expect(result.rows[1]).toMatchObject({ type: 'payment', debitAccount: 'Bank', total: 118 });
    expect(result.rows[2]).toMatchObject({ type: 'expense', creditAccount: 'Bank', total: 50 });
    expect(result.csv.split('\n')[0]).toContain('debitAccount');
    expect(result.csv).toContain('"Fuel, tolls (fuel_tolls)"');
    expect(result.filename).toContain('tally');
  });
});

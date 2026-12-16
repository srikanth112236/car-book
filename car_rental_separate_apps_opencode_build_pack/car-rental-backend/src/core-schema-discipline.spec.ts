import mongoose from 'mongoose';
import { PaymentSchema } from './finance/schemas/payment.schema';
import { InvoiceSchema } from './finance/schemas/invoice.schema';
import { RefundRequestSchema } from './finance/schemas/refund-request.schema';
import { CreditNoteSchema } from './finance/schemas/credit-note.schema';
import { ExpenseSchema } from './finance/schemas/expense.schema';
import { DepositTransactionSchema } from './finance/schemas/deposit-transaction.schema';
import { InspectionSchema } from './inspections/schemas/inspection.schema';
import { ApprovalRequestSchema } from './common/approvals/approval-request.schema';

const CORE_SCHEMAS: Array<[string, mongoose.Schema]> = [
  ['Payment', PaymentSchema],
  ['Invoice', InvoiceSchema],
  ['RefundRequest', RefundRequestSchema],
  ['CreditNote', CreditNoteSchema],
  ['Expense', ExpenseSchema],
  ['DepositTransaction', DepositTransactionSchema],
  ['Inspection', InspectionSchema],
  ['ApprovalRequest', ApprovalRequestSchema],
];

describe('core money/approval schema write discipline', () => {
  it.each(CORE_SCHEMAS)('%s rejects undeclared fields instead of silently dropping them', (name, schema) => {
    expect(schema.get('strict')).toBe('throw');
    const Model = mongoose.model(`StrictProbe${name}`, schema);
    const doc: any = new Model({});
    expect(() => doc.set('undeclaredProbeField', 'boom')).toThrow(/undeclaredProbeField/);
  });
});

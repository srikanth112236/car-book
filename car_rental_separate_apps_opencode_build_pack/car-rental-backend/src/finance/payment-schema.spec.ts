import { PaymentSchema } from './schemas/payment.schema';

type SchemaIndex = [Record<string, number>, Record<string, any>];

function indexOptions(field: string) {
  const entries = PaymentSchema.indexes() as SchemaIndex[];
  return entries.find(([fields]) => fields.companyId === 1 && fields[field] === 1)?.[1];
}

describe('PaymentSchema indexes', () => {
  it.each(['providerReference', 'idempotencyKey', 'refundRequestId'])(
    'companyId + %s is a partial unique index, not a compound sparse index',
    (field) => {
      const options = indexOptions(field);
      expect(options).toBeTruthy();
      expect(options.unique).toBe(true);
      expect(options.sparse).toBeFalsy();
      expect(options.partialFilterExpression).toEqual({ [field]: { $type: 'string' } });
    },
  );
});

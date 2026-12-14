import { SaasTenantBillingService } from './saas-tenant-billing.service';

function service(): any {
  return new (SaasTenantBillingService as any)(...Array(20).fill({}));
}

describe('SaaS billing maths', () => {
  it('splits an inclusive intrastate price into base + CGST + SGST', () => {
    const result = service().splitInclusiveTax(1180, false);
    expect(result.base).toBe(1000);
    expect(result.cgst).toBe(90);
    expect(result.sgst).toBe(90);
    expect(result.igst).toBe(0);
    expect(result.tax).toBe(180);
  });

  it('uses IGST for an interstate subscription', () => {
    const result = service().splitInclusiveTax(1180, true);
    expect(result.base).toBe(1000);
    expect(result.cgst).toBe(0);
    expect(result.sgst).toBe(0);
    expect(result.igst).toBe(180);
  });

  it('builds a deterministic webhook dedupe key', () => {
    const svc = service();
    const payload = {
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1' } } },
    };
    expect(svc.webhookKey(payload)).toBe('payment.captured:order_1:pay_1');
    expect(svc.webhookKey({ ...payload, id: 'evt_1' })).toBe('evt_1');
  });
});

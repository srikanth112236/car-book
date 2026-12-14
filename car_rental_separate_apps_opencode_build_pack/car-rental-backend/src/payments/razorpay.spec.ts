import * as crypto from 'crypto';
import { RazorpayService } from './razorpay.service';

describe('RazorpayService production guard', () => {
  const saved = {
    NODE_ENV: process.env.NODE_ENV,
    id: process.env.RAZORPAY_KEY_ID,
    secret: process.env.RAZORPAY_KEY_SECRET,
    webhook: process.env.RAZORPAY_WEBHOOK_SECRET,
  };

  afterEach(() => {
    process.env.NODE_ENV = saved.NODE_ENV;
    if (saved.id === undefined) delete process.env.RAZORPAY_KEY_ID;
    else process.env.RAZORPAY_KEY_ID = saved.id;
    if (saved.secret === undefined) delete process.env.RAZORPAY_KEY_SECRET;
    else process.env.RAZORPAY_KEY_SECRET = saved.secret;
    if (saved.webhook === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = saved.webhook;
  });

  it('refuses to create orders in production without live credentials', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    const svc = new RazorpayService({ get: () => undefined } as any);
    await expect(svc.createOrder(11, 'trial')).rejects.toThrow(/not configured/i);
  });

  it('refuses signature verification with the default secret in production', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    const svc = new RazorpayService({ get: () => undefined } as any);
    expect(svc.verifySignature('order_1', 'pay_1', 'deadbeef')).toBe(false);
    expect(svc.verifyWebhookSignature('{}', 'deadbeef')).toBe(false);
  });

  it('rejects Razorpay test keys in production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.RAZORPAY_KEY_ID = 'rzp_test_abc123';
    process.env.RAZORPAY_KEY_SECRET = 'test-secret-not-live';
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    const svc = new RazorpayService({ get: () => undefined } as any);
    expect(svc.getMode()).toBe('test');
    await expect(svc.createOrder(11, 'trial')).rejects.toThrow(/not configured/i);
    expect(svc.verifySignature('order_1', 'pay_1', 'deadbeef')).toBe(false);
    expect(svc.verifyWebhookSignature('{}', 'deadbeef')).toBe(false);
  });

  it('verifies the exact raw webhook bytes, not a re-serialised object', () => {
    process.env.NODE_ENV = 'development';
    process.env.RAZORPAY_KEY_ID = 'rzp_test_abc123';
    process.env.RAZORPAY_KEY_SECRET = 'test-secret';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test';
    const svc = new RazorpayService({ get: () => undefined } as any);
    const raw = '{"event":"payment.captured","payload":{"a": 1}}';
    const signature = crypto.createHmac('sha256', 'whsec_test').update(raw).digest('hex');
    expect(svc.verifyWebhookSignature(raw, signature)).toBe(true);
    // Same object re-serialised by JSON.stringify drops the space after the colon.
    expect(svc.verifyWebhookSignature(JSON.stringify(JSON.parse(raw)), signature)).toBe(false);
  });

  it('still allows a simulated order in development', async () => {
    process.env.NODE_ENV = 'development';
    delete process.env.RAZORPAY_KEY_ID;
    delete process.env.RAZORPAY_KEY_SECRET;
    const svc = new RazorpayService({ get: () => undefined } as any);
    const order = await svc.createOrder(11, 'trial');
    expect(order.id).toMatch(/^order_/);
    expect(order.amount).toBe(1100);
  });
});

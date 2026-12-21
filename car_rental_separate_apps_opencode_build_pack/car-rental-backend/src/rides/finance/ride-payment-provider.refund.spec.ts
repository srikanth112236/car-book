import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { RidesPaymentProviderService } from './ride-payment-provider.service';
import {
  RIDE_DEV_GATEWAY_REFUND_DISCLOSURE,
  RIDE_LIVE_GATEWAY_REFUND_DISCLOSURE,
  RIDE_TEST_GATEWAY_REFUND_DISCLOSURE,
} from './ride-payment-provider.rules';

const RAZORPAY_TEST_ENV = {
  RIDES_GATEWAY_PROVIDER: 'razorpay',
  RAZORPAY_KEY_ID: 'rzp_test_abc123',
  RAZORPAY_KEY_SECRET: 'test_secret_abcdef',
  RAZORPAY_WEBHOOK_SECRET: 'test_webhook_abcdef',
};
const RAZORPAY_LIVE_PROD_ENV = {
  NODE_ENV: 'production',
  RIDES_SETTLEMENT_MODE: 'route_split',
  RIDES_GATEWAY_PROVIDER: 'razorpay',
  RAZORPAY_KEY_ID: 'rzp_live_abc123',
  RAZORPAY_KEY_SECRET: 'live_secret_abcdef',
  RAZORPAY_WEBHOOK_SECRET: 'live_webhook_abcdef',
};

const REFUND_INPUT = {
  companyId: 'comp_a',
  rideId: 'rd_1',
  refundId: 'rfd_1',
  paymentReference: 'pay_ref_1',
  amountPaise: 9500,
  receipt: 'ride_rd_1',
  reason: 'Cancellation: plans_changed',
  env: {} as NodeJS.ProcessEnv,
};

function errorResponse(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('RidesPaymentProviderService.createRefund (Phase 4.5)', () => {
  it('processes deterministic dev refunds clearly labelled as non-live', async () => {
    const service = new RidesPaymentProviderService();
    const result = await service.createRefund({ ...REFUND_INPUT, env: {} });
    expect(result).toMatchObject({
      provider: 'rides-dev-gateway',
      paymentReference: 'pay_ref_1',
      amountPaise: 9500,
      currency: 'INR',
      status: 'processed',
      gatewayMode: 'dev',
      live: false,
      devMode: true,
      disclosure: RIDE_DEV_GATEWAY_REFUND_DISCLOSURE,
    });
    expect(result.providerRefundId).toMatch(/^dev_rfnd_[a-f0-9]{16}$/);
    const replay = await service.createRefund({ ...REFUND_INPUT, env: {} });
    expect(replay.providerRefundId).toBe(result.providerRefundId);
  });

  it('submits Razorpay refunds through the shared PaymentProvider interface and maps status', async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const fetchImpl = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            id: 'rfnd_rzp_1',
            payment_id: 'pay_ref_1',
            amount: 9500,
            currency: 'INR',
            status: 'processed',
          }),
      };
    });
    const service = new RidesPaymentProviderService({ fetchImpl });
    const result = await service.createRefund({ ...REFUND_INPUT, env: RAZORPAY_TEST_ENV });
    expect(result).toMatchObject({
      provider: 'razorpay',
      providerRefundId: 'rfnd_rzp_1',
      paymentReference: 'pay_ref_1',
      amountPaise: 9500,
      currency: 'INR',
      status: 'processed',
      gatewayMode: 'test',
      live: false,
      devMode: false,
      disclosure: RIDE_TEST_GATEWAY_REFUND_DISCLOSURE,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('/payments/pay_ref_1/refund');
    const body = JSON.parse(calls[0].init.body);
    expect(body).toMatchObject({
      amount: 9500,
      speed: 'normal',
      receipt: 'ride_rd_1',
      notes: expect.objectContaining({
        companyId: 'comp_a',
        rideId: 'rd_1',
        refundId: 'rfd_1',
      }),
    });
    expect(calls[0].init.headers['x-razorpay-idempotency-key']).toContain('comp_a|rd_1|rfd_1|9500');

    const pendingFetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          id: 'rfnd_rzp_2',
          payment_id: 'pay_ref_1',
          amount: 9500,
          currency: 'INR',
          status: 'pending',
        }),
    }));
    const pending = await new RidesPaymentProviderService({ fetchImpl: pendingFetch }).createRefund({
      ...REFUND_INPUT,
      env: RAZORPAY_LIVE_PROD_ENV,
    });
    expect(pending).toMatchObject({
      status: 'pending',
      gatewayMode: 'live',
      live: true,
      devMode: false,
      disclosure: RIDE_LIVE_GATEWAY_REFUND_DISCLOSURE,
    });
  });

  it('fails closed in production and maps provider errors/invalid responses to 503', async () => {
    const prodService = new RidesPaymentProviderService();
    const prodError = await prodService.createRefund({ ...REFUND_INPUT, env: { NODE_ENV: 'production' } }).catch((e) => e);
    expect(prodError).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(prodError)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
    });

    const fetchError = jest.fn(async () => ({
      ok: false,
      status: 502,
      text: async () => JSON.stringify({ error: { code: 'BAD_GATEWAY' } }),
    }));
    const providerError = await new RidesPaymentProviderService({ fetchImpl: fetchError })
      .createRefund({ ...REFUND_INPUT, env: RAZORPAY_TEST_ENV })
      .catch((e) => e);
    expect(providerError).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(providerError)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      provider: 'razorpay',
    });
    expect(String(errorResponse(providerError).reasonCode)).toContain('HTTP_502');

    const badAmountFetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          id: 'rfnd_bad_amount',
          payment_id: 'pay_ref_1',
          amount: 100,
          currency: 'INR',
          status: 'processed',
        }),
    }));
    const badResponse = await new RidesPaymentProviderService({ fetchImpl: badAmountFetch })
      .createRefund({ ...REFUND_INPUT, env: RAZORPAY_TEST_ENV })
      .catch((e) => e);
    expect(badResponse).toBeInstanceOf(ServiceUnavailableException);
    expect(errorResponse(badResponse)).toMatchObject({
      code: 'RIDE_PAYMENT_PROVIDER_UNAVAILABLE',
      reasonCode: 'INVALID_REFUND_RESPONSE',
    });
  });

  it('validates server-side refund input before any provider call', async () => {
    const fetchImpl = jest.fn();
    const service = new RidesPaymentProviderService({ fetchImpl });
    await expect(
      service.createRefund({ ...REFUND_INPUT, paymentReference: '', env: RAZORPAY_TEST_ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.createRefund({ ...REFUND_INPUT, amountPaise: 0, env: RAZORPAY_TEST_ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.createRefund({ ...REFUND_INPUT, amountPaise: 1.5, env: RAZORPAY_TEST_ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.createRefund({ ...REFUND_INPUT, currency: 'USD', env: RAZORPAY_TEST_ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.createRefund({ ...REFUND_INPUT, companyId: '' } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

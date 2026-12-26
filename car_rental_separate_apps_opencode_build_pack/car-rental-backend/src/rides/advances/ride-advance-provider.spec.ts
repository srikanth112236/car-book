import {
  RIDE_ADVANCE_DEV_DISCLOSURE,
  RIDE_ADVANCE_LIVE_DISCLOSURE,
} from './ride-advance-provider.rules';
import { RidesAdvanceProviderService } from './ride-advance-provider';

const NOW = new Date('2026-12-22T07:00:00.000Z');
const DEV_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDE_ADVANCE_PROVIDER: 'dev',
};
const HTTP_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  RIDE_ADVANCE_PROVIDER: 'http',
  RIDE_ADVANCE_BASE_URL: 'https://lender.example.test',
  RIDE_ADVANCE_API_KEY: 'lender-secret-key',
  RIDE_ADVANCE_TIMEOUT_MS: '5000',
};

async function errorResponse(promise: Promise<any>): Promise<{ status: number; body: any }> {
  try {
    await promise;
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? error.getResponse() : error,
    };
  }
  throw new Error('Expected promise to reject');
}

function jsonResponse(payload: any, status = 200): any {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

describe('captain advance provider boundary (P2.3)', () => {
  it('selects dev only outside production and fails closed on production dev/missing config', () => {
    const service = new RidesAdvanceProviderService();
    expect(service.describe({ NODE_ENV: 'test' })).toMatchObject({
      ok: true,
      selected: 'dev',
      provider: 'dev',
      live: false,
      devMode: true,
    });
    expect(service.describe({ NODE_ENV: 'production', RIDE_ADVANCE_PROVIDER: 'dev' })).toMatchObject({
      ok: false,
      reasonCode: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
    });
    expect(service.describe({ NODE_ENV: 'production' })).toMatchObject({
      ok: false,
      reasonCode: 'ADVANCE_PROVIDER_NOT_CONFIGURED',
    });
    expect(
      service.describe({
        NODE_ENV: 'production',
        RIDE_ADVANCE_PROVIDER: 'http',
        RIDE_ADVANCE_BASE_URL: 'http://lender.example.test',
        RIDE_ADVANCE_API_KEY: 'k',
      }),
    ).toMatchObject({ ok: false, reasonCode: 'ADVANCE_PROVIDER_INSECURE_URL' });
    expect(
      service.describe({
        NODE_ENV: 'test',
        RIDE_ADVANCE_PROVIDER: 'http',
        RIDE_ADVANCE_BASE_URL: 'http://localhost:4999',
        RIDE_ADVANCE_API_KEY: 'k',
      }),
    ).toMatchObject({ ok: true, provider: 'http', live: true, devMode: false });
    expect(
      service.describe({
        NODE_ENV: 'production',
        RIDE_ADVANCE_PROVIDER: 'http',
        RIDE_ADVANCE_BASE_URL: 'https://lender.example.test',
      }),
    ).toMatchObject({ ok: false, reasonCode: 'ADVANCE_PROVIDER_API_KEY_MISSING' });
    expect(
      service.describe({
        NODE_ENV: 'production',
        RIDE_ADVANCE_PROVIDER: 'http',
        RIDE_ADVANCE_BASE_URL: 'https://lender.example.test',
        RIDE_ADVANCE_API_KEY: 'k',
        RIDE_ADVANCE_TIMEOUT_MS: '999999',
      }),
    ).toMatchObject({ ok: true, timeoutMs: 30_000 });
  });

  it('dev adapter returns deterministic non-live disbursement, mandate and collection results', async () => {
    const service = new RidesAdvanceProviderService();
    const input = {
      companyId: 'comp_a',
      riderId: 'rider_1',
      advanceId: 'adv_1',
      principalPaise: 50_000,
      repaymentMethod: 'payout_deduction',
      idempotencyKey: 'advance_disburse:adv_1:rider_1',
      env: DEV_ENV,
      now: NOW,
    };
    const first = await service.disburseAdvance(input);
    const second = await service.disburseAdvance(input);
    expect(first).toEqual(second);
    expect(first).toMatchObject({
      provider: 'dev',
      status: 'disbursed',
      live: false,
      devMode: true,
      disclosure: RIDE_ADVANCE_DEV_DISCLOSURE,
    });
    expect(first.providerReference).toMatch(/^dev_adv_[0-9a-f]{20}$/);
    const mandate = await service.setupMandate({
      companyId: 'comp_a',
      riderId: 'rider_1',
      advanceId: 'adv_1',
      maxAmountPaise: 52_500,
      idempotencyKey: 'advance_mandate:adv_1:rider_1',
      env: DEV_ENV,
    });
    expect(mandate).toMatchObject({ provider: 'dev', status: 'active', live: false, devMode: true });
    expect(mandate.providerReference).toMatch(/^dev_mandate_/);
    const collected = await service.collectRepayment({
      companyId: 'comp_a',
      riderId: 'rider_1',
      advanceId: 'adv_1',
      installmentId: 'adv_1:i1',
      amountPaise: 13_125,
      repaymentMethod: 'upi_mandate',
      mandateReference: mandate.providerReference,
      idempotencyKey: 'advance_repay:adv_1:adv_1:i1',
      env: DEV_ENV,
    });
    expect(collected).toMatchObject({
      provider: 'dev',
      status: 'collected',
      live: false,
      devMode: true,
    });
    expect(collected.providerReference).toMatch(/^dev_repay_/);
  });

  it('fails closed in production when dev adapter or invalid input is selected', async () => {
    const service = new RidesAdvanceProviderService();
    const error = await errorResponse(
      service.disburseAdvance({
        companyId: 'comp_a',
        riderId: 'rider_1',
        advanceId: 'adv_1',
        principalPaise: 50_000,
        repaymentMethod: 'payout_deduction',
        idempotencyKey: 'key',
        env: { NODE_ENV: 'production', RIDE_ADVANCE_PROVIDER: 'dev' },
      }),
    );
    expect(error.status).toBe(503);
    expect(error.body).toMatchObject({
      code: 'RIDE_ADVANCE_PROVIDER_UNAVAILABLE',
      reasonCode: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
    });
    const invalid = await errorResponse(
      service.disburseAdvance({
        companyId: 'comp_a',
        riderId: 'rider_1',
        advanceId: 'adv_1',
        principalPaise: 0,
        repaymentMethod: 'payout_deduction',
        idempotencyKey: 'key',
        env: DEV_ENV,
      }),
    );
    expect(invalid.status).toBe(400);
  });

  it('http adapter signs requests, parses lender responses and maps failures to 503', async () => {
    const calls: Array<{ url: string; init: any; body: any }> = [];
    const fetchImpl = jest.fn(async (url: string, init: any) => {
      const body = JSON.parse(init.body);
      calls.push({ url, init, body });
      if (url.endsWith('/advances/disburse')) {
        return jsonResponse({
          provider: 'lender_partner',
          providerReference: 'ln_adv_123',
          status: 'disbursed',
          companyId: 'comp_a',
          riderId: 'rider_1',
        });
      }
      if (url.endsWith('/mandates')) {
        return jsonResponse({ provider: 'lender_partner', providerReference: 'ln_mandate_1', status: 'active' });
      }
      if (url.endsWith('/repayments/collect')) {
        return jsonResponse({
          provider: 'lender_partner',
          providerReference: 'ln_rep_1',
          status: body.installmentId === 'adv_1:i2' ? 'failed' : 'collected',
          reason: body.installmentId === 'adv_1:i2' ? 'MANDATE_INSUFFICIENT_FUNDS' : undefined,
        });
      }
      return jsonResponse({}, 404);
    });
    const service = new RidesAdvanceProviderService({ fetchImpl });
    const disbursed = await service.disburseAdvance({
      companyId: 'comp_a',
      riderId: 'rider_1',
      advanceId: 'adv_1',
      principalPaise: 50_000,
      repaymentMethod: 'upi_mandate',
      idempotencyKey: 'advance_disburse:adv_1',
      env: HTTP_ENV,
      now: NOW,
    });
    expect(disbursed).toMatchObject({
      provider: 'lender_partner',
      providerReference: 'ln_adv_123',
      status: 'disbursed',
      live: true,
      devMode: false,
      disclosure: RIDE_ADVANCE_LIVE_DISCLOSURE,
    });
    expect(calls[0].url).toBe('https://lender.example.test/advances/disburse');
    expect(calls[0].init.headers.Authorization).toBe('Bearer lender-secret-key');
    expect(calls[0].init.headers['Idempotency-Key']).toBe('advance_disburse:adv_1');
    expect(calls[0].body).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      advanceId: 'adv_1',
      principalPaise: 50_000,
      repaymentMethod: 'upi_mandate',
    });
    const mandate = await service.setupMandate({
      companyId: 'comp_a',
      riderId: 'rider_1',
      advanceId: 'adv_1',
      maxAmountPaise: 52_500,
      idempotencyKey: 'mandate:adv_1',
      env: HTTP_ENV,
    });
    expect(mandate.providerReference).toBe('ln_mandate_1');
    const collected = await service.collectRepayment({
      companyId: 'comp_a',
      riderId: 'rider_1',
      advanceId: 'adv_1',
      installmentId: 'adv_1:i1',
      amountPaise: 13_125,
      repaymentMethod: 'upi_mandate',
      mandateReference: 'ln_mandate_1',
      idempotencyKey: 'repay:adv_1:i1',
      env: HTTP_ENV,
    });
    expect(collected).toMatchObject({ status: 'collected', providerReference: 'ln_rep_1', live: true });
    const declined = await service.collectRepayment({
      companyId: 'comp_a',
      riderId: 'rider_1',
      advanceId: 'adv_1',
      installmentId: 'adv_1:i2',
      amountPaise: 13_125,
      repaymentMethod: 'upi_mandate',
      mandateReference: 'ln_mandate_1',
      idempotencyKey: 'repay:adv_1:i2',
      env: HTTP_ENV,
    });
    expect(declined).toMatchObject({
      status: 'failed',
      failureReason: 'MANDATE_INSUFFICIENT_FUNDS',
    });

    // Network failure fails closed without returning provider details.
    const downService = new RidesAdvanceProviderService({
      fetchImpl: jest.fn(async () => {
        throw new Error('ECONNREFUSED lender-secret-key');
      }),
    });
    const error = await errorResponse(
      downService.disburseAdvance({
        companyId: 'comp_a',
        riderId: 'rider_1',
        advanceId: 'adv_1',
        principalPaise: 50_000,
        repaymentMethod: 'payout_deduction',
        idempotencyKey: 'down',
        env: HTTP_ENV,
      }),
    );
    expect(error.status).toBe(503);
    expect(error.body).toMatchObject({
      code: 'RIDE_ADVANCE_PROVIDER_UNAVAILABLE',
      reasonCode: 'ADVANCE_PROVIDER_UNREACHABLE',
    });
    expect(JSON.stringify(error.body)).not.toContain('lender-secret-key');

    // Invalid provider payload (missing reference) fails closed.
    const invalidService = new RidesAdvanceProviderService({
      fetchImpl: jest.fn(async () => jsonResponse({ status: 'disbursed' })),
    });
    const invalid = await errorResponse(
      invalidService.disburseAdvance({
        companyId: 'comp_a',
        riderId: 'rider_1',
        advanceId: 'adv_1',
        principalPaise: 50_000,
        repaymentMethod: 'payout_deduction',
        idempotencyKey: 'invalid',
        env: HTTP_ENV,
      }),
    );
    expect(invalid.status).toBe(503);
    expect(invalid.body).toMatchObject({ reasonCode: 'INVALID_PROVIDER_RESPONSE' });
  });
});

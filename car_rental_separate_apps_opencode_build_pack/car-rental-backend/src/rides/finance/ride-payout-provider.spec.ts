import { ServiceUnavailableException } from '@nestjs/common';
import {
  RIDE_PAYOUT_DEFAULT_TIMEOUT_MS,
  RIDE_PAYOUT_MAX_TIMEOUT_MS,
  RIDE_PAYOUT_MIN_TIMEOUT_MS,
  resolveRidePayoutProviderSelection,
  resolveRidePayoutTimeoutMs,
  validateRidePayoutHttpConfig,
} from './ride-payout-provider.rules';
import {
  HTTPRidesPayoutAdapter,
  RidesDevPayoutAdapter,
  RidesPayoutProviderService,
  resolveRidesPayoutProvider,
} from './ride-payout-provider';

const HTTP_ENV: NodeJS.ProcessEnv = {
  RIDES_PAYOUT_PROVIDER: 'http',
  RIDES_PAYOUT_BASE_URL: 'https://payouts.example.test/',
  RIDES_PAYOUT_API_KEY: 'pk_live_real_key_123',
  RIDES_PAYOUT_TIMEOUT_MS: '2500',
};

const BANK_INPUT = {
  companyId: 'comp_1',
  riderId: 'rider_1',
  method: 'bank' as const,
  accountHolderName: 'Ravi Kumar',
  bankAccountNumber: '123456789012',
  ifscCode: 'HDFC0001234',
  fingerprint: 'fp_bank_1',
  idempotencyKey: 'idem_1',
};

const UPI_INPUT = {
  companyId: 'comp_1',
  riderId: 'rider_1',
  method: 'upi' as const,
  accountHolderName: 'Ravi Kumar',
  upiId: 'ravi.kumar@okaxis',
  fingerprint: 'fp_upi_1',
};

function fetchResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

async function failureOf(promise: Promise<any>): Promise<{ status: number; body: any }> {
  try {
    await promise;
  } catch (error: any) {
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    return { status: error.getStatus(), body: error.getResponse() };
  }
  throw new Error('Expected ServiceUnavailableException');
}

describe('ride payout provider rules (Phase 5.1)', () => {
  it('selects dev only outside production and fails closed in production when missing/dev', () => {
    expect(resolveRidePayoutProviderSelection({})).toMatchObject({
      ok: true,
      provider: 'dev',
      providerName: 'dev-payout',
      live: false,
      devMode: true,
    });
    expect(resolveRidePayoutProviderSelection({ RIDES_PAYOUT_PROVIDER: 'noop' })).toMatchObject({
      ok: true,
      provider: 'dev',
    });
    expect(resolveRidePayoutProviderSelection({ NODE_ENV: 'production' })).toMatchObject({
      ok: false,
      reasonCode: 'PAYOUT_PROVIDER_NOT_CONFIGURED',
      missingEnv: ['RIDES_PAYOUT_PROVIDER'],
    });
    expect(
      resolveRidePayoutProviderSelection({ NODE_ENV: 'production', RIDES_PAYOUT_PROVIDER: 'dev' }),
    ).toMatchObject({ ok: false, reasonCode: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION' });
    expect(resolveRidePayoutProviderSelection({ RIDES_PAYOUT_PROVIDER: 'carrier-pigeon' })).toMatchObject({
      ok: false,
      reasonCode: 'UNSUPPORTED_PROVIDER',
    });
  });

  it('validates HTTP payout provider config, aliases, URL security and timeout clamping', () => {
    const valid = validateRidePayoutHttpConfig(HTTP_ENV);
    expect(valid).toEqual({
      ok: true,
      missingEnv: [],
      baseUrl: 'https://payouts.example.test',
      timeoutMs: 2500,
    });
    expect(validateRidePayoutHttpConfig({})).toMatchObject({
      ok: false,
      reason: 'MISSING_PROVIDER_CREDENTIALS',
      missingEnv: ['RIDES_PAYOUT_BASE_URL', 'RIDES_PAYOUT_API_KEY'],
    });
    expect(
      validateRidePayoutHttpConfig({
        RIDES_PAYOUT_BASE_URL: 'https://payouts.example.test',
        RIDES_PAYOUT_API_KEY: 'change-me',
      }),
    ).toMatchObject({ ok: false, reason: 'PAYOUT_PLACEHOLDER_CREDENTIALS' });
    expect(
      validateRidePayoutHttpConfig({
        RIDES_PAYOUT_BASE_URL: 'not-a-url',
        RIDES_PAYOUT_API_KEY: 'real-key',
      }),
    ).toMatchObject({ ok: false, reason: 'PAYOUT_INVALID_BASE_URL' });
    expect(
      validateRidePayoutHttpConfig({
        RIDES_PAYOUT_BASE_URL: 'http://payouts.example.test',
        RIDES_PAYOUT_API_KEY: 'real-key',
      }),
    ).toMatchObject({ ok: false, reason: 'PAYOUT_INSECURE_BASE_URL' });
    expect(
      validateRidePayoutHttpConfig({
        NODE_ENV: 'production',
        RIDES_PAYOUT_BASE_URL: 'http://localhost:4100',
        RIDES_PAYOUT_API_KEY: 'real-key',
      }),
    ).toMatchObject({ ok: false, reason: 'PAYOUT_INSECURE_BASE_URL' });
    expect(
      validateRidePayoutHttpConfig({
        RIDES_PAYOUT_BASE_URL: 'http://localhost:4100',
        RIDES_PAYOUT_API_KEY: 'real-key',
      }),
    ).toMatchObject({ ok: true, baseUrl: 'http://localhost:4100' });

    expect(resolveRidePayoutTimeoutMs({})).toBe(RIDE_PAYOUT_DEFAULT_TIMEOUT_MS);
    expect(resolveRidePayoutTimeoutMs({ RIDES_PAYOUT_TIMEOUT_MS: '10' })).toBe(RIDE_PAYOUT_MIN_TIMEOUT_MS);
    expect(resolveRidePayoutTimeoutMs({ RIDES_PAYOUT_TIMEOUT_MS: '999999' })).toBe(RIDE_PAYOUT_MAX_TIMEOUT_MS);
    expect(resolveRidePayoutTimeoutMs({ RIDES_PAYOUT_TIMEOUT_MS: 'abc' })).toBe(RIDE_PAYOUT_DEFAULT_TIMEOUT_MS);

    expect(
      resolveRidePayoutProviderSelection({ ...HTTP_ENV, RIDES_PAYOUT_PROVIDER: 'provider' }),
    ).toMatchObject({ ok: true, provider: 'http', live: true, devMode: false });
    expect(resolveRidePayoutProviderSelection({ ...HTTP_ENV, RIDES_PAYOUT_PROVIDER: 'live' })).toMatchObject({
      ok: true,
      provider: 'http',
    });
  });
});

describe('ride payout provider adapters (Phase 5.1)', () => {
  it('dev adapter is deterministic, explicitly non-live and never marks KYC verified', async () => {
    const adapter = new RidesDevPayoutAdapter();
    const first = await adapter.onboardLinkedAccount(BANK_INPUT);
    const second = await adapter.onboardLinkedAccount(BANK_INPUT);
    const other = await adapter.onboardLinkedAccount({ ...UPI_INPUT });
    expect(first).toMatchObject({
      provider: 'dev-payout',
      kycStatus: 'pending',
      status: 'pending_kyc',
      live: false,
      devMode: true,
    });
    expect(first.providerAccountId).toMatch(/^rpa_[a-f0-9]{24}$/);
    expect(first.providerAccountId).toBe(second.providerAccountId);
    expect(first.providerAccountId).not.toBe(other.providerAccountId);
    expect(first.disclosure).toContain('not submitted to a live provider');
    expect(first.kycStatus).not.toBe('verified');
  });

  it('production with missing or dev payout provider fails closed with 503 RIDE_PAYOUT_PROVIDER_UNAVAILABLE', async () => {
    expect(() => resolveRidesPayoutProvider({ NODE_ENV: 'production' })).toThrow(ServiceUnavailableException);
    try {
      resolveRidesPayoutProvider({ NODE_ENV: 'production' });
    } catch (error: any) {
      expect(error.getStatus()).toBe(503);
      expect(error.getResponse()).toMatchObject({
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: 'PAYOUT_PROVIDER_NOT_CONFIGURED',
        missingEnv: ['RIDES_PAYOUT_PROVIDER'],
      });
    }
    const service = new RidesPayoutProviderService();
    const failure = await failureOf(service.onboardLinkedAccount({ ...BANK_INPUT, env: { NODE_ENV: 'production' } }));
    expect(failure).toMatchObject({
      status: 503,
      body: { code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE', reasonCode: 'PAYOUT_PROVIDER_NOT_CONFIGURED' },
    });
  });

  it('HTTP adapter sends bound linked-account payload to the configured provider and normalizes KYC', async () => {
    const calls: any[] = [];
    const fetchImpl = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      return fetchResponse(200, {
        providerAccountId: 'acc_123',
        companyId: 'comp_1',
        riderId: 'rider_1',
        method: 'bank',
        kycStatus: 'approved',
        provider: 'http-payout',
      });
    });
    const adapter = new HTTPRidesPayoutAdapter(HTTP_ENV, { fetchImpl });
    const result = await adapter.onboardLinkedAccount(BANK_INPUT);
    expect(result).toMatchObject({
      provider: 'http-payout',
      providerAccountId: 'acc_123',
      kycStatus: 'verified',
      status: 'active',
      live: true,
      devMode: false,
    });
    expect(result.disclosure).toContain('configured payout provider');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(calls[0].url).toBe('https://payouts.example.test/linked-accounts');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toMatchObject({
      'content-type': 'application/json',
      authorization: 'Bearer pk_live_real_key_123',
      'x-idempotency-key': 'idem_1',
    });
    expect(JSON.parse(calls[0].init.body)).toMatchObject({
      companyId: 'comp_1',
      riderId: 'rider_1',
      method: 'bank',
      accountHolderName: 'Ravi Kumar',
      bankAccountNumber: '123456789012',
      ifscCode: 'HDFC0001234',
      fingerprint: 'fp_bank_1',
    });
  });

  it('normalizes submitted/rejected KYC aliases and rejects invalid provider responses', async () => {
    const provider = new RidesPayoutProviderService({
      fetchImpl: jest.fn(async () => fetchResponse(200, { id: 'acc_2', kycStatus: 'in_review' })),
    });
    const submitted = await provider.onboardLinkedAccount({ ...UPI_INPUT, env: HTTP_ENV });
    expect(submitted).toMatchObject({ kycStatus: 'submitted', status: 'pending_kyc', live: true });
    expect(submitted.providerAccountId).toBe('acc_2');

    const rejectedProvider = new RidesPayoutProviderService({
      fetchImpl: jest.fn(async () =>
        fetchResponse(200, { id: 'acc_3', kyc_status: 'failed', rejectionReason: 'name mismatch' }),
      ),
    });
    const rejected = await rejectedProvider.onboardLinkedAccount({ ...UPI_INPUT, env: HTTP_ENV });
    expect(rejected).toMatchObject({
      kycStatus: 'rejected',
      status: 'rejected',
      kycRejectionReason: 'name mismatch',
    });

    const invalidCases = [
      [{ kycStatus: 'verified' }, 'PROVIDER_ACCOUNT_ID_MISSING'],
      [{ id: 'acc_4', kycStatus: 'mystery' }, 'KYC_STATUS_INVALID'],
      [{ id: 'acc_4', riderId: 'other_rider', kycStatus: 'verified' }, 'LINKED_ACCOUNT_RIDER_MISMATCH'],
      [{ id: 'acc_4', companyId: 'other_comp', kycStatus: 'verified' }, 'LINKED_ACCOUNT_COMPANY_MISMATCH'],
      [{ id: 'acc_4', method: 'upi', kycStatus: 'verified' }, 'LINKED_ACCOUNT_METHOD_MISMATCH'],
    ] as const;
    for (const [body, reason] of invalidCases) {
      const service = new RidesPayoutProviderService({
        fetchImpl: jest.fn(async () => fetchResponse(200, body)),
      });
      const failure = await failureOf(service.onboardLinkedAccount({ ...BANK_INPUT, env: HTTP_ENV }));
      expect(failure.status).toBe(503);
      expect(failure.body).toMatchObject({
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: 'INVALID_PROVIDER_RESPONSE',
        reason,
      });
      expect(JSON.stringify(failure.body)).not.toContain('123456789012');
      expect(JSON.stringify(failure.body)).not.toContain('HDFC0001234');
    }
  });

  it('maps provider HTTP errors, invalid JSON, timeouts and network failures to 503 without leaking details', async () => {
    const httpError = new RidesPayoutProviderService({
      fetchImpl: jest.fn(async () => fetchResponse(422, { error: { code: 'bad-bank-details' } })),
    });
    const httpFailure = await failureOf(httpError.onboardLinkedAccount({ ...BANK_INPUT, env: HTTP_ENV }));
    expect(httpFailure).toMatchObject({
      status: 503,
      body: {
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: 'HTTP_422:bad-bank-details',
        providerStatus: 422,
      },
    });
    expect(JSON.stringify(httpFailure.body)).not.toContain('123456789012');

    const badJson = new RidesPayoutProviderService({
      fetchImpl: jest.fn(async () => fetchResponse(200, 'not-json')),
    });
    expect(await failureOf(badJson.onboardLinkedAccount({ ...BANK_INPUT, env: HTTP_ENV }))).toMatchObject({
      body: { reasonCode: 'INVALID_PROVIDER_RESPONSE' },
    });

    const timeout = new RidesPayoutProviderService({
      fetchImpl: jest.fn(async () => {
        const error: any = new Error('aborted');
        error.name = 'AbortError';
        throw error;
      }),
    });
    expect(await failureOf(timeout.onboardLinkedAccount({ ...BANK_INPUT, env: HTTP_ENV }))).toMatchObject({
      status: 503,
      body: { code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE', reasonCode: 'PAYOUT_TIMEOUT' },
    });

    const network = new RidesPayoutProviderService({
      fetchImpl: jest.fn(async () => {
        throw new Error('ECONNREFUSED');
      }),
    });
    expect(await failureOf(network.onboardLinkedAccount({ ...BANK_INPUT, env: HTTP_ENV }))).toMatchObject({
      status: 503,
      body: { code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE', reasonCode: 'PAYOUT_NETWORK_ERROR' },
    });

    const invalidConfigAdapter = new HTTPRidesPayoutAdapter({}, {
      fetchImpl: jest.fn(async () => fetchResponse(200, {})),
    });
    expect(invalidConfigAdapter.live).toBe(false);
    await expect(invalidConfigAdapter.onboardLinkedAccount(BANK_INPUT)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

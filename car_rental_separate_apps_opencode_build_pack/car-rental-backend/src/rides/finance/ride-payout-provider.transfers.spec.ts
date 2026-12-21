import {
  RidesDevPayoutAdapter,
  RidesPayoutProviderService,
  resolveRidesPayoutProvider,
} from './ride-payout-provider';
import {
  RIDE_PAYOUT_DEV_TRANSFER_DISCLOSURE,
  RIDE_PAYOUT_LIVE_TRANSFER_DISCLOSURE,
} from './ride-payout-provider.rules';

const HTTP_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  RIDES_PAYOUT_PROVIDER: 'http',
  RIDES_PAYOUT_BASE_URL: 'https://payouts.example.test',
  RIDES_PAYOUT_API_KEY: 'pk_live_real_key_123',
  RIDES_PAYOUT_TIMEOUT_MS: '2000',
};
const DEV_ENV: NodeJS.ProcessEnv = { NODE_ENV: 'development', RIDES_PAYOUT_PROVIDER: 'dev' };

function response(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  };
}

async function codeOf(promise: Promise<any>): Promise<{ status: number; body: any }> {
  try {
    await promise;
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? error.getResponse() : error,
    };
  }
  throw new Error('Expected throw');
}

function transferCreateInput(overrides: Record<string, any> = {}) {
  return {
    companyId: 'comp_a',
    riderId: 'rider_1',
    transferId: 'stf_123',
    idempotencyKey: 'rsplit_abc',
    providerAccountId: 'acc_1',
    amountPaise: 6500,
    currency: 'INR',
    rideId: 'rd_1',
    paymentId: 'pay_1',
    env: HTTP_ENV,
    ...overrides,
  };
}

describe('payout provider settlement transfers (Phase 5.3)', () => {
  it('HTTP adapter creates held transfers and validates status/reference/amount with idempotency headers', async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const fetchImpl = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      return response(200, {
        providerReference: 'trf_1',
        status: 'created',
        amount: 6500,
        companyId: 'comp_a',
        riderId: 'rider_1',
        provider: 'http-payout',
      });
    });
    const service = new RidesPayoutProviderService({ fetchImpl });
    const created = await service.createTransfer(transferCreateInput());
    expect(created).toMatchObject({
      provider: 'http-payout',
      providerReference: 'trf_1',
      status: 'on_hold',
      live: true,
      devMode: false,
      disclosure: RIDE_PAYOUT_LIVE_TRANSFER_DISCLOSURE,
    });
    expect(calls[0].url).toBe('https://payouts.example.test/transfers');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toMatchObject({
      authorization: 'Bearer pk_live_real_key_123',
      'x-idempotency-key': 'rsplit_abc',
      'content-type': 'application/json',
    });
    expect(JSON.parse(calls[0].init.body)).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_123',
      providerAccountId: 'acc_1',
      amountPaise: 6500,
      currency: 'INR',
      hold: true,
      rideId: 'rd_1',
      paymentId: 'pay_1',
    });

    // Provider must not silently release on create.
    const notHeld = new RidesPayoutProviderService({
      fetchImpl: jest.fn(async () =>
        response(200, { providerReference: 'trf_2', status: 'processed', amount: 6500 }),
      ),
    });
    const notHeldErr = await codeOf(notHeld.createTransfer(transferCreateInput()));
    expect(notHeldErr.status).toBe(503);
    expect(notHeldErr.body.code).toBe('RIDE_PAYOUT_PROVIDER_UNAVAILABLE');

    // Amount mismatch fails closed.
    const wrongAmount = new RidesPayoutProviderService({
      fetchImpl: jest.fn(async () =>
        response(200, { providerReference: 'trf_3', status: 'created', amount: 6501 }),
      ),
    });
    const wrongAmountErr = await codeOf(wrongAmount.createTransfer(transferCreateInput()));
    expect(wrongAmountErr.status).toBe(503);
    expect(wrongAmountErr.body).toMatchObject({
      code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
      reasonCode: 'INVALID_PROVIDER_RESPONSE',
      reason: 'TRANSFER_AMOUNT_MISMATCH',
    });

    // Missing provider reference fails closed.
    const noRef = new RidesPayoutProviderService({
      fetchImpl: jest.fn(async () => response(200, { status: 'created', amount: 6500 })),
    });
    const noRefErr = await codeOf(noRef.createTransfer(transferCreateInput()));
    expect(noRefErr.status).toBe(503);
    expect(noRefErr.body).toMatchObject({
      reasonCode: 'INVALID_PROVIDER_RESPONSE',
      reason: 'PROVIDER_TRANSFER_REFERENCE_MISSING',
    });
  });

  it('HTTP adapter queries transfer status via GET, maps 404 to not_found and supports release/reverse/cancel', async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const fetchImpl = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      if (url.endsWith('/transfers/trf_missing')) return response(404, { error: { code: 'NOT_FOUND' } });
      if (url.endsWith('/release')) {
        return response(200, { id: 'trf_1', status: 'processed', amount: 6500 });
      }
      if (url.endsWith('/reverse')) {
        return response(200, { id: 'trf_1', status: 'reversed', amount: 6500 });
      }
      if (url.endsWith('/cancel')) {
        return response(200, { id: 'trf_1', status: 'cancelled', amount: 6500 });
      }
      return response(200, { id: 'trf_1', status: 'processed', amount: 6500 });
    });
    const service = new RidesPayoutProviderService({ fetchImpl });

    const status = await service.queryTransferStatus({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_123',
      providerReference: 'trf_1',
      amountPaise: 6500,
      env: HTTP_ENV,
    });
    expect(status).toMatchObject({ status: 'paid', providerReference: 'trf_1', live: true });
    expect(calls[0].url).toBe('https://payouts.example.test/transfers/trf_1');
    expect(calls[0].init.method).toBe('GET');
    expect(calls[0].init.body).toBeUndefined();

    const missing = await service.queryTransferStatus({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_missing',
      providerReference: 'trf_missing',
      env: HTTP_ENV,
    });
    expect(missing).toMatchObject({ status: 'not_found', providerReference: 'trf_missing' });

    const byTransferId = await service.queryTransferStatus({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_123',
      env: HTTP_ENV,
    });
    expect(calls[calls.length - 1].url).toBe(
      'https://payouts.example.test/transfers/by-transfer-id/stf_123',
    );
    expect(byTransferId.status).toBe('paid');

    const released = await service.releaseTransfer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_123',
      providerReference: 'trf_1',
      idempotencyKey: 'rsplit_abc:release:1',
      amountPaise: 6500,
      env: HTTP_ENV,
    });
    expect(released).toMatchObject({ status: 'paid', providerReference: 'trf_1' });
    expect(calls[calls.length - 1].url).toBe(
      'https://payouts.example.test/transfers/trf_1/release',
    );
    expect(calls[calls.length - 1].init.headers['x-idempotency-key']).toBe('rsplit_abc:release:1');

    const reversed = await service.reverseTransfer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_123',
      providerReference: 'trf_1',
      idempotencyKey: 'rsplit_abc:reverse:1',
      amountPaise: 6500,
      reason: 'refund',
      env: HTTP_ENV,
    });
    expect(reversed.status).toBe('reversed');
    expect(calls[calls.length - 1].url).toBe(
      'https://payouts.example.test/transfers/trf_1/reverse',
    );

    const cancelled = await service.cancelTransfer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_123',
      providerReference: 'trf_1',
      idempotencyKey: 'rsplit_abc:cancel:1',
      reason: 'cancel',
      env: HTTP_ENV,
    });
    expect(cancelled.status).toBe('cancelled');
    expect(calls[calls.length - 1].url).toBe(
      'https://payouts.example.test/transfers/trf_1/cancel',
    );

    // Provider company/rider mismatch rejects invalid responses.
    const mismatch = new RidesPayoutProviderService({
      fetchImpl: jest.fn(async () =>
        response(200, { id: 'trf_1', status: 'processed', companyId: 'comp_other' }),
      ),
    });
    const mismatchErr = await codeOf(
      mismatch.queryTransferStatus({
        companyId: 'comp_a',
        riderId: 'rider_1',
        transferId: 'stf_123',
        providerReference: 'trf_1',
        env: HTTP_ENV,
      }),
    );
    expect(mismatchErr.status).toBe(503);
    expect(mismatchErr.body).toMatchObject({
      reasonCode: 'INVALID_PROVIDER_RESPONSE',
      reason: 'TRANSFER_COMPANY_MISMATCH',
    });
  });

  it('HTTP adapter maps timeouts/network errors to 503 fail-closed and missing config fails closed', async () => {
    const timeoutService = new RidesPayoutProviderService({
      fetchImpl: jest.fn(async () => {
        const error: any = new Error('aborted');
        error.name = 'AbortError';
        throw error;
      }),
    });
    const timeout = await codeOf(timeoutService.releaseTransfer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_1',
      providerReference: 'trf_1',
      idempotencyKey: 'k1',
      env: HTTP_ENV,
    }));
    expect(timeout.status).toBe(503);
    expect(timeout.body).toMatchObject({
      code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
      reasonCode: 'PAYOUT_TIMEOUT',
    });

    const network = new RidesPayoutProviderService({
      fetchImpl: jest.fn(async () => {
        throw new Error('socket closed');
      }),
    });
    const net = await codeOf(network.queryTransferStatus({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_1',
      providerReference: 'trf_1',
      env: HTTP_ENV,
    }));
    expect(net.status).toBe(503);
    expect(net.body.reasonCode).toBe('PAYOUT_NETWORK_ERROR');

    const prodMissing = new RidesPayoutProviderService({ fetchImpl: jest.fn() });
    const prod = await codeOf(prodMissing.createTransfer(transferCreateInput({
      env: { NODE_ENV: 'production' },
    })));
    expect(prod.status).toBe(503);
    expect(prod.body.reasonCode).toBe('PAYOUT_PROVIDER_NOT_CONFIGURED');
  });

  it('passes the selected payout speed flags to provider create/release requests (Phase 5.4)', async () => {
    const calls: Array<{ url: string; init: any }> = [];
    const fetchImpl = jest.fn(async (url: string, init: any) => {
      calls.push({ url, init });
      if (url.endsWith('/release')) {
        return response(200, { id: 'trf_1', status: 'processed', amount: 5535 });
      }
      return response(200, {
        providerReference: 'trf_1',
        status: 'created',
        amount: 5535,
        companyId: 'comp_a',
        riderId: 'rider_1',
      });
    });
    const service = new RidesPayoutProviderService({ fetchImpl });
    await service.createTransfer({
      ...transferCreateInput({ amountPaise: 5535, payoutSpeed: 'instant' }),
    });
    expect(calls[0].url).toBe('https://payouts.example.test/transfers');
    expect(JSON.parse(calls[0].init.body)).toMatchObject({
      amountPaise: 5535,
      payoutSpeed: 'instant',
      instant: true,
      sameDay: false,
      hold: true,
    });
    await service.releaseTransfer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_123',
      providerReference: 'trf_1',
      idempotencyKey: 'rsplit_abc:release:1',
      amountPaise: 5535,
      payoutSpeed: 'instant',
      env: HTTP_ENV,
    });
    expect(JSON.parse(calls[1].init.body)).toMatchObject({
      amountPaise: 5535,
      payoutSpeed: 'instant',
      instant: true,
      sameDay: false,
    });
  });

  it('dev adapter simulates transfers non-live and never reports paid', async () => {
    const adapter = new RidesDevPayoutAdapter();
    const created = await adapter.createTransfer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_1',
      idempotencyKey: 'rsplit_1',
      amountPaise: 6500,
    });
    expect(created).toMatchObject({
      provider: 'dev-payout',
      status: 'on_hold',
      live: false,
      devMode: true,
      disclosure: RIDE_PAYOUT_DEV_TRANSFER_DISCLOSURE,
    });
    expect(created.providerReference).toMatch(/^dev_stf_/);
    const released = await adapter.releaseTransfer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_1',
      providerReference: created.providerReference,
      idempotencyKey: 'rsplit_1:release:1',
      amountPaise: 6500,
    });
    expect(released).toMatchObject({ status: 'processing', live: false, devMode: true });
    expect(released.status).not.toBe('paid');
    const queried = await adapter.queryTransferStatus({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_1',
      providerReference: created.providerReference,
    });
    expect(queried.status).toBe('processing');
    expect(queried.status).not.toBe('paid');
    const reversed = await adapter.reverseTransfer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_1',
      providerReference: created.providerReference,
      idempotencyKey: 'rsplit_1:reverse:1',
    });
    expect(reversed).toMatchObject({ status: 'reversed', live: false, devMode: true });
    const cancelled = await adapter.cancelTransfer({
      companyId: 'comp_a',
      riderId: 'rider_1',
      transferId: 'stf_2',
      providerReference: 'dev_stf_other',
      idempotencyKey: 'rsplit_2:cancel:1',
    });
    expect(cancelled).toMatchObject({ status: 'cancelled', live: false, devMode: true });

    // Provider service resolves dev provider in non-prod.
    const resolved = resolveRidesPayoutProvider(DEV_ENV);
    expect(resolved).toMatchObject({ providerName: 'dev-payout', live: false, devMode: true });

    // Defensive guard: non-live provider results can never be accepted as paid.
    const service = new RidesPayoutProviderService();
    let guardError: any = null;
    try {
      (service as any).validateTransferResult(
        {
          provider: 'dev-payout',
          providerReference: 'dev_stf_1',
          status: 'paid',
          live: false,
          devMode: true,
          disclosure: RIDE_PAYOUT_DEV_TRANSFER_DISCLOSURE,
        },
        {
          adapter,
          providerName: 'dev-payout',
          live: false,
          devMode: true,
          disclosure: RIDE_PAYOUT_DEV_TRANSFER_DISCLOSURE,
        },
      );
    } catch (error) {
      guardError = error;
    }
    expect(guardError?.getResponse?.()).toMatchObject({
      code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
      reasonCode: 'INVALID_PROVIDER_RESPONSE',
      reason: 'NON_LIVE_PROVIDER_CANNOT_REPORT_PAID',
    });
  });
});

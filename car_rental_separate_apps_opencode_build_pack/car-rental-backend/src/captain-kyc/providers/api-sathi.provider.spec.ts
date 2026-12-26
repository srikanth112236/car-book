import { ApiSathiClient } from './api-sathi.client';
import { ApiSathiVerificationProvider } from './api-sathi-verification.provider';

function mockJsonResponse(body: unknown, status = 200, requestId = 'req_test_1'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'x-request-id': requestId,
    },
  });
}

describe('ApiSathiClient & ApiSathiVerificationProvider', () => {
  it('enforces trailing slash, X-API-Key header, no X-Tenant-ID, and strict RC payload', async () => {
    const fetchFn = jest.fn().mockResolvedValue(
      mockJsonResponse({
        verified: true,
        result_code: 101,
        data: { owner_name: 'Asha Rao' },
      }),
    );
    const client = new ApiSathiClient({
      baseUrl: 'https://apisathi.in/gw/v1/',
      apiKey: 'test_sample_key',
      fetchFn,
    });
    const provider = new ApiSathiVerificationProvider(client);

    expect(provider.name).toBe('api-sathi');
    expect(provider.live).toBe(false);

    const result = await provider.verifyRc({ rcNumber: ' ka01ab1234 ' });
    expect(result).toMatchObject({
      verified: true,
      provider: 'api-sathi',
      holderName: 'Asha Rao',
      providerRefId: expect.stringMatching(/^apisathi_rc_/),
    });
    expect(result.providerRefId).not.toContain('KA01AB1234');

    const [url, init] = fetchFn.mock.calls[0];
    expect(url).toBe('https://apisathi.in/gw/v1/vehicle-rc-v1/');
    expect(init.method).toBe('POST');
    expect(init.headers['X-API-Key']).toBe('test_sample_key');
    expect(init.headers['X-Tenant-ID']).toBeUndefined();
    expect(init.headers['Idempotency-Key']).toBeTruthy();
    expect(JSON.parse(init.body)).toEqual({ rc_number: 'KA01AB1234' });
  });

  it('handles RC not found (103) and vendor failure (502) cleanly', async () => {
    const fetchFn = jest
      .fn()
      .mockResolvedValueOnce(mockJsonResponse({ verified: false, result_code: 103 }))
      .mockResolvedValueOnce(
        mockJsonResponse({ error: { code: 'VENDOR_ERROR', message: 'Upstream down' } }, 502),
      );
    const provider = new ApiSathiVerificationProvider(
      new ApiSathiClient({ apiKey: 'live_sample_key', fetchFn }),
    );
    expect(provider.live).toBe(true);

    expect(await provider.verifyRc({ rcNumber: 'KA01AB9999' })).toEqual({
      verified: false,
      provider: 'api-sathi',
      reasonCode: 'RC_RESULT_103',
    });
    expect(await provider.verifyRc({ rcNumber: 'KA01AB8888' })).toEqual({
      verified: false,
      provider: 'api-sathi',
      reasonCode: 'VENDOR_ERROR',
    });
  });

  it('requires DOB for DL verification and normalizes dl_number', async () => {
    const fetchFn = jest.fn().mockResolvedValue(
      mockJsonResponse({ verified: true, data: { name: 'Rohan Nair' } }),
    );
    const provider = new ApiSathiVerificationProvider(
      new ApiSathiClient({ apiKey: 'test_sample_key', fetchFn }),
    );

    expect(await provider.verifyDl({ dlNumber: 'RJ1420110012345' })).toEqual({
      verified: false,
      provider: 'api-sathi',
      reasonCode: 'DL_DOB_REQUIRED',
    });
    expect(fetchFn).not.toHaveBeenCalled();

    const dl = await provider.verifyDl({ dlNumber: 'rj14-2011 0012345', dob: '15/01/1990' });
    expect(dl).toMatchObject({ verified: true, holderName: 'Rohan Nair' });
    expect(JSON.parse(fetchFn.mock.calls[0][1].body)).toEqual({
      dl_number: 'RJ1420110012345',
      dob: '15/01/1990',
    });
  });

  it('wires DigiLocker init/fetch, Face Match, and Face Liveness endpoints', async () => {
    const fetchFn = jest
      .fn()
      .mockResolvedValueOnce(
        mockJsonResponse({
          data: { transaction_id: '123456789', kyc_url: 'https://digilocker.example/go' },
        }),
      )
      .mockResolvedValueOnce(mockJsonResponse({ data: { name: 'Meera Iyer' } }))
      .mockResolvedValueOnce(mockJsonResponse({ data: { matched: true, score: 92 } }))
      .mockResolvedValueOnce(mockJsonResponse({ data: { live: true, score: 88 } }));

    const provider = new ApiSathiVerificationProvider(
      new ApiSathiClient({ apiKey: 'test_sample_key', fetchFn }),
    );

    const started = await provider.startDigiLockerSession({
      captainId: 'cap_1',
      purposes: ['identity_vehicle_check'],
      mobile: '9876543210',
    });
    expect(started).toMatchObject({
      sessionId: '123456789',
      redirectUrl: 'https://digilocker.example/go',
      provider: 'api-sathi',
    });
    expect(fetchFn.mock.calls[0][0]).toBe('https://apisathi.in/gw/v1/aadhaar-digilocker-init-v1/');

    const fetched = await provider.completeDigiLockerSession({
      sessionId: '123456789',
      captainId: 'cap_1',
    });
    expect(fetched).toMatchObject({ verified: true, holderName: 'Meera Iyer' });
    expect(fetchFn.mock.calls[1][0]).toBe('https://apisathi.in/gw/v1/aadhaar-digilocker-fetch-v1/');

    const match = await provider.verifyFaceMatch({
      image1_url: 'https://example.com/selfie.jpg',
      image2_url: 'https://example.com/dl.jpg',
      threshold: 55,
    });
    expect(match.ok).toBe(true);
    expect(fetchFn.mock.calls[2][0]).toBe('https://apisathi.in/gw/v1/face-match-v1/');

    const liveness = await provider.verifyFaceLiveness({
      image_url: 'https://example.com/selfie.jpg',
    });
    expect(liveness.ok).toBe(true);
    expect(fetchFn.mock.calls[3][0]).toBe('https://apisathi.in/gw/v1/face-liveness-v1/');
  });

  it('verifies bank account via bank-account-v1 and rejects unsupported UPI', async () => {
    const fetchFn = jest.fn().mockResolvedValue(
      mockJsonResponse({ verified: true, account_holder_name: 'PRIYA NAIR' }),
    );
    const provider = new ApiSathiVerificationProvider(
      new ApiSathiClient({ apiKey: 'test_sample_key', fetchFn }),
    );
    const bank = await provider.verifyBankOrUpi({
      method: 'bank',
      accountHolderName: 'Priya Nair',
      accountNumber: '123456789012',
      ifscCode: 'hdfc0001234',
    });
    expect(bank).toMatchObject({
      verified: true,
      provider: 'api-sathi',
      holderName: 'PRIYA NAIR',
      providerRefId: expect.stringMatching(/^apisathi_bank_/),
    });
    expect(fetchFn.mock.calls[0][0]).toBe('https://apisathi.in/gw/v1/bank-account-v1/');
    expect(JSON.parse(fetchFn.mock.calls[0][1].body)).toEqual({
      account_number: '123456789012',
      ifsc: 'HDFC0001234',
    });

    await expect(
      provider.verifyBankOrUpi({
        method: 'upi',
        accountHolderName: 'Asha Rao',
        upiId: 'asha@okaxis',
      }),
    ).rejects.toThrow('KYC_PROVIDER_OPERATION_UNSUPPORTED');
  });

  it('fails closed when API key is missing', async () => {
    const provider = new ApiSathiVerificationProvider(new ApiSathiClient({ apiKey: '' }));
    const res = await provider.verifyRc({ rcNumber: 'KA01AB1234' });
    expect(res).toEqual({
      verified: false,
      provider: 'api-sathi',
      reasonCode: 'APISATHI_API_KEY_MISSING',
    });
  });
});

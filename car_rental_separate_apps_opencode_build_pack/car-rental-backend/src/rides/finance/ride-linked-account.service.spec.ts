import {
  RIDE_LINKED_ACCOUNT_AUDIT_ACTIONS,
  RideLinkedAccountService,
} from './ride-linked-account.service';
import { RidesPayoutProviderService } from './ride-payout-provider';
import { RIDE_LINKED_ACCOUNT_BLOCKERS } from './ride-linked-account.rules';
import { createInMemoryModel } from '../rides/ride-test.models';

const RIDER = { companyId: 'comp_1', riderId: 'rider_1' } as any;
const ADMIN = { companyId: 'comp_1', sub: 'admin_1' } as any;
const OTHER_TENANT_ADMIN = { companyId: 'comp_2', sub: 'admin_2' } as any;
const HTTP_ENV: NodeJS.ProcessEnv = {
  RIDES_PAYOUT_PROVIDER: 'http',
  RIDES_PAYOUT_BASE_URL: 'https://payouts.example.test',
  RIDES_PAYOUT_API_KEY: 'pk_live_real_key_123',
  RIDES_PAYOUT_TIMEOUT_MS: '2000',
};
const DEV_ENV: NodeJS.ProcessEnv = { RIDES_PAYOUT_PROVIDER: 'dev' };

const BANK_DTO = {
  method: 'bank',
  accountHolderName: 'Ravi Kumar',
  accountNumber: '123456789012',
  ifscCode: 'HDFC0001234',
};
const UPI_DTO = {
  method: 'upi',
  accountHolderName: 'Ravi Kumar',
  upiId: 'ravi.kumar@okaxis',
};

function fetchOk(body: Record<string, any>) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(body),
  };
}

function setup(options: { withRider?: boolean; withRiderModel?: boolean } = {}) {
  const accounts = createInMemoryModel({
    name: 'RiderLinkedAccount',
    unique: [
      {
        name: 'ux_rider_linked_accounts_company_rider',
        fields: ['companyId', 'riderId'],
      },
    ],
  });
  const riders = createInMemoryModel({ name: 'Rider' });
  if (options.withRider !== false) {
    riders.rows.push({
      _id: 'rider_row_1',
      companyId: RIDER.companyId,
      riderId: RIDER.riderId,
    });
  }
  const audit = { write: jest.fn(async (..._args: any[]) => undefined) };
  const fetchImpl = jest.fn(async () =>
    fetchOk({
      providerAccountId: 'rpa_live_1',
      companyId: RIDER.companyId,
      riderId: RIDER.riderId,
      method: 'bank',
      kycStatus: 'verified',
      provider: 'http-payout',
    }),
  );
  const provider = new RidesPayoutProviderService({ fetchImpl });
  const service = new RideLinkedAccountService(
    accounts.model,
    provider,
    options.withRiderModel === false ? undefined : riders.model,
    audit as any,
  );
  return { accounts, riders, audit, fetchImpl, provider, service };
}

async function codeOf(promise: Promise<any>): Promise<{ status: number; body: any }> {
  try {
    await promise;
  } catch (error: any) {
    const status = typeof error?.getStatus === 'function' ? error.getStatus() : 0;
    const body = typeof error?.getResponse === 'function' ? error.getResponse() : error;
    return { status, body };
  }
  throw new Error('Expected service call to throw');
}

describe('RideLinkedAccountService (Phase 5.1)', () => {
  it('onboards via the dev adapter with encrypted storage, masked DTO/audit and fail-closed readiness', async () => {
    const { accounts, audit, service } = setup();
    const now = new Date('2026-12-21T08:00:00.000Z');
    const dto = await service.onboard(RIDER, BANK_DTO, { env: DEV_ENV, now });

    expect(dto).toMatchObject({
      riderId: 'rider_1',
      status: 'pending_kyc',
      kycStatus: 'pending',
      payoutReady: false,
      method: 'bank',
      destinationMasked: '******9012',
      accountHolderNameMasked: 'R***r',
      provider: 'dev-payout',
      live: false,
      devMode: true,
      blockers: [RIDE_LINKED_ACCOUNT_BLOCKERS.kycNotVerified, RIDE_LINKED_ACCOUNT_BLOCKERS.providerNotLive],
      createdAt: now.toISOString(),
    });
    expect(Date.parse(String(dto.updatedAt))).not.toBeNaN();
    expect(dto.providerAccountId).toMatch(/^rpa_/);
    expect(dto.disclosure).toContain('not submitted to a live provider');

    const serializedDto = JSON.stringify(dto);
    for (const raw of ['123456789012', 'HDFC0001234', 'Ravi Kumar']) {
      expect(serializedDto).not.toContain(raw);
    }

    expect(accounts.rows).toHaveLength(1);
    const row = accounts.rows[0];
    expect(row.companyId).toBe('comp_1');
    expect(row.riderId).toBe('rider_1');
    expect(row.accountHolderName).toMatch(/^enc:v1:/);
    expect(row.bankAccountNumber).toMatch(/^enc:v1:/);
    expect(row.ifscCode).toMatch(/^enc:v1:/);
    expect(row.upiId).toBeUndefined();
    expect(row.destinationFingerprint).toMatch(/^[a-f0-9]{64}$/);
    const serializedRow = JSON.stringify(row);
    for (const raw of ['123456789012', 'HDFC0001234', 'Ravi Kumar']) {
      expect(serializedRow).not.toContain(raw);
    }

    expect(audit.write).toHaveBeenCalledTimes(1);
    const auditEntry = audit.write.mock.calls[0][0];
    expect(auditEntry).toMatchObject({
      companyId: 'comp_1',
      actorId: 'rider_1',
      action: RIDE_LINKED_ACCOUNT_AUDIT_ACTIONS.onboarded,
      entity: 'rides.linked_account',
      entityId: 'rider_1',
      before: null,
      after: {
        method: 'bank',
        destinationMasked: '******9012',
        accountHolderNameMasked: 'R***r',
        kycStatus: 'pending',
        status: 'pending_kyc',
        provider: 'dev-payout',
        live: false,
        devMode: true,
      },
    });
    expect(JSON.stringify(auditEntry)).not.toContain('123456789012');
    expect(JSON.stringify(auditEntry)).not.toContain('HDFC0001234');
    expect(JSON.stringify(auditEntry)).not.toContain('Ravi Kumar');

    const readiness = await service.getPayoutReadiness('comp_1', 'rider_1', { env: DEV_ENV });
    expect(readiness.ready).toBe(false);
    expect(readiness.blockers).toContain(RIDE_LINKED_ACCOUNT_BLOCKERS.kycNotVerified);
    expect(readiness.blockers).toContain(RIDE_LINKED_ACCOUNT_BLOCKERS.providerNotLive);
    const blocked = await codeOf(service.assertPayoutReady('comp_1', 'rider_1', { env: DEV_ENV }));
    expect(blocked).toMatchObject({
      status: 503,
      body: {
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: RIDE_LINKED_ACCOUNT_BLOCKERS.kycNotVerified,
      },
    });
  });

  it('onboards via HTTP provider, masks DTO, replays without a second provider call and replaces method-specific fields', async () => {
    const { accounts, audit, fetchImpl, service } = setup();
    const now = new Date('2026-12-21T09:00:00.000Z');
    const dto = await service.onboard(RIDER, BANK_DTO, { env: HTTP_ENV, now });
    expect(dto).toMatchObject({
      status: 'active',
      kycStatus: 'verified',
      payoutReady: true,
      blockers: [],
      method: 'bank',
      destinationMasked: '******9012',
      accountHolderNameMasked: 'R***r',
      provider: 'http-payout',
      providerAccountId: 'rpa_live_1',
      live: true,
      devMode: false,
      kycVerifiedAt: now.toISOString(),
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(audit.write).toHaveBeenCalledTimes(1);

    const replay = await service.onboard(RIDER, BANK_DTO, { env: HTTP_ENV, now });
    expect(replay).toEqual(dto);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(audit.write).toHaveBeenCalledTimes(1);

    fetchImpl.mockImplementationOnce(async () =>
      fetchOk({
        providerAccountId: 'rpa_live_2',
        riderId: RIDER.riderId,
        method: 'upi',
        kycStatus: 'submitted',
        provider: 'http-payout',
      }),
    );
    const upi = await service.onboard(RIDER, UPI_DTO, { env: HTTP_ENV, now });
    expect(upi).toMatchObject({
      method: 'upi',
      status: 'pending_kyc',
      kycStatus: 'submitted',
      payoutReady: false,
      destinationMasked: 'ra***@okaxis',
      blockers: [RIDE_LINKED_ACCOUNT_BLOCKERS.kycNotVerified],
      live: true,
      devMode: false,
    });
    expect(upi.kycVerifiedAt).toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(audit.write).toHaveBeenCalledTimes(2);
    expect(accounts.rows).toHaveLength(1);
    const row = accounts.rows[0];
    expect(row.providerAccountId).toBe('rpa_live_2');
    expect(row.method).toBe('upi');
    expect(row.upiId).toMatch(/^enc:v1:/);
    expect(row.bankAccountNumber).toBeUndefined();
    expect(row.ifscCode).toBeUndefined();
    expect(row.kycVerifiedAt).toBeUndefined();

    const secondAudit = audit.write.mock.calls[1][0];
    expect(secondAudit.before).toMatchObject({
      method: 'bank',
      destinationMasked: '******9012',
      kycStatus: 'verified',
      status: 'active',
    });
    expect(secondAudit.after).toMatchObject({
      method: 'upi',
      destinationMasked: 'ra***@okaxis',
      kycStatus: 'submitted',
      status: 'pending_kyc',
    });
    expect(JSON.stringify(secondAudit)).not.toContain('ravi.kumar@okaxis');
  });

  it('returns fail-closed status views and enforces tenant/rider scope', async () => {
    const { service, accounts } = setup();
    const riderStatus = await service.getMyLinkedAccount(RIDER, { env: DEV_ENV });
    expect(riderStatus).toEqual({
      riderId: 'rider_1',
      status: 'not_onboarded',
      kycStatus: 'not_submitted',
      payoutReady: false,
      blockers: [RIDE_LINKED_ACCOUNT_BLOCKERS.linkedAccountMissing],
    });
    const prodStatus = await service.getMyLinkedAccount(RIDER, { env: { NODE_ENV: 'production' } });
    expect(prodStatus).toMatchObject({
      status: 'not_onboarded',
      payoutReady: false,
    });
    expect(prodStatus.blockers).toEqual([
      RIDE_LINKED_ACCOUNT_BLOCKERS.linkedAccountMissing,
      'PAYOUT_PROVIDER_NOT_CONFIGURED',
    ]);

    const adminStatus = await service.getAdminLinkedAccount(ADMIN, 'rider_1', { env: DEV_ENV });
    expect(adminStatus).toEqual(riderStatus);

    expect(
      await codeOf(service.getAdminLinkedAccount(OTHER_TENANT_ADMIN, 'rider_1', { env: DEV_ENV })),
    ).toMatchObject({
      status: 404,
      body: { code: 'RIDER_NOT_FOUND', riderId: 'rider_1' },
    });
    expect(await codeOf(service.getAdminLinkedAccount({ sub: 'no_company' } as any, 'rider_1'))).toMatchObject({
      status: 403,
      body: { code: 'RIDE_FORBIDDEN' },
    });
    expect(await codeOf(service.onboard({ riderId: 'rider_1' } as any, BANK_DTO))).toMatchObject({
      status: 403,
      body: { code: 'RIDE_FORBIDDEN' },
    });

    // Tenant scoping: a row in comp_2 is invisible to comp_1 even with the same riderId.
    accounts.rows.push({
      companyId: 'comp_2',
      riderId: 'rider_1',
      method: 'upi',
      destinationMasked: 'ra***@okaxis',
      accountHolderNameMasked: 'R***r',
      kycStatus: 'verified',
      live: true,
      devMode: false,
    });
    expect((await service.getMyLinkedAccount(RIDER, { env: HTTP_ENV })).status).toBe('not_onboarded');
    expect((await service.getAdminLinkedAccount(ADMIN, 'rider_1', { env: HTTP_ENV })).status).toBe(
      'not_onboarded',
    );
  });

  it('fails closed on invalid input, missing rider and provider errors with zero state change', async () => {
    const { accounts, audit, fetchImpl, service, riders } = setup({ withRider: false });

    expect(await codeOf(service.onboard(RIDER, BANK_DTO, { env: HTTP_ENV }))).toMatchObject({
      status: 404,
      body: { code: 'RIDER_NOT_FOUND', riderId: 'rider_1' },
    });
    riders.rows.push({ _id: 'rider_row_1', companyId: 'comp_1', riderId: 'rider_1' });

    const invalid = await codeOf(
      service.onboard(
        RIDER,
        { ...BANK_DTO, accountNumber: '12' },
        { env: HTTP_ENV },
      ),
    );
    expect(invalid).toMatchObject({
      status: 400,
      body: { code: 'RIDE_LINKED_ACCOUNT_INVALID' },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(accounts.rows).toHaveLength(0);

    // Seed an existing pending dev row; a failing provider must leave it untouched.
    await service.onboard(RIDER, BANK_DTO, { env: DEV_ENV });
    expect(accounts.rows).toHaveLength(1);
    expect(audit.write).toHaveBeenCalledTimes(1);
    const beforeRow = JSON.stringify(accounts.rows[0]);
    fetchImpl.mockImplementationOnce(async () => ({
      ok: false,
      status: 503,
      text: async () => JSON.stringify({ error: { code: 'provider-down' } }),
    }));
    const failed = await codeOf(service.onboard(RIDER, UPI_DTO, { env: HTTP_ENV }));
    expect(failed).toMatchObject({
      status: 503,
      body: {
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: 'HTTP_503:provider-down',
      },
    });
    expect(accounts.rows).toHaveLength(1);
    expect(JSON.stringify(accounts.rows[0])).toBe(beforeRow);
    expect(audit.write).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // Missing provider in production fails closed before touching the row.
    const prodFailed = await codeOf(
      service.onboard(RIDER, UPI_DTO, { env: { NODE_ENV: 'production' } }),
    );
    expect(prodFailed).toMatchObject({
      status: 503,
      body: {
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: 'PAYOUT_PROVIDER_NOT_CONFIGURED',
      },
    });
    expect(JSON.stringify(accounts.rows[0])).toBe(beforeRow);
    expect(audit.write).toHaveBeenCalledTimes(1);
  });

  it('assertPayoutReady returns readiness only for a verified live account on a live provider', async () => {
    const { service } = setup();
    await service.onboard(RIDER, BANK_DTO, { env: HTTP_ENV });
    const ready = await service.assertPayoutReady('comp_1', 'rider_1', { env: HTTP_ENV });
    expect(ready).toMatchObject({
      ready: true,
      kycStatus: 'verified',
      status: 'active',
      blockers: [],
      provider: 'http-payout',
      providerAccountId: 'rpa_live_1',
    });

    // Same row is not deployable when the current provider is dev.
    expect((await service.getPayoutReadiness('comp_1', 'rider_1', { env: DEV_ENV })).ready).toBe(false);
    const missing = await codeOf(service.assertPayoutReady('comp_1', 'missing_rider', { env: HTTP_ENV }));
    expect(missing).toMatchObject({
      status: 503,
      body: {
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: RIDE_LINKED_ACCOUNT_BLOCKERS.linkedAccountMissing,
        blockers: [RIDE_LINKED_ACCOUNT_BLOCKERS.linkedAccountMissing],
      },
    });
  });

  it('resolves the decrypted payout destination only through the payout readiness gate (Phase 5.6)', async () => {
    const { service } = setup();
    await service.onboard(RIDER, BANK_DTO, { env: HTTP_ENV });
    const resolved = await service.resolveProviderPayoutDestination('comp_1', 'rider_1', {
      env: HTTP_ENV,
    });
    expect(resolved).toMatchObject({
      provider: 'http-payout',
      providerAccountId: 'rpa_live_1',
      method: 'bank',
      destination: {
        accountHolderName: 'Ravi Kumar',
        bankAccountNumber: '123456789012',
        ifscCode: 'HDFC0001234',
      },
      destinationMasked: '******9012',
    });

    const blocked = await codeOf(
      service.resolveProviderPayoutDestination('comp_1', 'rider_1', { env: DEV_ENV }),
    );
    expect(blocked).toMatchObject({
      status: 503,
      body: {
        code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE',
        reasonCode: RIDE_LINKED_ACCOUNT_BLOCKERS.providerNotLive,
      },
    });
  });
});

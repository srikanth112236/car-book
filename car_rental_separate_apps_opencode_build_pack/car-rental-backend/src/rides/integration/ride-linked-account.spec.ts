import { RideLinkedAccountService } from '../finance/ride-linked-account.service';
import { RidesPayoutProviderService } from '../finance/ride-payout-provider';
import { createInMemoryModel } from '../rides/ride-test.models';

const RIDER = { companyId: 'comp_it', riderId: 'rider_it' } as any;
const ADMIN = { companyId: 'comp_it', sub: 'admin_it' } as any;
const HTTP_ENV: NodeJS.ProcessEnv = {
  RIDES_PAYOUT_PROVIDER: 'http',
  RIDES_PAYOUT_BASE_URL: 'https://payouts.example.test',
  RIDES_PAYOUT_API_KEY: 'pk_live_real_key_123',
};

function fetchResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

async function catchHttp(promise: Promise<any>): Promise<{ status: number; body: any }> {
  try {
    await promise;
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? error.getResponse() : error,
    };
  }
  throw new Error('Expected failure');
}

describe('rider linked-account sandbox integration (Phase 5.1)', () => {
  it('onboards via HTTP provider mock, exposes masked admin status, gates payouts and keeps raw identifiers encrypted', async () => {
    const accounts = createInMemoryModel({
      name: 'RiderLinkedAccount',
      unique: [{ name: 'ux_rider_linked_accounts_company_rider', fields: ['companyId', 'riderId'] }],
    });
    const riders = createInMemoryModel({ name: 'Rider' });
    riders.rows.push({ _id: 'r1', companyId: 'comp_it', riderId: 'rider_it' });
    const audit = { write: jest.fn(async (..._args: any[]) => undefined) };
    const fetchImpl = jest.fn(async () =>
      fetchResponse(200, {
        providerAccountId: 'acc_sandbox_1',
        companyId: 'comp_it',
        riderId: 'rider_it',
        method: 'upi',
        kycStatus: 'approved',
        provider: 'http-payout',
      }),
    );
    const provider = new RidesPayoutProviderService({ fetchImpl });
    const service = new RideLinkedAccountService(accounts.model, provider, riders.model, audit as any);

    const onboarded = await service.onboard(
      RIDER,
      { method: 'upi', accountHolderName: 'Ravi Kumar', upiId: 'ravi.kumar@okaxis' },
      { env: HTTP_ENV, now: new Date('2026-12-21T10:00:00.000Z') },
    );
    expect(onboarded).toMatchObject({
      status: 'active',
      kycStatus: 'verified',
      payoutReady: true,
      blockers: [],
      destinationMasked: 'ra***@okaxis',
      accountHolderNameMasked: 'R***r',
      live: true,
      devMode: false,
    });
    expect(JSON.stringify(onboarded)).not.toContain('ravi.kumar@okaxis');
    expect(accounts.rows[0].upiId).toMatch(/^enc:v1:/);
    expect(accounts.rows[0].accountHolderName).toMatch(/^enc:v1:/);

    const adminView = await service.getAdminLinkedAccount(ADMIN, 'rider_it', { env: HTTP_ENV });
    expect(adminView).toMatchObject({
      riderId: 'rider_it',
      status: 'active',
      kycStatus: 'verified',
      payoutReady: true,
      destinationMasked: 'ra***@okaxis',
    });
    expect(JSON.stringify(adminView)).not.toContain('ravi.kumar@okaxis');
    expect(JSON.stringify(adminView)).not.toContain('Ravi Kumar');

    const ready = await service.assertPayoutReady('comp_it', 'rider_it', { env: HTTP_ENV });
    expect(ready.ready).toBe(true);
    expect(ready.providerAccountId).toBe('acc_sandbox_1');
    expect(audit.write.mock.calls[0][0].action).toBe('rides.linked_account.onboarded');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('fails closed when production payout provider is missing and never marks dev accounts payout-ready', async () => {
    const accounts = createInMemoryModel({ name: 'RiderLinkedAccount' });
    const riders = createInMemoryModel({ name: 'Rider' });
    riders.rows.push({ _id: 'r1', companyId: 'comp_it', riderId: 'rider_it' });
    const audit = { write: jest.fn(async (..._args: any[]) => undefined) };
    const provider = new RidesPayoutProviderService();
    const service = new RideLinkedAccountService(accounts.model, provider, riders.model, audit as any);

    const prodFailure = await catchHttp(
      service.onboard(
        RIDER,
        { method: 'bank', accountHolderName: 'Ravi Kumar', accountNumber: '123456789012', ifscCode: 'HDFC0001234' },
        { env: { NODE_ENV: 'production' } },
      ),
    );
    expect(prodFailure).toMatchObject({
      status: 503,
      body: { code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE', reasonCode: 'PAYOUT_PROVIDER_NOT_CONFIGURED' },
    });
    expect(accounts.rows).toHaveLength(0);
    expect(audit.write).not.toHaveBeenCalled();

    const dev = await service.onboard(
      RIDER,
      { method: 'bank', accountHolderName: 'Ravi Kumar', accountNumber: '123456789012', ifscCode: 'HDFC0001234' },
      { env: { RIDES_PAYOUT_PROVIDER: 'dev' } },
    );
    expect(dev).toMatchObject({
      status: 'pending_kyc',
      kycStatus: 'pending',
      payoutReady: false,
      live: false,
      devMode: true,
    });
    expect(dev.blockers).toContain('KYC_NOT_VERIFIED');
    expect(dev.blockers).toContain('PROVIDER_NOT_LIVE');
    const blocked = await catchHttp(
      service.assertPayoutReady('comp_it', 'rider_it', { env: { RIDES_PAYOUT_PROVIDER: 'dev' } }),
    );
    expect(blocked).toMatchObject({
      status: 503,
      body: { code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE', reasonCode: 'KYC_NOT_VERIFIED' },
    });
  });
});

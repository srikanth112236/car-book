import { ConflictException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { createInMemoryModel } from '../rides/ride-test.models';
import { MobilityLedgerService } from './mobility-ledger.service';
import { RideLaunchGatingService } from './ride-launch-gating.service';
import { RideManualPayoutService } from './ride-manual-payout.service';
import {
  RIDE_LAUNCH_BLOCKERS,
  RIDE_MANUAL_PAYOUT_ENV,
  RIDE_MANUAL_PAYOUT_INVALID,
} from './ride-launch-gating.rules';

const NOW = new Date('2026-12-21T07:00:00.000Z');
const ADMIN = { companyId: 'comp_a', sub: 'admin_1' } as any;
const OTHER_ADMIN = { companyId: 'comp_b', sub: 'admin_2' } as any;

const APPROVED_LAUNCH_CONFIG = {
  launchMode: 'prepaid_direct',
  cashAndPersonalQrEnabled: false,
  settlementFeatures: { splitSettlement: false, instantPayout: false, manualBatchPayout: true },
  approvals: {
    legalApprovalRef: 'legal-ref-1',
    financeSignoffRef: 'finance-ref-1',
  },
  notes: 'pilot manual payout exception',
};

const APPROVED_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  DELIVERY_PAYOUT_PROVIDER: 'dev',
  [RIDE_MANUAL_PAYOUT_ENV.legalApprovalRef]: 'env-legal-ref-1',
  [RIDE_MANUAL_PAYOUT_ENV.financeApprovalRef]: 'env-finance-ref-1',
};

function zoneRow(overrides: Record<string, any> = {}) {
  return {
    zoneId: 'zone_a',
    companyId: 'comp_a',
    name: 'Hyderabad Central',
    city: 'Hyderabad',
    active: true,
    launchConfig: { ...APPROVED_LAUNCH_CONFIG },
    ...overrides,
  };
}

function setup() {
  const batches = createInMemoryModel({
    name: 'settlement_manual_payout_batches',
    unique: [
      { name: 'ux_settlement_manual_payout_batches_batch_id', fields: ['batchId'] },
      { name: 'ux_settlement_manual_payout_batches_idempotency', fields: ['idempotencyKey'] },
    ],
  });
  const zones = createInMemoryModel({
    name: 'ridezones',
    unique: [{ name: 'ux_ridezones_company_zone', fields: ['companyId', 'zoneId'] }],
  });
  const entries = createInMemoryModel({
    name: 'mobility_ledger_entries',
    unique: [
      { fields: ['entryId'] },
      { fields: ['riderId', 'referenceType', 'referenceId', 'type'] },
    ],
  });
  const states = createInMemoryModel({
    name: 'rider_compliance_states',
    unique: [{ fields: ['companyId', 'riderId'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const ledger = new MobilityLedgerService(entries.model, states.model, audit as any);
  const linkedAccounts = {
    resolveProviderPayoutDestination: jest.fn(async (_companyId: string, riderId: string) => ({
      provider: 'fake-live',
      providerAccountId: `acc_${riderId}`,
      method: 'bank',
      destination: {
        accountHolderName: 'Ravi Kumar',
        bankAccountNumber: '123456789012',
        ifscCode: 'HDFC0001234',
      },
      destinationMasked: '******9012',
      accountHolderNameMasked: 'R***h',
    })),
  };
  const service = new RideManualPayoutService(
    batches.model,
    zones.model,
    linkedAccounts as any,
    ledger,
    audit as any,
  );
  return { batches, zones, entries, states, audit, ledger, linkedAccounts, service };
}

async function seedPayable(h: ReturnType<typeof setup>, riderId = 'rider_1', amountPaise = 8500) {
  await h.ledger.postEntry({
    companyId: 'comp_a',
    riderId,
    type: 'ride_fare',
    amountPaise,
    referenceType: 'ride',
    referenceId: `rd_${riderId}`,
    rideId: `rd_${riderId}`,
    description: 'Ride fare credit',
    now: NOW,
  });
}

async function errorOf(promise: Promise<any>): Promise<{ status: number; body: Record<string, any>; instance: any }> {
  try {
    await promise;
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? (error.getResponse() as any) : error,
      instance: error,
    };
  }
  throw new Error('Expected promise to reject');
}

describe('RideManualPayoutService (Phase 5.6)', () => {
  it('creates an approved manual batch using the existing payout adapter, posts payout ledger debits and stays idempotent', async () => {
    const h = setup();
    h.zones.rows.push(zoneRow());
    await seedPayable(h, 'rider_1', 8500);

    const dto = await h.service.createBatch(
      ADMIN,
      { zoneId: 'zone_a', method: 'bank', riderIds: ['rider_1'], notes: 'pilot batch' },
      { now: NOW, env: APPROVED_ENV, idempotencyKey: 'manual-key-1' },
    );

    expect(dto).toMatchObject({
      batchId: expect.stringMatching(/^rmp_[a-f0-9]{24}$/),
      zoneId: 'zone_a',
      method: 'bank',
      status: 'pending',
      currency: 'INR',
      totalAmountPaise: 8500,
      riderCount: 1,
      provider: 'dev-payout',
      providerReference: expect.stringMatching(/^dev_payout_/),
      live: false,
      devMode: true,
      notes: 'pilot batch',
    });
    expect(dto.items).toHaveLength(1);
    expect(dto.items[0]).toMatchObject({
      riderId: 'rider_1',
      amountPaise: 8500,
      status: 'pending',
      destinationMasked: '******9012',
      ledgerEntryId: expect.any(String),
    });
    expect(dto.items[0].ledgerError).toBeUndefined();
    expect(h.linkedAccounts.resolveProviderPayoutDestination).toHaveBeenCalledWith(
      'comp_a',
      'rider_1',
      expect.objectContaining({ env: APPROVED_ENV, now: NOW }),
    );

    // Raw destination data never appears in the stored batch/DTO/audit.
    expect(h.batches.rows).toHaveLength(1);
    expect(JSON.stringify(dto)).not.toContain('123456789012');
    expect(JSON.stringify(dto)).not.toContain('HDFC0001234');
    expect(JSON.stringify(h.audit.write.mock.calls)).not.toContain('123456789012');

    const payoutEntries = h.entries.rows.filter((entry: any) => entry.type === 'payout');
    expect(payoutEntries).toHaveLength(1);
    expect(payoutEntries[0]).toMatchObject({
      companyId: 'comp_a',
      riderId: 'rider_1',
      amountPaise: -8500,
      referenceType: 'payout',
      referenceId: dto.batchId,
      createdBy: 'admin_1',
    });
    expect(await h.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({
      payablePaise: 0,
      duesPaise: 0,
      signedBalancePaise: 0,
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        actorId: 'admin_1',
        action: 'rides.manual_payout.batch_created',
        entity: 'rides.manualPayoutBatch',
        entityId: dto.batchId,
        after: expect.objectContaining({
          zoneId: 'zone_a',
          method: 'bank',
          totalAmountPaise: 8500,
          riderCount: 1,
          live: false,
          devMode: true,
          approvals: expect.objectContaining({
            zone: expect.objectContaining({
              legalApprovalRef: 'legal-ref-1',
              financeSignoffRef: 'finance-ref-1',
            }),
            env: expect.objectContaining({
              legalApprovalRef: 'env-legal-ref-1',
              financeApprovalRef: 'env-finance-ref-1',
            }),
          }),
        }),
      }),
    );

    // Identical idempotency key replays the same batch with no extra provider/ledger work.
    const replay = await h.service.createBatch(
      ADMIN,
      { zoneId: 'zone_a', method: 'bank', riderIds: ['rider_1'], notes: 'pilot batch' },
      { now: NOW, env: APPROVED_ENV, idempotencyKey: 'manual-key-1' },
    );
    expect(replay).toEqual(dto);
    expect(h.batches.rows).toHaveLength(1);
    expect(h.entries.rows.filter((entry: any) => entry.type === 'payout')).toHaveLength(1);
    expect(h.linkedAccounts.resolveProviderPayoutDestination).toHaveBeenCalledTimes(1);

    // Same idempotency key with different payload is rejected (no second batch/payout).
    const reused = await errorOf(
      h.service.createBatch(
        ADMIN,
        { zoneId: 'zone_a', method: 'bank', riderIds: ['rider_1', 'rider_2'] },
        { now: NOW, env: APPROVED_ENV, idempotencyKey: 'manual-key-1' },
      ),
    );
    expect(reused.instance).toBeInstanceOf(ConflictException);
    expect(reused.body).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(h.batches.rows).toHaveLength(1);
  });

  it('fails closed without explicit zone + global legal/finance approvals and leaves no batch or ledger writes', async () => {
    const h = setup();
    h.zones.rows.push(zoneRow());
    await seedPayable(h, 'rider_1', 8500);
    const payload = { zoneId: 'zone_a', method: 'bank', riderIds: ['rider_1'] };

    const noEnvLegal = await errorOf(
      h.service.createBatch(ADMIN, payload, {
        now: NOW,
        env: { ...APPROVED_ENV, [RIDE_MANUAL_PAYOUT_ENV.legalApprovalRef]: '' },
        idempotencyKey: 'blocked-1',
      }),
    );
    expect(noEnvLegal.instance).toBeInstanceOf(ServiceUnavailableException);
    expect(noEnvLegal.status).toBe(503);
    expect(noEnvLegal.body).toMatchObject({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: RIDE_LAUNCH_BLOCKERS.manualPayoutEnvLegalRequired,
    });

    const noEnvFinance = await errorOf(
      h.service.createBatch(ADMIN, payload, {
        now: NOW,
        env: { ...APPROVED_ENV, [RIDE_MANUAL_PAYOUT_ENV.financeApprovalRef]: '' },
        idempotencyKey: 'blocked-2',
      }),
    );
    expect(noEnvFinance.body).toMatchObject({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: RIDE_LAUNCH_BLOCKERS.manualPayoutEnvFinanceRequired,
    });

    // Missing zone config (production fail-closed and explicit-manual fail-closed).
    h.zones.rows[0].launchConfig = undefined;
    const noZoneConfig = await errorOf(
      h.service.createBatch(ADMIN, payload, {
        now: NOW,
        env: APPROVED_ENV,
        idempotencyKey: 'blocked-3',
      }),
    );
    expect(noZoneConfig.body).toMatchObject({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: RIDE_LAUNCH_BLOCKERS.launchConfigMissing,
    });

    h.zones.rows[0].launchConfig = {
      ...APPROVED_LAUNCH_CONFIG,
      settlementFeatures: { ...APPROVED_LAUNCH_CONFIG.settlementFeatures, manualBatchPayout: false },
    };
    const flagOff = await errorOf(
      h.service.createBatch(ADMIN, payload, {
        now: NOW,
        env: APPROVED_ENV,
        idempotencyKey: 'blocked-4',
      }),
    );
    expect(flagOff.body).toMatchObject({
      reasonCode: RIDE_LAUNCH_BLOCKERS.manualPayoutDisabled,
    });

    h.zones.rows[0].launchConfig = {
      ...APPROVED_LAUNCH_CONFIG,
      approvals: { financeSignoffRef: 'finance-ref-1', routePaApprovalRef: 'route-ref-1' },
    };
    const noLegal = await errorOf(
      h.service.createBatch(ADMIN, payload, {
        now: NOW,
        env: APPROVED_ENV,
        idempotencyKey: 'blocked-5',
      }),
    );
    expect(noLegal.body).toMatchObject({
      reasonCode: RIDE_LAUNCH_BLOCKERS.legalApprovalRequired,
    });

    h.zones.rows[0].launchConfig = {
      ...APPROVED_LAUNCH_CONFIG,
      approvals: { legalApprovalRef: 'legal-ref-1', routePaApprovalRef: 'route-ref-1' },
    };
    const noFinance = await errorOf(
      h.service.createBatch(ADMIN, payload, {
        now: NOW,
        env: APPROVED_ENV,
        idempotencyKey: 'blocked-6',
      }),
    );
    expect(noFinance.body).toMatchObject({
      reasonCode: RIDE_LAUNCH_BLOCKERS.financeSignoffRequired,
    });

    expect(h.batches.rows).toHaveLength(0);
    expect(h.entries.rows.filter((entry: any) => entry.type === 'payout')).toHaveLength(0);
    expect(h.linkedAccounts.resolveProviderPayoutDestination).not.toHaveBeenCalled();
    expect(await h.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({ payablePaise: 8500 });
  });

  it('skips zero-payable riders, validates linked account method, rejects nothing-due and maps production provider failure with zero state change', async () => {
    const h = setup();
    h.zones.rows.push(zoneRow());
    await seedPayable(h, 'rider_1', 8500);

    // rider_2 has no payable balance -> skipped, batch only pays rider_1.
    const dto = await h.service.createBatch(
      ADMIN,
      { zoneId: 'zone_a', method: 'bank', riderIds: ['rider_1', 'rider_2'] },
      { now: NOW, env: APPROVED_ENV, idempotencyKey: 'skip-key-1' },
    );
    expect(dto.riderCount).toBe(1);
    expect(dto.items.map((item: any) => item.riderId)).toEqual(['rider_1']);
    expect(dto.totalAmountPaise).toBe(8500);
    expect(h.linkedAccounts.resolveProviderPayoutDestination).toHaveBeenCalledTimes(1);

    // No payable left for rider_2 -> explicit NO_PAYABLE_BALANCE.
    const nothing = await errorOf(
      h.service.createBatch(
        ADMIN,
        { zoneId: 'zone_a', method: 'bank', riderIds: ['rider_2'] },
        { now: NOW, env: APPROVED_ENV, idempotencyKey: 'nothing-1' },
      ),
    );
    expect(nothing.instance).toBeInstanceOf(UnprocessableEntityException);
    expect(nothing.body).toMatchObject({
      code: RIDE_MANUAL_PAYOUT_INVALID,
      reasonCode: 'NO_PAYABLE_BALANCE',
    });

    // Method mismatch -> 422 with no batch/ledger writes.
    const h2 = setup();
    h2.zones.rows.push(zoneRow());
    await seedPayable(h2, 'rider_1', 4500);
    h2.linkedAccounts.resolveProviderPayoutDestination.mockResolvedValueOnce({
      provider: 'fake-live',
      providerAccountId: 'acc_upi_1',
      method: 'upi',
      destination: { accountHolderName: 'Ravi Kumar', upiId: 'ravi@okaxis' },
      destinationMasked: 'ra***@okaxis',
    } as any);
    const mismatch = await errorOf(
      h2.service.createBatch(
        ADMIN,
        { zoneId: 'zone_a', method: 'bank', riderIds: ['rider_1'] },
        { now: NOW, env: APPROVED_ENV, idempotencyKey: 'mismatch-1' },
      ),
    );
    expect(mismatch.instance).toBeInstanceOf(UnprocessableEntityException);
    expect(mismatch.body).toMatchObject({
      code: RIDE_MANUAL_PAYOUT_INVALID,
      reasonCode: 'METHOD_MISMATCH',
      riderId: 'rider_1',
    });
    expect(h2.batches.rows).toHaveLength(0);
    expect(h2.entries.rows.filter((entry: any) => entry.type === 'payout')).toHaveLength(0);

    // Production with the dev adapter unavailable fails closed with no batch/ledger writes.
    const h3 = setup();
    h3.zones.rows.push(zoneRow());
    await seedPayable(h3, 'rider_1', 8500);
    const prodFailure = await errorOf(
      h3.service.createBatch(
        ADMIN,
        { zoneId: 'zone_a', method: 'bank', riderIds: ['rider_1'] },
        { now: NOW, env: { ...APPROVED_ENV, NODE_ENV: 'production' }, idempotencyKey: 'prod-fail-1' },
      ),
    );
    expect(prodFailure.instance).toBeInstanceOf(ServiceUnavailableException);
    expect(prodFailure.status).toBe(503);
    expect(prodFailure.body).toMatchObject({ code: 'RIDE_PAYOUT_PROVIDER_UNAVAILABLE' });
    expect(h3.batches.rows).toHaveLength(0);
    expect(h3.entries.rows.filter((entry: any) => entry.type === 'payout')).toHaveLength(0);
    expect(await h3.ledger.getBalance('comp_a', 'rider_1')).toMatchObject({ payablePaise: 8500 });
  });

  it('scopes batches per tenant and exposes read-only per-zone launch gate readiness', async () => {
    const h = setup();
    h.zones.rows.push(zoneRow());
    h.zones.rows.push(
      zoneRow({
        zoneId: 'zone_b',
        name: 'Unconfigured Zone',
        launchConfig: undefined,
      }),
    );
    await seedPayable(h, 'rider_1', 1000);

    const created = await h.service.createBatch(
      ADMIN,
      { zoneId: 'zone_a', method: 'bank', riderIds: ['rider_1'] },
      { now: NOW, env: APPROVED_ENV, idempotencyKey: 'tenant-key-1' },
    );
    expect(await h.service.listBatches(ADMIN)).toEqual([created]);
    expect(await h.service.listBatches(OTHER_ADMIN)).toEqual([]);
    const crossTenant = await errorOf(
      h.service.createBatch(
        OTHER_ADMIN,
        { zoneId: 'zone_a', method: 'bank', riderIds: ['rider_1'] },
        { now: NOW, env: APPROVED_ENV, idempotencyKey: 'tenant-key-2' },
      ),
    );
    expect(crossTenant.body).toMatchObject({
      code: 'RIDE_ZONE_NOT_SERVICEABLE',
      reasonCode: 'ZONE_NOT_FOUND',
    });

    const gates = new RideLaunchGatingService(h.zones.model);
    const devList = await gates.listZoneLaunchGates(ADMIN, {
      env: { NODE_ENV: 'production', RIDES_SETTLEMENT_MODE: 'prepaid_direct' },
    });
    const zoneA = devList.find((gate) => gate.zoneId === 'zone_a')!;
    expect(zoneA).toMatchObject({
      zoneId: 'zone_a',
      configured: true,
      enforced: true,
      launchMode: 'prepaid_direct',
      cashAndPersonalQrEnabled: false,
      blockers: [],
    });
    expect(zoneA.features.manualBatchPayout).toMatchObject({ enabled: true, blockers: [] });
    expect(zoneA.blockers).toEqual([]);
    expect(zoneA.features.splitSettlement.enabled).toBe(false);
    const zoneB = devList.find((gate) => gate.zoneId === 'zone_b')!;
    expect(zoneB).toMatchObject({
      configured: false,
      enforced: true,
      launchMode: 'disabled',
      blockers: expect.arrayContaining([RIDE_LAUNCH_BLOCKERS.launchConfigMissing]),
    });
    expect(zoneB.features.manualBatchPayout.enabled).toBe(false);
    expect(await gates.listZoneLaunchGates(OTHER_ADMIN)).toEqual([]);
  });
});

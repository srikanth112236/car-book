import { createInMemoryModel } from '../rides/ride-test.models';
import { MobilityLedgerService } from '../finance/mobility-ledger.service';
import { RidesAdvanceProviderService } from './ride-advance-provider';
import { RideAdvanceService } from './ride-advance.service';
import {
  RIDE_ADVANCE_DISCLOSURE_VERSION,
} from './ride-advance.rules';

const NOW = new Date('2026-12-22T07:00:00.000Z');
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_ENABLED: 'true',
  RIDES_RIDER_ADVANCES_ENABLED: 'true',
  RIDE_ADVANCE_PROVIDER: 'dev',
  RIDE_ADVANCE_MIN_PAISE: '10000',
  RIDE_ADVANCE_MAX_PAISE: '50000',
  RIDE_ADVANCE_EARNINGS_BPS: '5000',
  RIDE_ADVANCE_LOOKBACK_DAYS: '30',
  RIDE_ADVANCE_FEE_BPS: '500',
  RIDE_ADVANCE_INSTALLMENTS: '4',
  RIDE_ADVANCE_INTERVAL_DAYS: '7',
  RIDE_ADVANCE_OFFER_TTL_SECONDS: '600',
  RIDE_ADVANCE_COLLECTION_MAX_ATTEMPTS: '2',
  RIDE_ADVANCE_TICK_INTERVAL_MS: '900000',
};
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;

function setup(providerOverride?: any) {
  const advances = createInMemoryModel({
    name: 'rider_advances',
    unique: [
      { name: 'ux_rider_advances_advance_id', fields: ['advanceId'] },
      {
        name: 'ux_rider_advances_company_rider_open',
        fields: ['companyId', 'riderId', 'open'],
        partialFilterExpression: { open: true },
      },
    ],
  });
  const riders = createInMemoryModel({ name: 'riders' });
  const compliance = createInMemoryModel({ name: 'rider_compliance_states' });
  const entries = createInMemoryModel({ name: 'mobility_ledger_entries' });
  const states = createInMemoryModel({ name: 'rider_compliance_states_balance' });
  const ledger = new MobilityLedgerService(entries.model as any, states.model as any);
  const provider = providerOverride ?? new RidesAdvanceProviderService();
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const service = new RideAdvanceService(
    advances.model as any,
    riders.model as any,
    compliance.model as any,
    ledger,
    provider as any,
    audit as any,
  );
  return { advances, riders, compliance, entries, states, ledger, provider, audit, service };
}

type Harness = ReturnType<typeof setup>;

async function seedRider(h: Harness, overrides: Record<string, any> = {}) {
  return h.riders.model.create({
    companyId: 'comp_a',
    riderId: 'rider_1',
    status: 'active',
    kycStatus: 'approved',
    ...overrides,
  });
}

async function seedEarnings(
  h: Harness,
  amountPaise: number,
  rideId = 'ride_seed',
  now = NOW,
) {
  return h.ledger.postEntry({
    companyId: 'comp_a',
    riderId: 'rider_1',
    type: 'ride_fare',
    amountPaise,
    referenceType: 'ride',
    referenceId: rideId,
    occurredAt: now,
    now,
  });
}

async function errorOf(promise: Promise<any>) {
  try {
    await promise;
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? (error.getResponse() as any) : error,
      message: error?.message,
    };
  }
  throw new Error('Expected promise to reject');
}

function advanceEntries(h: Harness): any[] {
  return h.entries.rows.filter((row) => row.referenceType === 'advance');
}

async function createAcceptedStandardAdvance(
  h: Harness,
  options: { principalPaise?: number; repaymentMethod?: string; idempotencyKey?: string } = {},
) {
  const offer = await h.service.createOffer(
    RIDER,
    { amountPaise: options.principalPaise ?? 20_000 },
    { now: NOW, env: ENV, idempotencyKey: options.idempotencyKey ?? 'offer_key_1' },
  );
  const accepted = await h.service.acceptOffer(
    RIDER,
    offer.advanceId,
    {
      consentGranted: true,
      disclosureVersion: RIDE_ADVANCE_DISCLOSURE_VERSION,
      ...(options.repaymentMethod ? { repaymentMethod: options.repaymentMethod } : {}),
    },
    { now: NOW, env: ENV },
  );
  return { offer, accepted };
}

describe('RideAdvanceService (P2.3 captain advances)', () => {
  it('derives eligibility from settled earnings, creates locked offers and replays safely', async () => {
    const h = setup();
    await seedRider(h);
    const emptyOverview = await h.service.getOverview(RIDER, { now: NOW, env: ENV });
    expect(emptyOverview).toMatchObject({
      eligible: false,
      maxEligiblePaise: 0,
      lookbackEarningsPaise: 0,
      minAmountPaise: 10_000,
      maxAmountPaise: 50_000,
      earningsBps: 5_000,
      feeBps: 500,
      installmentCount: 4,
      intervalDays: 7,
      offerTtlSeconds: 600,
      disclosureVersion: RIDE_ADVANCE_DISCLOSURE_VERSION,
      provider: { name: 'dev', available: true, live: false, devMode: true },
    });
    expect(emptyOverview.blockers).toContain('BELOW_MIN_ELIGIBILITY');
    expect(emptyOverview.advances).toEqual([]);
    expect(emptyOverview.previewQuote).toBeUndefined();
    const ineligible = await errorOf(
      h.service.createOffer(RIDER, {}, { now: NOW, env: ENV, idempotencyKey: 'low' }),
    );
    expect(ineligible.status).toBe(422);
    expect(ineligible.body).toMatchObject({
      code: 'RIDE_ADVANCE_NOT_ELIGIBLE',
      blockers: ['BELOW_MIN_ELIGIBILITY'],
    });

    await seedEarnings(h, 100_000, 'ride_seed');
    const overview = await h.service.getOverview(RIDER, { now: NOW, env: ENV });
    expect(overview).toMatchObject({
      eligible: true,
      blockers: [],
      maxEligiblePaise: 50_000,
      lookbackEarningsPaise: 100_000,
      previewQuote: {
        principalPaise: 50_000,
        feeBps: 500,
        feePaise: 2_500,
        totalRepayablePaise: 52_500,
        installmentCount: 4,
        intervalDays: 7,
        installmentAmountsPaise: [13_125, 13_125, 13_125, 13_125],
      },
    });
    expect(overview.disclosures.map((d: any) => d.code)).toEqual([
      'fee_and_repayment',
      'repayment_authorization',
      'lender_and_kyc',
      'consent_and_grievance',
    ]);

    // Requested amount above eligibility / below minimum rejected with codes.
    const tooHigh = await errorOf(
      h.service.createOffer(
        RIDER,
        { amountPaise: 60_000 },
        { now: NOW, env: ENV, idempotencyKey: 'too_high' },
      ),
    );
    expect(tooHigh.status).toBe(422);
    expect(tooHigh.body.code).toBe('RIDE_ADVANCE_AMOUNT_EXCEEDS_ELIGIBILITY');
    const tooLow = await errorOf(
      h.service.createOffer(
        RIDER,
        { amountPaise: 5_000 },
        { now: NOW, env: ENV, idempotencyKey: 'too_low' },
      ),
    );
    expect(tooLow.status).toBe(422);
    expect(tooLow.body.code).toBe('RIDE_ADVANCE_AMOUNT_BELOW_MIN');

    const offer = await h.service.createOffer(
      RIDER,
      { amountPaise: 20_000 },
      { now: NOW, env: ENV, idempotencyKey: 'offer_key_1' },
    );
    expect(offer).toMatchObject({
      status: 'offered',
      principalPaise: 20_000,
      feeBps: 500,
      feePaise: 1_000,
      totalRepayablePaise: 21_000,
      repaidPaise: 0,
      outstandingPaise: 21_000,
      installmentCount: 4,
      intervalDays: 7,
      repaymentMethod: 'payout_deduction',
      ledgerReconciled: true,
      expiresAt: new Date(NOW.getTime() + 600_000).toISOString(),
    });
    expect(offer.installments).toEqual([]);
    expect(offer.disclosures).toHaveLength(4);
    expect(offer.consent).toBeUndefined();
    expect(offer.provider).toBeUndefined();
    expect(h.advances.rows).toHaveLength(1);

    // Same Idempotency-Key or a new key while an offer is open returns the existing offer.
    const replay = await h.service.createOffer(
      RIDER,
      { amountPaise: 20_000 },
      { now: NOW, env: ENV, idempotencyKey: 'offer_key_1' },
    );
    expect(replay.advanceId).toBe(offer.advanceId);
    expect(replay.replayed).toBe(true);
    const openReplay = await h.service.createOffer(
      RIDER,
      {},
      { now: NOW, env: ENV, idempotencyKey: 'offer_key_2' },
    );
    expect(openReplay.advanceId).toBe(offer.advanceId);
    expect(openReplay.replayed).toBe(true);
    expect(h.advances.rows).toHaveLength(1);

    const overviewWithOffer = await h.service.getOverview(RIDER, { now: NOW, env: ENV });
    expect(overviewWithOffer.eligible).toBe(false);
    expect(overviewWithOffer.blockers).toContain('ADVANCE_ALREADY_OPEN');
    expect(overviewWithOffer.activeAdvance).toMatchObject({
      advanceId: offer.advanceId,
      status: 'offered',
    });

    // KYC pending rider is ineligible even with strong earnings.
    const h2 = setup();
    await seedRider(h2, { kycStatus: 'pending' });
    await seedEarnings(h2, 100_000);
    const kycOverview = await h2.service.getOverview(RIDER, { now: NOW, env: ENV });
    expect(kycOverview.eligible).toBe(false);
    expect(kycOverview.blockers).toContain('KYC_NOT_APPROVED');
  });

  it('expires stale offers lazily and on overview', async () => {
    const h = setup();
    await seedRider(h);
    await seedEarnings(h, 100_000);
    const offer = await h.service.createOffer(
      RIDER,
      { amountPaise: 20_000 },
      { now: NOW, env: ENV, idempotencyKey: 'expiry_offer' },
    );
    const expired = await errorOf(
      h.service.acceptOffer(
        RIDER,
        offer.advanceId,
        { consentGranted: true },
        { now: new Date(NOW.getTime() + 601_000), env: ENV },
      ),
    );
    expect(expired.status).toBe(410);
    expect(expired.body.code).toBe('RIDE_ADVANCE_OFFER_EXPIRED');
    expect(h.advances.rows[0]).toMatchObject({ status: 'expired', open: false });
    expect(advanceEntries(h)).toEqual([]);
    // After expiry a fresh offer can be created.
    const fresh = await h.service.createOffer(
      RIDER,
      { amountPaise: 20_000 },
      { now: new Date(NOW.getTime() + 602_000), env: ENV, idempotencyKey: 'expiry_offer_2' },
    );
    expect(fresh.advanceId).not.toBe(offer.advanceId);
    expect(fresh.status).toBe('offered');
  });

  it('requires explicit consent before any provider or ledger side effect, then disburses with a net-zero ledger pair', async () => {
    const h = setup();
    await seedRider(h);
    await seedEarnings(h, 100_000);
    const offer = await h.service.createOffer(
      RIDER,
      { amountPaise: 20_000 },
      { now: NOW, env: ENV, idempotencyKey: 'consent_offer' },
    );
    for (const body of [{}, { consentGranted: false }, { consentGranted: 'true' }]) {
      const denied = await errorOf(
        h.service.acceptOffer(RIDER, offer.advanceId, body, { now: NOW, env: ENV }),
      );
      expect(denied.status).toBe(400);
      expect(denied.body).toMatchObject({
        code: 'RIDE_ADVANCE_CONSENT_REQUIRED',
        reasonCode: 'CONSENT_NOT_GRANTED',
      });
      expect(h.advances.rows[0]).toMatchObject({ status: 'offered' });
      expect(h.advances.rows[0].providerReference).toBeUndefined();
    }
    const staleVersion = await errorOf(
      h.service.acceptOffer(
        RIDER,
        offer.advanceId,
        { consentGranted: true, disclosureVersion: 'old-version' },
        { now: NOW, env: ENV },
      ),
    );
    expect(staleVersion.status).toBe(409);
    expect(staleVersion.body.code).toBe('RIDE_ADVANCE_DISCLOSURE_VERSION_MISMATCH');
    expect(advanceEntries(h)).toEqual([]);

    const accepted = await h.service.acceptOffer(
      RIDER,
      offer.advanceId,
      {
        consentGranted: true,
        disclosureVersion: RIDE_ADVANCE_DISCLOSURE_VERSION,
        repaymentMethod: 'payout_deduction',
      },
      { now: NOW, env: ENV },
    );
    expect(accepted).toMatchObject({
      advanceId: offer.advanceId,
      status: 'active',
      principalPaise: 20_000,
      feeBps: 500,
      feePaise: 1_000,
      totalRepayablePaise: 21_000,
      repaidPaise: 0,
      outstandingPaise: 21_000,
      repaymentMethod: 'payout_deduction',
      provider: 'dev',
      disbursementStatus: 'disbursed',
      live: false,
      devMode: true,
      ledgerReconciled: true,
      consent: {
        granted: true,
        disclosureVersion: RIDE_ADVANCE_DISCLOSURE_VERSION,
        acceptedAt: NOW.toISOString(),
      },
      acceptedAt: NOW.toISOString(),
      nextInstallmentDueAt: new Date(NOW.getTime() + 7 * 86_400_000).toISOString(),
    });
    expect(accepted.providerReference).toMatch(/^dev_adv_/);
    expect(accepted.disclosure).toContain('sandbox');
    expect(accepted.installments).toHaveLength(4);
    expect(accepted.installments.map((i: any) => i.amountPaise)).toEqual([5_250, 5_250, 5_250, 5_250]);
    expect(accepted.installments.map((i: any) => i.status)).toEqual([
      'pending',
      'pending',
      'pending',
      'pending',
    ]);
    expect(accepted.repayments).toEqual([]);
    expect(accepted.ledgerEntryIds.disbursementEntryId).toMatch(/^mle_/);
    expect(accepted.ledgerEntryIds.payoutEntryId).toMatch(/^mle_/);

    const advanceLedger = advanceEntries(h);
    expect(advanceLedger).toHaveLength(2);
    expect(advanceLedger.map((e) => [e.type, e.amountPaise])).toEqual([
      ['advance_disbursement', 20_000],
      ['payout', -20_000],
    ]);
    expect(advanceLedger.every((e) => e.referenceId === offer.advanceId)).toBe(true);
    // Seed earnings remain payable; the advance pair is net zero.
    const balance = await h.ledger.getBalance('comp_a', 'rider_1');
    expect(balance).toMatchObject({ payablePaise: 100_000, duesPaise: 0, signedBalancePaise: 100_000 });

    const again = await errorOf(
      h.service.acceptOffer(
        RIDER,
        offer.advanceId,
        { consentGranted: true },
        { now: NOW, env: ENV },
      ),
    );
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('RIDE_ADVANCE_ALREADY_ACCEPTED');
    expect(advanceEntries(h)).toHaveLength(2);

    const fetched = await h.service.getAdvance(RIDER, offer.advanceId, { now: NOW, env: ENV });
    expect(fetched).toMatchObject({ status: 'active', ledgerReconciled: true });
    expect(fetched.consent.granted).toBe(true);
    const overview = await h.service.getOverview(RIDER, { now: NOW, env: ENV });
    expect(overview.activeAdvance.advanceId).toBe(offer.advanceId);
    expect(overview.advances.some((a: any) => a.advanceId === offer.advanceId)).toBe(true);
    const blockedOffer = await errorOf(
      h.service.createOffer(RIDER, {}, { now: NOW, env: ENV, idempotencyKey: 'after_active' }),
    );
    expect(blockedOffer.status).toBe(409);
    expect(blockedOffer.body.code).toBe('RIDE_ADVANCE_ALREADY_OPEN');
  });

  it('re-checks eligibility at acceptance and fails closed with no state change when the lender provider rejects', async () => {
    const h = setup();
    await seedRider(h);
    await seedEarnings(h, 100_000);
    const offer = await h.service.createOffer(
      RIDER,
      { amountPaise: 20_000 },
      { now: NOW, env: ENV, idempotencyKey: 'recheck_offer' },
    );
    // KYC revoked after offer: accept must fail and release the claim lock.
    await h.riders.model.updateOne(
      { companyId: 'comp_a', riderId: 'rider_1' },
      { $set: { kycStatus: 'rejected' } },
    );
    const revoked = await errorOf(
      h.service.acceptOffer(
        RIDER,
        offer.advanceId,
        { consentGranted: true },
        { now: NOW, env: ENV },
      ),
    );
    expect(revoked.status).toBe(422);
    expect(revoked.body).toMatchObject({
      code: 'RIDE_ADVANCE_NOT_ELIGIBLE',
      blockers: ['KYC_NOT_APPROVED'],
    });
    expect(h.advances.rows[0]).toMatchObject({ status: 'offered' });
    expect(h.advances.rows[0].acceptLockToken).toBeUndefined();
    expect(advanceEntries(h)).toEqual([]);

    // Restore KYC, then fail closed in production with dev provider selected.
    await h.riders.model.updateOne(
      { companyId: 'comp_a', riderId: 'rider_1' },
      { $set: { kycStatus: 'approved' } },
    );
    const providerDown = await errorOf(
      h.service.acceptOffer(
        RIDER,
        offer.advanceId,
        { consentGranted: true },
        {
          now: NOW,
          env: { ...ENV, NODE_ENV: 'production', RIDE_ADVANCE_PROVIDER: 'dev' },
        },
      ),
    );
    expect(providerDown.status).toBe(503);
    expect(providerDown.body).toMatchObject({
      code: 'RIDE_ADVANCE_PROVIDER_UNAVAILABLE',
      reasonCode: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
    });
    expect(h.advances.rows[0]).toMatchObject({ status: 'offered' });
    expect(h.advances.rows[0].acceptLockToken).toBeUndefined();
    expect(advanceEntries(h)).toEqual([]);

    // Lock was released, so a valid accept succeeds afterwards.
    const accepted = await h.service.acceptOffer(
      RIDER,
      offer.advanceId,
      { consentGranted: true },
      { now: NOW, env: ENV },
    );
    expect(accepted.status).toBe('active');
    expect(accepted.ledgerReconciled).toBe(true);
  });

  it('repays installments by payout deduction, reconciles to the ledger and marks the advance repaid', async () => {
    const h = setup();
    await seedRider(h);
    await seedEarnings(h, 100_000);
    const { accepted } = await createAcceptedStandardAdvance(h);
    // Extra settled earnings make the payable balance ample for deductions.
    await seedEarnings(h, 30_000, 'ride_extra');
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).payablePaise).toBe(130_000);

    const first = await h.service.repayInstallment(
      RIDER,
      accepted.advanceId,
      { rail: 'payout_deduction' },
      { now: NOW, env: ENV },
    );
    expect(first).toMatchObject({
      status: 'active',
      repaidPaise: 5_250,
      outstandingPaise: 15_750,
      ledgerReconciled: true,
      nextInstallmentDueAt: new Date(NOW.getTime() + 14 * 86_400_000).toISOString(),
    });
    expect(first.installments[0]).toMatchObject({
      installmentId: `${accepted.advanceId}:i1`,
      status: 'paid',
      rail: 'payout_deduction',
      amountPaise: 5_250,
      attempts: 1,
    });
    expect(first.installments[0].ledgerEntryId).toMatch(/^mle_/);
    expect(first.repayments).toHaveLength(1);
    expect(first.repayments[0]).toMatchObject({
      installmentId: `${accepted.advanceId}:i1`,
      amountPaise: 5_250,
      rail: 'payout_deduction',
    });
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).payablePaise).toBe(124_750);
    const repayEntries = advanceEntries(h).filter((e) => e.type === 'advance_repayment');
    expect(repayEntries).toHaveLength(1);
    expect(repayEntries[0]).toMatchObject({
      amountPaise: -5_250,
      referenceType: 'advance',
      referenceId: `${accepted.advanceId}:${accepted.advanceId}:i1`,
    });

    // Pay the remaining three installments using the stored rail default.
    let latest = first;
    for (let i = 0; i < 3; i += 1) {
      latest = await h.service.repayInstallment(RIDER, accepted.advanceId, {}, { now: NOW, env: ENV });
    }
    expect(latest).toMatchObject({
      status: 'repaid',
      repaidPaise: 21_000,
      outstandingPaise: 0,
      ledgerReconciled: true,
      repaidAt: NOW.toISOString(),
    });
    expect(latest.installments.every((i: any) => i.status === 'paid')).toBe(true);
    expect(latest.repayments).toHaveLength(4);
    expect(latest.repayments.reduce((sum: number, r: any) => sum + r.amountPaise, 0)).toBe(21_000);
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).payablePaise).toBe(109_000);
    const allEntries = advanceEntries(h);
    expect(allEntries.filter((e) => e.type === 'advance_repayment')).toHaveLength(4);
    expect(
      allEntries
        .filter((e) => e.type === 'advance_repayment')
        .reduce((sum, e) => sum + e.amountPaise, 0),
    ).toBe(-21_000);
    expect(h.advances.rows[0]).toMatchObject({
      status: 'repaid',
      open: false,
      repaidPaise: 21_000,
      outstandingPaise: 0,
    });
    expect(h.audit.write).toHaveBeenCalled();

    const again = await errorOf(
      h.service.repayInstallment(RIDER, accepted.advanceId, {}, { now: NOW, env: ENV }),
    );
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('RIDE_ADVANCE_ALREADY_REPAID');
    const overview = await h.service.getOverview(RIDER, { now: NOW, env: ENV });
    expect(overview.activeAdvance).toBeUndefined();
    expect(overview.eligible).toBe(true);
    expect(overview.advances[0]).toMatchObject({ status: 'repaid', ledgerReconciled: true });
  });

  it('handles insufficient payable, UPI mandate collection/offset entries and mandate approval', async () => {
    const h = setup();
    await seedRider(h);
    await seedEarnings(h, 100_000);
    const { accepted } = await createAcceptedStandardAdvance(h);
    // Drain settled payable to zero via an unrelated payout entry.
    await h.ledger.postEntry({
      companyId: 'comp_a',
      riderId: 'rider_1',
      type: 'payout',
      amountPaise: -100_000,
      referenceType: 'payout',
      referenceId: 'payout_drain',
      occurredAt: NOW,
      now: NOW,
    });
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).payablePaise).toBe(0);

    const insufficient = await errorOf(
      h.service.repayInstallment(
        RIDER,
        accepted.advanceId,
        { rail: 'payout_deduction' },
        { now: NOW, env: ENV },
      ),
    );
    expect(insufficient.status).toBe(422);
    expect(insufficient.body).toMatchObject({
      code: 'RIDE_ADVANCE_INSUFFICIENT_BALANCE',
      reasonCode: 'INSUFFICIENT_PAYABLE_BALANCE',
      availablePaise: 0,
      requiredPaise: 5_250,
    });
    expect(h.advances.rows[0]).toMatchObject({ repaidPaise: 0, outstandingPaise: 21_000 });
    expect(advanceEntries(h).filter((e) => e.type === 'advance_repayment')).toHaveLength(0);

    // Captain chooses the UPI mandate rail: provider collects externally, ledger pair is neutral.
    const viaMandate = await h.service.repayInstallment(
      RIDER,
      accepted.advanceId,
      { rail: 'upi_mandate' },
      { now: NOW, env: ENV },
    );
    expect(viaMandate).toMatchObject({
      status: 'active',
      repaidPaise: 5_250,
      outstandingPaise: 15_750,
      ledgerReconciled: true,
    });
    expect(viaMandate.mandate).toMatchObject({ provider: 'dev', status: 'active' });
    expect(viaMandate.installments[0]).toMatchObject({
      status: 'paid',
      rail: 'upi_mandate',
      amountPaise: 5_250,
    });
    expect(viaMandate.installments[0].providerReference).toMatch(/^dev_repay_/);
    expect(viaMandate.repayments[0]).toMatchObject({ rail: 'upi_mandate' });
    expect(viaMandate.repayments[0].ledgerOffsetEntryId).toMatch(/^mle_/);
    const mandateEntries = advanceEntries(h).filter((e) =>
      [ 'advance_repayment', 'adjustment' ].includes(e.type),
    );
    expect(mandateEntries).toHaveLength(2);
    expect(mandateEntries.map((e) => [e.type, e.amountPaise])).toEqual(
      expect.arrayContaining([
        ['advance_repayment', -5_250],
        ['adjustment', 5_250],
      ]),
    );
    const balance = await h.ledger.getBalance('comp_a', 'rider_1');
    expect(balance).toMatchObject({ payablePaise: 0, duesPaise: 0, signedBalancePaise: 0 });

    // Accepting an advance directly on the UPI mandate rail sets up the mandate up front.
    const h2 = setup();
    await seedRider(h2);
    await seedEarnings(h2, 100_000);
    const mandateAdvance = await createAcceptedStandardAdvance(h2, {
      repaymentMethod: 'upi_mandate',
      idempotencyKey: 'mandate_offer',
    });
    expect(mandateAdvance.accepted.repaymentMethod).toBe('upi_mandate');
    expect(mandateAdvance.accepted.mandate).toMatchObject({
      provider: 'dev',
      status: 'active',
      live: false,
      devMode: true,
    });
    expect(mandateAdvance.accepted.mandate.providerReference).toMatch(/^dev_mandate_/);
    expect(mandateAdvance.accepted.ledgerReconciled).toBe(true);
  });

  it('collects due installments automatically on tick, respects the feature flag and bounds UPI retries', async () => {
    const h = setup();
    await seedRider(h);
    await seedEarnings(h, 100_000);
    const { accepted } = await createAcceptedStandardAdvance(h);
    await seedEarnings(h, 30_000, 'ride_extra');

    const early = await h.service.runDueCollection(new Date(NOW.getTime() + 86_400_000), ENV);
    expect(early.checked).toBe(0);
    const disabled = await h.service.runDueCollection(
      new Date(NOW.getTime() + 8 * 86_400_000),
      { ...ENV, RIDES_RIDER_ADVANCES_ENABLED: 'false' },
    );
    expect(disabled).toEqual({ expiredOffers: 0, checked: 0, collected: 0, failed: 0 });

    const due = await h.service.runDueCollection(new Date(NOW.getTime() + 8 * 86_400_000), ENV);
    expect(due).toMatchObject({ checked: 1, collected: 1, failed: 0 });
    const afterTick = await h.service.getAdvance(RIDER, accepted.advanceId, {
      now: new Date(NOW.getTime() + 8 * 86_400_000),
      env: ENV,
    });
    expect(afterTick).toMatchObject({
      status: 'active',
      repaidPaise: 5_250,
      outstandingPaise: 15_750,
      ledgerReconciled: true,
    });
    expect(afterTick.installments[0]).toMatchObject({
      status: 'paid',
      rail: 'payout_deduction',
      attempts: 1,
    });
    expect((await h.ledger.getBalance('comp_a', 'rider_1')).payablePaise).toBe(124_750);

    // UPI mandate failure attempts are bounded and become 'failed' (manual repay only).
    const failingProvider = {
      describe: () => ({ ok: true, selected: 'dev', provider: 'stub', live: false, devMode: true, timeoutMs: 1000 }),
      setupMandate: async (input: any) => ({
        provider: 'stub',
        providerReference: `stub_mandate_${input.advanceId}`,
        status: 'active',
        live: false,
        devMode: true,
        disclosure: 'stub mandate',
      }),
      disburseAdvance: async (input: any) => ({
        provider: 'stub',
        providerReference: `stub_adv_${input.advanceId}`,
        status: 'disbursed',
        live: false,
        devMode: true,
        disclosure: 'stub disbursement',
      }),
      collectRepayment: jest.fn(async () => ({
        provider: 'stub',
        status: 'failed',
        failureReason: 'MANDATE_INSUFFICIENT_FUNDS',
        live: false,
        devMode: true,
        disclosure: 'stub repayment',
      })),
    };
    const h2 = setup(failingProvider);
    await seedRider(h2);
    await seedEarnings(h2, 100_000);
    const { accepted: upiAdvance } = await createAcceptedStandardAdvance(h2, {
      repaymentMethod: 'upi_mandate',
      idempotencyKey: 'upi_ticker_offer',
    });
    const atDue = new Date(NOW.getTime() + 8 * 86_400_000);
    const firstFail = await h2.service.runDueCollection(atDue, ENV);
    expect(firstFail).toMatchObject({ checked: 1, collected: 0, failed: 1 });
    let row = await h2.service.getAdvance(RIDER, upiAdvance.advanceId, { now: atDue, env: ENV });
    expect(row).toMatchObject({ status: 'overdue', repaidPaise: 0, outstandingPaise: 21_000 });
    expect(row.installments[0]).toMatchObject({
      status: 'overdue',
      attempts: 1,
      failureReason: 'MANDATE_INSUFFICIENT_FUNDS',
    });
    expect(row.ledgerReconciled).toBe(true);
    const secondFail = await h2.service.runDueCollection(
      new Date(atDue.getTime() + 60_000),
      ENV,
    );
    expect(secondFail).toMatchObject({ checked: 1, collected: 0, failed: 1 });
    row = await h2.service.getAdvance(RIDER, upiAdvance.advanceId, {
      now: new Date(atDue.getTime() + 60_000),
      env: ENV,
    });
    expect(row.status).toBe('overdue');
    expect(row.installments[0]).toMatchObject({
      status: 'failed',
      attempts: 2,
      failureReason: 'MANDATE_INSUFFICIENT_FUNDS',
    });
    expect(row.ledgerReconciled).toBe(true);
    const skipped = await h2.service.runDueCollection(
      new Date(atDue.getTime() + 120_000),
      ENV,
    );
    expect(skipped).toMatchObject({ checked: 0, collected: 0, failed: 0 });
    expect(failingProvider.collectRepayment).toHaveBeenCalledTimes(2);
    expect(advanceEntries(h2).filter((e) => e.type === 'advance_repayment')).toEqual([]);
  });
});

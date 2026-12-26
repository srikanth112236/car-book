import {
  RIDE_ADVANCE_DEFAULTS,
  RIDE_ADVANCE_DISCLOSURE_VERSION,
  RIDE_ADVANCE_ENV,
  RIDE_ADVANCE_OPEN_STATUSES,
  buildRideAdvanceDisclosures,
  buildRideAdvanceQuote,
  buildRideAdvanceSchedule,
  computeAdvanceRepaymentId,
  deterministicRideAdvanceId,
  evaluateRideAdvanceEligibility,
  isAdvanceOfferExpired,
  nextUnpaidAdvanceInstallment,
  normalizeRideAdvanceConsent,
  normalizeRideAdvanceRepaymentMethod,
  reconcileAdvanceWithLedger,
  resolveRideAdvanceConfig,
  splitAdvanceInstallments,
} from './ride-advance.rules';

const NOW = new Date('2026-12-22T07:00:00.000Z');
const CONFIG = resolveRideAdvanceConfig({});
const RIDER = { riderId: 'rider_1', status: 'active', kycStatus: 'approved' };

function errorResponse(fn: () => any): any {
  try {
    fn();
  } catch (error: any) {
    return error?.getResponse?.() ?? {};
  }
  return null;
}

describe('captain advance rules (P2.3)', () => {
  it('resolves config defaults, clamps env bounds and keeps max >= min', () => {
    expect(RIDE_ADVANCE_DEFAULTS).toMatchObject({
      minAmountPaise: 50_000,
      maxAmountPaise: 500_000,
      earningsBps: 5_000,
      lookbackDays: 30,
      feeBps: 500,
      installments: 4,
      intervalDays: 7,
      offerTtlSeconds: 600,
      maxCollectionAttempts: 3,
    });
    expect(CONFIG).toMatchObject({
      minAmountPaise: 50_000,
      maxAmountPaise: 500_000,
      earningsBps: 5_000,
      lookbackDays: 30,
      feeBps: 500,
      installments: 4,
      intervalDays: 7,
      offerTtlSeconds: 600,
      maxCollectionAttempts: 3,
      tickIntervalMs: 900_000,
    });
    const clamped = resolveRideAdvanceConfig({
      [RIDE_ADVANCE_ENV.minAmountPaise]: '999999999',
      [RIDE_ADVANCE_ENV.maxAmountPaise]: '1',
      [RIDE_ADVANCE_ENV.feeBps]: '-50',
      [RIDE_ADVANCE_ENV.installments]: '999',
      [RIDE_ADVANCE_ENV.lookbackDays]: '0',
      [RIDE_ADVANCE_ENV.maxCollectionAttempts]: '100',
    });
    expect(clamped.minAmountPaise).toBe(10_000_000);
    expect(clamped.maxAmountPaise).toBe(clamped.minAmountPaise);
    expect(clamped.feeBps).toBe(0);
    expect(clamped.installments).toBe(24);
    expect(clamped.lookbackDays).toBe(1);
    expect(clamped.maxCollectionAttempts).toBe(10);
  });

  it('computes flat-fee quotes and largest-remainder installment allocation', () => {
    expect(splitAdvanceInstallments(21_000, 4)).toEqual([5_250, 5_250, 5_250, 5_250]);
    expect(splitAdvanceInstallments(10_001, 4)).toEqual([2_501, 2_500, 2_500, 2_500]);
    expect(splitAdvanceInstallments(100, 3)).toEqual([34, 33, 33]);
    const quote = buildRideAdvanceQuote({ principalPaise: 50_000, config: CONFIG });
    expect(quote).toMatchObject({
      principalPaise: 50_000,
      feeBps: 500,
      feePaise: 2_500,
      totalRepayablePaise: 52_500,
      installmentCount: 4,
      installmentAmountsPaise: [13_125, 13_125, 13_125, 13_125],
    });
    const schedule = buildRideAdvanceSchedule({
      advanceId: 'adv_1',
      quote,
      acceptedAt: NOW,
      intervalDays: 7,
    });
    expect(schedule).toHaveLength(4);
    expect(schedule.map((row) => row.installmentId)).toEqual([
      'adv_1:i1',
      'adv_1:i2',
      'adv_1:i3',
      'adv_1:i4',
    ]);
    expect(schedule.map((row) => row.dueAt.toISOString())).toEqual([
      '2026-12-29T07:00:00.000Z',
      '2027-01-05T07:00:00.000Z',
      '2027-01-12T07:00:00.000Z',
      '2027-01-19T07:00:00.000Z',
    ]);
    expect(schedule.every((row) => row.status === 'pending' && row.attempts === 0)).toBe(true);
    const disclosures = buildRideAdvanceDisclosures({ quote, config: CONFIG });
    expect(disclosures.map((d) => d.code)).toEqual([
      'fee_and_repayment',
      'repayment_authorization',
      'lender_and_kyc',
      'consent_and_grievance',
    ]);
    expect(disclosures[0].text).toContain('5.00%');
    expect(disclosures[0].text).toContain('INR 525.00');
    expect(disclosures[1].text).toContain('payout deduction');
    expect(
      buildRideAdvanceDisclosures({ quote, config: CONFIG, repaymentMethod: 'upi_mandate' })[1].text,
    ).toContain('UPI AutoPay mandate');
  });

  it('evaluates eligibility from lookback earnings with KYC/status/open/blocked gates', () => {
    const base = evaluateRideAdvanceEligibility({
      rider: RIDER,
      compliance: { blocked: false },
      lookbackEarningsPaise: 200_000,
      config: CONFIG,
      now: NOW,
    });
    expect(base).toMatchObject({
      eligible: true,
      blockers: [],
      maxEligiblePaise: 100_000,
      minAmountPaise: 50_000,
      maxAmountPaise: 500_000,
      lookbackEarningsPaise: 200_000,
      earningsBps: 5_000,
      feeBps: 500,
      asOf: NOW.toISOString(),
    });
    // Capped by max amount.
    expect(
      evaluateRideAdvanceEligibility({
        rider: RIDER,
        lookbackEarningsPaise: 9_000_000,
        config: CONFIG,
        now: NOW,
      }).maxEligiblePaise,
    ).toBe(500_000);
    // Below min -> ineligible with blocker.
    expect(
      evaluateRideAdvanceEligibility({
        rider: RIDER,
        lookbackEarningsPaise: 80_000,
        config: CONFIG,
        now: NOW,
      }),
    ).toMatchObject({ eligible: false, blockers: ['BELOW_MIN_ELIGIBILITY'], maxEligiblePaise: 0 });
    const blocked = evaluateRideAdvanceEligibility({
      rider: { status: 'suspended', kycStatus: 'pending' },
      compliance: { blocked: true },
      hasOtherOpenAdvance: true,
      lookbackEarningsPaise: 200_000,
      config: CONFIG,
      now: NOW,
    });
    expect(blocked.eligible).toBe(false);
    expect(blocked.blockers).toEqual([
      'RIDER_NOT_ACTIVE',
      'KYC_NOT_APPROVED',
      'COMPLIANCE_BLOCKED',
      'ADVANCE_ALREADY_OPEN',
    ]);
    expect(
      evaluateRideAdvanceEligibility({
        rider: null,
        lookbackEarningsPaise: 200_000,
        config: CONFIG,
        now: NOW,
      }).blockers,
    ).toContain('RIDER_NOT_FOUND');
  });

  it('requires literal boolean consent and records version/timestamp', () => {
    const consent = normalizeRideAdvanceConsent({ consentGranted: true }, NOW);
    expect(consent).toEqual({
      granted: true,
      disclosureVersion: RIDE_ADVANCE_DISCLOSURE_VERSION,
      acceptedAt: NOW,
    });
    expect(
      normalizeRideAdvanceConsent({ consentGranted: true, disclosureVersion: 'v9' }, NOW),
    ).toMatchObject({ disclosureVersion: 'v9' });
    for (const payload of [
      {},
      { consentGranted: false },
      { consentGranted: 'true' },
      { consentGranted: 1 },
      null,
      undefined,
    ]) {
      const error = errorResponse(() => normalizeRideAdvanceConsent(payload as any, NOW));
      expect(error.code).toBe('RIDE_ADVANCE_CONSENT_REQUIRED');
      expect(error.reasonCode).toBe('CONSENT_NOT_GRANTED');
    }
  });

  it('normalizes repayment rails, deterministic ids, expiry and next unpaid installment', () => {
    expect(normalizeRideAdvanceRepaymentMethod(undefined)).toBe('payout_deduction');
    expect(normalizeRideAdvanceRepaymentMethod('UPI_MANDATE')).toBe('upi_mandate');
    expect(normalizeRideAdvanceRepaymentMethod('payout_deduction', 'upi_mandate')).toBe(
      'payout_deduction',
    );
    expect(errorResponse(() => normalizeRideAdvanceRepaymentMethod('cash'))).toMatchObject({
      code: 'RIDE_ADVANCE_INVALID',
      reasonCode: 'INVALID_REPAYMENT_METHOD',
    });
    const id1 = deterministicRideAdvanceId({
      companyId: 'comp_a',
      riderId: 'rider_1',
      idempotencyKey: 'key-1',
    });
    const id2 = deterministicRideAdvanceId({
      companyId: 'comp_a',
      riderId: 'rider_1',
      idempotencyKey: 'key-1',
    });
    expect(id1).toMatch(/^adv_[0-9a-f]{24}$/);
    expect(id1).toBe(id2);
    expect(
      computeAdvanceRepaymentId('adv_1', 'adv_1:i1'),
    ).toMatch(/^advrep_[0-9a-f]{20}$/);
    expect(
      isAdvanceOfferExpired(
        { status: 'offered', expiresAt: new Date(NOW.getTime() - 1) },
        NOW,
      ),
    ).toBe(true);
    expect(
      isAdvanceOfferExpired(
        { status: 'offered', expiresAt: new Date(NOW.getTime() + 60_000) },
        NOW,
      ),
    ).toBe(false);
    expect(
      nextUnpaidAdvanceInstallment({
        installments: [
          { installmentId: 'i2', sequence: 2, status: 'pending' },
          { installmentId: 'i1', sequence: 1, status: 'paid' },
        ],
      })?.installmentId,
    ).toBe('i2');
    expect(RIDE_ADVANCE_OPEN_STATUSES).toEqual(['offered', 'active', 'overdue']);
  });

  it('reconciles advance disbursement/repayment entries and detects drift', () => {
    const advance = {
      advanceId: 'adv_1',
      status: 'repaid',
      principalPaise: 10_000,
      totalRepayablePaise: 10_500,
      repaidPaise: 10_500,
      outstandingPaise: 0,
      installments: [
        {
          installmentId: 'adv_1:i1',
          sequence: 1,
          amountPaise: 5_250,
          status: 'paid',
          ledgerEntryId: 'mle_rep1',
        },
        {
          installmentId: 'adv_1:i2',
          sequence: 2,
          amountPaise: 5_250,
          status: 'paid',
          ledgerEntryId: 'mle_rep2',
        },
      ],
    };
    const entries = [
      {
        entryId: 'mle_disb',
        type: 'advance_disbursement',
        amountPaise: 10_000,
        referenceType: 'advance',
        referenceId: 'adv_1',
      },
      {
        entryId: 'mle_pay',
        type: 'payout',
        amountPaise: -10_000,
        referenceType: 'advance',
        referenceId: 'adv_1',
        metadata: { purpose: 'advance_disbursement' },
      },
      {
        entryId: 'mle_rep1',
        type: 'advance_repayment',
        amountPaise: -5_250,
        referenceType: 'advance',
        referenceId: 'adv_1:adv_1:i1',
      },
      {
        entryId: 'mle_rep2',
        type: 'advance_repayment',
        amountPaise: -5_250,
        referenceType: 'advance',
        referenceId: 'adv_1:adv_1:i2',
      },
      {
        entryId: 'mle_other',
        type: 'ride_fare',
        amountPaise: 9_999,
        referenceType: 'advance',
        referenceId: 'adv_other',
      },
      {
        entryId: 'mle_payout_regular',
        type: 'payout',
        amountPaise: -100,
        referenceType: 'advance',
        referenceId: 'adv_1',
        metadata: { purpose: 'instant_payout' },
      },
    ];
    const ok = reconcileAdvanceWithLedger({ advance, entries });
    expect(ok).toMatchObject({
      reconciled: true,
      ledgerDisbursementPaise: 10_000,
      ledgerRepaymentPaise: 10_500,
      paidInstallmentsPaise: 10_500,
      expectedOutstandingPaise: 0,
      issues: [],
    });
    const drifted = reconcileAdvanceWithLedger({
      advance: { ...advance, status: 'active', repaidPaise: 5_250, outstandingPaise: 15_750 },
      entries: entries.filter((entry) => entry.entryId !== 'mle_rep2'),
    });
    expect(drifted.reconciled).toBe(false);
    expect(drifted.issues).toEqual(
      expect.arrayContaining(['INSTALLMENT_MISMATCH', 'MISSING_REPAYMENT_ENTRY:adv_1:i2']),
    );
    const ledgerDrifted = reconcileAdvanceWithLedger({
      advance: { ...advance, status: 'active', repaidPaise: 5_250, outstandingPaise: 15_750 },
      entries: entries.filter(
        (entry) => !['mle_disb', 'mle_pay', 'mle_rep1', 'mle_rep2'].includes(entry.entryId),
      ),
    });
    expect(ledgerDrifted.issues).toEqual(
      expect.arrayContaining([
        'DISBURSEMENT_MISMATCH',
        'DISBURSEMENT_PAYOUT_MISMATCH',
        'REPAYMENT_MISMATCH',
        'MISSING_REPAYMENT_ENTRY:adv_1:i1',
      ]),
    );
  });
});

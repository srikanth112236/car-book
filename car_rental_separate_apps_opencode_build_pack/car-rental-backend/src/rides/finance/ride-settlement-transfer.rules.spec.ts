import { ServiceUnavailableException } from '@nestjs/common';
import {
  RIDE_SETTLEMENT_TRANSFER_INVALID,
  RIDE_TRANSFER_PROVIDER_STATUSES,
  assertRideTransferSettlementGate,
  buildRideSettlementReconciliation,
  buildRideTransferIdempotencyKey,
  canApplyRideTransferProviderStatus,
  decideRideTransferReversal,
  deriveRideSettlementExceptions,
  deterministicRideTransferId,
  evaluateRideTransferRetry,
  normalizeRideTransferProviderLookupStatus,
  normalizeRideTransferProviderStatus,
  planRideSettlementTransfer,
  resolveRideTransferReleaseEvidence,
  rideTransferStatusFromWebhookKind,
} from './ride-settlement-transfer.rules';
import { buildRideSplitIdempotencyKey, buildRideSplitInstruction } from './ride-split.rules';

const NOW = new Date('2026-12-21T07:00:00.000Z');

function buildFinancial(overrides: Record<string, any> = {}): Record<string, any> {
  return {
    companyId: 'comp_a',
    rideId: 'rd_1',
    riderId: 'rider_1',
    currency: 'INR',
    paymentMode: 'online',
    paymentStatus: 'paid',
    paymentReference: 'pay_captured_1',
    fareSubtotalPaise: 10000,
    commissionBasePaise: 10000,
    commissionPaise: 1500,
    riderFareNetPaise: 8500,
    platformFeePaise: 300,
    platformFeeChargePaise: 300,
    platformFeeWaived: false,
    taxPaise: 0,
    passThroughPaise: 0,
    totalChargePaise: 10300,
    ...overrides,
  };
}

function responseOf(fn: () => any): any {
  try {
    fn();
  } catch (error: any) {
    return {
      status: typeof error?.getStatus === 'function' ? error.getStatus() : 0,
      body: typeof error?.getResponse === 'function' ? error.getResponse() : error,
    };
  }
  return null;
}

describe('ride settlement transfer rules (Phase 5.3)', () => {
  it('builds deterministic transfer drafts from the split instruction (no dues / partial offset / dues > rider share / cash)', () => {
    const financial = buildFinancial();
    const noDues = planRideSettlementTransfer({ financial, duesPaise: 0, env: {} });
    expect(noDues.required).toBe(true);
    const draft = noDues.draft!;
    const split = buildRideSplitInstruction({ financial, duesPaise: 0, paymentMode: 'online', paymentId: 'pay_captured_1' });
    expect(draft).toMatchObject({
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      paymentId: 'pay_captured_1',
      paymentMode: 'online',
      currency: 'INR',
      fareSubtotalPaise: 10000,
      commissionPaise: 1500,
      platformFeeChargePaise: 300,
      taxPaise: 0,
      passThroughPaise: 0,
      grossChargePaise: 10300,
      riderSharePaise: 8500,
      priorDuesPaise: 0,
      duesOffsetPaise: 0,
      platformSharePaise: 1800,
      riderTransferPaise: 8500,
      remainingDuesPaise: 0,
      settlementMode: 'disabled',
    });
    expect(draft.idempotencyKey).toBe(split.idempotencyKey);
    expect(draft.instructionId).toBe(split.instructionId);
    expect(draft.transferId).toMatch(/^stf_[a-f0-9]{24}$/);
    expect(draft.transferId).toBe(
      deterministicRideTransferId({
        companyId: 'comp_a',
        rideId: 'rd_1',
        riderId: 'rider_1',
        paymentId: 'pay_captured_1',
        paymentMode: 'online',
      }),
    );
    expect(draft.idempotencyKey).toBe(
      buildRideTransferIdempotencyKey({
        companyId: 'comp_a',
        rideId: 'rd_1',
        riderId: 'rider_1',
        paymentId: 'pay_captured_1',
        paymentMode: 'online',
      }),
    );
    expect(draft.idempotencyKey).toBe(
      buildRideSplitIdempotencyKey({
        companyId: 'comp_a',
        rideId: 'rd_1',
        riderId: 'rider_1',
        paymentId: 'pay_captured_1',
        paymentMode: 'online',
      }),
    );
    expect(draft.disclosure).toContain('never mark paid');
    // Deterministic independent of dues.
    expect(planRideSettlementTransfer({ financial, duesPaise: 2000, env: {} }).draft!.transferId).toBe(
      draft.transferId,
    );

    const partial = planRideSettlementTransfer({ financial, duesPaise: 2000, env: {} }).draft!;
    expect(partial).toMatchObject({
      priorDuesPaise: 2000,
      duesOffsetPaise: 2000,
      platformSharePaise: 3800,
      riderTransferPaise: 6500,
      remainingDuesPaise: 0,
    });
    expect(partial.platformSharePaise + partial.riderTransferPaise).toBe(
      partial.grossChargePaise - partial.taxPaise - partial.passThroughPaise,
    );

    const duesHigher = planRideSettlementTransfer({ financial, duesPaise: 20000, env: {} });
    expect(duesHigher.required).toBe(false);
    expect(duesHigher.reasonCode).toBe('ZERO_RIDER_TRANSFER');
    expect(duesHigher.draft).toBeUndefined();

    const cash = planRideSettlementTransfer({
      financial: buildFinancial({ paymentMode: 'cash', paymentReference: undefined }),
      duesPaise: 0,
      env: {},
    });
    expect(cash.required).toBe(false);
    expect(cash.reasonCode).toBe('NOT_GATEWAY_SPLIT');

    const companyQr = planRideSettlementTransfer({
      financial: buildFinancial({ rideId: 'rd_2', paymentMode: 'company_qr', paymentReference: 'qr_pay_1' }),
      duesPaise: 500,
      env: {},
    });
    expect(companyQr.required).toBe(true);
    expect(companyQr.draft).toMatchObject({
      paymentMode: 'company_qr',
      duesOffsetPaise: 500,
      platformSharePaise: 2300,
      riderTransferPaise: 8000,
    });
  });

  it('validates split input through the Phase 5.2 builder and rejects unpaid/invalid snapshots', () => {
    const invalid = responseOf(() =>
      planRideSettlementTransfer({ financial: buildFinancial({ paymentStatus: 'pending' }), env: {} }),
    );
    expect(invalid).toMatchObject({ status: 400 });
    expect(invalid.body.code).toBe('RIDE_SPLIT_INSTRUCTION_INVALID');

    const mismatch = responseOf(() =>
      planRideSettlementTransfer({
        financial: buildFinancial({ totalChargePaise: 9999 }),
        env: {},
      }),
    );
    expect(mismatch.status).toBe(400);
  });

  it('normalizes provider transfer statuses and lookup statuses', () => {
    expect(normalizeRideTransferProviderStatus('created')).toBe('on_hold');
    expect(normalizeRideTransferProviderStatus('PENDING')).toBe('on_hold');
    expect(normalizeRideTransferProviderStatus('processing')).toBe('processing');
    expect(normalizeRideTransferProviderStatus('in_transit')).toBe('processing');
    expect(normalizeRideTransferProviderStatus('processed')).toBe('paid');
    expect(normalizeRideTransferProviderStatus('settled')).toBe('paid');
    expect(normalizeRideTransferProviderStatus('failed')).toBe('failed');
    expect(normalizeRideTransferProviderStatus('rejected')).toBe('failed');
    expect(normalizeRideTransferProviderStatus('reversed')).toBe('reversed');
    expect(normalizeRideTransferProviderStatus('cancelled')).toBe('cancelled');
    expect(normalizeRideTransferProviderStatus('weird')).toBeUndefined();
    expect(normalizeRideTransferProviderStatus('')).toBeUndefined();
    expect(normalizeRideTransferProviderLookupStatus('not_found')).toBe('not_found');
    expect(normalizeRideTransferProviderLookupStatus('paid')).toBe('paid');
    expect(RIDE_TRANSFER_PROVIDER_STATUSES).toContain('not_found');
    expect(rideTransferStatusFromWebhookKind('transfer_created')).toBe('on_hold');
    expect(rideTransferStatusFromWebhookKind('transfer_processing')).toBe('processing');
    expect(rideTransferStatusFromWebhookKind('transfer_processed')).toBe('paid');
    expect(rideTransferStatusFromWebhookKind('transfer_failed')).toBe('failed');
    expect(rideTransferStatusFromWebhookKind('transfer_reversed')).toBe('reversed');
    expect(rideTransferStatusFromWebhookKind('transfer_cancelled')).toBe('cancelled');
    expect(rideTransferStatusFromWebhookKind('captured')).toBeUndefined();
  });

  it('resolves release evidence only from verified completion or drop OTP', () => {
    expect(resolveRideTransferReleaseEvidence({ ride: { status: 'in_progress' } }).verified).toBe(false);
    expect(
      resolveRideTransferReleaseEvidence({
        ride: { status: 'in_progress', dropOtpVerifiedAt: NOW.toISOString() },
      }),
    ).toMatchObject({ verified: true, evidence: 'drop_otp' });
    expect(
      resolveRideTransferReleaseEvidence({
        ride: { status: 'in_progress', arrival: { drop: { otpVerifiedAt: NOW } } },
      }),
    ).toMatchObject({ verified: true, evidence: 'drop_otp' });
    expect(resolveRideTransferReleaseEvidence({ ride: { status: 'completed' } })).toMatchObject({
      verified: true,
      evidence: 'completion',
    });
    expect(resolveRideTransferReleaseEvidence({ ride: { completedAt: NOW } })).toMatchObject({
      verified: true,
      evidence: 'completion',
    });
    expect(
      resolveRideTransferReleaseEvidence({ completionVerified: true, dropOtpVerifiedAt: NOW }),
    ).toMatchObject({ verified: true, evidence: 'completion' });
    expect(
      resolveRideTransferReleaseEvidence({ dropOtpVerifiedAt: NOW.toISOString() }),
    ).toMatchObject({ verified: true, evidence: 'drop_otp' });
    expect(resolveRideTransferReleaseEvidence({})).toEqual({ verified: false });
  });

  it('never allows a blind retry: provider status check required before retry and paid is reconciled, not re-released', () => {
    expect(evaluateRideTransferRetry({ status: 'on_hold' })).toEqual({
      allowed: true,
      action: 'release',
    });
    expect(evaluateRideTransferRetry({ status: 'failed' })).toMatchObject({
      allowed: false,
      reasonCode: 'PROVIDER_STATUS_CHECK_REQUIRED',
    });
    expect(
      evaluateRideTransferRetry({ status: 'on_hold', priorAttempt: true, providerStatusChecked: false }),
    ).toMatchObject({ allowed: false, reasonCode: 'PROVIDER_STATUS_CHECK_REQUIRED' });
    expect(
      evaluateRideTransferRetry({
        status: 'failed',
        providerStatusChecked: true,
        providerStatus: 'paid',
      }),
    ).toMatchObject({ allowed: false, action: 'reconcile_paid' });
    expect(
      evaluateRideTransferRetry({
        status: 'failed',
        providerStatusChecked: true,
        providerStatus: 'processing',
      }),
    ).toMatchObject({ allowed: false, action: 'reconcile_processing' });
    expect(
      evaluateRideTransferRetry({
        status: 'failed',
        providerStatusChecked: true,
        providerStatus: 'not_found',
      }),
    ).toMatchObject({ allowed: false, action: 'recreate_after_not_found' });
    expect(
      evaluateRideTransferRetry({
        status: 'failed',
        providerStatusChecked: true,
        providerStatus: 'failed',
      }),
    ).toMatchObject({ allowed: true, action: 'query_then_release' });
    expect(
      evaluateRideTransferRetry({
        status: 'failed',
        providerStatusChecked: true,
        providerStatus: 'on_hold',
      }),
    ).toMatchObject({ allowed: true, action: 'query_then_release' });
    expect(
      evaluateRideTransferRetry({
        status: 'failed',
        providerStatusChecked: true,
        providerStatus: 'reversed',
      }),
    ).toMatchObject({ action: 'reconcile_terminal' });
    for (const terminal of ['paid', 'processing', 'reversed', 'cancelled'] as const) {
      expect(evaluateRideTransferRetry({ status: terminal }).allowed).toBe(false);
    }
  });

  it('locks status transition safety and reversal decisions', () => {
    expect(canApplyRideTransferProviderStatus('on_hold', 'processing')).toBe(true);
    expect(canApplyRideTransferProviderStatus('processing', 'paid')).toBe(true);
    expect(canApplyRideTransferProviderStatus('processing', 'on_hold')).toBe(false);
    expect(canApplyRideTransferProviderStatus('paid', 'failed')).toBe(false);
    expect(canApplyRideTransferProviderStatus('paid', 'reversed')).toBe(true);
    expect(canApplyRideTransferProviderStatus('reversed', 'paid')).toBe(false);
    expect(canApplyRideTransferProviderStatus('cancelled', 'processing')).toBe(false);

    expect(decideRideTransferReversal({ status: 'paid', refundPaise: 10300, paidPaise: 10300 })).toEqual({
      action: 'reverse',
    });
    expect(decideRideTransferReversal({ status: 'paid', refundPaise: 5000, paidPaise: 10300 })).toEqual({
      action: 'partial_exception',
      reasonCode: 'PARTIAL_REFUND_AFTER_TRANSFER',
    });
    expect(decideRideTransferReversal({ status: 'paid', cancelled: true, refundPaise: 0, paidPaise: 10300 })).toEqual({
      action: 'partial_exception',
      reasonCode: 'CANCELLED_WITHOUT_REFUND_AFTER_TRANSFER',
    });
    expect(decideRideTransferReversal({ status: 'on_hold', cancelled: true })).toEqual({ action: 'cancel' });
    expect(decideRideTransferReversal({ status: 'on_hold', refundPaise: 100 })).toEqual({ action: 'cancel' });
    expect(decideRideTransferReversal({ status: 'on_hold' })).toEqual({ action: 'none' });
    expect(decideRideTransferReversal({ status: 'failed', refundPaise: 100 })).toEqual({
      action: 'query_then_cancel',
    });
    expect(decideRideTransferReversal({ status: 'processing', refundPaise: 100 })).toEqual({
      action: 'query_then_reverse',
    });
    expect(decideRideTransferReversal({ status: 'reversed', refundPaise: 100 })).toEqual({ action: 'replay' });
    expect(decideRideTransferReversal({ status: 'cancelled', cancelled: true })).toEqual({ action: 'replay' });
  });

  it('fails closed on the production split settlement gate and allows non-prod dev modes', () => {
    expect(assertRideTransferSettlementGate({})).toBe('disabled');
    expect(
      assertRideTransferSettlementGate({
        NODE_ENV: 'development',
        RIDES_SETTLEMENT_MODE: 'route_split',
      }),
    ).toBe('route_split');

    const prodDisabled = responseOf(() =>
      assertRideTransferSettlementGate({ NODE_ENV: 'production' }),
    );
    expect(prodDisabled.status).toBe(503);
    expect(prodDisabled.body).toMatchObject({
      code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
      reasonCode: 'SPLIT_SETTLEMENT_MODE_REQUIRED',
    });

    const prodPrepaid = responseOf(() =>
      assertRideTransferSettlementGate({
        NODE_ENV: 'production',
        RIDES_SETTLEMENT_MODE: 'prepaid_direct',
      }),
    );
    expect(prodPrepaid.status).toBe(503);
    expect(prodPrepaid.body.reasonCode).toBe('SPLIT_SETTLEMENT_MODE_REQUIRED');

    const prodNoFlag = responseOf(() =>
      assertRideTransferSettlementGate({
        NODE_ENV: 'production',
        RIDES_SETTLEMENT_MODE: 'route_split',
        RIDES_ROUTE_ELIGIBILITY_REF: 'route_ref_1',
      }),
    );
    expect(prodNoFlag.status).toBe(503);
    expect(prodNoFlag.body.reasonCode).toBe('SPLIT_SETTLEMENT_FLAG_DISABLED');

    const prodNoRef = responseOf(() =>
      assertRideTransferSettlementGate({
        NODE_ENV: 'production',
        RIDES_SETTLEMENT_MODE: 'route_split',
        RIDES_SPLIT_SETTLEMENT_ENABLED: 'true',
      }),
    );
    expect(prodNoRef.status).toBe(503);
    expect(prodNoRef.body.reasonCode).toBe('ROUTE_ELIGIBILITY_REF_REQUIRED');

    expect(
      assertRideTransferSettlementGate({
        NODE_ENV: 'production',
        RIDES_SETTLEMENT_MODE: 'route_split',
        RIDES_SPLIT_SETTLEMENT_ENABLED: 'true',
        RIDES_ROUTE_ELIGIBILITY_REF: 'route_ref_1',
      }),
    ).toBe('route_split');
  });

  it('derives admin exceptions and reconciles transfers vs financials and settlement_payout ledger entries', () => {
    const baseTransfer = {
      transferId: 'stf_1',
      companyId: 'comp_a',
      rideId: 'rd_1',
      riderId: 'rider_1',
      paymentMode: 'online',
      fareSubtotalPaise: 10000,
      commissionPaise: 1500,
      platformFeeChargePaise: 300,
      taxPaise: 0,
      passThroughPaise: 0,
      grossChargePaise: 10300,
      duesOffsetPaise: 2000,
      platformSharePaise: 3800,
      riderTransferPaise: 6500,
      status: 'paid',
      createdAt: NOW,
      updatedAt: NOW,
    };
    const financial = {
      companyId: 'comp_a',
      rideId: 'rd_1',
      paymentStatus: 'paid',
      paymentMode: 'online',
      fareSubtotalPaise: 10000,
      commissionPaise: 1500,
      platformFeeChargePaise: 300,
      taxPaise: 0,
      passThroughPaise: 0,
      totalChargePaise: 10300,
    };
    const ledger = [
      {
        entryId: 'mle_1',
        companyId: 'comp_a',
        rideId: 'rd_1',
        riderId: 'rider_1',
        type: 'settlement_payout',
        amountPaise: -6500,
        referenceType: 'settlement',
        referenceId: 'stf_1',
      },
    ];
    expect(
      deriveRideSettlementExceptions({
        companyId: 'comp_a',
        transfers: [baseTransfer],
        financialByRide: { rd_1: financial },
        ledgerEntries: ledger,
        now: NOW,
      }),
    ).toEqual([]);
    const recon = buildRideSettlementReconciliation({
      companyId: 'comp_a',
      periodFrom: new Date(NOW.getTime() - 3600_000),
      periodTo: new Date(NOW.getTime() + 3600_000),
      transfers: [baseTransfer],
      financialByRide: { rd_1: financial },
      ledgerEntries: ledger,
      now: NOW,
    });
    expect(recon).toMatchObject({
      matchedCount: 1,
      exceptionCount: 0,
      totalCommissionPaise: 1500,
      totalPlatformFeePaise: 300,
      totalDuesOffsetPaise: 2000,
      totalRiderTransferPaise: 6500,
      ledgerDriftPaise: 0,
    });

    const failedTransfer = {
      ...baseTransfer,
      transferId: 'stf_2',
      rideId: 'rd_2',
      status: 'failed',
      failureReason: 'HTTP_503:DOWN',
      releaseBlockedReason: 'KYC_NOT_VERIFIED',
      createdAt: NOW,
    };
    const exceptions = deriveRideSettlementExceptions({
      companyId: 'comp_a',
      transfers: [baseTransfer, failedTransfer],
      financialByRide: { rd_1: financial },
      ledgerEntries: ledger,
      now: NOW,
    });
    expect(exceptions.map((entry) => entry.type).sort()).toEqual([
      'TRANSFER_FAILED',
      'TRANSFER_RELEASE_BLOCKED',
    ]);
    expect(new Set(exceptions.map((entry) => entry.exceptionId)).size).toBe(2);
    expect(exceptions.find((entry) => entry.type === 'TRANSFER_FAILED')).toMatchObject({
      severity: 'high',
      transferId: 'stf_2',
      rideId: 'rd_2',
      expectedPaise: 6500,
    });

    // Missing ledger entry gives negative drift signalled to finance.
    const mismatchRecon = buildRideSettlementReconciliation({
      companyId: 'comp_a',
      periodFrom: new Date(NOW.getTime() - 3600_000),
      periodTo: new Date(NOW.getTime() + 3600_000),
      transfers: [baseTransfer],
      financialByRide: { rd_1: { ...financial, commissionPaise: 1400 } },
      ledgerEntries: [],
      now: NOW,
    });
    expect(mismatchRecon.exceptionCount).toBeGreaterThan(0);
    expect(mismatchRecon.ledgerDriftPaise).toBe(-6500);
    expect(mismatchRecon.matchedCount).toBe(0);

    const invalidPeriod = responseOf(() =>
      buildRideSettlementReconciliation({
        companyId: 'comp_a',
        periodFrom: NOW,
        periodTo: new Date(NOW.getTime() - 1000),
        transfers: [],
        ledgerEntries: [],
      }),
    );
    expect(invalidPeriod.status).toBe(400);
    expect(invalidPeriod.body.code).toBe(RIDE_SETTLEMENT_TRANSFER_INVALID);
  });

  it('exposes typed gate errors as ServiceUnavailableException', () => {
    let caught: any = null;
    try {
      assertRideTransferSettlementGate({ NODE_ENV: 'production' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ServiceUnavailableException);
  });
});

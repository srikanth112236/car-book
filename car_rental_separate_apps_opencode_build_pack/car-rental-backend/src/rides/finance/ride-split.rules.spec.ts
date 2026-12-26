import { BadRequestException } from '@nestjs/common';
import { RIDE_PAYMENT_MODES } from '../contracts/ride-domain';
import {
  RIDE_FINANCIAL_SNAPSHOT_INVALID,
  buildRideFinancialSnapshot,
  type RideFinancialSnapshot,
} from './ride-financial.rules';
import {
  RIDE_SPLIT_INSTRUCTION_INVALID,
  buildRideSplitIdempotencyKey,
  buildRideSplitInstruction,
  deterministicRideSplitInstructionId,
  type BuildRideSplitInstructionInput,
} from './ride-split.rules';

const NOW = new Date('2026-12-20T07:00:00.000Z'); // 12:30 IST

interface FinancialOptions {
  rideId?: string;
  companyId?: string;
  riderId?: string;
  farePaise?: number;
  rideNumberToday?: number;
  paymentMode?: 'online' | 'company_qr' | 'cash' | string;
  paymentStatus?: string;
  taxPaise?: number;
  passThroughPaise?: number;
  platformFeeWaived?: boolean;
  paymentReference?: string;
}

function buildFinancial(options: FinancialOptions = {}): RideFinancialSnapshot {
  const farePaise = options.farePaise ?? 10000;
  const feeCharge = options.platformFeeWaived ? 0 : 300;
  const taxPaise = options.taxPaise ?? 0;
  const passThroughPaise = options.passThroughPaise ?? 0;
  const ride: Record<string, any> = {
    rideId: options.rideId ?? 'rd_1',
    companyId: options.companyId ?? 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'CAB_MINI',
    paymentMode: options.paymentMode ?? 'online',
    paymentStatus: options.paymentStatus ?? 'paid',
    amountPaidPaise: farePaise + feeCharge + taxPaise + passThroughPaise,
    ...(options.paymentReference ? { payment: { paymentReference: options.paymentReference } } : {}),
    ...(options.platformFeeWaived ? { platformFeeWaived: true } : {}),
    assignment: { riderId: options.riderId ?? 'rider_1', vehicleId: 'veh_1' },
    completedAt: NOW,
    rateCardId: 'rc_1',
    rateCardVersion: 2,
    rateCardSnapshot: { rateCardId: 'rc_1', version: 2 },
    appliedSnapshot: { roadKm: 5 },
    waiting: { status: 'stopped', billableMinutes: 0, billablePaise: 0 },
    fareSnapshot: {
      baseFarePaise: farePaise,
      distanceFarePaise: 0,
      timeFarePaise: 0,
      nightFarePaise: 0,
      waitingFarePaise: 0,
      pickupCompensationPaise: 0,
      extraStopFarePaise: 0,
      ...(options.platformFeeWaived ? { platformFeeChargePaise: 0 } : {}),
      taxPaise,
      passThroughPaise,
    },
  };
  return buildRideFinancialSnapshot({
    ride,
    rideNumberToday: options.rideNumberToday ?? 21,
    completedAt: NOW,
    now: NOW,
    paymentMode: options.paymentMode ?? 'online',
    paymentStatus: options.paymentStatus ?? 'paid',
  });
}

function errorResponse(fn: () => any): any {
  try {
    fn();
  } catch (error: any) {
    return error?.getResponse?.() ?? {};
  }
  return null;
}

function baseInput(
  financial: RideFinancialSnapshot,
  overrides: Partial<BuildRideSplitInstructionInput> = {},
): BuildRideSplitInstructionInput {
  return {
    financial,
    duesPaise: 0,
    paymentMode: financial.paymentMode,
    paymentId: financial.paymentReference ?? `pay_${financial.rideId}`,
    ...overrides,
  };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('ride split instruction rules (Phase 5.2)', () => {
  it('builds an online split instruction with dues offset and deterministic ids', () => {
    const financial = buildFinancial({ rideId: 'rd_online', rideNumberToday: 1 });
    // Ride 1 slab = 15%: F=10000, C=1500, E=8500, P=300, T=10300.
    const instruction = buildRideSplitInstruction(
      baseInput(financial, { duesPaise: 2000, paymentId: 'pay_captured_1' }),
    );

    expect(instruction).toMatchObject({
      companyId: 'comp_a',
      rideId: 'rd_online',
      riderId: 'rider_1',
      paymentId: 'pay_captured_1',
      paymentMode: 'online',
      currency: 'INR',
      instructionKind: 'gateway_split',
      transferRequired: true,
      fareSubtotalPaise: 10000,
      commissionPaise: 1500,
      platformFeeChargePaise: 300,
      taxPaise: 0,
      passThroughPaise: 0,
      grossChargePaise: 10300,
      riderSharePaise: 8500,
      priorDuesPaise: 2000,
      duesOffsetPaise: 2000,
      platformSharePaise: 3800,
      riderTransferPaise: 6500,
      duesAddedPaise: 0,
      remainingDuesPaise: 0,
      status: 'instruction_only',
      executed: false,
    });
    expect(instruction.platformSharePaise).toBe(
      instruction.commissionPaise + instruction.platformFeeChargePaise + instruction.duesOffsetPaise,
    );
    expect(instruction.platformSharePaise + instruction.riderTransferPaise).toBe(
      instruction.fareSubtotalPaise + instruction.platformFeeChargePaise,
    );
    expect(instruction.platformSharePaise + instruction.riderTransferPaise).toBe(
      instruction.grossChargePaise,
    );
    expect(instruction.instructionId).toMatch(/^rsp_[a-f0-9]{24}$/);
    expect(instruction.idempotencyKey).toMatch(/^rsplit_[a-f0-9]{32}$/);
    expect(instruction.disclosure).toMatch(/no gateway capture, transfer, hold, release or payout/i);
  });

  it('handles zero dues, partial offset, full offset and dues exceeding rider share', () => {
    const financial = buildFinancial({ rideNumberToday: 1 }); // E = 8500, C = 1500, P = 300

    const noDues = buildRideSplitInstruction(baseInput(financial, { duesPaise: 0 }));
    expect(noDues).toMatchObject({
      duesOffsetPaise: 0,
      platformSharePaise: 1800,
      riderTransferPaise: 8500,
      remainingDuesPaise: 0,
      transferRequired: true,
    });

    const partial = buildRideSplitInstruction(baseInput(financial, { duesPaise: 1234 }));
    expect(partial).toMatchObject({
      duesOffsetPaise: 1234,
      platformSharePaise: 3034,
      riderTransferPaise: 7266,
      remainingDuesPaise: 0,
      transferRequired: true,
    });

    const exact = buildRideSplitInstruction(baseInput(financial, { duesPaise: 8500 }));
    expect(exact).toMatchObject({
      duesOffsetPaise: 8500,
      platformSharePaise: 10300,
      riderTransferPaise: 0,
      remainingDuesPaise: 0,
      transferRequired: false,
    });

    const excess = buildRideSplitInstruction(baseInput(financial, { duesPaise: 12000 }));
    expect(excess).toMatchObject({
      duesOffsetPaise: 8500,
      platformSharePaise: 10300,
      riderTransferPaise: 0,
      remainingDuesPaise: 3500,
      transferRequired: false,
    });
    expect(excess.platformSharePaise + excess.riderTransferPaise).toBe(10300);
  });

  it('uses the charged fee (0 when waived) and keeps tax/pass-through outside the split formula', () => {
    const waived = buildFinancial({
      rideNumberToday: 1,
      platformFeeWaived: true,
    });
    expect(waived.platformFeeChargePaise).toBe(0);
    expect(waived.totalChargePaise).toBe(10000);
    const waivedInstruction = buildRideSplitInstruction(baseInput(waived, { duesPaise: 500 }));
    expect(waivedInstruction).toMatchObject({
      platformFeeChargePaise: 0,
      duesOffsetPaise: 500,
      platformSharePaise: 2000,
      riderTransferPaise: 8000,
      grossChargePaise: 10000,
    });

    const taxed = buildFinancial({
      rideNumberToday: 1,
      taxPaise: 500,
      passThroughPaise: 200,
    });
    // F=10000, C=1500, E=8500, P=300, X=500, R=200, T=11000.
    const instruction = buildRideSplitInstruction(baseInput(taxed));
    expect(instruction).toMatchObject({
      grossChargePaise: 11000,
      taxPaise: 500,
      passThroughPaise: 200,
      riderSharePaise: 8500,
      duesOffsetPaise: 0,
      platformSharePaise: 1800,
      riderTransferPaise: 8500,
      remainingDuesPaise: 0,
    });
    expect(instruction.platformSharePaise + instruction.riderTransferPaise).toBe(10300);
    expect(
      instruction.grossChargePaise -
        (instruction.platformSharePaise + instruction.riderTransferPaise),
    ).toBe(instruction.taxPaise + instruction.passThroughPaise);
  });

  it('builds cash_dues instructions with no transfer and accumulates dues', () => {
    const financial = buildFinancial({
      rideId: 'rd_cash',
      paymentMode: 'cash',
      paymentStatus: 'paid',
      rideNumberToday: 1,
    });
    // No financial paymentReference -> synthetic cash payment id.
    const first = buildRideSplitInstruction({
      financial,
      duesPaise: 500,
      paymentMode: 'cash',
    });
    expect(first).toMatchObject({
      paymentId: 'cash_rd_cash',
      paymentMode: 'cash',
      instructionKind: 'cash_dues',
      transferRequired: false,
      fareSubtotalPaise: 10000,
      commissionPaise: 1500,
      platformFeeChargePaise: 300,
      grossChargePaise: 10300,
      riderSharePaise: 8500,
      priorDuesPaise: 500,
      duesOffsetPaise: 0,
      platformSharePaise: 0,
      riderTransferPaise: 0,
      duesAddedPaise: 1800,
      remainingDuesPaise: 2300,
    });

    const taxedCash = buildFinancial({
      rideId: 'rd_cash_tax',
      paymentMode: 'cash',
      rideNumberToday: 1,
      taxPaise: 500,
      passThroughPaise: 200,
    });
    const second = buildRideSplitInstruction({
      financial: taxedCash,
      duesPaise: 2300,
      paymentId: 'cash_collection_2',
    });
    expect(second).toMatchObject({
      paymentId: 'cash_collection_2',
      duesAddedPaise: 2500, // C 1500 + P 300 + tax 500 + pass-through 200 = T 11000 - E 8500
      remainingDuesPaise: 4800,
      platformSharePaise: 0,
      riderTransferPaise: 0,
      duesOffsetPaise: 0,
      transferRequired: false,
    });
  });

  it('derives deterministic per-ride/payment idempotency keys', () => {
    const financial = buildFinancial({ rideId: 'rd_key', paymentReference: 'pay_ref_key' });
    const a = buildRideSplitInstruction(baseInput(financial, { duesPaise: 0 }));
    const b = buildRideSplitInstruction(baseInput(financial, { duesPaise: 0 }));
    expect(a).toEqual(b);
    expect(a.idempotencyKey).toBe(b.idempotencyKey);
    expect(a.instructionId).toBe(b.instructionId);

    // Same ride/payment/mode is the same idempotency unit even if dues differ.
    const differentDues = buildRideSplitInstruction(baseInput(financial, { duesPaise: 999 }));
    expect(differentDues.idempotencyKey).toBe(a.idempotencyKey);
    expect(differentDues.instructionId).toBe(a.instructionId);
    expect(differentDues.platformSharePaise).not.toBe(a.platformSharePaise);

    const differentPayment = buildRideSplitInstruction(
      baseInput(financial, { paymentId: 'pay_ref_other' }),
    );
    expect(differentPayment.idempotencyKey).not.toBe(a.idempotencyKey);
    expect(differentPayment.instructionId).not.toBe(a.instructionId);

    const qrFinancial = buildFinancial({
      rideId: 'rd_key',
      paymentMode: 'company_qr',
      paymentReference: 'pay_ref_key',
    });
    const qr = buildRideSplitInstruction(baseInput(qrFinancial));
    expect(qr.idempotencyKey).not.toBe(a.idempotencyKey);
    expect(qr.instructionId).not.toBe(a.instructionId);

    const otherRide = buildFinancial({ rideId: 'rd_other', paymentReference: 'pay_ref_key' });
    const other = buildRideSplitInstruction(baseInput(otherRide));
    expect(other.idempotencyKey).not.toBe(a.idempotencyKey);

    const helperKey = buildRideSplitIdempotencyKey({
      companyId: 'comp_a',
      rideId: 'rd_key',
      riderId: 'rider_1',
      paymentId: 'pay_ref_key',
      paymentMode: 'online',
    });
    expect(helperKey).toBe(a.idempotencyKey);
    expect(
      deterministicRideSplitInstructionId({
        companyId: 'comp_a',
        rideId: 'rd_key',
        riderId: 'rider_1',
        paymentId: 'pay_ref_key',
        paymentMode: 'online',
      }),
    ).toBe(a.instructionId);

    // Explicit paymentId overrides the financial reference.
    const explicit = buildRideSplitInstruction(
      baseInput(financial, { paymentId: 'pay_explicit' }),
    );
    expect(explicit.paymentId).toBe('pay_explicit');
    expect(explicit.idempotencyKey).not.toBe(a.idempotencyKey);
  });

  it('defaults payment mode from financial and rejects invalid inputs/state fail-closed', () => {
    const financial = buildFinancial({ rideNumberToday: 1, paymentReference: 'pay_rd_1' });
    expect(buildRideSplitInstruction({ financial })).toMatchObject({
      paymentMode: 'online',
      paymentId: 'pay_rd_1',
    });
    for (const mode of RIDE_PAYMENT_MODES) {
      const fin = buildFinancial({ paymentMode: mode, paymentReference: 'pay_mode' });
      const instruction = buildRideSplitInstruction({ financial: fin });
      expect(instruction.paymentMode).toBe(mode);
    }

    const err = (fn: () => any) => errorResponse(fn);
    expect(err(() => (buildRideSplitInstruction as any)(null))).toMatchObject({
      code: RIDE_SPLIT_INSTRUCTION_INVALID,
      reasonCode: 'INVALID_INPUT',
    });
    expect(err(() => buildRideSplitInstruction({ financial: null as any }))).toMatchObject({
      code: RIDE_SPLIT_INSTRUCTION_INVALID,
      reasonCode: 'INVALID_INPUT',
    });
    expect(
      err(() =>
        buildRideSplitInstruction({
          financial: buildFinancial(),
          paymentMode: 'card',
        }),
      ),
    ).toMatchObject({
      code: RIDE_SPLIT_INSTRUCTION_INVALID,
      reasonCode: 'INVALID_PAYMENT_MODE',
    });
    expect(
      err(() =>
        buildRideSplitInstruction({
          financial: buildFinancial({ paymentMode: 'online' }),
          paymentMode: 'cash',
        }),
      ),
    ).toMatchObject({
      code: RIDE_SPLIT_INSTRUCTION_INVALID,
      reasonCode: 'PAYMENT_MODE_MISMATCH',
    });

    for (const status of ['pending', 'failed', 'refunded', 'partially_refunded']) {
      const pending = buildFinancial({ paymentStatus: status });
      expect(err(() => buildRideSplitInstruction(baseInput(pending)))).toMatchObject({
        code: RIDE_SPLIT_INSTRUCTION_INVALID,
        reasonCode: 'PAYMENT_NOT_CAPTURED',
      });
    }

    // Online/QR requires a verified payment reference.
    const noRef = buildFinancial({ rideId: 'rd_noref' });
    expect(
      err(() =>
        buildRideSplitInstruction({
          financial: noRef,
          paymentMode: 'online',
        }),
      ),
    ).toMatchObject({
      code: RIDE_SPLIT_INSTRUCTION_INVALID,
      reasonCode: 'PAYMENT_REFERENCE_REQUIRED',
    });

    // Dues validation: negative, float, string, NaN, unsafe.
    for (const dues of [-1, 1.5, '500', Number.NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(err(() => buildRideSplitInstruction(baseInput(financial, { duesPaise: dues as any })))).toMatchObject({
        code: RIDE_SPLIT_INSTRUCTION_INVALID,
        reasonCode: 'INVALID_DUES',
      });
    }

    // Identity/currency/reference validation.
    const missingCompany = { ...financial, companyId: '' };
    expect(err(() => buildRideSplitInstruction(baseInput(missingCompany)))).toMatchObject({
      code: RIDE_SPLIT_INSTRUCTION_INVALID,
      reasonCode: 'MISSING_IDENTITY',
    });
    const missingRide = { ...financial, rideId: '' };
    expect(err(() => buildRideSplitInstruction(baseInput(missingRide)))).toMatchObject({
      code: RIDE_SPLIT_INSTRUCTION_INVALID,
      reasonCode: 'MISSING_IDENTITY',
    });
    const missingRider = { ...financial, riderId: '' };
    expect(err(() => buildRideSplitInstruction(baseInput(missingRider)))).toMatchObject({
      code: RIDE_SPLIT_INSTRUCTION_INVALID,
      reasonCode: 'MISSING_IDENTITY',
    });
    expect(
      err(() => buildRideSplitInstruction(baseInput({ ...financial, currency: 'USD' } as any))),
    ).toMatchObject({
      code: RIDE_SPLIT_INSTRUCTION_INVALID,
      reasonCode: 'UNSUPPORTED_CURRENCY',
    });
    expect(
      err(() =>
        buildRideSplitInstruction(baseInput(financial, { paymentId: 'x'.repeat(121) })),
      ),
    ).toMatchObject({
      code: RIDE_SPLIT_INSTRUCTION_INVALID,
      reasonCode: 'REFERENCE_TOO_LONG',
    });
    expect(
      err(() => buildRideSplitInstruction(baseInput(financial, { paymentId: 123 as any }))),
    ).toMatchObject({
      code: RIDE_SPLIT_INSTRUCTION_INVALID,
      reasonCode: 'INVALID_REFERENCE',
    });
  });

  it('rejects inconsistent financial snapshots and overflow fail-closed', () => {
    const financial = buildFinancial({
      rideNumberToday: 1,
      taxPaise: 500,
      passThroughPaise: 200,
    });
    const base = baseInput(financial);
    const err = (fn: () => any) => errorResponse(fn);

    expect(
      err(() =>
        buildRideSplitInstruction(baseInput({ ...financial, fareSubtotalPaise: -1 } as any)),
      ),
    ).toMatchObject({ code: RIDE_SPLIT_INSTRUCTION_INVALID, reasonCode: 'INVALID_AMOUNT' });
    expect(
      err(() =>
        buildRideSplitInstruction(
          baseInput({ ...financial, fareSubtotalPaise: 1.5 } as any),
        ),
      ),
    ).toMatchObject({ code: RIDE_SPLIT_INSTRUCTION_INVALID, reasonCode: 'INVALID_AMOUNT' });
    expect(
      err(() =>
        buildRideSplitInstruction(
          baseInput({ ...financial, commissionBasePaise: 10001 } as any),
        ),
      ),
    ).toMatchObject({ code: RIDE_SPLIT_INSTRUCTION_INVALID, reasonCode: 'COMMISSION_BASE_MISMATCH' });
    expect(
      err(() =>
        buildRideSplitInstruction(
          baseInput({ ...financial, commissionPaise: 10001 } as any),
        ),
      ),
    ).toMatchObject({ code: RIDE_SPLIT_INSTRUCTION_INVALID, reasonCode: 'COMMISSION_EXCEEDS_BASE' });
    expect(
      err(() =>
        buildRideSplitInstruction(
          baseInput({ ...financial, riderFareNetPaise: 8499 } as any),
        ),
      ),
    ).toMatchObject({ code: RIDE_SPLIT_INSTRUCTION_INVALID, reasonCode: 'RIDER_SHARE_MISMATCH' });
    expect(
      err(() =>
        buildRideSplitInstruction(
          baseInput({ ...financial, platformFeeChargePaise: 301 } as any),
        ),
      ),
    ).toMatchObject({ code: RIDE_SPLIT_INSTRUCTION_INVALID, reasonCode: 'PLATFORM_FEE_MISMATCH' });
    expect(
      err(() =>
        buildRideSplitInstruction(
          baseInput({ ...financial, platformFeeWaived: true } as any),
        ),
      ),
    ).toMatchObject({ code: RIDE_SPLIT_INSTRUCTION_INVALID, reasonCode: 'PLATFORM_FEE_MISMATCH' });
    expect(
      err(() =>
        buildRideSplitInstruction(
          baseInput({ ...financial, totalChargePaise: 10999 } as any),
        ),
      ),
    ).toMatchObject({ code: RIDE_SPLIT_INSTRUCTION_INVALID, reasonCode: 'TOTAL_CHARGE_MISMATCH' });
    expect(
      err(() =>
        buildRideSplitInstruction(
          baseInput({ ...financial, platformFeeChargePaise: undefined } as any),
        ),
      ),
    ).toMatchObject({ code: RIDE_SPLIT_INSTRUCTION_INVALID, reasonCode: 'INVALID_AMOUNT' });

    // Safe-integer overflow when accumulating dues for cash.
    const cash = buildFinancial({ paymentMode: 'cash', rideNumberToday: 1 });
    expect(
      err(() =>
        buildRideSplitInstruction(
          baseInput(cash, { duesPaise: Number.MAX_SAFE_INTEGER }),
        ),
      ),
    ).toMatchObject({ code: RIDE_SPLIT_INSTRUCTION_INVALID, reasonCode: 'AMOUNT_OVERFLOW' });

    // Invalid snapshot code remains exported for callers validating snapshots.
    expect(RIDE_FINANCIAL_SNAPSHOT_INVALID).toBe('RIDE_FINANCIAL_SNAPSHOT_INVALID');
    expect(base.financial).toBe(financial);
  });

  it('reproduces locked 21-ride mixed golden check (15 online / 6 cash @ Rs 100)', () => {
    const rides: RideFinancialSnapshot[] = [];
    for (let i = 1; i <= 21; i += 1) {
      const mode = i <= 15 ? 'online' : 'cash';
      rides.push(
        buildFinancial({
          rideId: `rd_21_${i}`,
          rideNumberToday: i,
          farePaise: 10000,
          paymentMode: mode,
          ...(mode === 'online' ? { paymentReference: `pay_21_${i}` } : {}),
        }),
      );
    }

    // Period settlement: cash rides 16-21 accrue dues first, then the online
    // split batch offsets them (locked doc worked example).
    let dues = 0;
    let totalCashCommission = 0;
    let totalCashFees = 0;
    let totalCashCollected = 0;
    const cashInstructions = rides.slice(15).map((financial) => {
      const instruction = buildRideSplitInstruction({
        financial,
        duesPaise: dues,
        paymentMode: 'cash',
      });
      dues = instruction.remainingDuesPaise;
      totalCashCommission += instruction.commissionPaise;
      totalCashFees += instruction.platformFeeChargePaise;
      totalCashCollected += instruction.grossChargePaise;
      expect(instruction).toMatchObject({
        instructionKind: 'cash_dues',
        platformSharePaise: 0,
        riderTransferPaise: 0,
        duesOffsetPaise: 0,
        transferRequired: false,
      });
      return instruction;
    });
    expect(cashInstructions).toHaveLength(6);
    expect(totalCashCommission).toBe(6000);
    expect(totalCashFees).toBe(1800);
    expect(dues).toBe(7800);

    let totalPlatformShare = 0;
    let totalRiderTransfer = 0;
    let totalOnlineCommission = 0;
    let totalOnlineFees = 0;
    let totalOnlineRiderShare = 0;
    let totalOnlineCustomerPaid = 0;
    const onlineInstructions = rides.slice(0, 15).map((financial) => {
      const instruction = buildRideSplitInstruction({
        financial,
        duesPaise: dues,
        paymentMode: 'online',
      });
      dues = instruction.remainingDuesPaise;
      totalPlatformShare += instruction.platformSharePaise;
      totalRiderTransfer += instruction.riderTransferPaise;
      totalOnlineCommission += instruction.commissionPaise;
      totalOnlineFees += instruction.platformFeeChargePaise;
      totalOnlineRiderShare += instruction.riderSharePaise;
      totalOnlineCustomerPaid += instruction.grossChargePaise;
      expect(instruction).toMatchObject({
        instructionKind: 'gateway_split',
        platformSharePaise:
          instruction.commissionPaise +
          instruction.platformFeeChargePaise +
          instruction.duesOffsetPaise,
        riderTransferPaise: instruction.riderSharePaise - instruction.duesOffsetPaise,
        remainingDuesPaise: instruction.priorDuesPaise - instruction.duesOffsetPaise,
      });
      expect(instruction.platformSharePaise + instruction.riderTransferPaise).toBe(
        instruction.fareSubtotalPaise + instruction.platformFeeChargePaise,
      );
      return instruction;
    });
    expect(onlineInstructions).toHaveLength(15);
    expect(totalOnlineCommission).toBe(21000);
    expect(totalOnlineFees).toBe(4500);
    expect(totalOnlineCustomerPaid).toBe(154500);
    expect(totalOnlineRiderShare).toBe(129000);

    // Locked v3 21-ride totals: platform 33300 (includes 7800 cash dues offset),
    // rider transfer 121200, zero dues left, rider total 183000, platform 33300.
    expect(totalPlatformShare).toBe(33300);
    expect(totalRiderTransfer).toBe(121200);
    expect(dues).toBe(0);
    expect(totalPlatformShare + totalRiderTransfer).toBe(totalOnlineCustomerPaid);
    expect(totalCashCollected).toBe(61800);
    expect(totalRiderTransfer + totalCashCollected).toBe(183000);
    expect(totalOnlineCommission + totalCashCommission).toBe(27000);
    expect(totalOnlineFees + totalCashFees).toBe(6300);
    expect(totalPlatformShare).toBe(
      totalOnlineCommission + totalCashCommission + totalOnlineFees + totalCashFees,
    );
    expect(
      totalOnlineCustomerPaid + totalCashCollected,
    ).toBe(21 * 10000 + 21 * 300);
  });

  it('reproduces locked 30-ride mixed golden check (12 online / 18 cash @ Rs 75)', () => {
    const rides: RideFinancialSnapshot[] = [];
    for (let i = 1; i <= 30; i += 1) {
      const mode = i <= 12 ? 'online' : 'cash';
      rides.push(
        buildFinancial({
          rideId: `rd_30_${i}`,
          rideNumberToday: i,
          farePaise: 7500,
          paymentMode: mode,
          ...(mode === 'online' ? { paymentReference: `pay_30_${i}` } : {}),
        }),
      );
    }

    let dues = 0;
    let totalCashCollected = 0;
    let totalCashCommission = 0;
    let totalCashFees = 0;
    for (const financial of rides.slice(12)) {
      const instruction = buildRideSplitInstruction({
        financial,
        duesPaise: dues,
        paymentMode: 'cash',
      });
      dues = instruction.remainingDuesPaise;
      totalCashCollected += instruction.grossChargePaise;
      totalCashCommission += instruction.commissionPaise;
      totalCashFees += instruction.platformFeeChargePaise;
    }
    expect(totalCashCommission).toBe(13950);
    expect(totalCashFees).toBe(5400);
    expect(dues).toBe(19350);
    expect(totalCashCollected).toBe(140400);

    let totalPlatformShare = 0;
    let totalRiderTransfer = 0;
    let totalOnlineCommission = 0;
    let totalOnlineFees = 0;
    let totalOnlineRiderShare = 0;
    let totalOnlineCustomerPaid = 0;
    for (const financial of rides.slice(0, 12)) {
      const instruction = buildRideSplitInstruction({
        financial,
        duesPaise: dues,
        paymentMode: 'online',
      });
      dues = instruction.remainingDuesPaise;
      totalPlatformShare += instruction.platformSharePaise;
      totalRiderTransfer += instruction.riderTransferPaise;
      totalOnlineCommission += instruction.commissionPaise;
      totalOnlineFees += instruction.platformFeeChargePaise;
      totalOnlineRiderShare += instruction.riderSharePaise;
      totalOnlineCustomerPaid += instruction.grossChargePaise;
    }
    expect(totalOnlineCommission).toBe(13050);
    expect(totalOnlineFees).toBe(3600);
    expect(totalOnlineCustomerPaid).toBe(93600);
    expect(totalOnlineRiderShare).toBe(76950);

    // Locked v3 30-ride totals: platform 36000, transfer 57600, online pool
    // 93600, cash in pocket 140400, rider total 198000, zero dues left.
    expect(totalPlatformShare).toBe(36000);
    expect(totalRiderTransfer).toBe(57600);
    expect(dues).toBe(0);
    expect(totalPlatformShare + totalRiderTransfer).toBe(93600);
    expect(totalRiderTransfer + totalCashCollected).toBe(198000);
    expect(totalOnlineCommission + totalCashCommission).toBe(27000);
    expect(totalOnlineFees + totalCashFees).toBe(9000);
    expect(totalPlatformShare).toBe(36000);
    expect(
      totalOnlineCustomerPaid + totalCashCollected,
    ).toBe(30 * 7500 + 30 * 300);
  });

  it('property-tests split/offset invariants across randomized financials and modes', () => {
    const random = mulberry32(0x5eed512);
    const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));

    for (let caseIndex = 0; caseIndex < 250; caseIndex += 1) {
      const farePaise = int(0, 2_000_000);
      const rideNumberToday = int(1, 35);
      const feeWaived = random() < 0.25;
      const taxPaise = random() < 0.35 ? int(0, 50_000) : 0;
      const passThroughPaise = random() < 0.35 ? int(0, 20_000) : 0;
      const mode = RIDE_PAYMENT_MODES[caseIndex % RIDE_PAYMENT_MODES.length];
      const duesPaise = random() < 0.2 ? 0 : int(0, 3_000_000);
      const financial = buildFinancial({
        rideId: `rd_prop_${caseIndex}`,
        rideNumberToday,
        farePaise,
        taxPaise,
        passThroughPaise,
        platformFeeWaived: feeWaived,
        paymentMode: mode,
        ...(mode === 'cash' ? {} : { paymentReference: `pay_prop_${caseIndex}` }),
      });
      const instruction = buildRideSplitInstruction({
        financial,
        duesPaise,
        paymentMode: mode,
      });

      const F = instruction.fareSubtotalPaise;
      const C = instruction.commissionPaise;
      const P = instruction.platformFeeChargePaise;
      const X = instruction.taxPaise;
      const R = instruction.passThroughPaise;
      const T = instruction.grossChargePaise;
      const E = instruction.riderSharePaise;

      expect(Number.isSafeInteger(F) && F >= 0).toBe(true);
      expect(T).toBe(F + P + X + R);
      expect(E).toBe(F - C);
      expect(C).toBeGreaterThanOrEqual(0);
      expect(C).toBeLessThanOrEqual(F);
      expect(instruction.priorDuesPaise).toBe(duesPaise);
      expect(instruction.executed).toBe(false);
      expect(instruction.status).toBe('instruction_only');
      expect(instruction.instructionId).toMatch(/^rsp_[a-f0-9]{24}$/);
      expect(instruction.idempotencyKey).toMatch(/^rsplit_[a-f0-9]{32}$/);
      for (const value of [
        instruction.duesOffsetPaise,
        instruction.platformSharePaise,
        instruction.riderTransferPaise,
        instruction.duesAddedPaise,
        instruction.remainingDuesPaise,
      ]) {
        expect(Number.isSafeInteger(value) && value >= 0).toBe(true);
      }

      if (mode === 'cash') {
        expect(instruction.instructionKind).toBe('cash_dues');
        expect(instruction.transferRequired).toBe(false);
        expect(instruction.duesOffsetPaise).toBe(0);
        expect(instruction.platformSharePaise).toBe(0);
        expect(instruction.riderTransferPaise).toBe(0);
        expect(instruction.duesAddedPaise).toBe(C + P + X + R);
        expect(instruction.duesAddedPaise).toBe(T - E);
        expect(instruction.remainingDuesPaise).toBe(duesPaise + instruction.duesAddedPaise);
      } else {
        expect(instruction.instructionKind).toBe('gateway_split');
        expect(instruction.duesAddedPaise).toBe(0);
        expect(instruction.duesOffsetPaise).toBe(Math.min(duesPaise, E));
        expect(instruction.platformSharePaise).toBe(C + P + instruction.duesOffsetPaise);
        expect(instruction.riderTransferPaise).toBe(E - instruction.duesOffsetPaise);
        expect(instruction.remainingDuesPaise).toBe(duesPaise - instruction.duesOffsetPaise);
        expect(instruction.platformSharePaise + instruction.riderTransferPaise).toBe(F + P);
        expect(instruction.platformSharePaise + instruction.riderTransferPaise).toBe(
          T - X - R,
        );
        expect(instruction.transferRequired).toBe(instruction.riderTransferPaise > 0);
        expect(instruction.riderTransferPaise).toBeGreaterThanOrEqual(0);
        expect(instruction.riderTransferPaise).toBeLessThanOrEqual(E);
        if (duesPaise <= E) expect(instruction.remainingDuesPaise).toBe(0);
        else expect(instruction.remainingDuesPaise).toBe(duesPaise - E);
      }
    }

    // Multi-instruction invariant: a sequence of online instructions offsets
    // at most min(initialDues, sum(E)) and leaves max(0, initialDues - sum(E)).
    for (let trial = 0; trial < 50; trial += 1) {
      const initialDues = int(0, 1_000_000);
      let remaining = initialDues;
      let totalOffset = 0;
      let totalTransfer = 0;
      let totalE = 0;
      let totalPlatformShare = 0;
      let totalCommission = 0;
      let totalFees = 0;
      const count = int(1, 8);
      for (let i = 0; i < count; i += 1) {
        const financial = buildFinancial({
          rideId: `rd_seq_${trial}_${i}`,
          rideNumberToday: int(1, 30),
          farePaise: int(0, 500_000),
          paymentMode: i % 2 === 0 ? 'online' : 'company_qr',
          paymentReference: `pay_seq_${trial}_${i}`,
        });
        const instruction = buildRideSplitInstruction({
          financial,
          duesPaise: remaining,
        });
        remaining = instruction.remainingDuesPaise;
        totalOffset += instruction.duesOffsetPaise;
        totalTransfer += instruction.riderTransferPaise;
        totalE += instruction.riderSharePaise;
        totalPlatformShare += instruction.platformSharePaise;
        totalCommission += instruction.commissionPaise;
        totalFees += instruction.platformFeeChargePaise;
        expect(instruction.platformSharePaise).toBe(
          instruction.commissionPaise +
            instruction.platformFeeChargePaise +
            instruction.duesOffsetPaise,
        );
      }
      expect(totalOffset).toBe(Math.min(initialDues, totalE));
      expect(remaining).toBe(Math.max(0, initialDues - totalE));
      expect(totalTransfer).toBe(totalE - totalOffset);
      expect(totalPlatformShare).toBe(totalCommission + totalFees + totalOffset);
      expect(totalPlatformShare + totalTransfer).toBe(totalCommission + totalFees + totalE);
    }
  });

  it('throws BadRequestException with the local split validation code', () => {
    const financial = buildFinancial();
    let captured: any;
    try {
      buildRideSplitInstruction(baseInput(financial, { duesPaise: -5 }));
    } catch (error) {
      captured = error;
    }
    expect(captured).toBeInstanceOf(BadRequestException);
    expect(captured.getResponse()).toMatchObject({
      code: RIDE_SPLIT_INSTRUCTION_INVALID,
      reasonCode: 'INVALID_DUES',
    });
  });
});

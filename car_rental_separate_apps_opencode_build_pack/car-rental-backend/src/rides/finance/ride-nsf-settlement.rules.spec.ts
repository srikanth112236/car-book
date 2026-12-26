import {
  isRideNsfFailureReason,
  planRideNsfRecovery,
  resolveRidePilotSettlementGate,
} from './ride-nsf-settlement.rules';
import { RIDE_DUES_CAPS_PAISE } from '../contracts/ride-money.rules';

describe('ride-nsf-settlement.rules (graceful end-of-ride NSF + pilot settlement)', () => {
  it('detects insufficient-funds failure reasons only', () => {
    expect(isRideNsfFailureReason('insufficient_funds')).toBe(true);
    expect(isRideNsfFailureReason('INSUFFICIENT_BALANCE')).toBe(true);
    expect(isRideNsfFailureReason('gateway_nsf')).toBe(true);
    expect(isRideNsfFailureReason('low-balance')).toBe(true);
    expect(isRideNsfFailureReason('payment_failed')).toBe(false);
    expect(isRideNsfFailureReason('card_declined')).toBe(false);
    expect(isRideNsfFailureReason('')).toBe(false);
  });

  it('builds a non-blocking NSF recovery plan with fallback modes and settlement hold', () => {
    const plan = planRideNsfRecovery({
      rideId: 'rd_1',
      vehicleClass: 'CAB_MINI',
      currentMode: 'online',
      allowedPaymentModes: ['online', 'cash', 'company_qr'],
      failureReason: 'insufficient_funds',
      amountDuePaise: 7400,
    });
    expect(plan).toMatchObject({
      nsfDetected: true,
      rideCompletionAllowed: true,
      paymentStatus: 'failed',
      failureReason: 'insufficient_funds',
      lockedFarePreserved: true,
      amountDuePaise: 7400,
      paymentChannel: 'online',
      targetPaymentChannelHint: 'cash_upi_direct',
      fallbackModes: ['cash', 'company_qr'],
      canRetryOnline: true,
      recommendedAction: 'switch_to_cash_upi_direct',
      recordDues: true,
      duesPaiseToRecord: 7400,
      projectedDuesPaise: 7400,
      duesCaps: RIDE_DUES_CAPS_PAISE.CAB_MINI,
      withinDuesCap: true,
      holdPilotSettlement: true,
      settlementHoldReason: 'nsf_payment_failure_pending_recovery',
      captainSettlementOutcome: 'covered_by_dues',
    });
    expect(plan.customerMessage).toContain('insufficient funds');
    expect(plan.customerMessage).toContain('Retry online');
    expect(plan.retryGuidance).toMatchObject({
      canRetrySameMode: true,
      canSwitchMode: true,
      preserveLockedFare: true,
    });
  });

  it('handles no fallback modes and dues-cap overflow without throwing', () => {
    const onlineOnly = planRideNsfRecovery({
      vehicleClass: 'BIKE',
      currentMode: 'online',
      allowedPaymentModes: ['online'],
      failureReason: 'insufficient_balance',
      amountDuePaise: 10_000,
      priorDuesPaise: RIDE_DUES_CAPS_PAISE.BIKE.hardPaise,
    });
    expect(onlineOnly).toMatchObject({
      nsfDetected: true,
      fallbackModes: [],
      canRetryOnline: true,
      withinDuesCap: false,
      recordDues: false,
      duesPaiseToRecord: 0,
      holdPilotSettlement: true,
      captainSettlementOutcome: 'held_until_paid',
    });
    expect(onlineOnly.customerMessage).toContain('dues');

    const alreadyCovered = planRideNsfRecovery({
      vehicleClass: 'AUTO',
      currentMode: 'online',
      allowedPaymentModes: ['cash'],
      failureReason: 'nsf',
      amountDuePaise: 5000,
      alreadyRecordedDues: true,
    });
    expect(alreadyCovered).toMatchObject({
      duesPaiseToRecord: 0,
      recordDues: true,
      holdPilotSettlement: true,
      captainSettlementOutcome: 'covered_by_dues',
    });
  });

  it('does not treat non-NSF gateway failures as NSF', () => {
    const plan = planRideNsfRecovery({
      vehicleClass: 'SCOOTY',
      currentMode: 'online',
      failureReason: 'gateway_timeout',
      amountDuePaise: 5000,
    });
    expect(plan).toMatchObject({
      nsfDetected: false,
      rideCompletionAllowed: true,
      paymentStatus: 'failed',
      fallbackModes: ['cash', 'company_qr'],
      canRetryOnline: true,
      recordDues: false,
      duesPaiseToRecord: 0,
      holdPilotSettlement: false,
      captainSettlementOutcome: 'not_applicable',
    });
    expect(plan.settlementHoldReason).toBeUndefined();
  });

  it('holds pilot settlement release for NSF/unpaid captures and allows paid rides', () => {
    expect(
      resolveRidePilotSettlementGate({
        paymentStatus: 'failed',
        nsfHold: true,
        amountDuePaise: 7400,
        amountPaidPaise: 0,
      }),
    ).toEqual({
      allowRelease: false,
      hold: true,
      reason: 'nsf_payment_failure_pending_recovery',
    });
    expect(
      resolveRidePilotSettlementGate({
        paymentStatus: 'failed',
        amountDuePaise: 7400,
        amountPaidPaise: 0,
      }),
    ).toEqual({
      allowRelease: false,
      hold: true,
      reason: 'payment_failed_pending_recovery',
    });
    expect(
      resolveRidePilotSettlementGate({
        paymentStatus: 'pending',
        amountDuePaise: 7400,
        amountPaidPaise: 0,
      }),
    ).toEqual({
      allowRelease: false,
      hold: true,
      reason: 'end_of_ride_payment_pending',
    });
    expect(
      resolveRidePilotSettlementGate({
        paymentStatus: 'paid',
        amountDuePaise: 7400,
        amountPaidPaise: 7400,
      }),
    ).toEqual({ allowRelease: true, hold: false });
    expect(resolveRidePilotSettlementGate({ paymentStatus: 'paid' })).toEqual({
      allowRelease: true,
      hold: false,
    });
  });
});

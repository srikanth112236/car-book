import {
  REFERRAL_FRAUD_DEFAULTS,
  computeReferralBudgetCap,
  evaluateReferralBudget,
  evaluateReferralGraphBlocks,
  evaluateReferralQualification,
  hashReferralAccount,
  referralTripFromDeliveryJob,
  referralTripFromRide,
} from './referral-fraud.rules';
import { hashRideReferralFingerprint, hashRideReferralPhone } from './referral.rules';

function trip(overrides: Record<string, any> = {}) {
  return {
    kind: 'ride',
    rideId: 'rd_1',
    status: 'completed',
    paymentStatus: 'paid',
    valuePaise: 6_000,
    distanceKm: 4,
    dropPincode: '500001',
    ...overrides,
  };
}

describe('referral-fraud.rules (Phase 8 pure anti-fraud)', () => {
  it('enforces passenger Rs60 / parcel Rs100 qualifying trip thresholds', () => {
    expect(referralTripFromRide({ rideId: 'r1' })).toMatchObject({ kind: 'ride', valuePaise: 0 });
    const low = evaluateReferralQualification({
      trips: [trip({ valuePaise: 5_999 })],
      requiredTrips: 3,
    });
    expect(low.qualifyingTrips).toBe(0);
    const exact = evaluateReferralQualification({
      trips: [trip({ valuePaise: 6_000 })],
      requiredTrips: 3,
    });
    expect(exact.qualifyingTrips).toBe(1);
    const parcelLow = evaluateReferralQualification({
      trips: [trip({ kind: 'parcel', jobId: 'job_1', valuePaise: 9_999 })],
      requiredTrips: 1,
    });
    expect(parcelLow.qualifyingTrips).toBe(0);
    const parcelExact = evaluateReferralQualification({
      trips: [trip({ kind: 'parcel', jobId: 'job_1', valuePaise: 10_000 })],
      requiredTrips: 1,
    });
    expect(parcelExact.qualifyingTrips).toBe(1);

    expect(trip({ status: 'cancelled' })).toBeDefined();
    expect(
      evaluateReferralQualification({ trips: [trip({ status: 'cancelled' })], requiredTrips: 1 })
        .qualifyingTrips,
    ).toBe(0);
    expect(
      evaluateReferralQualification({ trips: [trip({ paymentStatus: 'failed' })], requiredTrips: 1 })
        .qualifyingTrips,
    ).toBe(0);
    expect(
      evaluateReferralQualification({ trips: [trip({ isTest: true })], requiredTrips: 1 })
        .qualifyingTrips,
    ).toBe(0);
    expect(
      evaluateReferralQualification({ trips: [trip({ distanceKm: 0.1 })], requiredTrips: 1 })
        .qualifyingTrips,
    ).toBe(0);

    expect(
      referralTripFromRide({
        rideId: 'r2',
        status: 'completed',
        paymentStatus: 'paid',
        fareSnapshot: { totalChargePaise: 12_000 },
        drop: { pincode: '500081', lat: 17.4, lng: 78.4 },
      }),
    ).toMatchObject({ kind: 'ride', valuePaise: 12_000, dropPincode: '500081' });
    expect(
      referralTripFromDeliveryJob({
        jobId: 'job_2',
        status: 'delivered',
        paymentStatus: 'paid',
        pricingSnapshot: { total: 125 },
        drop: { pincode: '500032' },
      }),
    ).toMatchObject({ kind: 'parcel', valuePaise: 12_500, dropPincode: '500032' });
  });

  it('requires three distinct drop destinations and caps progress at the requirement', () => {
    const repeated = evaluateReferralQualification({
      trips: [
        trip({ rideId: 'r1', dropPincode: '500001' }),
        trip({ rideId: 'r2', dropPincode: '500001' }),
        trip({ rideId: 'r3', dropPincode: '500001' }),
      ],
      requiredTrips: 3,
    });
    expect(repeated.qualifyingTrips).toBe(1);
    expect(repeated.distinctDestinations).toBe(1);
    expect(repeated.progress).toBe(1);
    expect(repeated.qualified).toBe(false);
    expect(repeated.rejectedDuplicateDestinations).toEqual(['r2', 'r3']);

    const distinct = evaluateReferralQualification({
      trips: [
        trip({ rideId: 'r1', dropPincode: '500001' }),
        trip({ rideId: 'r2', dropPincode: '500002' }),
        trip({ rideId: 'r3', kind: 'parcel', jobId: 'j3', valuePaise: 10_000, dropPincode: '500003' }),
      ],
      requiredTrips: 3,
    });
    expect(distinct.qualifyingTrips).toBe(3);
    expect(distinct.progress).toBe(3);
    expect(distinct.qualified).toBe(true);
  });

  it('blocks self, duplicate device/phone, same payout account and address cluster', () => {
    const existing = [
      {
        refereeId: 'ref_1',
        deviceFingerprintHash: hashRideReferralFingerprint('device-1'),
        phoneHash: hashRideReferralPhone('9876543210'),
        accountHash: hashReferralAccount('acct-1'),
        addressClusterHash: 'addr-hash-1',
      },
    ];
    const base = {
      referrerType: 'captain',
      referrerId: 'cap_ref',
      refereeType: 'captain',
      refereeId: 'cap_new',
      existingEvents: existing,
    };
    expect(
      evaluateReferralGraphBlocks({ ...base, referrerType: 'captain', refereeType: 'captain', referrerId: 'same', refereeId: 'same' }).reasonCode,
    ).toBe('SELF_REFERRAL_BLOCKED');
    expect(
      evaluateReferralGraphBlocks({ ...base, deviceFingerprintHash: hashRideReferralFingerprint('device-1') }).reasonCode,
    ).toBe('DUPLICATE_DEVICE_BLOCKED');
    expect(
      evaluateReferralGraphBlocks({ ...base, phoneHash: hashRideReferralPhone('9876543210') }).reasonCode,
    ).toBe('DUPLICATE_PHONE_BLOCKED');
    expect(
      evaluateReferralGraphBlocks({ ...base, secondaryPhoneHash: hashRideReferralPhone('9876543210') }).reasonCode,
    ).toBe('DUPLICATE_PHONE_BLOCKED');
    expect(
      evaluateReferralGraphBlocks({ ...base, accountHash: hashReferralAccount('acct-1') }).reasonCode,
    ).toBe('SAME_PAYOUT_ACCOUNT_BLOCKED');
    expect(
      evaluateReferralGraphBlocks({ ...base, addressClusterHash: 'addr-hash-1' }).reasonCode,
    ).toBe('ADDRESS_CLUSTER_BLOCKED');
    expect(
      evaluateReferralGraphBlocks({ ...base, deviceFingerprintHash: hashRideReferralFingerprint('device-new') }).blocked,
    ).toBe(false);
  });

  it('computes the monthly budget cap (10% projected net profit) and pauses when reached', () => {
    expect(
      computeReferralBudgetCap({ monthlyBudgetPctOfNetProfit: 10, projectedMonthlyNetProfitPaise: 10_000_000 }),
    ).toBe(1_000_000);
    expect(
      computeReferralBudgetCap({ monthlyBudgetPctOfNetProfit: 0, projectedMonthlyNetProfitPaise: 10_000_000 }),
    ).toBe(0);
    expect(computeReferralBudgetCap()).toBe(
      Math.round(
        (REFERRAL_FRAUD_DEFAULTS.projectedMonthlyNetProfitPaise *
          REFERRAL_FRAUD_DEFAULTS.monthlyBudgetPctOfNetProfit) /
          100,
      ),
    );

    const allowed = evaluateReferralBudget({
      monthlyPaidOutPaise: 20_000,
      pendingRewardPaise: 10_000,
      capPaise: 50_000,
    });
    expect(allowed).toMatchObject({ allowed: true, remainingPaise: 30_000 });
    const paused = evaluateReferralBudget({
      monthlyPaidOutPaise: 40_000,
      pendingRewardPaise: 20_000,
      capPaise: 50_000,
    });
    expect(paused).toMatchObject({
      allowed: false,
      reasonCode: 'REFERRAL_BUDGET_CAP_REACHED',
      remainingPaise: 10_000,
    });
  });
});

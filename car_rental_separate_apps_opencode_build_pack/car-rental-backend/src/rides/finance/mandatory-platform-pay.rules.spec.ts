import {
  buildMandatoryPlatformPatch,
  getMandatoryPlatformInterval,
  isMandatoryByValueCap,
  isNextRideMandatoryPlatform,
  isRideMandatoryPlatform,
} from './mandatory-platform-pay.rules';

describe('mandatory-platform-pay.rules (zero-subscription N=3)', () => {
  it('enforces mandatory platform payment every 3rd completed ride', () => {
    const env = { RIDES_MANDATORY_ONLINE_EVERY_N: '3' } as NodeJS.ProcessEnv;
    expect(getMandatoryPlatformInterval(env)).toBe(3);
    expect(isNextRideMandatoryPlatform(0, env)).toBe(false);
    expect(isNextRideMandatoryPlatform(1, env)).toBe(false);
    expect(isNextRideMandatoryPlatform(2, env)).toBe(true);
    expect(isNextRideMandatoryPlatform(3, env)).toBe(true);
  });

  it('triggers mandatory platform payment when unpaid cash commission hits value cap', () => {
    const env = {
      RIDES_MANDATORY_ONLINE_EVERY_N: '3',
      RIDES_MAX_CASH_COMMISSION_PAISE: '20000',
    } as NodeJS.ProcessEnv;
    expect(isMandatoryByValueCap(19999, env)).toBe(false);
    expect(isMandatoryByValueCap(20000, env)).toBe(true);
    // Even if completed count is only 1, high unpaid commission triggers platform-only.
    expect(isNextRideMandatoryPlatform(1, env, 25000)).toBe(true);
  });

  it('detects mandatory rides and builds strict online_100 patch without cash', () => {
    const ride = {
      rideId: 'rd_1',
      amountDuePaise: 15000,
      fareSnapshot: { totalChargePaise: 15000 },
      splitSnapshot: { bookingPaymentMode: 'split_70_30', pilotDirectPaise: 10500 },
    };
    const patch = buildMandatoryPlatformPatch(ride);
    expect(patch.mandatoryPlatformPay).toBe(true);
    expect(patch.paymentMode).toBe('online');
    expect(patch.bookingPaymentMode).toBe('online_100');
    expect(patch.allowedPaymentModes).toEqual(['online', 'company_qr']);
    expect(patch.splitSnapshot.companyCollectPaise).toBe(15000);
    expect(patch.splitSnapshot.pilotDirectPaise).toBe(0);
    expect(isRideMandatoryPlatform(patch)).toBe(true);
  });

  it('disables rule cleanly when RIDES_MANDATORY_ONLINE_EVERY_N=0', () => {
    const env = {
      RIDES_MANDATORY_ONLINE_EVERY_N: '0',
      RIDES_MAX_CASH_COMMISSION_PAISE: '0',
    } as NodeJS.ProcessEnv;
    expect(isNextRideMandatoryPlatform(10, env, 50000)).toBe(false);
  });
});

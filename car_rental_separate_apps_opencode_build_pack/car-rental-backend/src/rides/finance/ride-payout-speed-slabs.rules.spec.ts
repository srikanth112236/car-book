import { HttpException } from '@nestjs/common';
import {
  RIDE_PAYOUT_DAILY_LIMIT_CODE,
  RIDE_PAYOUT_SPEED_SLABS,
  buildPayoutDailyLimitError,
  evaluatePayoutSpeedSlabQuote,
  formatIstIso,
  isPayoutDailyLimitReached,
  isRidePayoutSpeedSlab,
  legacyPayoutSpeedToSlab,
  normalizeRidePayoutSpeedSlab,
  resolveInstantPayoutFeePaise,
  resolveNextPayoutAllowedAt,
  resolvePayoutIstDayBounds,
  resolvePayoutSlabEligibleAt,
  resolvePayoutSlabFeePaise,
} from './ride-payout-speed-slabs.rules';

// 2026-12-23 12:30 IST == 07:00 UTC.
const NOW = new Date('2026-12-23T07:00:00.000Z');

describe('payout speed slabs + IST daily limit rules', () => {
  it('normalizes canonical slabs and legacy payoutSpeed aliases', () => {
    expect([...RIDE_PAYOUT_SPEED_SLABS]).toEqual(['instant_15m', 't_plus_1', 't_plus_2']);
    expect(normalizeRidePayoutSpeedSlab({ speedSlab: 't_plus_1' })).toBe('t_plus_1');
    expect(normalizeRidePayoutSpeedSlab({ speedSlab: ' INSTANT_15M ' })).toBe('instant_15m');
    expect(normalizeRidePayoutSpeedSlab({ speedSlab: 't_plus_2' })).toBe('t_plus_2');
    expect(normalizeRidePayoutSpeedSlab({ payoutSpeed: 'standard' })).toBe('t_plus_1');
    expect(normalizeRidePayoutSpeedSlab({ payoutSpeed: 'instant' })).toBe('instant_15m');
    expect(normalizeRidePayoutSpeedSlab({ payoutSpeed: 'same_day' })).toBe('instant_15m');
    expect(normalizeRidePayoutSpeedSlab({ speedSlab: 't_plus_1', payoutSpeed: 'instant' })).toBe('t_plus_1');
    expect(normalizeRidePayoutSpeedSlab({}, { fallback: 'instant_15m' })).toBe('instant_15m');
    expect(normalizeRidePayoutSpeedSlab({})).toBeUndefined();
    expect(legacyPayoutSpeedToSlab('standard')).toBe('t_plus_1');
    expect(legacyPayoutSpeedToSlab('unknown')).toBeUndefined();
    expect(isRidePayoutSpeedSlab('instant_15m')).toBe(true);
    expect(isRidePayoutSpeedSlab('instant')).toBe(false);
    expect(() => normalizeRidePayoutSpeedSlab({ speedSlab: 'bitcoin' })).toThrow('speedSlab must be one of');
  });

  it('resolves the configurable INSTANT_PAYOUT_FEE_PAISE (default Rs 5, 0 allowed) and keeps T+1/T+2 free', () => {
    expect(resolveInstantPayoutFeePaise({})).toBe(500);
    expect(resolveInstantPayoutFeePaise({ INSTANT_PAYOUT_FEE_PAISE: '0' })).toBe(0);
    expect(resolveInstantPayoutFeePaise({ INSTANT_PAYOUT_FEE_PAISE: '750' })).toBe(750);
    expect(resolveInstantPayoutFeePaise({ INSTANT_PAYOUT_FEE_PAISE: '999999' })).toBe(10_000);
    expect(resolveInstantPayoutFeePaise({ INSTANT_PAYOUT_FEE_PAISE: 'not-a-number' })).toBe(500);
    expect(resolveInstantPayoutFeePaise({}, 1_250)).toBe(1_250);

    expect(resolvePayoutSlabFeePaise('instant_15m', {})).toBe(500);
    expect(resolvePayoutSlabFeePaise('instant_15m', { INSTANT_PAYOUT_FEE_PAISE: '0' })).toBe(0);
    expect(resolvePayoutSlabFeePaise('t_plus_1', { INSTANT_PAYOUT_FEE_PAISE: '900' })).toBe(0);
    expect(resolvePayoutSlabFeePaise('t_plus_2', { INSTANT_PAYOUT_FEE_PAISE: '900' })).toBe(0);
  });

  it('quotes each slab with arrival labels, fee and net payout', () => {
    const instant = evaluatePayoutSpeedSlabQuote({
      speedSlab: 'instant_15m',
      amountPaise: 200_000,
      env: {},
    });
    expect(instant).toMatchObject({
      speedSlab: 'instant_15m',
      label: '15-Minute Priority',
      arrivalLabel: 'Within ~15 minutes',
      feePaise: 500,
      amountPaise: 200_000,
      netPayoutPaise: 199_500,
      feeReasonCode: 'INSTANT_15M_FEE',
      providerSpeed: 'instant',
    });

    const zeroFee = evaluatePayoutSpeedSlabQuote({
      speedSlab: 'instant_15m',
      amountPaise: 200_000,
      env: { INSTANT_PAYOUT_FEE_PAISE: '0' },
    });
    expect(zeroFee.feePaise).toBe(0);
    expect(zeroFee.netPayoutPaise).toBe(200_000);

    const t1 = evaluatePayoutSpeedSlabQuote({
      speedSlab: 't_plus_1',
      amountPaise: 200_000,
      env: { INSTANT_PAYOUT_FEE_PAISE: '750' },
    });
    expect(t1).toMatchObject({
      label: 'Next-Day (T+1)',
      arrivalLabel: 'Next business day',
      feePaise: 0,
      netPayoutPaise: 200_000,
      feeReasonCode: 'T_PLUS_1_FREE',
      providerSpeed: 'standard',
    });

    const t2 = evaluatePayoutSpeedSlabQuote({
      speedSlab: 't_plus_2',
      amountPaise: 200_000,
      env: {},
    });
    expect(t2).toMatchObject({
      label: 'Standard (T+2)',
      arrivalLabel: 'Up to 2 business days',
      feePaise: 0,
      netPayoutPaise: 200_000,
      feeReasonCode: 'T_PLUS_2_FREE',
      providerSpeed: 'standard',
    });
    expect(() =>
      evaluatePayoutSpeedSlabQuote({ speedSlab: 't_plus_1', amountPaise: -1 }),
    ).toThrow('amountPaise must be a non-negative safe integer paise amount');
  });

  it('computes IST calendar-day bounds (Asia/Kolkata, no DST) including midnight boundaries', () => {
    const bounds = resolvePayoutIstDayBounds(NOW);
    expect(bounds.dayKey).toBe('2026-12-23');
    expect(bounds.start.toISOString()).toBe('2026-12-22T18:30:00.000Z');
    expect(bounds.end.toISOString()).toBe('2026-12-23T18:30:00.000Z');

    // 23:59:59.999 IST on Dec 23 still belongs to Dec 23.
    const lastMs = resolvePayoutIstDayBounds(new Date('2026-12-23T18:29:59.999Z'));
    expect(lastMs.dayKey).toBe('2026-12-23');
    // 00:00:00.000 IST on Dec 24 starts the next IST day.
    const midnight = resolvePayoutIstDayBounds(new Date('2026-12-23T18:30:00.000Z'));
    expect(midnight.dayKey).toBe('2026-12-24');
    expect(midnight.start.toISOString()).toBe('2026-12-23T18:30:00.000Z');
    expect(midnight.end.toISOString()).toBe('2026-12-24T18:30:00.000Z');
  });

  it('exposes nextAllowedAt as next IST midnight formatted with +05:30', () => {
    expect(resolveNextPayoutAllowedAt(NOW)).toBe('2026-12-24T00:00:00.000+05:30');
    expect(formatIstIso(new Date('2026-12-23T18:30:00.000Z'))).toBe(
      '2026-12-24T00:00:00.000+05:30',
    );
    expect(resolveNextPayoutAllowedAt(new Date('2026-12-23T18:30:00.000Z'))).toBe(
      '2026-12-25T00:00:00.000+05:30',
    );
  });

  it('defines distinct T+1 / T+2 release times via eligibleAt', () => {
    expect(resolvePayoutSlabEligibleAt('instant_15m', NOW).toISOString()).toBe(
      '2026-12-23T07:00:00.000Z',
    );
    expect(resolvePayoutSlabEligibleAt('t_plus_1', NOW).toISOString()).toBe(
      '2026-12-23T18:30:00.000Z',
    );
    expect(resolvePayoutSlabEligibleAt('t_plus_2', NOW).toISOString()).toBe(
      '2026-12-24T18:30:00.000Z',
    );
  });

  it('builds the 429 PAYOUT_DAILY_LIMIT_REACHED error with nextAllowedAt and quota flags', () => {
    expect(isPayoutDailyLimitReached(0)).toBe(false);
    expect(isPayoutDailyLimitReached(1)).toBe(true);
    expect(isPayoutDailyLimitReached(1, 2)).toBe(false);
    expect(isPayoutDailyLimitReached(2, 2)).toBe(true);

    const error = buildPayoutDailyLimitError({ now: NOW, payoutsToday: 1, maxPerDay: 1 });
    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(429);
    expect(error.getResponse()).toMatchObject({
      code: RIDE_PAYOUT_DAILY_LIMIT_CODE,
      reasonCode: 'DAILY_REQUEST_LIMIT',
      nextAllowedAt: '2026-12-24T00:00:00.000+05:30',
      payoutsToday: 1,
      maxPerDay: 1,
      quotaResetsAtLabel: '12:00 AM IST',
    });
  });
});

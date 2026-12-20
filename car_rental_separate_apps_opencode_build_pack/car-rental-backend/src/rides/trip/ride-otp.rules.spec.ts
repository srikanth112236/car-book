import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import {
  generateRideOtp,
  hashRideOtp,
  resolveRideOtpMaxAttempts,
  resolveRideOtpSecret,
  resolveRideOtpTtlSeconds,
  validateRideOtpCode,
  verifyRideOtpHash,
} from './ride-otp.rules';

const BASE = { companyId: 'comp_a', rideId: 'rd_1', otp: '1234' };

describe('ride handover OTP rules (Phase 2.5)', () => {
  it('uses deterministic dev fixtures in non-production and random 4-digit codes in production', () => {
    expect(generateRideOtp({ stage: 'pickup', env: {} })).toBe('1234');
    expect(generateRideOtp({ stage: 'drop', env: {} })).toBe('1234');
    expect(generateRideOtp({ stage: 'pickup', env: { RIDE_DEV_OTP_CODE: '2468' } })).toBe('2468');
    expect(
      generateRideOtp({
        stage: 'pickup',
        env: { RIDE_DEV_OTP_CODE: '2468', RIDE_DEV_PICKUP_OTP: '1357' },
      }),
    ).toBe('1357');
    expect(
      generateRideOtp({
        stage: 'drop',
        env: { RIDE_DEV_OTP_CODE: '2468', RIDE_DEV_PICKUP_OTP: '1357', RIDE_DEV_DROP_OTP: '8642' },
      }),
    ).toBe('8642');
    expect(generateRideOtp({ stage: 'pickup', env: { RIDE_DEV_OTP_CODE: 'bad' } })).toBe('1234');
    expect(() => generateRideOtp({ stage: 'other' as any, env: {} })).toThrow(BadRequestException);

    const prodEnv = { NODE_ENV: 'production', RIDE_OTP_SECRET: 'prod-secret' };
    const prodOtp = generateRideOtp({ stage: 'pickup', env: prodEnv });
    expect(prodOtp).toMatch(/^[0-9]{4}$/);
    expect(resolveRideOtpSecret(prodEnv)).toBe('prod-secret');
    expect(() => resolveRideOtpSecret({ NODE_ENV: 'production' })).toThrow(ServiceUnavailableException);
    expect(resolveRideOtpSecret({})).toBe('dev-rides-otp-secret');
  });

  it('hashes with HMAC per company/ride/stage and verifies timing-safely', () => {
    const pickupHash = hashRideOtp({ ...BASE, stage: 'pickup' }, {});
    const dropHash = hashRideOtp({ ...BASE, stage: 'drop' }, {});
    expect(pickupHash).toMatch(/^[a-f0-9]{64}$/);
    expect(dropHash).toMatch(/^[a-f0-9]{64}$/);
    expect(pickupHash).not.toBe(dropHash);
    expect(hashRideOtp({ ...BASE, stage: 'pickup', rideId: 'rd_2' }, {})).not.toBe(pickupHash);
    expect(hashRideOtp({ ...BASE, stage: 'pickup', otp: '9999' }, {})).not.toBe(pickupHash);

    expect(verifyRideOtpHash({ ...BASE, stage: 'pickup' }, pickupHash, {})).toBe(true);
    expect(verifyRideOtpHash({ ...BASE, stage: 'drop' }, pickupHash, {})).toBe(false);
    expect(verifyRideOtpHash({ ...BASE, stage: 'pickup', otp: '0000' }, pickupHash, {})).toBe(false);
    expect(verifyRideOtpHash({ ...BASE, stage: 'pickup' }, 'not-a-hash', {})).toBe(false);
    expect(verifyRideOtpHash({ ...BASE, stage: 'pickup' }, '', {})).toBe(false);
    expect(() => hashRideOtp({ companyId: '', rideId: 'rd_1', stage: 'pickup', otp: '1234' }, {})).toThrow(
      BadRequestException,
    );
  });

  it('validates OTP format and resolves TTL/max attempt env clamps', () => {
    expect(validateRideOtpCode('1234')).toBe('1234');
    expect(validateRideOtpCode(' 123456 ')).toBe('123456');
    expect(() => validateRideOtpCode('12')).toThrow(BadRequestException);
    expect(() => validateRideOtpCode('abcd')).toThrow(BadRequestException);

    expect(resolveRideOtpTtlSeconds({})).toBe(24 * 3600);
    expect(resolveRideOtpTtlSeconds({ RIDE_OTP_TTL_SECONDS: '10' })).toBe(300);
    expect(resolveRideOtpTtlSeconds({ RIDE_OTP_TTL_SECONDS: '9999999' })).toBe(72 * 3600);
    expect(resolveRideOtpMaxAttempts({})).toBe(5);
    expect(resolveRideOtpMaxAttempts({ RIDE_OTP_MAX_ATTEMPTS: '1' })).toBe(3);
    expect(resolveRideOtpMaxAttempts({ RIDE_OTP_MAX_ATTEMPTS: '99' })).toBe(10);
  });
});

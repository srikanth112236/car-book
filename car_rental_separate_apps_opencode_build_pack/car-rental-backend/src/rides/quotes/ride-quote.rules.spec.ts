import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { RIDE_QUOTE_TTL_SECONDS_DEFAULT, RIDE_QUOTE_TTL_SECONDS_MAX } from '../contracts/ride-domain';
import {
  isValidRideQuoteTokenPayload,
  normalizeRideQuotePaymentMode,
  normalizeRideQuotePoint,
  resolveRideQuoteSecret,
  resolveRideQuoteTtlSeconds,
  type RideQuoteTokenPayload,
} from './ride-quote.rules';

const VALID_PAYLOAD: RideQuoteTokenPayload = {
  v: 1,
  quoteId: 'rq_1',
  companyId: 'comp_a',
  zoneId: 'zone_a',
  vehicleClass: 'BIKE',
  paymentMode: 'online',
  distanceKm: 5,
  durationMin: 15,
  rateCardId: 'rc_1',
  rateCardVersion: 1,
  fareSubtotalPaise: 5000,
  platformFeeChargePaise: 300,
  totalChargePaise: 5300,
  iat: 1000,
  exp: 301000,
};

describe('rides quote rules (Phase 1.4)', () => {
  it('resolves quote TTL default 300s, override/env and 600s max clamp', () => {
    expect(RIDE_QUOTE_TTL_SECONDS_DEFAULT).toBe(300);
    expect(RIDE_QUOTE_TTL_SECONDS_MAX).toBe(600);
    expect(resolveRideQuoteTtlSeconds({})).toBe(300);
    expect(resolveRideQuoteTtlSeconds({ RIDE_QUOTE_TTL_SECONDS: '120' })).toBe(120);
    expect(resolveRideQuoteTtlSeconds({ RIDE_QUOTE_TTL_SECONDS: '9999' })).toBe(600);
    expect(resolveRideQuoteTtlSeconds({ RIDE_QUOTE_TTL_SECONDS: '0' })).toBe(300);
    expect(resolveRideQuoteTtlSeconds({ RIDE_QUOTE_TTL_SECONDS: 'abc' })).toBe(300);
    expect(resolveRideQuoteTtlSeconds({}, 60)).toBe(60);
    expect(resolveRideQuoteTtlSeconds({ RIDE_QUOTE_TTL_SECONDS: '120' }, 90)).toBe(90);
  });

  it('requires an explicit quote secret in production and falls back in non-prod', () => {
    expect(resolveRideQuoteSecret({ RIDE_QUOTE_SECRET: 'secret-1' })).toBe('secret-1');
    expect(resolveRideQuoteSecret({ RIDES_QUOTE_SECRET: 'secret-2' })).toBe('secret-2');
    expect(resolveRideQuoteSecret({})).toBe('dev-rides-quote-secret');
    expect(() => resolveRideQuoteSecret({ NODE_ENV: 'production' })).toThrow(ServiceUnavailableException);
    try {
      resolveRideQuoteSecret({ NODE_ENV: 'production' });
    } catch (error) {
      expect((error as ServiceUnavailableException).getResponse()).toMatchObject({ code: 'RIDE_PROVIDER_NOT_CONFIGURED' });
    }
  });

  it('normalizes pickup/drop points and payment mode', () => {
    expect(normalizeRideQuotePoint({ lat: '17.44', lng: '78.44', pincode: '500081', addressLabel: ' Gate 2 ' }, 'pickup')).toEqual({
      lat: 17.44,
      lng: 78.44,
      pincode: '500081',
      addressLabel: 'Gate 2',
    });
    expect(normalizeRideQuotePoint({ lat: 17.44, lng: 78.44 }, 'drop')).toEqual({ lat: 17.44, lng: 78.44 });
    expect(() => normalizeRideQuotePoint(null, 'pickup')).toThrow(BadRequestException);
    expect(() => normalizeRideQuotePoint({ lat: 95, lng: 78 }, 'pickup')).toThrow(BadRequestException);
    expect(() => normalizeRideQuotePoint({ lat: 17, lng: 181 }, 'drop')).toThrow(BadRequestException);
    expect(() => normalizeRideQuotePoint({ lat: 17, lng: 78, pincode: '012345' }, 'drop')).toThrow(BadRequestException);
    expect(() => normalizeRideQuotePoint({ lat: 17, lng: 78, addressLabel: 'x'.repeat(201) }, 'drop')).toThrow(BadRequestException);

    expect(normalizeRideQuotePaymentMode(undefined)).toBeUndefined();
    expect(normalizeRideQuotePaymentMode(' ONLINE ')).toBe('online');
    expect(normalizeRideQuotePaymentMode('company_qr')).toBe('company_qr');
    expect(() => normalizeRideQuotePaymentMode('card')).toThrow(BadRequestException);
  });

  it('validates quote token payload shape', () => {
    expect(isValidRideQuoteTokenPayload(VALID_PAYLOAD)).toBe(true);
    expect(isValidRideQuoteTokenPayload({ ...VALID_PAYLOAD, paymentMode: undefined })).toBe(true);
    expect(isValidRideQuoteTokenPayload({ ...VALID_PAYLOAD, v: 2 })).toBe(false);
    expect(isValidRideQuoteTokenPayload({ ...VALID_PAYLOAD, quoteId: '' })).toBe(false);
    expect(isValidRideQuoteTokenPayload({ ...VALID_PAYLOAD, totalChargePaise: -1 })).toBe(false);
    expect(isValidRideQuoteTokenPayload({ ...VALID_PAYLOAD, exp: 'soon' })).toBe(false);
    expect(isValidRideQuoteTokenPayload(null)).toBe(false);
    expect(isValidRideQuoteTokenPayload([])).toBe(false);
  });
});

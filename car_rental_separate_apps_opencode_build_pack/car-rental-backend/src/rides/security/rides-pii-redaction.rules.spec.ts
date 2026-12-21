import {
  RIDE_PII_DATA_CATEGORIES,
  RIDE_PII_DATA_CATEGORY_IDS,
  classifyRidePiiField,
  redactRidePii,
  redactRidePiiText,
  roundRideCoordinates,
  scanRidePiiText,
} from './rides-pii-redaction.rules';

describe('rides PII classification and redaction rules (Phase 8.7)', () => {
  const sample = [
    'Call 9876543210',
    'email asha@example.com',
    'UPI asha@okhdfcbank',
    'PAN ABCDE1234F',
    'Aadhaar 2345 6789 0123',
    'IFSC HDFC0001234',
    'account number 123456789012',
    'card 4111 1111 1111 1111',
    'Bearer abcdefghijklmnopqrstuvwxyz012345',
  ].join(' | ');

  it('scans free text for all PII categories without returning raw values', () => {
    const result = scanRidePiiText(sample);
    const categories = result.findings.map((finding) => finding.category);
    expect(categories).toEqual(
      expect.arrayContaining([
        'phone',
        'email',
        'upi',
        'pan',
        'aadhaar',
        'ifsc',
        'bank_account',
        'card',
        'auth_token',
      ]),
    );
    expect(result.total).toBeGreaterThanOrEqual(9);
    for (const finding of result.findings) {
      expect(finding.count).toBeGreaterThan(0);
      expect(finding.maskedSamples.every((entry) => entry.startsWith('[REDACTED:'))).toBe(true);
    }
    const serialized = JSON.stringify(result);
    for (const raw of [
      '9876543210',
      'asha@example.com',
      'asha@okhdfcbank',
      'ABCDE1234F',
      '234567890123',
      'HDFC0001234',
      '123456789012',
      '4111111111111111',
      'abcdefghijklmnopqrstuvwxyz012345',
    ]) {
      expect(serialized).not.toContain(raw);
    }
    expect(scanRidePiiText('plain ride id rd_123')).toEqual({ total: 0, findings: [] });
  });

  it('redacts free text and empty strings deterministically', () => {
    const redacted = redactRidePiiText('Contact 9876543210 / asha@example.com for rd_1');
    expect(redacted).toContain('[REDACTED:phone]');
    expect(redacted).toContain('[REDACTED:email]');
    expect(redacted).not.toContain('9876543210');
    expect(redacted).not.toContain('asha@example.com');
    expect(redacted).toContain('rd_1');
    expect(redactRidePiiText('')).toBe('');
  });

  it('deep-redacts sensitive keys, locations and PII strings without mutating input', () => {
    const original = {
      rideId: 'rd_1',
      customer: {
        phone: '9876543210',
        email: 'asha@example.com',
        bankAccountNumber: '123456789012',
      },
      pickup: { lat: 17.4483, lng: 78.3915, addressLabel: '12 Main Road' },
      drop: { lat: 17.45, lng: 78.46 },
      chat: [{ senderRole: 'customer', text: 'call me on 9876543210' }],
      nested: { safe: 'ok', token: 'abc' },
    };
    const snapshot = JSON.stringify(original);
    const redacted = redactRidePii(original) as Record<string, any>;
    expect(JSON.stringify(original)).toBe(snapshot);
    expect(redacted.customer).toEqual({
      phone: '[REDACTED]',
      email: '[REDACTED]',
      bankAccountNumber: '[REDACTED]',
    });
    expect(redacted.pickup).toBe('[REDACTED:LOCATION]');
    expect(redacted.drop).toBe('[REDACTED:LOCATION]');
    expect(redacted.chat[0].text).toBe('call me on [REDACTED:phone]');
    expect(redacted.nested.token).toBe('[REDACTED]');

    const coarse = redactRidePii(
      { pickup: { lat: 17.4483, lng: 78.3915, addressLabel: 'Area' }, phone: '9876543210' },
      { maskLocation: false },
    ) as Record<string, any>;
    expect(coarse.pickup).toEqual({ lat: 17.4483, lng: 78.3915, addressLabel: 'Area' });
    expect(coarse.phone).toBe('[REDACTED]');
  });

  it('rounds coordinates for coarse analytics and rejects out-of-range values', () => {
    expect(roundRideCoordinates(17.44836, 78.39153)).toEqual({
      lat: 17.45,
      lng: 78.39,
      precision: 'coarse_rounded',
    });
    expect(roundRideCoordinates(17.44836, 78.39153, 1)).toEqual({
      lat: 17.4,
      lng: 78.4,
      precision: 'coarse_rounded',
    });
    expect(roundRideCoordinates(91, 78.39)).toBeNull();
    expect(roundRideCoordinates('bad', 78.39)).toBeNull();
  });

  it('classifies field names and publishes the DPDP data-category inventory', () => {
    expect(RIDE_PII_DATA_CATEGORY_IDS).toEqual([
      'identity',
      'contact',
      'location',
      'payment',
      'kyc_payout',
      'communication',
      'safety',
      'device',
      'audit',
    ]);
    expect(RIDE_PII_DATA_CATEGORIES.find((entry) => entry.id === 'location')).toMatchObject({
      sensitivity: 'sensitive_location',
      retentionConfig: 'RIDES_LOCATION_RETENTION_DAYS',
    });
    expect(classifyRidePiiField('bankAccountNumber')).toBe('kyc_payout');
    expect(classifyRidePiiField('pickupLat')).toBe('location');
    expect(classifyRidePiiField('customerPhone')).toBe('contact');
    expect(classifyRidePiiField('amountPaise')).toBe('payment');
    expect(classifyRidePiiField('chatText')).toBe('communication');
    expect(classifyRidePiiField('sosEventId')).toBe('safety');
    expect(classifyRidePiiField('pushToken')).toBe('device');
    expect(classifyRidePiiField('authHeader')).toBe('auth');
    expect(classifyRidePiiField('')).toBe('unknown');
  });
});

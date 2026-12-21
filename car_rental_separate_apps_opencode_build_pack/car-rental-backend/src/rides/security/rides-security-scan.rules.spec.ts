import {
  isPlaceholderOrDevFallbackSecret,
  redactRideUri,
  scanRideTextForSecrets,
  scanRideTextForUnsafeLogging,
} from './rides-security-scan.rules';

describe('rides security secret/placeholder/source scan rules (Phase 8.7)', () => {
  it('identifies blank, placeholder and dev fallback secrets', () => {
    for (const value of [
      '',
      undefined,
      'short',
      'change-me',
      'dev-rides-tracking-secret',
      'rides-dev-webhook-secret',
      'wheelhouse-dev-secret-change-me',
      'dev-field-encryption-key-change-me',
      'test-secret',
      'local-key',
    ]) {
      expect({ value, placeholder: isPlaceholderOrDevFallbackSecret(value) }).toEqual({
        value,
        placeholder: true,
      });
    }
    expect(isPlaceholderOrDevFallbackSecret('s3cr3t-jwt-access-value-2026')).toBe(false);
    expect(isPlaceholderOrDevFallbackSecret('prod-encryption-key-2026')).toBe(false);
  });

  it('finds secret-like material in text and masks every value', () => {
    const text = [
      "const API_KEY = 's3cr3t-real-api-value-2026';",
      "const RIDE_WEBHOOK_DEV_SECRET_FALLBACK = 'rides-dev-webhook-secret';",
      'const key = "rzp_live_abcdefgh12345678";',
      'const aws = "AKIAABCDEFGHIJKLMNOP";',
      'mongodb://app:StrongPass99@db.internal:27017/rides',
      '-----BEGIN PRIVATE KEY-----',
      'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyXzEifQ.signaturevalue123456',
    ].join('\n');
    const findings = scanRideTextForSecrets(text);
    const kinds = findings.map((finding) => finding.kind);
    expect(kinds).toEqual(
      expect.arrayContaining([
        'hardcoded_secret_assignment',
        'razorpay_live_key',
        'aws_access_key',
        'database_uri_credentials',
        'private_key_block',
        'jwt_token',
      ]),
    );
    // Known dev fallback fixture is not reported as a leaked real secret.
    expect(
      findings.filter((finding) => finding.kind === 'hardcoded_secret_assignment'),
    ).toHaveLength(1);
    expect(findings.every((finding) => finding.maskedValue === '[REDACTED]')).toBe(true);
    const serialized = JSON.stringify(findings);
    for (const raw of [
      's3cr3t-real-api-value-2026',
      'rzp_live_abcdefgh12345678',
      'AKIAABCDEFGHIJKLMNOP',
      'StrongPass99',
      'signaturevalue123456',
    ]) {
      expect(serialized).not.toContain(raw);
    }
    expect(scanRideTextForSecrets('const label = "ride";')).toEqual([]);
  });

  it('flags console log statements that reference sensitive identifiers', () => {
    const source = [
      "console.log('ride created', rideId);",
      "console.log('customer phone', phone);",
      'logger.info({ token });',
      "console.error('authorization failed', authorization);",
    ].join('\n');
    const findings = scanRideTextForUnsafeLogging(source);
    expect(findings).toEqual([
      { line: 2, reason: 'pii_or_secret_in_log_statement', term: 'phone' },
      { line: 4, reason: 'pii_or_secret_in_log_statement', term: 'authorization' },
    ]);
    expect(scanRideTextForUnsafeLogging("console.log('safe ride id', rideId);")).toEqual([]);
  });

  it('redacts URI credentials for evidence output', () => {
    expect(redactRideUri('mongodb://app:secret@localhost:27017/rides')).toBe(
      'mongodb://***@localhost:27017/rides',
    );
    expect(redactRideUri('mongodb://localhost:27017/rides')).toBe(
      'mongodb://localhost:27017/rides',
    );
  });
});

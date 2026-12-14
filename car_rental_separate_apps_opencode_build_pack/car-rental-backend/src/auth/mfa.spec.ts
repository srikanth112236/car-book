import { generateRecoveryCodes, generateTotpSecret, otpauthUrl, totpCode, verifyTotp } from './mfa.util';

describe('MFA TOTP', () => {
  it('generates a base32 secret and a verifiable 6-digit code', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    expect(secret.length).toBeGreaterThanOrEqual(16);

    const now = 1_760_000_000_000;
    const code = totpCode(secret, now);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotp(secret, code, now)).toBe(true);
  });

  it('accepts ±1 time-step drift', () => {
    const secret = generateTotpSecret();
    const now = 1_760_000_000_000;
    const previous = totpCode(secret, now - 30_000);
    const next = totpCode(secret, now + 30_000);
    expect(verifyTotp(secret, previous, now)).toBe(true);
    expect(verifyTotp(secret, next, now)).toBe(true);
  });

  it('rejects wrong codes, malformed codes and empty secrets', () => {
    const secret = generateTotpSecret();
    const now = 1_760_000_000_000;
    const code = totpCode(secret, now);
    const wrong = code === '000000' ? '111111' : '000000';
    expect(verifyTotp(secret, wrong, now)).toBe(false);
    expect(verifyTotp(secret, 'abcdef', now)).toBe(false);
    expect(verifyTotp(secret, '12345', now)).toBe(false);
    expect(verifyTotp('', '123456', now)).toBe(false);
  });

  it('builds a standards-compliant otpauth URI and recovery codes', () => {
    const secret = generateTotpSecret();
    const url = otpauthUrl('WheelHouse', 'owner@example.com', secret);
    expect(url).toContain('otpauth://totp/');
    expect(url).toContain(`secret=${secret}`);
    expect(url).toContain('issuer=WheelHouse');
    const codes = generateRecoveryCodes(8);
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
  });
});

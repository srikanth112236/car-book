import {
  decryptObjectFields,
  decryptValue,
  encryptObjectFields,
  encryptValue,
  isEncryptedValue,
} from './field-encryption';

describe('field encryption', () => {
  it('encrypts and decrypts a sensitive value', () => {
    const encrypted = encryptValue('123456789012');
    expect(isEncryptedValue(encrypted)).toBe(true);
    expect(encrypted).not.toContain('123456789012');
    expect(decryptValue(encrypted)).toBe('123456789012');
  });

  it('is idempotent and leaves plaintext/empty values alone', () => {
    const encrypted = encryptValue('ABCDE1234F');
    expect(encryptValue(encrypted)).toBe(encrypted);
    expect(encryptValue('')).toBe('');
    expect(decryptValue('legacy-plaintext')).toBe('legacy-plaintext');
  });

  it('encrypts nested KYC objects only for sensitive keys', () => {
    const input = {
      savedKyc: {
        aadhaarNumber: '123456789012',
        panNumber: 'ABCDE1234F',
        aadhaarFrontUrl: 'https://example.com/aadhaar.jpg',
      },
      name: 'Test',
    };
    const encrypted = encryptObjectFields(input);
    expect(isEncryptedValue(encrypted.savedKyc.aadhaarNumber)).toBe(true);
    expect(isEncryptedValue(encrypted.savedKyc.panNumber)).toBe(true);
    expect(encrypted.savedKyc.aadhaarFrontUrl).toBe('https://example.com/aadhaar.jpg');
    const decrypted = decryptObjectFields(encrypted);
    expect(decrypted).toEqual(input);
  });

  it('does not return ciphertext when an encrypted value is tampered with', () => {
    const encrypted = String(encryptValue('123456789012'));
    const tampered = `${encrypted.slice(0, -2)}xx`;
    expect(decryptValue(tampered)).toBe('');
  });
});

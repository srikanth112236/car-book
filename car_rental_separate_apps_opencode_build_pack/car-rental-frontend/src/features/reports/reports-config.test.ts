import { describe, expect, it } from 'vitest';
import { maskPiiCell, toCsv } from './reports-config';

describe('report export PII masking', () => {
  it('masks phone numbers, emails and identity numbers', () => {
    expect(maskPiiCell('phone', 'Phone', '+91 98765 43210')).toBe('*********3210');
    expect(maskPiiCell('customer.email', 'Email', 'srikanth@gmail.com')).toBe('s***@gmail.com');
    expect(maskPiiCell('aadhaarNumber', 'Aadhaar', '123456789012')).toBe('********9012');
    expect(maskPiiCell('gstin', 'GSTIN', '36AAAAA0000A1Z5')).toMatch(/^\*+A1Z5$/);
  });

  it('leaves operational fields readable', () => {
    expect(maskPiiCell('registration', 'Asset', 'TS09AB1234')).toBe('TS09AB1234');
    expect(maskPiiCell('amount', 'Amount', '1500')).toBe('1500');
  });

  it('applies masking through CSV export', () => {
    const csv = toCsv(
      [
        { key: 'name', label: 'Name' },
        { key: 'phone', label: 'Phone' },
      ],
      [{ name: 'Ravi', phone: '9876543210' }],
    );
    expect(csv).toContain('"Ravi"');
    expect(csv).toContain('"******3210"');
    expect(csv).not.toContain('9876543210');
  });
});

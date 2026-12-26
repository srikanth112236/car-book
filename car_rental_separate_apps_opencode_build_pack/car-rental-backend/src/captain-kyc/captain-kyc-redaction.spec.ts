import { CaptainKycAuditService } from './captain-kyc-audit.service';
import {
  containsSensitiveKycKey,
  redactKycText,
  safeKycErrorReason,
  sanitizeKycAuditEntry,
  sanitizeKycAuditPayload,
} from './captain-kyc-redaction';

describe('captain KYC audit/redaction helpers (C0.5)', () => {
  it('scrubs identifier-shaped values from free text', () => {
    const raw =
      'DL KA0120230001234 RC KA01AB1234 UPI asha.rao@okaxis IFSC HDFC0001234 account 123456789012';
    const out = redactKycText(raw);
    expect(out).not.toContain('KA0120230001234');
    expect(out).not.toContain('KA01AB1234');
    expect(out).not.toContain('asha.rao@okaxis');
    expect(out).not.toContain('HDFC0001234');
    expect(out).not.toContain('123456789012');
    expect(out).toContain('[REDACTED_UPI]');
    expect(out).toContain('[REDACTED_DOC]');
    expect(out).toContain('[REDACTED_IFSC]');
    expect(out).toContain('[REDACTED_NUMBER]');
  });

  it('keeps only allowlisted safe metadata and drops raw sensitive keys', () => {
    const safe = sanitizeKycAuditPayload({
      dlMasked: '******1234',
      rcMasked: '******5678',
      status: 'identity_verified',
      identityVerified: true,
      nameMatchScore: 0.94,
      dlNumber: 'KA0120230001234',
      rcNumber: 'KA01AB1234',
      accountNumber: '123456789012',
      upiId: 'asha@okaxis',
      ifscCode: 'HDFC0001234',
      dlHolderName: 'Asha Rao',
      rawImage: 'data:image/jpeg;base64,AAAA',
      nested: { consentPurposes: ['identity_vehicle_check'] },
      note: 'called with UPI asha@okaxis',
    });
    expect(safe).toEqual({
      dlMasked: '******1234',
      rcMasked: '******5678',
      status: 'identity_verified',
      identityVerified: true,
      nameMatchScore: 0.94,
    });
    expect(containsSensitiveKycKey(safe)).toBe(false);
  });

  it('sanitizes complete audit entries and detects forbidden keys recursively', () => {
    const entry = sanitizeKycAuditEntry({
      companyId: 'comp_1',
      actorId: 'captain_7',
      action: 'captain.kyc.vehicle_verified',
      entity: 'captain_kyc_record',
      entityId: 'rec_1',
      after: {
        status: 'identity_verified',
        bankOrUpiMasked: '******9012',
        dlNumber: 'KA0120230001234',
        bankAccountNumber: '123456789012',
      },
    });
    expect(entry).toBeTruthy();
    expect(JSON.stringify(entry)).not.toContain('KA0120230001234');
    expect(JSON.stringify(entry)).not.toContain('123456789012');
    expect(entry!.after).toEqual({
      status: 'identity_verified',
      bankOrUpiMasked: '******9012',
    });
    expect(containsSensitiveKycKey({ outer: { bankAccountNumber: '123' } })).toBe(true);
    expect(sanitizeKycAuditEntry({ companyId: '', action: 'x' })).toBeNull();
  });

  it('produces short PII-free error reasons', () => {
    const reason = safeKycErrorReason({ code: 'CONSENT_REQUIRED', message: 'failed for asha@okaxis 123456789012' }, 60);
    expect(reason).toBe('CONSENT_REQUIRED');
    const fromMessage = safeKycErrorReason({ message: `provider failed for asha@okaxis ${'x'.repeat(300)}` }, 80);
    expect(fromMessage.length).toBeLessThanOrEqual(80);
    expect(fromMessage).not.toContain('asha@okaxis');
  });

  it('writes only sanitized audit entries through CaptainKycAuditService', async () => {
    const audit = { write: jest.fn(async () => undefined) } as any;
    const svc = new CaptainKycAuditService(audit);
    await svc.write({
      companyId: 'comp_1',
      actorId: 'captain_7',
      action: 'captain.kyc.bank_verified',
      entity: 'captain_kyc_record',
      entityId: 'rec_1',
      before: { status: 'unverified', bankOrUpiMasked: null },
      after: {
        status: 'identity_verified',
        bankVerified: true,
        bankOrUpiMasked: '******9012',
        upiId: 'asha@okaxis',
        accountNumber: '123456789012',
        rawBody: { upiId: 'asha@okaxis' },
      },
    });
    expect(audit.write).toHaveBeenCalledTimes(1);
    const written = JSON.stringify(audit.write.mock.calls[0][0]);
    expect(written).not.toContain('asha@okaxis');
    expect(written).not.toContain('123456789012');
    expect(written).toContain('******9012');
  });

  it('never throws when audit is missing or fails', async () => {
    await expect(new CaptainKycAuditService(undefined).write({ companyId: 'c', action: 'a' })).resolves.toBeUndefined();
    const failing = { write: jest.fn(async () => { throw new Error('db down asha@okaxis'); }) } as any;
    await expect(
      new CaptainKycAuditService(failing).write({ companyId: 'c', action: 'a' }),
    ).resolves.toBeUndefined();
  });
});

import 'reflect-metadata';
import mongoose from 'mongoose';
import { KYC_CONSENT_PURPOSES, KYC_DEFAULTS, KYC_STATUSES } from '../captain-kyc.constants';
import { CaptainKycRecord, CaptainKycRecordSchema } from './captain-kyc-record.schema';

const Model =
  mongoose.models.CaptainKycRecordSchemaSpec ||
  mongoose.model('CaptainKycRecordSchemaSpec', CaptainKycRecordSchema);

describe('captain_kyc_records schema (C1.1)', () => {
  it('uses the locked collection name, timestamps and required fields', async () => {
    expect(CaptainKycRecordSchema.get('collection')).toBe('captain_kyc_records');
    expect(CaptainKycRecordSchema.get('timestamps')).toBe(true);

    const doc: any = new Model({ recordId: 'ckr_1', companyId: 'comp_1', captainId: 'cap_1' });
    await expect(doc.validate()).resolves.toBeUndefined();
    expect(doc.status).toBe('unverified');
    expect(doc.identityVerified).toBe(false);
    expect(doc.bankVerified).toBe(false);
    expect(doc.consentVersion).toBe(KYC_DEFAULTS.consentVersion);
    expect(doc.consentGivenAt).toBeNull();
    expect(doc.consentWithdrawnAt).toBeNull();
    expect(doc.lastVerifiedAt).toBeNull();
    expect(doc.expiresAt).toBeNull();
    expect(Array.from(doc.consentPurposes)).toEqual([]);
    expect(doc.version).toBe(0);
  });

  it('rejects unknown KYC statuses and consent purposes', async () => {
    const valid: any = new Model({ recordId: 'ckr_1', companyId: 'comp_1', captainId: 'cap_1', status: 'unverified' });
    await expect(valid.validate()).resolves.toBeUndefined();

    const badStatus: any = new Model({ recordId: 'ckr_2', companyId: 'comp_1', captainId: 'cap_2', status: 'approved' });
    await expect(badStatus.validate()).rejects.toBeDefined();

    const badPurpose: any = new Model({
      recordId: 'ckr_3',
      companyId: 'comp_1',
      captainId: 'cap_3',
      consentPurposes: ['unknown_purpose'],
    });
    await expect(badPurpose.validate()).rejects.toBeDefined();
  });

  it('has no raw identifier/image fields and hides hashes from default selects', () => {
    for (const forbidden of [
      'dlNumber',
      'rcNumber',
      'accountNumber',
      'bankAccountNumber',
      'upiId',
      'ifscCode',
      'dlHolderName',
      'rcHolderName',
      'accountHolderName',
      'documentImage',
      'photo',
      'rawBody',
    ]) {
      expect(CaptainKycRecordSchema.path(forbidden)).toBeUndefined();
    }
    for (const hashField of ['dlHash', 'rcHash', 'bankOrUpiHash', 'bankVerifiedForHash']) {
      const path = CaptainKycRecordSchema.path(hashField) as any;
      expect(path).toBeDefined();
      expect(path.options.select).toBe(false);
    }
    for (const maskedField of ['dlMasked', 'rcMasked', 'bankOrUpiMasked']) {
      expect(CaptainKycRecordSchema.path(maskedField)).toBeDefined();
    }
    expect(CaptainKycRecord).toBeDefined();
  });

  it('declares indexes that match the index manifest', () => {
    const indexMap = new Map(
      CaptainKycRecordSchema.indexes().map(([keys, options]: any) => [options?.name, { keys, options }]),
    );
    expect(indexMap.get('ux_captainkycrecords_company_captain')).toMatchObject({
      keys: { companyId: 1, captainId: 1 },
      options: { unique: true },
    });
    expect(indexMap.get('ix_captainkycrecords_company_dl_hash')).toMatchObject({
      keys: { companyId: 1, dlHash: 1, status: 1 },
    });
    expect(indexMap.get('ix_captainkycrecords_company_rc_hash')).toMatchObject({
      keys: { companyId: 1, rcHash: 1, status: 1 },
    });
    expect(indexMap.get('ix_captainkycrecords_company_bank_hash')).toMatchObject({
      keys: { companyId: 1, bankOrUpiHash: 1 },
    });
    expect(indexMap.get('ix_captainkycrecords_expiry_status')).toMatchObject({
      keys: { status: 1, expiresAt: 1 },
    });
    expect(KYC_STATUSES).toContain('identity_verified');
    expect(KYC_CONSENT_PURPOSES).toEqual(['identity_vehicle_check', 'payout_bank_check']);
  });
});

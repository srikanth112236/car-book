import {
  normalizeVehicleRegistration,
  validateRiderDocumentNumber,
} from '../riders/rider-document-format.rules';
import { ManualEntryKycProvider } from './manual-entry-kyc.provider';
import { createDeliveryProviders } from './delivery-provider-config';

describe('manual-entry KYC bypass + number format validation', () => {
  it('validates Indian document number formats and normalises separators/case', () => {
    expect(validateRiderDocumentNumber('aadhaar', '1234 5678 9012')).toEqual({
      ok: true,
      normalized: '123456789012',
    });
    expect(validateRiderDocumentNumber('aadhaar', '1234567890')).toMatchObject({ ok: false });
    expect(validateRiderDocumentNumber('pan', 'abcde1234f')).toEqual({
      ok: true,
      normalized: 'ABCDE1234F',
    });
    expect(validateRiderDocumentNumber('pan', 'ABCD12345F')).toMatchObject({ ok: false });
    expect(validateRiderDocumentNumber('driving_licence', 'ka-01-20110001234')).toEqual({
      ok: true,
      normalized: 'KA0120110001234',
    });
    expect(validateRiderDocumentNumber('driving_licence', 'DL-123')).toMatchObject({ ok: false });
    expect(validateRiderDocumentNumber('rc', 'ka01 ab 1234')).toEqual({
      ok: true,
      normalized: 'KA01AB1234',
    });
    expect(validateRiderDocumentNumber('rc', '22 bh 1234 aa')).toEqual({
      ok: true,
      normalized: '22BH1234AA',
    });
    expect(validateRiderDocumentNumber('rc', '12345')).toMatchObject({ ok: false });
    expect(validateRiderDocumentNumber('insurance', 'pol-2026-001')).toEqual({
      ok: true,
      normalized: 'POL-2026-001',
    });
    expect(validateRiderDocumentNumber('puc', 'ab')).toMatchObject({ ok: false });
    expect(validateRiderDocumentNumber('selfie', '')).toEqual({ ok: true, normalized: '' });
    expect(validateRiderDocumentNumber('aadhaar', '')).toMatchObject({
      ok: false,
      message: expect.stringContaining('required'),
    });
  });

  it('accepts standard and BH-series vehicle registrations and rejects malformed values', () => {
    expect(normalizeVehicleRegistration('  ka01 ab 1234 ')).toEqual({
      ok: true,
      normalized: 'KA01AB1234',
    });
    expect(normalizeVehicleRegistration('mh-12-de-1433')).toEqual({
      ok: true,
      normalized: 'MH12DE1433',
    });
    expect(normalizeVehicleRegistration('22 bh 1234 aa')).toEqual({
      ok: true,
      normalized: '22BH1234AA',
    });
    for (const bad of ['', 'AB', '!!', 'KA01AB123', 'KA01ABCDE1234', '1234']) {
      expect(normalizeVehicleRegistration(bad)).toMatchObject({ ok: false });
    }
  });

  it('manual_entry is a non-production bypass labelled manual-entry-kyc and fails closed in production', async () => {
    const dev = createDeliveryProviders({ DELIVERY_KYC_PROVIDER: 'manual_entry' });
    const devStatus = dev.statuses.find((status) => status.key === 'kyc');
    expect(devStatus).toMatchObject({
      selected: 'manual_entry',
      providerName: 'manual-entry-kyc',
      mode: 'dev',
      devMode: true,
      live: false,
      ready: true,
    });
    expect(dev.kyc).toBeInstanceOf(ManualEntryKycProvider);
    const doc = await dev.kyc.verifyDocument({
      riderId: 'rider_1',
      documentType: 'pan',
      documentNumber: 'ABCDE1234F',
      documentRef: 'ref://pan',
    });
    expect(doc).toMatchObject({
      status: 'verified',
      provider: 'manual-entry-kyc',
      reasonCode: 'MANUAL_ENTRY_ACCEPTED',
      devMode: true,
    });
    const selfie = await dev.kyc.verifySelfie({
      riderId: 'rider_1',
      selfieReference: 'selfie:1',
      deviceId: 'dev_1',
    } as any);
    expect(selfie).toMatchObject({ verified: true, provider: 'manual-entry-kyc' });

    const prod = createDeliveryProviders({
      NODE_ENV: 'production',
      DELIVERY_KYC_PROVIDER: 'manual_entry',
    });
    const prodStatus = prod.statuses.find((status) => status.key === 'kyc');
    expect(prodStatus).toMatchObject({
      selected: 'manual_entry',
      mode: 'unavailable',
      ready: false,
      reason: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
    });
    await expect(
      prod.kyc.verifyDocument({
        riderId: 'rider_1',
        documentType: 'pan',
        documentNumber: 'ABCDE1234F',
        documentRef: 'ref://pan',
      }),
    ).rejects.toMatchObject({ status: 503 });
  });
});

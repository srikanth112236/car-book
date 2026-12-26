import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CaptainKycService, type CaptainKycPrincipal } from './captain-kyc.service';
import {
  hashBankOrUpi,
  hashKycIdentifier,
  validateBankOrUpiDetails,
} from './captain-kyc.rules';
import { containsSensitiveKycKey } from './captain-kyc-redaction';
import type { IVerificationProvider } from './providers/verification-provider.interface';
import type { VerifyVehicleDlDto } from './dto/captain-kyc.dto';

const NOW = new Date('2026-12-23T10:00:00.000Z');
const PEPPER = 'unit-test-kyc-pepper-0123456789';
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  KYC_HASH_PEPPER: PEPPER,
  KYC_UNVERIFIED_TTL_DAYS: '30',
  KYC_NAME_MATCH_TOLERANCE: '0.85',
};
const OPTIONS = { now: NOW, env: ENV };
const PRINCIPAL: CaptainKycPrincipal = { companyId: 'comp_1', riderId: 'cap_1' };

function matchesFilter(doc: any, filter: any): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$or') {
      if (!Array.isArray(expected) || !expected.some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (expected && typeof expected === 'object' && '$ne' in (expected as any)) {
      if (doc[key] === (expected as any).$ne) return false;
      continue;
    }
    if (doc[key] !== expected) return false;
  }
  return true;
}

function createFakeRecords(initial: any[] = []) {
  const docs: any[] = initial.map((doc) => ({
    status: 'unverified',
    identityVerified: false,
    bankVerified: false,
    consentPurposes: [],
    version: 0,
    ...doc,
  }));
  const chain = (value: any) => {
    const query: any = {
      select: () => query,
      lean: async () => (value ? { ...value } : null),
    };
    return query;
  };
  const applyUpdate = (target: any, update: any) => {
    const out = { ...target };
    for (const [key, value] of Object.entries(update.$set ?? {})) out[key] = value;
    for (const key of Object.keys(update.$unset ?? {})) delete out[key];
    for (const [key, value] of Object.entries(update.$inc ?? {})) {
      out[key] = (Number(out[key]) || 0) + Number(value);
    }
    return out;
  };
  const model: any = {
    findOne: jest.fn((filter: any) => chain(docs.find((doc) => matchesFilter(doc, filter)) ?? null)),
    findOneAndUpdate: jest.fn((filter: any, update: any, opts: any) => {
      const index = docs.findIndex((doc) => matchesFilter(doc, filter));
      let saved: any = null;
      if (index >= 0) {
        saved = applyUpdate(docs[index], update);
        docs[index] = saved;
      } else if (opts?.upsert) {
        const seed = {
          companyId: filter.companyId,
          captainId: filter.captainId,
          status: 'unverified',
          identityVerified: false,
          bankVerified: false,
          consentGivenAt: null,
          consentWithdrawnAt: null,
          lastVerifiedAt: null,
          expiresAt: null,
          consentPurposes: [],
          version: 0,
          ...(update.$setOnInsert ?? {}),
        };
        saved = applyUpdate(seed, update);
        docs.push(saved);
      }
      return chain(saved);
    }),
  };
  return { model, docs };
}

function createProvider(overrides: Partial<IVerificationProvider> = {}): any {
  return {
    name: 'test-kyc-provider',
    live: false,
    verifyDl: jest.fn(async (input: any) => ({
      verified: true,
      providerRefId: 'dl_ref',
      holderName: input?.holderName,
    })),
    verifyRc: jest.fn(async (input: any) => ({
      verified: true,
      providerRefId: 'rc_ref',
      holderName: input?.holderName,
    })),
    startDigiLockerSession: jest.fn(async () => ({
      sessionId: 'sess_1',
      redirectUrl: 'https://mock.digilocker.local/consent/sess_1',
      expiresAt: new Date(NOW.getTime() + 15 * 60_000).toISOString(),
    })),
    completeDigiLockerSession: jest.fn(async () => ({
      verified: true,
      providerRefId: 'dl_complete_ref',
      dlNumber: 'KA0120230001234',
      rcNumber: 'KA01AB1234',
      dlHolderName: 'Asha Rao',
      rcHolderName: 'Asha Rao',
      nameMatchScore: 1,
    })),
    verifyBankOrUpi: jest.fn(async () => ({ verified: true, providerRefId: 'bank_ref' })),
    ...overrides,
  };
}

function createService(
  initial: any[] = [],
  overrides: { provider?: any; audit?: any; riders?: any; metrics?: any } = {},
) {
  const { model, docs } = createFakeRecords(initial);
  const provider = overrides.provider ?? createProvider();
  const audit = overrides.audit ?? { write: jest.fn(async () => undefined) };
  const service = new CaptainKycService(
    model as any,
    provider,
    audit,
    overrides.riders,
    overrides.metrics,
  );
  return { service, model, docs, provider, audit };
}

function createRiderModel(rider: any = null) {
  return {
    findOne: jest.fn(() => ({
      lean: async () => (rider ? { ...rider } : null),
    })),
    updateOne: jest.fn(async () => ({ modifiedCount: 1 })),
  };
}

function bankDto(overrides: Record<string, any> = {}) {
  return {
    method: 'bank',
    accountHolderName: 'Asha Rao',
    accountNumber: '123456789012',
    ifscCode: 'HDFC0001234',
    consentGiven: true,
    consentPurposes: ['payout_bank_check'],
    ...overrides,
  } as any;
}

function bankHashOf(accountNumber = '123456789012', ifscCode = 'HDFC0001234'): string {
  const parsed = validateBankOrUpiDetails({
    method: 'bank',
    accountHolderName: 'Asha Rao',
    accountNumber,
    ifscCode,
  });
  if (!parsed.ok) throw new Error('invalid bank fixture');
  return hashBankOrUpi(parsed.value, PEPPER);
}

function validDto(overrides: Partial<VerifyVehicleDlDto> = {}): VerifyVehicleDlDto {
  return {
    dlNumber: 'KA0120230001234',
    rcNumber: 'KA01AB1234',
    dlHolderName: 'Asha Rao',
    rcHolderName: 'Asha Rao',
    consentGiven: true,
    consentPurposes: ['identity_vehicle_check'],
    ...overrides,
  } as VerifyVehicleDlDto;
}

async function captureError(fn: () => Promise<any>): Promise<any> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('Expected operation to reject');
}

describe('CaptainKycService — Stage 1 identity/vehicle (C2.2–C2.7)', () => {
  it('returns safe unverified status before any KYC record exists', async () => {
    const { service } = createService();
    const status = await service.getStatus(PRINCIPAL, OPTIONS);
    expect(status).toMatchObject({
      kycStatus: 'unverified',
      identityVerified: false,
      bankVerified: false,
      nameMatchScore: null,
      consentGivenAt: null,
      canClaimPayouts: false,
      expiresAt: null,
    });
  });

  it('rejects invalid DL/RC format with 0 provider calls and no draft record', async () => {
    for (const [patch, reasonCode] of [
      [{ dlNumber: 'KA01AB1234' }, 'DL_FORMAT_INVALID'],
      [{ rcNumber: 'NOTARC' }, 'RC_FORMAT_INVALID'],
    ] as Array<[Partial<VerifyVehicleDlDto>, string]>) {
      const { service, provider, docs } = createService();
      const error = await captureError(() =>
        service.verifyVehicleDl(PRINCIPAL, validDto(patch as any), OPTIONS),
      );
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getStatus()).toBe(400);
      expect(error.getResponse()).toMatchObject({
        code: 'KYC_FORMAT_INVALID',
        reasonCode,
      });
      expect(provider.verifyDl).not.toHaveBeenCalled();
      expect(provider.verifyRc).not.toHaveBeenCalled();
      expect(provider.verifyBankOrUpi).not.toHaveBeenCalled();
      expect(docs).toHaveLength(0);
    }
  });

  it('blocks missing/false/wrong-purpose consent with CONSENT_REQUIRED and 0 provider calls', async () => {
    for (const patch of [
      { consentGiven: false },
      { consentGiven: undefined },
      { consentGiven: true, consentPurposes: ['payout_bank_check'] as any },
    ]) {
      const { service, provider, docs } = createService();
      const error = await captureError(() =>
        service.verifyVehicleDl(PRINCIPAL, validDto(patch), OPTIONS),
      );
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getStatus()).toBe(400);
      expect(error.getResponse()).toMatchObject({ code: 'CONSENT_REQUIRED' });
      expect(provider.verifyDl).not.toHaveBeenCalled();
      expect(provider.verifyRc).not.toHaveBeenCalled();
      expect(docs).toHaveLength(0);
    }
  });

  it('detects duplicate dlHash before any provider call', async () => {
    const { service, provider, docs } = createService([
      {
        recordId: 'other_dl',
        companyId: 'comp_1',
        captainId: 'cap_other',
        status: 'identity_verified',
        identityVerified: true,
        dlHash: hashKycIdentifier('dl', 'KA0120230001234', PEPPER),
      },
    ]);
    const error = await captureError(() =>
      service.verifyVehicleDl(PRINCIPAL, validDto(), OPTIONS),
    );
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getStatus()).toBe(409);
    expect(error.getResponse()).toMatchObject({
      code: 'DUPLICATE_IDENTITY',
      reasonCode: 'duplicate_identity',
    });
    expect(provider.verifyDl).not.toHaveBeenCalled();
    expect(provider.verifyRc).not.toHaveBeenCalled();
    const flagged = docs.find((doc) => doc.captainId === 'cap_1');
    expect(flagged).toMatchObject({
      status: 'rejected',
      identityVerified: false,
      rejectionReasonCode: 'duplicate_identity',
    });
    expect(JSON.stringify(flagged)).not.toContain('KA0120230001234');
  });

  it('detects duplicate rcHash before any provider call', async () => {
    const { service, provider, docs } = createService([
      {
        recordId: 'other_rc',
        companyId: 'comp_1',
        captainId: 'cap_other',
        status: 'identity_verified',
        identityVerified: true,
        rcHash: hashKycIdentifier('rc', 'KA01AB1234', PEPPER),
      },
    ]);
    const error = await captureError(() =>
      service.verifyVehicleDl(PRINCIPAL, validDto(), OPTIONS),
    );
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toMatchObject({
      code: 'DUPLICATE_IDENTITY',
      reasonCode: 'duplicate_identity',
    });
    expect(provider.verifyDl).not.toHaveBeenCalled();
    expect(provider.verifyRc).not.toHaveBeenCalled();
    expect(docs.find((doc) => doc.captainId === 'cap_1')).toMatchObject({
      status: 'rejected',
      rejectionReasonCode: 'duplicate_identity',
    });
  });

  it('completes Stage 1 as identity_verified without bank verification and stores only masks/hashes', async () => {
    const { service, provider, audit, docs } = createService();
    const status = await service.verifyVehicleDl(PRINCIPAL, validDto(), OPTIONS);

    expect(status).toMatchObject({
      kycStatus: 'identity_verified',
      identityVerified: true,
      bankVerified: false,
      nameMatchScore: 1,
      canClaimPayouts: false,
      dlMasked: '******1234',
      rcMasked: '******1234',
      consentVersion: 'kyc-consent-v1',
      consentPurposes: ['identity_vehicle_check'],
    });
    expect(status.consentGivenAt).toBe(NOW.toISOString());
    expect(status.lastVerifiedAt).toBe(NOW.toISOString());
    expect(status.expiresAt).toBeNull();

    expect(provider.verifyDl).toHaveBeenCalledTimes(1);
    expect(provider.verifyRc).toHaveBeenCalledTimes(1);
    expect(provider.verifyBankOrUpi).not.toHaveBeenCalled();

    const saved = docs.find((doc) => doc.captainId === 'cap_1');
    expect(saved).toMatchObject({
      status: 'identity_verified',
      identityVerified: true,
      bankVerified: false,
      nameMatchScore: 1,
      dlMasked: '******1234',
      rcMasked: '******1234',
      consentVersion: 'kyc-consent-v1',
      consentPurposes: ['identity_vehicle_check'],
      provider: 'test-kyc-provider',
      providerRefId: 'dl_ref|rc_ref',
      expiresAt: null,
    });
    expect(saved.dlHash).toBe(hashKycIdentifier('dl', 'KA0120230001234', PEPPER));
    expect(saved.rcHash).toBe(hashKycIdentifier('rc', 'KA01AB1234', PEPPER));
    expect(saved.identityVerifiedAt).toEqual(NOW);
    expect(saved.lastVerifiedAt).toEqual(NOW);
    expect(saved.consentGivenAt).toEqual(NOW);

    const serialized = JSON.stringify(saved);
    expect(serialized).not.toContain('KA0120230001234');
    expect(serialized).not.toContain('KA01AB1234');
    expect(serialized).not.toContain('Asha Rao');
    expect(serialized).not.toContain('dlNumber');

    const auditJson = JSON.stringify(audit.write.mock.calls);
    expect(auditJson).not.toContain('KA0120230001234');
    expect(auditJson).not.toContain('KA01AB1234');
    expect(auditJson).not.toContain('Asha Rao');

    const freshStatus = await service.getStatus(PRINCIPAL, OPTIONS);
    expect(freshStatus).toMatchObject({
      kycStatus: 'identity_verified',
      identityVerified: true,
      bankVerified: false,
      canClaimPayouts: false,
    });
  });

  it('marks holder-name mismatch as needs_review with retention TTL', async () => {
    const { service, provider, docs } = createService();
    const status = await service.verifyVehicleDl(
      PRINCIPAL,
      validDto({ dlHolderName: 'Asha Rao', rcHolderName: 'Vikram Singh' }),
      OPTIONS,
    );
    expect(provider.verifyDl).toHaveBeenCalledTimes(1);
    expect(provider.verifyRc).toHaveBeenCalledTimes(1);
    expect(status.kycStatus).toBe('needs_review');
    expect(status.identityVerified).toBe(false);
    expect(status.bankVerified).toBe(false);
    expect(status.nameMatchScore).toBeLessThan(0.85);
    expect(status.canClaimPayouts).toBe(false);
    expect(status.expiresAt).toBe(new Date(NOW.getTime() + 30 * 86400_000).toISOString());
    const saved = docs.find((doc) => doc.captainId === 'cap_1');
    expect(saved).toMatchObject({
      status: 'needs_review',
      identityVerified: false,
      reviewReason: 'HOLDER_NAME_MISMATCH',
    });
  });

  it('handles provider outage with 503 KYC_PROVIDER_UNAVAILABLE and no false verification', async () => {
    const provider = createProvider({
      verifyDl: jest.fn(async () => {
        throw new Error('provider down for UPI asha@okaxis KA0120230001234');
      }),
    });
    const { service, docs, audit } = createService([], { provider });
    const error = await captureError(() =>
      service.verifyVehicleDl(PRINCIPAL, validDto(), OPTIONS),
    );
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error.getStatus()).toBe(503);
    expect(error.getResponse()).toMatchObject({ code: 'KYC_PROVIDER_UNAVAILABLE' });
    const saved = docs.find((doc) => doc.captainId === 'cap_1');
    expect(saved).toMatchObject({
      status: 'unverified',
      identityVerified: false,
      bankVerified: false,
    });
    expect(saved.expiresAt).toEqual(new Date(NOW.getTime() + 30 * 86400_000));
    const savedJson = JSON.stringify(saved);
    expect(savedJson).not.toContain('KA0120230001234');
    expect(savedJson).not.toContain('asha@okaxis');
    const auditJson = JSON.stringify(audit.write.mock.calls);
    expect(auditJson).not.toContain('asha@okaxis');
    expect(auditJson).not.toContain('KA0120230001234');
    expect(auditJson).toContain('captain.kyc.provider_unavailable');
    expect(auditJson).toContain('[REDACTED');
  });

  it('rejects provider-returned rejection with rejected status and TTL (not a throw)', async () => {
    const provider = createProvider({
      verifyDl: jest.fn(async () => ({
        verified: false,
        reasonCode: 'MOCK_DL_REJECTED',
      })),
    });
    const { service, docs } = createService([], { provider });
    const status = await service.verifyVehicleDl(PRINCIPAL, validDto(), OPTIONS);
    expect(status).toMatchObject({
      kycStatus: 'rejected',
      identityVerified: false,
      bankVerified: false,
      canClaimPayouts: false,
    });
    const saved = docs.find((doc) => doc.captainId === 'cap_1');
    expect(saved).toMatchObject({
      status: 'rejected',
      identityVerified: false,
      rejectionReasonCode: 'MOCK_DL_REJECTED',
    });
  });

  describe('DigiLocker session flow', () => {
    it('requires explicit consent before starting and makes 0 provider calls', async () => {
      const { service, provider, docs } = createService();
      const error = await captureError(() =>
        service.digilockerSession(
          PRINCIPAL,
          { action: 'start', consentGiven: false } as any,
          OPTIONS,
        ),
      );
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getResponse()).toMatchObject({ code: 'CONSENT_REQUIRED' });
      expect(provider.startDigiLockerSession).not.toHaveBeenCalled();
      expect(docs).toHaveLength(0);
    });

    it('starts a session and persists only an opaque session ref + consent + TTL', async () => {
      const { service, provider, docs } = createService();
      const result: any = await service.digilockerSession(
        PRINCIPAL,
        { action: 'start', consentGiven: true, consentPurposes: ['identity_vehicle_check'] } as any,
        OPTIONS,
      );
      expect(result).toMatchObject({
        action: 'start',
        sessionId: 'sess_1',
        redirectUrl: 'https://mock.digilocker.local/consent/sess_1',
        consentVersion: 'kyc-consent-v1',
        consentPurposes: ['identity_vehicle_check'],
      });
      expect(result.consentGivenAt).toBe(NOW.toISOString());
      expect(provider.startDigiLockerSession).toHaveBeenCalledWith({
        captainId: 'cap_1',
        purposes: ['identity_vehicle_check'],
      });
      expect(provider.verifyDl).not.toHaveBeenCalled();
      expect(provider.verifyRc).not.toHaveBeenCalled();
      const saved = docs.find((doc) => doc.captainId === 'cap_1');
      expect(saved).toMatchObject({
        status: 'unverified',
        identityVerified: false,
        digilockerSessionRef: 'sess_1',
        consentPurposes: ['identity_vehicle_check'],
        expiresAt: new Date(NOW.getTime() + 30 * 86400_000),
      });
      expect(saved.consentGivenAt).toEqual(NOW);
    });

    it('completes DigiLocker as identity_verified with masks/hashes and no bank call', async () => {
      const { service, provider, audit, docs } = createService();
      await service.digilockerSession(
        PRINCIPAL,
        { action: 'start', consentGiven: true, consentPurposes: ['identity_vehicle_check'] } as any,
        OPTIONS,
      );
      const result: any = await service.digilockerSession(
        PRINCIPAL,
        {
          action: 'complete',
          sessionId: 'sess_1',
          consentGiven: true,
          consentPurposes: ['identity_vehicle_check'],
        } as any,
        OPTIONS,
      );
      expect(result).toMatchObject({
        action: 'complete',
        kycStatus: 'identity_verified',
        identityVerified: true,
        bankVerified: false,
        dlMasked: '******1234',
        rcMasked: '******1234',
        canClaimPayouts: false,
      });
      expect(result.expiresAt).toBeNull();
      expect(provider.completeDigiLockerSession).toHaveBeenCalledWith({
        sessionId: 'sess_1',
        captainId: 'cap_1',
      });
      expect(provider.verifyDl).not.toHaveBeenCalled();
      expect(provider.verifyRc).not.toHaveBeenCalled();
      expect(provider.verifyBankOrUpi).not.toHaveBeenCalled();
      const saved = docs.find((doc) => doc.captainId === 'cap_1');
      expect(saved).toMatchObject({
        status: 'identity_verified',
        identityVerified: true,
        bankVerified: false,
        dlMasked: '******1234',
        rcMasked: '******1234',
        consentPurposes: ['identity_vehicle_check'],
      });
      expect(saved.dlHash).toBe(hashKycIdentifier('dl', 'KA0120230001234', PEPPER));
      expect(saved.rcHash).toBe(hashKycIdentifier('rc', 'KA01AB1234', PEPPER));
      expect(saved.digilockerSessionRef).toBeUndefined();
      expect(saved.expiresAt).toBeNull();
      const savedJson = JSON.stringify(saved);
      expect(savedJson).not.toContain('KA0120230001234');
      expect(savedJson).not.toContain('KA01AB1234');
      expect(savedJson).not.toContain('Asha Rao');
      const auditJson = JSON.stringify(audit.write.mock.calls);
      expect(auditJson).not.toContain('KA0120230001234');
      expect(auditJson).not.toContain('Asha Rao');
    });

    it('requires sessionId for completion and turns provider rejection into rejected status', async () => {
      const { service, provider } = createService();
      const missing = await captureError(() =>
        service.digilockerSession(
          PRINCIPAL,
          { action: 'complete', consentGiven: true, consentPurposes: ['identity_vehicle_check'] } as any,
          OPTIONS,
        ),
      );
      expect(missing).toBeInstanceOf(BadRequestException);
      expect(provider.completeDigiLockerSession).not.toHaveBeenCalled();

      provider.completeDigiLockerSession = jest.fn(async () => ({
        verified: false,
        reasonCode: 'DIGILOCKER_CONSENT_DENIED',
      }));
      const result: any = await service.digilockerSession(
        PRINCIPAL,
        {
          action: 'complete',
          sessionId: 'sess_1',
          consentGiven: true,
          consentPurposes: ['identity_vehicle_check'],
        } as any,
        OPTIONS,
      );
      expect(result).toMatchObject({
        action: 'complete',
        kycStatus: 'rejected',
        identityVerified: false,
        bankVerified: false,
        canClaimPayouts: false,
      });
      expect(result.expiresAt).toBe(new Date(NOW.getTime() + 30 * 86400_000).toISOString());
    });
  });

  describe('Stage 2 bank verification + payout gating (C3.1–C3.6)', () => {
    it('verifies bank after Stage 1, caches by hash, and re-verifies after details change', async () => {
      const { service, provider, docs, audit } = createService();
      const stage1 = await service.verifyVehicleDl(PRINCIPAL, validDto(), OPTIONS);
      expect(stage1).toMatchObject({
        kycStatus: 'identity_verified',
        identityVerified: true,
        bankVerified: false,
        canClaimPayouts: false,
      });

      const verified = await service.verifyBank(PRINCIPAL, bankDto(), OPTIONS);
      expect(verified).toMatchObject({
        kycStatus: 'identity_verified',
        identityVerified: true,
        bankVerified: true,
        canClaimPayouts: true,
        bankOrUpiMasked: '******9012',
      });
      expect(verified.consentPurposes).toEqual(
        expect.arrayContaining(['identity_vehicle_check', 'payout_bank_check']),
      );
      expect(provider.verifyBankOrUpi).toHaveBeenCalledTimes(1);

      const firstSaved = docs.find((doc) => doc.captainId === 'cap_1');
      expect(firstSaved).toMatchObject({
        bankVerified: true,
        bankVerifiedAt: NOW,
        bankOrUpiMasked: '******9012',
      });
      expect(firstSaved.bankOrUpiHash).toBe(bankHashOf());
      expect(firstSaved.bankVerifiedForHash).toBe(bankHashOf());
      const savedJson = JSON.stringify(firstSaved);
      expect(savedJson).not.toContain('123456789012');
      expect(savedJson).not.toContain('HDFC0001234');
      const auditJson = JSON.stringify(audit.write.mock.calls);
      expect(auditJson).not.toContain('123456789012');
      expect(auditJson).not.toContain('HDFC0001234');

      // Same hash -> cached (0 extra provider calls)
      const cached = await service.verifyBank(PRINCIPAL, bankDto(), OPTIONS);
      expect(cached).toMatchObject({ bankVerified: true, canClaimPayouts: true });
      expect(provider.verifyBankOrUpi).toHaveBeenCalledTimes(1);

      // Details changed -> re-verifies and updates mask/hash
      const changed = await service.verifyBank(
        PRINCIPAL,
        bankDto({ accountNumber: '987654321098' }),
        OPTIONS,
      );
      expect(changed).toMatchObject({
        bankVerified: true,
        canClaimPayouts: true,
        bankOrUpiMasked: '******1098',
      });
      expect(provider.verifyBankOrUpi).toHaveBeenCalledTimes(2);
      const updated = docs.find((doc) => doc.captainId === 'cap_1');
      expect(updated.bankOrUpiHash).toBe(bankHashOf('987654321098'));
      expect(JSON.stringify(updated)).not.toContain('987654321098');
    });

    it('rejects invalid bank/UPI formats and missing consent with 0 provider calls', async () => {
      for (const bad of [
        bankDto({ accountNumber: 'bad' }),
        bankDto({ ifscCode: 'BAD' }),
        bankDto({ method: 'upi', upiId: 'not-a-vpa' }),
        bankDto({ method: 'card' }),
      ]) {
        const { service, provider, docs } = createService();
        const error = await captureError(() =>
          service.verifyBank(PRINCIPAL, bad, OPTIONS),
        );
        expect(error).toBeInstanceOf(BadRequestException);
        expect(error.getResponse()).toMatchObject({ code: 'KYC_FORMAT_INVALID' });
        expect(provider.verifyBankOrUpi).not.toHaveBeenCalled();
        expect(docs).toHaveLength(0);
      }
      for (const bad of [
        bankDto({ consentGiven: false }),
        bankDto({ consentGiven: undefined }),
        bankDto({ consentGiven: true, consentPurposes: ['identity_vehicle_check'] }),
      ]) {
        const { service, provider } = createService();
        const error = await captureError(() =>
          service.verifyBank(PRINCIPAL, bad, OPTIONS),
        );
        expect(error).toBeInstanceOf(BadRequestException);
        expect(error.getResponse()).toMatchObject({ code: 'CONSENT_REQUIRED' });
        expect(provider.verifyBankOrUpi).not.toHaveBeenCalled();
      }
    });

    it('blocks duplicate bank/UPI hash owned by another verified captain before provider call', async () => {
      const { service, provider, docs } = createService([
        {
          recordId: 'ckr_self',
          companyId: 'comp_1',
          captainId: 'cap_1',
          status: 'identity_verified',
          identityVerified: true,
          consentPurposes: ['identity_vehicle_check'],
        },
        {
          recordId: 'ckr_other',
          companyId: 'comp_1',
          captainId: 'cap_other',
          status: 'identity_verified',
          identityVerified: true,
          bankOrUpiHash: bankHashOf(),
        },
      ]);
      const error = await captureError(() =>
        service.verifyBank(PRINCIPAL, bankDto(), OPTIONS),
      );
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse()).toMatchObject({
        code: 'DUPLICATE_IDENTITY',
        reasonCode: 'duplicate_identity',
      });
      expect(provider.verifyBankOrUpi).not.toHaveBeenCalled();
      const self = docs.find((doc) => doc.captainId === 'cap_1');
      expect(self).toMatchObject({
        status: 'identity_verified',
        bankVerified: false,
        reviewReason: 'duplicate_identity',
      });
      expect(JSON.stringify(self)).not.toContain('123456789012');
    });

    it('keeps bankVerified false on provider rejection or outage (PII-sanitized)', async () => {
      const rejecting = createProvider({
        verifyBankOrUpi: jest.fn(async () => ({
          verified: false,
          reasonCode: 'MOCK_BANK_REJECTED',
        })),
      });
      const h1 = createService([], { provider: rejecting });
      const rejectedError = await captureError(() =>
        h1.service.verifyBank(PRINCIPAL, bankDto(), OPTIONS),
      );
      expect(rejectedError).toBeInstanceOf(UnprocessableEntityException);
      expect(rejectedError.getStatus()).toBe(422);
      expect(rejectedError.getResponse()).toMatchObject({
        code: 'BANK_VERIFICATION_REQUIRED',
        reasonCode: 'MOCK_BANK_REJECTED',
      });
      expect(h1.docs.find((doc) => doc.captainId === 'cap_1')).toMatchObject({
        bankVerified: false,
      });

      const outageProvider = createProvider({
        verifyBankOrUpi: jest.fn(async () => {
          throw new Error('bank down for asha@okaxis 123456789012');
        }),
      });
      const h2 = createService([], { provider: outageProvider });
      const outage = await captureError(() =>
        h2.service.verifyBank(PRINCIPAL, bankDto(), OPTIONS),
      );
      expect(outage).toBeInstanceOf(ServiceUnavailableException);
      expect(outage.getResponse()).toMatchObject({ code: 'KYC_PROVIDER_UNAVAILABLE' });
      const saved = h2.docs.find((doc) => doc.captainId === 'cap_1');
      expect(saved).toMatchObject({ bankVerified: false, bankVerifiedAt: null });
      const json = JSON.stringify(saved);
      expect(json).not.toContain('123456789012');
      expect(json).not.toContain('asha@okaxis');
      const auditJson = JSON.stringify(h2.audit.write.mock.calls);
      expect(auditJson).not.toContain('asha@okaxis');
      expect(auditJson).not.toContain('123456789012');
    });

    it('ensureBankVerifiedForPayout: requires identity + consent, auto-verifies once and caches', async () => {
      // No record -> KYC_INCOMPLETE, 0 provider calls
      const empty = createService();
      const emptyErr = await captureError(() =>
        empty.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS),
      );
      expect(emptyErr).toBeInstanceOf(ForbiddenException);
      expect(emptyErr.getResponse()).toMatchObject({ code: 'KYC_INCOMPLETE' });
      expect(empty.provider.verifyBankOrUpi).not.toHaveBeenCalled();

      // identity_verified without payout consent -> BANK_VERIFICATION_REQUIRED (no call)
      const noConsent = createService(
        [
          {
            recordId: 'ckr_1',
            companyId: 'comp_1',
            captainId: 'cap_1',
            status: 'identity_verified',
            identityVerified: true,
            bankVerified: false,
            consentPurposes: ['identity_vehicle_check'],
          },
        ],
        { riders: createRiderModel({ payoutDetails: { method: 'bank', accountHolderName: 'Asha Rao', bankAccountNumber: '123456789012', ifscCode: 'HDFC0001234' } }) },
      );
      const noConsentErr = await captureError(() =>
        noConsent.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS),
      );
      expect(noConsentErr).toBeInstanceOf(ForbiddenException);
      expect(noConsentErr.getResponse()).toMatchObject({
        code: 'BANK_VERIFICATION_REQUIRED',
        reasonCode: 'PAYOUT_CONSENT_REQUIRED',
      });
      expect(noConsent.provider.verifyBankOrUpi).not.toHaveBeenCalled();

      // Withdrawing consent blocks payouts (CONSENT_REQUIRED, 0 calls)
      const withdrawn = createService(
        [
          {
            recordId: 'ckr_w',
            companyId: 'comp_1',
            captainId: 'cap_1',
            status: 'identity_verified',
            identityVerified: true,
            bankVerified: true,
            bankOrUpiHash: bankHashOf(),
            consentPurposes: ['identity_vehicle_check', 'payout_bank_check'],
            consentWithdrawnAt: NOW,
          },
        ],
        { riders: createRiderModel({ payoutDetails: { method: 'bank', accountHolderName: 'Asha Rao', bankAccountNumber: '123456789012', ifscCode: 'HDFC0001234' } }) },
      );
      const withdrawnErr = await captureError(() =>
        withdrawn.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS),
      );
      expect(withdrawnErr).toBeInstanceOf(ForbiddenException);
      expect(withdrawnErr.getResponse()).toMatchObject({ code: 'CONSENT_REQUIRED' });
      expect(withdrawn.provider.verifyBankOrUpi).not.toHaveBeenCalled();

      // needs_review -> KYC_INCOMPLETE, 0 calls
      const review = createService([
        {
          recordId: 'ckr_r',
          companyId: 'comp_1',
          captainId: 'cap_1',
          status: 'needs_review',
          identityVerified: false,
          consentPurposes: ['identity_vehicle_check', 'payout_bank_check'],
        },
      ]);
      const reviewErr = await captureError(() =>
        review.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS),
      );
      expect(reviewErr).toBeInstanceOf(ForbiddenException);
      expect(reviewErr.getResponse()).toMatchObject({ code: 'KYC_INCOMPLETE' });

      // Verified identity + consent + rider destination -> auto verifies once, then cached
      const ready = createService(
        [
          {
            recordId: 'ckr_ok',
            companyId: 'comp_1',
            captainId: 'cap_1',
            status: 'identity_verified',
            identityVerified: true,
            bankVerified: false,
            consentPurposes: ['identity_vehicle_check', 'payout_bank_check'],
          },
        ],
        {
          riders: createRiderModel({
            payoutDetails: {
              method: 'bank',
              accountHolderName: 'Asha Rao',
              bankAccountNumber: '123456789012',
              ifscCode: 'HDFC0001234',
            },
          }),
        },
      );
      const first = await ready.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS);
      expect(first).toMatchObject({ ok: true, bankVerified: true, cached: false });
      expect(ready.provider.verifyBankOrUpi).toHaveBeenCalledTimes(1);
      expect(ready.docs.find((doc) => doc.captainId === 'cap_1')).toMatchObject({
        bankVerified: true,
        bankOrUpiMasked: '******9012',
        bankVerifiedForHash: bankHashOf(),
      });
      const second = await ready.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS);
      expect(second).toMatchObject({ ok: true, bankVerified: true, cached: true });
      expect(ready.provider.verifyBankOrUpi).toHaveBeenCalledTimes(1);

      // Cached record without rider model still passes without rebilling
      const cachedOnly = createService([
        {
          recordId: 'ckr_cache',
          companyId: 'comp_1',
          captainId: 'cap_1',
          status: 'identity_verified',
          identityVerified: true,
          bankVerified: true,
          bankOrUpiHash: 'cached_hash',
          bankVerifiedForHash: 'cached_hash',
          consentPurposes: ['identity_vehicle_check', 'payout_bank_check'],
        },
      ]);
      const cachedResult = await cachedOnly.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS);
      expect(cachedResult).toMatchObject({ ok: true, bankVerified: true, cached: true });
      expect(cachedOnly.provider.verifyBankOrUpi).not.toHaveBeenCalled();
    });

    it('ensureBankVerifiedForPayout re-verifies on destination change and maps provider failures', async () => {
      const oldHash = bankHashOf('111111111111', 'HDFC0001234');
      const changed = createService(
        [
          {
            recordId: 'ckr_1',
            companyId: 'comp_1',
            captainId: 'cap_1',
            status: 'identity_verified',
            identityVerified: true,
            bankVerified: true,
            bankOrUpiHash: oldHash,
            bankVerifiedForHash: oldHash,
            bankOrUpiMasked: '******1111',
            consentPurposes: ['identity_vehicle_check', 'payout_bank_check'],
          },
        ],
        {
          riders: createRiderModel({
            payoutDetails: {
              method: 'bank',
              accountHolderName: 'Asha Rao',
              bankAccountNumber: '222222222222',
              ifscCode: 'HDFC0001234',
            },
          }),
        },
      );
      const result = await changed.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS);
      expect(result).toMatchObject({ ok: true, bankVerified: true, cached: false });
      expect(changed.provider.verifyBankOrUpi).toHaveBeenCalledTimes(1);
      const saved = changed.docs.find((doc) => doc.captainId === 'cap_1');
      expect(saved).toMatchObject({
        bankVerified: true,
        bankOrUpiMasked: '******2222',
        bankOrUpiHash: bankHashOf('222222222222'),
      });
      const again = await changed.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS);
      expect(again).toMatchObject({ cached: true });
      expect(changed.provider.verifyBankOrUpi).toHaveBeenCalledTimes(1);

      const rejectProvider = createProvider({
        verifyBankOrUpi: jest.fn(async () => ({ verified: false, reasonCode: 'MOCK_BANK_REJECTED' })),
      });
      const rejecting = createService(
        [
          {
            recordId: 'ckr_rej',
            companyId: 'comp_1',
            captainId: 'cap_1',
            status: 'identity_verified',
            identityVerified: true,
            bankVerified: false,
            consentPurposes: ['identity_vehicle_check', 'payout_bank_check'],
          },
        ],
        { provider: rejectProvider, riders: createRiderModel({ payoutDetails: { method: 'upi', accountHolderName: 'Asha Rao', upiId: 'asha@okaxis' } }) },
      );
      const rejectErr = await captureError(() =>
        rejecting.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS),
      );
      expect(rejectErr).toBeInstanceOf(ForbiddenException);
      expect(rejectErr.getResponse()).toMatchObject({
        code: 'BANK_VERIFICATION_REQUIRED',
        reasonCode: 'MOCK_BANK_REJECTED',
      });
      expect(rejecting.docs.find((doc) => doc.captainId === 'cap_1')).toMatchObject({
        bankVerified: false,
      });

      const outageProvider = createProvider({
        verifyBankOrUpi: jest.fn(async () => {
          throw new Error('outage for asha@okaxis 222222222222');
        }),
      });
      const outage = createService(
        [
          {
            recordId: 'ckr_out',
            companyId: 'comp_1',
            captainId: 'cap_1',
            status: 'identity_verified',
            identityVerified: true,
            bankVerified: false,
            consentPurposes: ['identity_vehicle_check', 'payout_bank_check'],
          },
        ],
        { provider: outageProvider, riders: createRiderModel({ payoutDetails: { method: 'upi', accountHolderName: 'Asha Rao', upiId: 'asha@okaxis' } }) },
      );
      const outageErr = await captureError(() =>
        outage.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS),
      );
      expect(outageErr).toBeInstanceOf(ServiceUnavailableException);
      expect(outageErr.getResponse()).toMatchObject({ code: 'KYC_PROVIDER_UNAVAILABLE' });
      const outageJson = JSON.stringify(outage.audit.write.mock.calls);
      expect(outageJson).not.toContain('asha@okaxis');
      expect(outageJson).not.toContain('222222222222');
    });

    it('invalidates cached bank verification when payout destination changes', async () => {
      const { service, provider, docs } = createService([
        {
          recordId: 'ckr_inv',
          companyId: 'comp_1',
          captainId: 'cap_1',
          status: 'identity_verified',
          identityVerified: true,
          bankVerified: true,
          bankOrUpiHash: bankHashOf(),
          bankVerifiedForHash: bankHashOf(),
          bankOrUpiMasked: '******9012',
          consentPurposes: ['identity_vehicle_check', 'payout_bank_check'],
        },
      ]);
      await service.invalidateBankVerification('comp_1', 'cap_1');
      const invalidated = docs.find((doc) => doc.captainId === 'cap_1');
      expect(invalidated.bankVerified).toBe(false);
      expect(invalidated.bankOrUpiHash).toBeUndefined();
      expect(invalidated.bankOrUpiMasked).toBeUndefined();
      expect(invalidated.bankVerifiedForHash).toBeUndefined();

      // Next ensure with a fresh destination re-verifies once
      const ready = createService(
        [
          {
            recordId: 'ckr_inv2',
            companyId: 'comp_1',
            captainId: 'cap_1',
            status: 'identity_verified',
            identityVerified: true,
            bankVerified: false,
            consentPurposes: ['identity_vehicle_check', 'payout_bank_check'],
          },
        ],
        {
          riders: createRiderModel({
            payoutDetails: {
              method: 'upi',
              accountHolderName: 'Asha Rao',
              upiId: 'asha@okaxis',
            },
          }),
        },
      );
      const result = await ready.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS);
      expect(result).toMatchObject({ bankVerified: true, cached: false });
      expect(ready.provider.verifyBankOrUpi).toHaveBeenCalledTimes(1);
      expect(provider).toBeDefined();
      expect(service).toBeDefined();
    });
  });

  describe('DPDP consent, minimization and TTL guarantees (C4.1–C4.3, C4.6)', () => {
    it('blocks withdrawn KYC consent on all verification endpoints with 0 provider calls, then allows fresh explicit consent', async () => {
      const { service, provider, docs } = createService([
        {
          recordId: 'ckr_withdrawn',
          companyId: 'comp_1',
          captainId: 'cap_1',
          status: 'unverified',
          identityVerified: false,
          bankVerified: false,
          consentPurposes: [],
          consentWithdrawnAt: NOW,
        },
      ]);

      const dlErr = await captureError(() =>
        service.verifyVehicleDl(
          PRINCIPAL,
          validDto({ consentGiven: true, consentPurposes: undefined }),
          OPTIONS,
        ),
      );
      expect(dlErr).toBeInstanceOf(BadRequestException);
      expect(dlErr.getResponse()).toMatchObject({ code: 'CONSENT_REQUIRED' });

      const digiErr = await captureError(() =>
        service.digilockerSession(
          PRINCIPAL,
          { action: 'start', consentGiven: true } as any,
          OPTIONS,
        ),
      );
      expect(digiErr).toBeInstanceOf(BadRequestException);
      expect(digiErr.getResponse()).toMatchObject({ code: 'CONSENT_REQUIRED' });

      const bankErr = await captureError(() =>
        service.verifyBank(
          PRINCIPAL,
          bankDto({ consentPurposes: undefined }),
          OPTIONS,
        ),
      );
      expect(bankErr).toBeInstanceOf(BadRequestException);
      expect(bankErr.getResponse()).toMatchObject({ code: 'CONSENT_REQUIRED' });

      expect(provider.verifyDl).not.toHaveBeenCalled();
      expect(provider.verifyRc).not.toHaveBeenCalled();
      expect(provider.startDigiLockerSession).not.toHaveBeenCalled();
      expect(provider.verifyBankOrUpi).not.toHaveBeenCalled();

      // Fresh explicit itemized consent re-enables verification.
      const fresh = await service.verifyVehicleDl(PRINCIPAL, validDto(), OPTIONS);
      expect(fresh).toMatchObject({
        kycStatus: 'identity_verified',
        identityVerified: true,
        canClaimPayouts: false,
      });
      expect(fresh.consentGivenAt).toBe(NOW.toISOString());
      expect(fresh.consentPurposes).toEqual(['identity_vehicle_check']);
      const saved = docs.find((doc) => doc.captainId === 'cap_1');
      expect(saved.consentWithdrawnAt).toBeNull();
      expect(saved.consentVersion).toBe('kyc-consent-v1');
      expect(saved.consentGivenAt).toEqual(NOW);
      expect(provider.verifyDl).toHaveBeenCalledTimes(1);
      expect(provider.verifyRc).toHaveBeenCalledTimes(1);
    });

    it('stores and returns only masks, hashes and safe metadata across Stage 1 + Stage 2', async () => {
      const { service, docs, audit } = createService();
      await service.verifyVehicleDl(PRINCIPAL, validDto(), OPTIONS);
      const status = await service.verifyBank(PRINCIPAL, bankDto(), OPTIONS);
      const saved = docs.find((doc) => doc.captainId === 'cap_1');
      const savedJson = JSON.stringify(saved);

      expect(saved).toMatchObject({
        dlMasked: '******1234',
        rcMasked: '******1234',
        bankOrUpiMasked: '******9012',
        consentVersion: 'kyc-consent-v1',
        consentPurposes: expect.arrayContaining(['identity_vehicle_check', 'payout_bank_check']),
      });
      expect(saved.dlHash).toMatch(/^[a-f0-9]{64}$/);
      expect(saved.rcHash).toMatch(/^[a-f0-9]{64}$/);
      expect(saved.bankOrUpiHash).toMatch(/^[a-f0-9]{64}$/);
      expect(containsSensitiveKycKey(saved)).toBe(false);
      for (const raw of [
        'KA0120230001234',
        'KA01AB1234',
        'Asha Rao',
        '123456789012',
        'HDFC0001234',
        'dlNumber',
        'rcNumber',
        'accountNumber',
        'upiId',
        'ifscCode',
        'holderName',
      ]) {
        expect(savedJson).not.toContain(raw);
      }

      const statusJson = JSON.stringify(status);
      for (const raw of [
        'KA0120230001234',
        'KA01AB1234',
        'Asha Rao',
        '123456789012',
        'HDFC0001234',
        'dlHash',
        'rcHash',
        'bankOrUpiHash',
        'bankOrUpiHash',
        'dlNumber',
      ]) {
        expect(statusJson).not.toContain(raw);
      }
      const auditJson = JSON.stringify(audit.write.mock.calls);
      for (const raw of [
        'KA0120230001234',
        'KA01AB1234',
        'Asha Rao',
        '123456789012',
        'HDFC0001234',
        'dlNumber',
        'accountNumber',
      ]) {
        expect(auditJson).not.toContain(raw);
      }
      expect(containsSensitiveKycKey(audit.write.mock.calls)).toBe(false);
    });

    it('sets TTL on unverified records (including bank-first) and clears it once identity_verified', async () => {
      const { service, provider, docs } = createService();
      const bankFirst = await service.verifyBank(PRINCIPAL, bankDto(), OPTIONS);
      const ttl = new Date(NOW.getTime() + 30 * 86400_000).toISOString();
      expect(bankFirst).toMatchObject({
        kycStatus: 'unverified',
        identityVerified: false,
        bankVerified: true,
        canClaimPayouts: false,
        expiresAt: ttl,
      });
      const afterBank = docs.find((doc) => doc.captainId === 'cap_1');
      expect(afterBank.expiresAt).toEqual(new Date(NOW.getTime() + 30 * 86400_000));

      const afterIdentity = await service.verifyVehicleDl(PRINCIPAL, validDto(), OPTIONS);
      expect(afterIdentity).toMatchObject({
        kycStatus: 'identity_verified',
        identityVerified: true,
        bankVerified: true,
        canClaimPayouts: true,
      });
      expect(afterIdentity.expiresAt).toBeNull();
      const finalRecord = docs.find((doc) => doc.captainId === 'cap_1');
      expect(finalRecord.expiresAt).toBeNull();
      expect(finalRecord.status).toBe('identity_verified');
      expect(provider.verifyBankOrUpi).toHaveBeenCalledTimes(1);
      expect(provider.verifyDl).toHaveBeenCalledTimes(1);
    });

    it('withdrawKycConsent blocks payouts, clears bank cache and requires fresh consent + verification', async () => {
      const { service, provider, docs } = createService();
      await service.verifyVehicleDl(PRINCIPAL, validDto(), OPTIONS);
      await service.verifyBank(PRINCIPAL, bankDto(), OPTIONS);
      expect((await service.getStatus(PRINCIPAL, OPTIONS)).canClaimPayouts).toBe(true);
      expect(provider.verifyBankOrUpi).toHaveBeenCalledTimes(1);

      const withdrawnAt = new Date(NOW.getTime() + 1000);
      const result = await service.withdrawKycConsent(
        'comp_1',
        'cap_1',
        ['payout_bank_check'],
        { now: withdrawnAt },
      );
      expect(result).toMatchObject({
        hasRecord: true,
        kycStatus: 'identity_verified',
        removedPurposes: ['payout_bank_check'],
        remainingPurposes: ['identity_vehicle_check'],
        consentWithdrawnAt: withdrawnAt.toISOString(),
      });
      const saved = docs.find((doc) => doc.captainId === 'cap_1');
      expect(saved).toMatchObject({
        bankVerified: false,
        bankVerifiedAt: null,
        consentWithdrawnAt: withdrawnAt,
        consentPurposes: ['identity_vehicle_check'],
      });
      expect(saved.bankVerifiedForHash).toBeUndefined();
      expect((await service.getStatus(PRINCIPAL, OPTIONS)).canClaimPayouts).toBe(false);

      const blocked = await captureError(() =>
        service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS),
      );
      expect(blocked).toBeInstanceOf(ForbiddenException);
      expect(blocked.getResponse()).toMatchObject({ code: 'CONSENT_REQUIRED' });
      expect(provider.verifyBankOrUpi).toHaveBeenCalledTimes(1);

      // Fresh consent + verification restores payout eligibility (cache was cleared → provider re-runs).
      const fresh = await service.verifyBank(PRINCIPAL, bankDto(), OPTIONS);
      expect(fresh).toMatchObject({
        kycStatus: 'identity_verified',
        bankVerified: true,
        canClaimPayouts: true,
      });
      expect(provider.verifyBankOrUpi).toHaveBeenCalledTimes(2);
      const restored = docs.find((doc) => doc.captainId === 'cap_1');
      expect(restored.consentWithdrawnAt).toBeNull();
      expect(restored.consentPurposes).toEqual(
        expect.arrayContaining(['identity_vehicle_check', 'payout_bank_check']),
      );
    });

    it('syncs the safe Rider.identityVerified boolean on verification and identity consent withdrawal', async () => {
      const riders = createRiderModel({ companyId: 'comp_1', riderId: 'cap_1' });
      const { service } = createService([], { riders });

      await service.verifyVehicleDl(PRINCIPAL, validDto(), OPTIONS);
      expect(riders.updateOne).toHaveBeenCalledWith(
        { companyId: 'comp_1', riderId: 'cap_1' },
        { $set: { identityVerified: true } },
      );

      await service.withdrawKycConsent('comp_1', 'cap_1', ['identity_vehicle_check'], {
        now: NOW,
      });
      expect(riders.updateOne).toHaveBeenLastCalledWith(
        { companyId: 'comp_1', riderId: 'cap_1' },
        { $set: { identityVerified: false } },
      );
    });
  });
});

describe('CaptainKycService legacy compatibility (C9.1)', () => {
  function legacyRider(overrides: Record<string, any> = {}) {
    return {
      companyId: 'comp_1',
      riderId: 'cap_1',
      kycStatus: 'approved',
      documentsVerified: true,
      kycVerifiedAt: new Date('2026-10-01T00:00:00.000Z'),
      identityVerified: false,
      payoutDetails: {
        method: 'bank',
        accountHolderName: 'Asha Rao',
        bankAccountNumber: '123456789012',
        ifscCode: 'HDFC0001234',
      },
      ...overrides,
    };
  }

  it('lazily materializes an identity_verified record, syncs Rider.identityVerified and audits replay-safe', async () => {
    const riders = createRiderModel(legacyRider());
    const audit = { write: jest.fn(async () => undefined) };
    const { service, docs, provider } = createService([], { riders, audit });

    const status = await service.getStatus(PRINCIPAL, OPTIONS);
    expect(status).toMatchObject({
      kycStatus: 'identity_verified',
      identityVerified: true,
      bankVerified: false,
      canClaimPayouts: false,
      consentGivenAt: '2026-10-01T00:00:00.000Z',
      consentPurposes: ['identity_vehicle_check'],
      expiresAt: null,
    });
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({
      recordId: expect.any(String),
      companyId: 'comp_1',
      captainId: 'cap_1',
      status: 'identity_verified',
      identityVerified: true,
      bankVerified: false,
      provider: 'legacy_grandfathered',
    });
    expect(riders.updateOne).toHaveBeenCalledWith(
      { companyId: 'comp_1', riderId: 'cap_1' },
      { $set: { identityVerified: true } },
    );
    expect(
      audit.write.mock.calls.filter(
        (call: any[]) => call[0]?.action === 'captain.kyc.legacy_grandfathered',
      ),
    ).toHaveLength(1);
    expect(provider.verifyDl).not.toHaveBeenCalled();

    const replay = await service.getStatus(PRINCIPAL, OPTIONS);
    expect(replay).toMatchObject({ kycStatus: 'identity_verified', identityVerified: true });
    expect(docs).toHaveLength(1);
    expect(
      audit.write.mock.calls.filter(
        (call: any[]) => call[0]?.action === 'captain.kyc.legacy_grandfathered',
      ),
    ).toHaveLength(1);
  });

  it('requires bank verification on first payout instead of KYC_INCOMPLETE, then unlocks after verify-bank', async () => {
    const riders = createRiderModel(legacyRider());
    const { service, docs, provider } = createService([], { riders });

    const firstAttempt = await captureError(() =>
      service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS),
    );
    expect(firstAttempt).toBeInstanceOf(ForbiddenException);
    expect(firstAttempt.getResponse()).toMatchObject({
      code: 'BANK_VERIFICATION_REQUIRED',
      reasonCode: 'PAYOUT_CONSENT_REQUIRED',
    });
    expect(provider.verifyBankOrUpi).not.toHaveBeenCalled();
    expect(docs[0]).toMatchObject({
      status: 'identity_verified',
      identityVerified: true,
      bankVerified: false,
    });

    const verified = await service.verifyBank(PRINCIPAL, bankDto(), OPTIONS);
    expect(verified).toMatchObject({
      kycStatus: 'identity_verified',
      identityVerified: true,
      bankVerified: true,
      canClaimPayouts: true,
    });
    const ready = await service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS);
    expect(ready).toMatchObject({ ok: true, bankVerified: true, cached: true });
  });

  it('does not grandfather unapproved riders or override an existing non-approved KYC record', async () => {
    const pendingRider = createRiderModel(
      legacyRider({ kycStatus: 'pending', documentsVerified: false }),
    );
    const pending = createService([], { riders: pendingRider });
    expect(await pending.service.getStatus(PRINCIPAL, OPTIONS)).toMatchObject({
      kycStatus: 'unverified',
      identityVerified: false,
    });
    expect(pending.docs).toHaveLength(0);
    const pendingErr = await captureError(() =>
      pending.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS),
    );
    expect(pendingErr.getResponse()).toMatchObject({ code: 'KYC_INCOMPLETE' });

    const reviewRider = createRiderModel(legacyRider());
    const review = createService(
      [
        {
          recordId: 'ckr_review',
          companyId: 'comp_1',
          captainId: 'cap_1',
          status: 'needs_review',
          identityVerified: false,
          consentPurposes: [],
        },
      ],
      { riders: reviewRider },
    );
    const reviewErr = await captureError(() =>
      review.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', OPTIONS),
    );
    expect(reviewErr.getResponse()).toMatchObject({ code: 'KYC_INCOMPLETE' });
    expect(review.docs).toHaveLength(1);
    expect(review.docs[0].status).toBe('needs_review');
  });

  it('bypasses payout gating when CAPTAIN_KYC_PAYOUT_GATE=false (rollout/rollback switch)', async () => {
    const { service, provider } = createService();
    const bypassed = await service.ensureBankVerifiedForPayout('cap_1', 'comp_1', {
      now: NOW,
      env: { NODE_ENV: 'test', CAPTAIN_KYC_PAYOUT_GATE: 'false' },
    });
    expect(bypassed).toMatchObject({ ok: true, bankVerified: true, cached: true });
    expect(provider.verifyBankOrUpi).not.toHaveBeenCalled();
  });

  it('emits PII-free provider failure and duplicate identity counters', async () => {
    const metrics = { inc: jest.fn() };
    const provider = createProvider({
      verifyBankOrUpi: jest.fn(async () => {
        throw new Error('down for asha@okaxis 123456789012');
      }),
    });
    const outage = createService(
      [
        {
          recordId: 'ckr_ok',
          companyId: 'comp_1',
          captainId: 'cap_1',
          status: 'identity_verified',
          identityVerified: true,
          bankVerified: false,
          consentPurposes: ['identity_vehicle_check', 'payout_bank_check'],
        },
      ],
      { provider, metrics },
    );
    await captureError(() =>
      outage.service.ensureBankVerifiedForPayout('cap_1', 'comp_1', {
        ...OPTIONS,
        payoutDestination: {
          method: 'bank',
          accountHolderName: 'Asha Rao',
          accountNumber: '123456789012',
          ifscCode: 'HDFC0001234',
        },
      }),
    );
    expect(metrics.inc).toHaveBeenCalledWith('captain_kyc_provider_failures_total', {
      stage: 'payout_bank',
    });

    const duplicate = createService(
      [
        {
          recordId: 'ckr_other',
          companyId: 'comp_1',
          captainId: 'cap_other',
          status: 'identity_verified',
          identityVerified: true,
          bankOrUpiHash: bankHashOf(),
        },
      ],
      { metrics },
    );
    const dupErr = await captureError(() => duplicate.service.verifyBank(PRINCIPAL, bankDto(), OPTIONS));
    expect(dupErr).toBeInstanceOf(ConflictException);
    expect(metrics.inc).toHaveBeenCalledWith('captain_kyc_duplicate_identity_blocked_total', {
      stage: 'verify_bank',
    });
  });
});

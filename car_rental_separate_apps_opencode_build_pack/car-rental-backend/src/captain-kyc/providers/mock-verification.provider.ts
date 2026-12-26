import { createHash, randomBytes } from 'node:crypto';
import type { KycConsentPurpose } from '../captain-kyc.constants';
import type {
  BankOrUpiVerificationInput,
  BankVerificationResult,
  DigiLockerCompletionResult,
  DigiLockerSessionCompleteInput,
  DigiLockerSessionStartInput,
  DigiLockerSessionStartResult,
  IVerificationProvider,
  VerificationResult,
} from './verification-provider.interface';

const MOCK_SESSION_TTL_MS = 15 * 60_000;

interface MockSession {
  sessionId: string;
  captainId: string;
  purposes: KycConsentPurpose[];
  expiresAt: number;
  dlNumber: string;
  rcNumber: string;
  holderName: string;
}

function opaqueRef(prefix: string, basis: string): string {
  return `${prefix}_${createHash('sha256').update(basis).digest('hex').slice(0, 16)}`;
}

function digitsFromHash(basis: string, count: number): string {
  const hex = createHash('sha256').update(basis).digest('hex');
  let out = '';
  for (let i = 0; i < hex.length && out.length < count; i += 1) {
    out += String(parseInt(hex[i], 16) % 10);
  }
  return out;
}

function shouldSimulateReject(value: unknown): boolean {
  return /reject|fail/i.test(String(value ?? ''));
}

/**
 * Sandbox/deterministic verification provider for dev/test/staging.
 *
 * Performs no real government/bank API calls and is never selected by the
 * production default (module factory uses the fail-closed unavailable adapter
 * unless CAPTAIN_KYC_PROVIDER=mock is explicitly configured).
 *
 * Manual QA sentinels: holder/account names containing "reject" or "fail"
 * return a provider rejection so failure UI/status paths can be exercised.
 */
export class MockVerificationProvider implements IVerificationProvider {
  readonly name = 'mock-kyc-provider';
  readonly live = false;

  private readonly sessions = new Map<string, MockSession>();

  async verifyDl(input: {
    dlNumber: string;
    dob?: string;
    holderName?: string;
  }): Promise<VerificationResult> {
    if (shouldSimulateReject(input?.holderName)) {
      return {
        verified: false,
        provider: this.name,
        reasonCode: 'MOCK_DL_REJECTED',
      };
    }
    const dlNumber = String(input?.dlNumber ?? '').trim().toUpperCase();
    const holderName = String(input?.holderName ?? '').trim() || 'Mock Verified Pilot';
    const stateCode = dlNumber.slice(0, 2) || 'TS';
    const nowYear = new Date().getFullYear();
    const dlMasked = dlNumber.length > 6 ? `${dlNumber.slice(0, 2)}******${dlNumber.slice(-4)}` : '******';
    return {
      verified: true,
      provider: this.name,
      providerRefId: opaqueRef('mock_dl', dlNumber),
      holderName,
      cardDetails: {
        dlNumber: dlMasked,
        name: holderName,
        dob: String(input?.dob ?? '').trim() || '15/06/1995',
        status: 'ACTIVE',
        bloodGroup: 'O+',
        state: stateCode,
        dateOfIssue: `10/04/${nowYear - 4}`,
        nonTransportValidTo: `10/04/${nowYear + 10}`,
        transportValidTo: `10/04/${nowYear + 5}`,
      },
    };
  }

  async verifyRc(input: { rcNumber: string; holderName?: string }): Promise<VerificationResult> {
    if (shouldSimulateReject(input?.holderName)) {
      return {
        verified: false,
        provider: this.name,
        reasonCode: 'MOCK_RC_REJECTED',
      };
    }
    const regNo = String(input?.rcNumber ?? '').trim().toUpperCase();
    const ownerName = String(input?.holderName ?? '').trim() || 'Mock Verified Pilot';
    const rtoCode = regNo.slice(0, 4) || 'TS09';
    const regMasked = regNo.length > 6 ? `${regNo.slice(0, 2)}****${regNo.slice(-4)}` : '******';
    const nowYear = new Date().getFullYear();
    const policySuffix = digitsFromHash(`ins:${regNo}`, 6);
    const pucSuffix = digitsFromHash(`puc:${regNo}`, 6);
    const permitSuffix = digitsFromHash(`prm:${regNo}`, 6);
    return {
      verified: true,
      provider: this.name,
      providerRefId: opaqueRef('mock_rc', regNo),
      holderName: ownerName,
      cardDetails: {
        regNo: regMasked,
        ownerName,
        maker: 'MARUTI SUZUKI',
        model: 'DZIRE TOUR S',
        status: 'ACTIVE',
        fuelType: 'PETROL/CNG',
        vehicleCategory: 'LMV',
        vehicleClass: 'Motor Cab',
        vehicleColour: 'WHITE',
        seatCapacity: 5,
        isCommercial: true,
        rtoCode,
        regAuthority: `${rtoCode} RTO`,
        regDate: `12/02/${nowYear - 2}`,
        fitnessUpto: `12/02/${nowYear + 4}`,
        rcExpiryDate: `12/02/${nowYear + 8}`,
        insuranceUpto: `12/02/${nowYear + 2}`,
        insuranceCompany: 'Sandbox General Insurance',
        insurancePolicyNumber: `POL${policySuffix}`,
        puccUpto: `12/02/${nowYear + 2}`,
        puccNumber: `PUC${pucSuffix}`,
        permitType: 'Contract Carriage',
        permitNumber: `PRM${permitSuffix}`,
        permitValidUpto: `12/02/${nowYear + 3}`,
      },
    };
  }

  async startDigiLockerSession(
    input: DigiLockerSessionStartInput,
  ): Promise<DigiLockerSessionStartResult> {
    const sessionId = `mock_dl_${randomBytes(8).toString('hex')}`;
    const expiresAt = Date.now() + MOCK_SESSION_TTL_MS;
    const captainId = String(input?.captainId ?? '');
    const dlNumber = `KA012023${digitsFromHash(`mock-dl:${captainId}`, 7)}`;
    const rcNumber = `KA01AB${digitsFromHash(`mock-rc:${captainId}`, 4)}`;
    this.sessions.set(sessionId, {
      sessionId,
      captainId,
      purposes: Array.isArray(input?.purposes)
        ? (input.purposes.filter((p): p is KycConsentPurpose =>
            p === 'identity_vehicle_check' || p === 'payout_bank_check',
          ) as KycConsentPurpose[])
        : [],
      expiresAt,
      dlNumber,
      rcNumber,
      holderName: 'Mock Verified Pilot',
    });
    return {
      sessionId,
      redirectUrl: `https://mock.digilocker.local/consent/${sessionId}`,
      expiresAt: new Date(expiresAt).toISOString(),
      providerRefId: opaqueRef('mock_dl_session', sessionId),
      provider: this.name,
    };
  }

  async completeDigiLockerSession(
    input: DigiLockerSessionCompleteInput,
  ): Promise<DigiLockerCompletionResult> {
    const sessionId = String(input?.sessionId ?? '').trim();
    const session = this.sessions.get(sessionId);
    if (
      !session ||
      session.captainId !== String(input?.captainId ?? '') ||
      session.expiresAt <= Date.now()
    ) {
      return {
        verified: false,
        provider: this.name,
        reasonCode: 'DIGILOCKER_SESSION_NOT_FOUND',
      };
    }
    this.sessions.delete(sessionId);
    return {
      verified: true,
      provider: this.name,
      providerRefId: opaqueRef('mock_dl_verified', sessionId),
      dlNumber: session.dlNumber,
      rcNumber: session.rcNumber,
      dlHolderName: session.holderName,
      rcHolderName: session.holderName,
      holderName: session.holderName,
      nameMatchScore: 1,
    };
  }

  async verifyBankOrUpi(input: BankOrUpiVerificationInput): Promise<BankVerificationResult> {
    if (shouldSimulateReject(input?.accountHolderName)) {
      return {
        verified: false,
        provider: this.name,
        reasonCode: 'MOCK_BANK_REJECTED',
      };
    }
    const basis =
      input?.method === 'bank'
        ? `bank:${String(input?.ifscCode ?? '')}:${String(input?.accountNumber ?? '')}`
        : `upi:${String(input?.upiId ?? '')}`;
    return {
      verified: true,
      provider: this.name,
      providerRefId: opaqueRef('mock_bank', basis),
      ...(input?.accountHolderName ? { holderName: String(input.accountHolderName) } : {}),
    };
  }

  async deleteSubjectData(input: { captainId: string; providerRefId?: string }): Promise<void> {
    const captainId = String(input?.captainId ?? '');
    for (const [sessionId, session] of this.sessions) {
      if (session.captainId === captainId) this.sessions.delete(sessionId);
    }
  }
}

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

/**
 * Fail-closed adapter used when CAPTAIN_KYC_PROVIDER is not configured (or in
 * production unset). The service maps these errors to 503
 * `KYC_PROVIDER_UNAVAILABLE` without recording verification.
 */
export class UnavailableVerificationProvider implements IVerificationProvider {
  readonly name = 'unavailable-kyc-provider';
  readonly live = false;

  private fail(): never {
    throw new Error('KYC_PROVIDER_NOT_CONFIGURED');
  }

  async verifyDl(_input: { dlNumber: string; holderName?: string }): Promise<VerificationResult> {
    return this.fail();
  }

  async verifyRc(_input: { rcNumber: string; holderName?: string }): Promise<VerificationResult> {
    return this.fail();
  }

  async startDigiLockerSession(
    _input: DigiLockerSessionStartInput,
  ): Promise<DigiLockerSessionStartResult> {
    return this.fail();
  }

  async completeDigiLockerSession(
    _input: DigiLockerSessionCompleteInput,
  ): Promise<DigiLockerCompletionResult> {
    return this.fail();
  }

  async verifyBankOrUpi(_input: BankOrUpiVerificationInput): Promise<BankVerificationResult> {
    return this.fail();
  }
}

/**
 * Provider-agnostic Captain KYC verification adapter contract.
 *
 * Adapters receive raw identifiers only in-memory for the provider call; they
 * must never log them. Services persist only masks/hashes/opaque refs.
 */

export const CAPTAIN_KYC_VERIFICATION_PROVIDER = Symbol('CAPTAIN_KYC_VERIFICATION_PROVIDER');

export interface VerificationResult {
  verified: boolean;
  /** Opaque provider reference; never a raw document number. */
  providerRefId?: string;
  /** In-memory holder name used only for cross-matching; never persisted. */
  holderName?: string;
  reasonCode?: string;
  nameMatchScore?: number;
  provider?: string;
  /** Non-persisted structured summary for rendering document cards immediately in-app. */
  cardDetails?: Record<string, any>;
}

export interface DigiLockerSessionStartInput {
  captainId: string;
  purposes: string[];
  mobile?: string;
  emailId?: string;
  firstName?: string;
  lastName?: string;
  redirectionUrl?: string;
}

export interface DigiLockerSessionStartResult {
  sessionId: string;
  redirectUrl: string;
  expiresAt?: string;
  providerRefId?: string;
  provider?: string;
}

export interface DigiLockerSessionCompleteInput {
  sessionId: string;
  captainId: string;
  code?: string;
}

export interface DigiLockerCompletionResult extends VerificationResult {
  /** In-memory document numbers returned by DigiLocker; hashed/masked by the service. */
  dlNumber?: string;
  rcNumber?: string;
  dlHolderName?: string;
  rcHolderName?: string;
}

export interface BankOrUpiVerificationInput {
  method: 'bank' | 'upi';
  accountNumber?: string;
  ifscCode?: string;
  upiId?: string;
  accountHolderName: string;
}

export interface BankVerificationResult {
  verified: boolean;
  providerRefId?: string;
  reasonCode?: string;
  holderName?: string;
  provider?: string;
  /** Non-persisted structured summary for rendering bank card immediately in-app. */
  cardDetails?: Record<string, any>;
}

export interface IVerificationProvider {
  readonly name: string;
  readonly live: boolean;
  verifyDl(input: { dlNumber: string; dob?: string; holderName?: string }): Promise<VerificationResult>;
  verifyRc(input: { rcNumber: string; holderName?: string }): Promise<VerificationResult>;
  startDigiLockerSession(input: DigiLockerSessionStartInput): Promise<DigiLockerSessionStartResult>;
  completeDigiLockerSession(input: DigiLockerSessionCompleteInput): Promise<DigiLockerCompletionResult>;
  verifyBankOrUpi(input: BankOrUpiVerificationInput): Promise<BankVerificationResult>;
  /** Optional processor erasure hook used by the privacy deletion flow. */
  deleteSubjectData?(input: { captainId: string; providerRefId?: string }): Promise<void>;
}

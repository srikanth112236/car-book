import {
  KycProvider,
  VerifyDocumentInput,
  VerifyDocumentResult,
  VerifySelfieInput,
  VerifySelfieResult,
  VerifyWebhookInput,
  VerifyWebhookResult,
} from './provider.interfaces';

/** Production-safe manual fallback: queue admin review, never auto-approve. */
export class ManualKycProvider implements KycProvider {
  readonly name = 'manual-kyc';
  readonly live = false;
  readonly devMode = false;

  async verifyDocument(_input: VerifyDocumentInput): Promise<VerifyDocumentResult> {
    return {
      status: 'manual_review',
      provider: this.name,
      reasonCode: 'MANUAL_REVIEW_REQUIRED',
      checkedAt: new Date().toISOString(),
      devMode: false,
      manualReview: true,
    };
  }

  async verifySelfie(_input: VerifySelfieInput): Promise<VerifySelfieResult> {
    return {
      verified: false,
      status: 'manual_review',
      provider: this.name,
      reasonCode: 'MANUAL_REVIEW_REQUIRED',
      checkedAt: new Date().toISOString(),
      devMode: false,
      manualReview: true,
    };
  }

  /** Manual review has no provider callback; webhook verification fails closed. */
  async verifyWebhook(_input: VerifyWebhookInput): Promise<VerifyWebhookResult> {
    return {
      valid: false,
      reason: 'PROVIDER_NOT_CONFIGURED:MANUAL_KYC_REVIEW_ONLY',
    };
  }
}

import { createHash } from 'node:crypto';
import {
  KycProvider,
  VerifyDocumentInput,
  VerifyDocumentResult,
  VerifySelfieInput,
  VerifySelfieResult,
  VerifyWebhookInput,
  VerifyWebhookResult,
} from './provider.interfaces';

/**
 * NON-PRODUCTION manual-entry KYC bypass for local / pilot onboarding before a
 * live provider API is connected.
 *
 * Number format validation happens in RiderProfileService before this adapter is
 * called. This adapter marks the submitted document as accepted so the rider can
 * finish onboarding; it does NOT contact any government/registry API and is
 * explicitly disabled in production (`DEV_ADAPTER_DISABLED_IN_PRODUCTION`).
 * The stored record keeps `verificationProvider: 'manual-entry-kyc'` (never
 * `live: true`) so admin/ops can distinguish it from provider verification.
 */
export class ManualEntryKycProvider implements KycProvider {
  readonly name = 'manual-entry-kyc';
  readonly live = false;
  readonly devMode = true;

  private reference(kind: string, basis: string): string {
    const digest = createHash('sha256').update(`${kind}|${basis}`).digest('hex').slice(0, 16);
    return `manual_${kind}_${digest}`;
  }

  async verifyDocument(input: VerifyDocumentInput): Promise<VerifyDocumentResult> {
    const basis = [
      input.riderId,
      input.documentType,
      String(input.documentNumber || input.documentRef || '').trim().toUpperCase(),
    ].join('|');
    return {
      status: 'verified',
      provider: this.name,
      reasonCode: 'MANUAL_ENTRY_ACCEPTED',
      checkedAt: new Date().toISOString(),
      devMode: true,
      providerReference: this.reference('doc', basis),
    };
  }

  async verifySelfie(input: VerifySelfieInput): Promise<VerifySelfieResult> {
    return {
      verified: true,
      status: 'verified',
      provider: this.name,
      reasonCode: 'MANUAL_ENTRY_SELFIE_ACCEPTED',
      checkedAt: new Date().toISOString(),
      devMode: true,
      providerReference: this.reference('selfie', `${input.riderId}|${input.selfieReference || ''}`),
    };
  }

  /** Manual entry has no provider callback; webhook verification fails closed. */
  async verifyWebhook(_input: VerifyWebhookInput): Promise<VerifyWebhookResult> {
    return {
      valid: false,
      reason: 'PROVIDER_NOT_CONFIGURED:MANUAL_ENTRY_NO_WEBHOOK',
    };
  }
}

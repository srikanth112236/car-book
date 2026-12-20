import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  KycProvider,
  VerifyDocumentInput,
  VerifyDocumentResult,
  VerifySelfieInput,
  VerifySelfieResult,
  VerifyWebhookInput,
  VerifyWebhookResult,
} from './provider.interfaces';

export const DELIVERY_DEV_KYC_WEBHOOK_SECRET_DEFAULT = 'dev-delivery-kyc-webhook-secret';
export const DELIVERY_KYC_WEBHOOK_TOLERANCE_SEC = 300;

/**
 * Deterministic KYC fixture adapter for dev/staging.
 * Fixture rules (documented for tests):
 * - document number/ref containing "FAIL" -> rejected
 * - document number/ref ending in "0" -> manual_review
 * - anything else -> verified
 *
 * Shift selfie/liveness fixture rules (Chunk 5.3):
 * - selfieReference containing "FAIL" -> rejected
 * - selfieReference containing "MANUAL" or ending in "0" -> manual_review
 * - anything else -> verified
 *
 * Chunk 8.2 adds the signed webhook contract (HMAC-SHA256 over
 * `${timestamp}.${rawBody}`) so webhook processing/replay tests run without a
 * live external KYC account.
 */
export class DevKycProvider implements KycProvider {
  readonly name = 'dev-kyc';
  readonly live = false;
  readonly devMode = true;

  constructor(private readonly env: NodeJS.ProcessEnv = process.env) {}

  private webhookSecret(): string {
    return String(this.env?.DELIVERY_DEV_KYC_WEBHOOK_SECRET || DELIVERY_DEV_KYC_WEBHOOK_SECRET_DEFAULT);
  }

  private providerReference(kind: string, basis: string): string {
    const digest = createHash('sha256').update(`${kind}|${basis}`).digest('hex').slice(0, 16);
    return `dev_${kind}_ref_${digest}`;
  }

  async verifyDocument(input: VerifyDocumentInput): Promise<VerifyDocumentResult> {
    const basis = String(input.documentNumber || input.documentRef || input.providerReference || '').trim().toUpperCase();
    const checkedAt = new Date().toISOString();
    const providerReference =
      input.providerReference || this.providerReference('doc', `${input.riderId}|${input.documentType}|${basis}`);
    if (basis.includes('FAIL')) {
      return {
        status: 'rejected',
        provider: this.name,
        reasonCode: 'DEV_FIXTURE_REJECTED',
        checkedAt,
        devMode: true,
        providerReference,
      };
    }
    if (basis.endsWith('0')) {
      return {
        status: 'manual_review',
        provider: this.name,
        reasonCode: 'DEV_FIXTURE_MANUAL_REVIEW',
        checkedAt,
        devMode: true,
        manualReview: true,
        providerReference,
      };
    }
    return {
      status: 'verified',
      provider: this.name,
      reasonCode: 'DEV_FIXTURE_VERIFIED',
      checkedAt,
      devMode: true,
      providerReference,
    };
  }

  async verifySelfie(input: VerifySelfieInput): Promise<VerifySelfieResult> {
    const basis = String(input.selfieReference || '').trim().toUpperCase();
    const checkedAt = new Date().toISOString();
    const providerReference = this.providerReference('selfie', `${input.riderId}|${input.challengeNonce}`);
    if (basis.includes('FAIL')) {
      return {
        verified: false,
        status: 'rejected',
        provider: this.name,
        reasonCode: 'DEV_SELFIE_REJECTED',
        checkedAt,
        devMode: true,
        providerReference,
      };
    }
    if (basis.includes('MANUAL') || basis.endsWith('0')) {
      return {
        verified: false,
        status: 'manual_review',
        provider: this.name,
        reasonCode: 'DEV_SELFIE_MANUAL_REVIEW',
        checkedAt,
        devMode: true,
        manualReview: true,
        providerReference,
      };
    }
    return {
      verified: true,
      status: 'verified',
      provider: this.name,
      reasonCode: 'DEV_SELFIE_VERIFIED',
      checkedAt,
      devMode: true,
      providerReference,
    };
  }

  /** Test/helper: sign a raw webhook body with the configured dev secret. */
  signWebhook(rawBody: string | Buffer, timestamp: string): string {
    const body = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);
    return createHmac('sha256', this.webhookSecret()).update(`${timestamp}.${body}`).digest('hex');
  }

  async verifyWebhook(input: VerifyWebhookInput): Promise<VerifyWebhookResult> {
    if (!input?.signature || !input?.timestamp) {
      return { valid: false, reason: 'MISSING_SIGNATURE_HEADERS' };
    }
    const ts = Number(input.timestamp);
    const nowSec = Date.now() / 1000;
    if (!Number.isFinite(ts) || Math.abs(nowSec - ts) > DELIVERY_KYC_WEBHOOK_TOLERANCE_SEC) {
      return { valid: false, reason: 'STALE_TIMESTAMP' };
    }
    const expected = this.signWebhook(input.rawBody, input.timestamp);
    const given = String(input.signature).trim().toLowerCase();
    const expectedBuf = Buffer.from(expected, 'utf8');
    const givenBuf = Buffer.from(given, 'utf8');
    if (expectedBuf.length !== givenBuf.length || !timingSafeEqual(expectedBuf, givenBuf)) {
      return { valid: false, reason: 'INVALID_SIGNATURE' };
    }
    let parsed: Record<string, any> = {};
    try {
      const body = Buffer.isBuffer(input.rawBody) ? input.rawBody.toString('utf8') : String(input.rawBody ?? '');
      parsed = JSON.parse(body);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) parsed = {};
    } catch {
      parsed = {};
    }
    const eventId =
      String(input.eventId || parsed.id || parsed.eventId || '').trim() ||
      createHash('sha1').update(`${input.timestamp}|${expected}`).digest('hex').slice(0, 16);
    const type = String(parsed.type || parsed.event || 'kyc.webhook').trim().toLowerCase();
    return { valid: true, eventId, type };
  }
}

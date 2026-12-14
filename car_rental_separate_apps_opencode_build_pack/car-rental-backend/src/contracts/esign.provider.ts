import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash, createHmac } from 'crypto';

export interface EsignSigner {
  role: 'customer' | 'staff' | 'driver';
  id: string;
  name?: string;
  email?: string;
  phone?: string;
}

export interface EsignVerificationInput {
  companyId: string;
  bookingId: string;
  bookingNumber: string;
  contractNumber: string;
  documentHash: string;
  signatureDataUrl: string;
  signer: EsignSigner;
  signedAt: Date;
  ip?: string;
  userAgent?: string;
}

export interface EsignVerificationResult {
  provider: string;
  envelopeId: string;
  providerEventId?: string;
  verified: boolean;
  verificationMethod: string;
  signedAt: string;
  certificate: Record<string, unknown>;
}

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function isProduction(): boolean {
  return (process.env.NODE_ENV || '').toLowerCase() === 'production';
}

/**
 * Provider-neutral e-sign gateway.
 *
 * Local mode is deterministic and exists for development/E2E evidence only. It
 * is explicitly refused in production. The generic HTTP adapter is the seam
 * for a live e-sign vendor (Aadhaar/OTP/agency API) once LC14 credentials and
 * the vendor mapping are supplied; it never fabricates a verified response.
 */
@Injectable()
export class EsignGateway {
  private providerName(): string {
    return String(process.env.ESIGN_PROVIDER || 'local').trim().toLowerCase();
  }

  provider(): string {
    return this.providerName();
  }

  supportsLocalDemo(): boolean {
    return this.providerName() === 'local' && !isProduction();
  }

  async verify(input: EsignVerificationInput): Promise<EsignVerificationResult> {
    const provider = this.providerName();
    if (provider === 'local') {
      if (isProduction()) {
        throw new ServiceUnavailableException(
          'Live legal e-sign provider is not configured. Set ESIGN_PROVIDER and LC14 credentials; local signing is development-only.',
        );
      }
      return this.localVerify(input);
    }

    if (provider === 'generic-http') {
      return this.genericHttpVerify(input);
    }

    throw new ServiceUnavailableException(
      `Unsupported ESIGN_PROVIDER '${provider}'. Use 'generic-http' in production.`,
    );
  }

  private localVerify(input: EsignVerificationInput): EsignVerificationResult {
    const role = input.signer.role;
    const signatureHash = sha256(input.signatureDataUrl);
    const envelopeId = `local-${sha256(
      `${input.bookingId}:${input.documentHash}:${role}:${signatureHash}`,
    ).slice(0, 32)}`;
    return {
      provider: 'local-deterministic',
      envelopeId,
      verified: true,
      verificationMethod: 'local-sha256-deterministic',
      signedAt: input.signedAt.toISOString(),
      certificate: {
        algorithm: 'sha256',
        documentHash: input.documentHash,
        signatureHash,
        signerRole: role,
        signerId: input.signer.id,
        signedAt: input.signedAt.toISOString(),
        ip: input.ip ?? null,
        userAgent: input.userAgent ?? null,
        note: 'Development-only deterministic signature verification. Not a legal provider certificate.',
      },
    };
  }

  private async genericHttpVerify(input: EsignVerificationInput): Promise<EsignVerificationResult> {
    const baseUrl = String(process.env.ESIGN_BASE_URL || '').trim().replace(/\/$/, '');
    const apiKey = String(process.env.ESIGN_API_KEY || '').trim();
    const webhookSecret = String(process.env.ESIGN_WEBHOOK_SECRET || '').trim();
    if (!baseUrl || !apiKey) {
      throw new ServiceUnavailableException(
        'ESIGN_BASE_URL and ESIGN_API_KEY are required for generic-http e-sign',
      );
    }

    const signatureHash = sha256(input.signatureDataUrl);
    const body = JSON.stringify({
      companyId: input.companyId,
      bookingId: input.bookingId,
      bookingNumber: input.bookingNumber,
      contractNumber: input.contractNumber,
      documentHash: input.documentHash,
      signatureHash,
      signatureDataUrl: input.signatureDataUrl,
      signer: input.signer,
      signedAt: input.signedAt.toISOString(),
      ip: input.ip,
      userAgent: input.userAgent,
    });
    const timestamp = String(Date.now());
    const signature = webhookSecret
      ? createHmac('sha256', webhookSecret).update(`${timestamp}.${body}`).digest('hex')
      : undefined;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Number(process.env.ESIGN_TIMEOUT_MS || 15000));
    let response: any;
    try {
      const res = await fetch(`${baseUrl}/v1/esign/verify`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
          ...(signature ? { 'x-esign-timestamp': timestamp, 'x-esign-signature': signature } : {}),
        },
        body,
        signal: controller.signal,
      });
      response = await res.json().catch(() => null);
      if (!res.ok) {
        throw new ServiceUnavailableException(
          `E-sign provider returned ${res.status}: ${String(response?.message || 'verification failed').slice(0, 300)}`,
        );
      }
    } catch (error: any) {
      if (error?.name === 'AbortError') {
        throw new ServiceUnavailableException('E-sign provider verification timed out');
      }
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException(`E-sign provider verification failed: ${error?.message ?? error}`);
    } finally {
      clearTimeout(timer);
    }

    if (response?.verified !== true || !response?.envelopeId) {
      throw new BadRequestException('E-sign provider did not verify the signature');
    }
    return {
      provider: 'generic-http',
      envelopeId: String(response.envelopeId),
      providerEventId: response.providerEventId ? String(response.providerEventId) : undefined,
      verified: true,
      verificationMethod: String(response.verificationMethod || 'provider-verify'),
      signedAt: String(response.signedAt || input.signedAt.toISOString()),
      certificate: response.certificate && typeof response.certificate === 'object'
        ? response.certificate
        : {},
    };
  }
}

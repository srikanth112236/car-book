import { ServiceUnavailableException } from '@nestjs/common';
import {
  DEV_MASKED_CALL_NUMBER,
  type RiderCallPurpose,
} from '../rider-flow/rider-communication.rules';

/**
 * Masked-call provider port (Four-gaps Phase 4).
 *
 * Selection is explicit through `DELIVERY_MASKED_CALL_PROVIDER`:
 *  - `none` (default): no provider; every call-session request fails closed 503.
 *  - `stub`: non-production only; returns a clearly labelled non-dialable
 *    placeholder (`provider: 'stub-masked-call', devMode: true`). Selecting it
 *    in production fails closed.
 *  - `carrier`: recognized future live-carrier selection, but the live carrier
 *    adapter is not integrated yet (blocked on provider choice, credentials,
 *    telecom/legal sign-off). It fails closed 503 with
 *    `LIVE_ADAPTER_NOT_IMPLEMENTED` rather than treating a static relay-number
 *    pool as a live bridging provider.
 *
 * Privacy invariant: inputs never contain customer/rider raw phone numbers.
 * Only internal IDs, purpose, TTL and session timing cross this port.
 */

export const MASKED_CALL_PROVIDER_ENV = 'DELIVERY_MASKED_CALL_PROVIDER';
export const MASKED_CALL_PROVIDER_API_CODE = 'MASKED_CALL_PROVIDER_NOT_CONFIGURED';

export type MaskedCallProviderMode = 'dev' | 'live' | 'unavailable';

export interface CreateMaskedCallSessionInput {
  companyId: string;
  jobId: string;
  riderId: string;
  purpose: RiderCallPurpose;
  ttlSec: number;
  now: Date;
  callSessionId: string;
}

export interface MaskedCallSessionResult {
  maskedNumber: string;
  provider: string;
  devMode: boolean;
}

export interface MaskedCallProvider {
  readonly name: string;
  readonly selection: string;
  readonly mode: MaskedCallProviderMode;
  readonly live: boolean;
  readonly devMode: boolean;
  readonly ready: boolean;
  readonly reason?: string;
  readonly missingEnv: string[];
  createSession(input: CreateMaskedCallSessionInput): Promise<MaskedCallSessionResult>;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

export function maskedCallUnavailable(
  reason: string,
  extra: Record<string, unknown> = {},
): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: MASKED_CALL_PROVIDER_API_CODE,
    provider: 'masked-call',
    reason,
    message: 'Masked call provider is not configured',
    statusCode: 503,
    ...extra,
  });
}

/** Default provider: explicit `none`, always fails closed before persistence. */
export class NoneMaskedCallProvider implements MaskedCallProvider {
  readonly name = 'none-masked-call';
  readonly selection = 'none';
  readonly mode = 'unavailable' as const;
  readonly live = false;
  readonly devMode = false;
  readonly ready = false;
  readonly reason = 'MASKED_CALL_PROVIDER_DISABLED';
  readonly missingEnv: string[] = [];

  async createSession(_input: CreateMaskedCallSessionInput): Promise<MaskedCallSessionResult> {
    throw maskedCallUnavailable(this.reason, {
      selected: this.selection,
      missingEnv: [MASKED_CALL_PROVIDER_ENV],
    });
  }
}

/**
 * Non-production stub provider. Returns a deterministic non-dialable placeholder
 * so local flows can exercise masked-contact UI without claiming live telephony.
 */
export class StubMaskedCallProvider implements MaskedCallProvider {
  readonly name = 'stub-masked-call';
  readonly selection = 'stub';
  readonly mode = 'dev' as const;
  readonly live = false;
  readonly devMode = true;
  readonly ready = true;
  readonly reason = 'NON_PRODUCTION_STUB_ADAPTER';
  readonly missingEnv: string[] = [];

  async createSession(_input: CreateMaskedCallSessionInput): Promise<MaskedCallSessionResult> {
    return {
      maskedNumber: DEV_MASKED_CALL_NUMBER,
      provider: this.name,
      devMode: true,
    };
  }
}

/** Fail-closed boundary used for disabled/invalid/production-stub/unwired carrier selections. */
export class UnavailableMaskedCallProvider implements MaskedCallProvider {
  readonly name = 'masked-call-unavailable';
  readonly mode = 'unavailable' as const;
  readonly live = false;
  readonly devMode = false;
  readonly ready = false;

  constructor(
    readonly reason: string,
    readonly missingEnv: string[] = [],
    readonly selection = 'unknown',
  ) {}

  async createSession(_input: CreateMaskedCallSessionInput): Promise<MaskedCallSessionResult> {
    throw maskedCallUnavailable(this.reason, {
      selected: this.selection,
      ...(this.missingEnv.length ? { missingEnv: [...this.missingEnv] } : {}),
    });
  }
}

export function resolveMaskedCallProvider(env: NodeJS.ProcessEnv = process.env): MaskedCallProvider {
  const nodeEnv = clean(env?.NODE_ENV ?? process.env.NODE_ENV).toLowerCase();
  const production = nodeEnv === 'production';
  const selected = clean(env?.[MASKED_CALL_PROVIDER_ENV]).toLowerCase() || 'none';

  if (selected === 'none') return new NoneMaskedCallProvider();
  if (selected === 'stub') {
    if (production) {
      return new UnavailableMaskedCallProvider(
        'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
        [MASKED_CALL_PROVIDER_ENV],
        'stub',
      );
    }
    return new StubMaskedCallProvider();
  }
  if (selected === 'carrier') {
    return new UnavailableMaskedCallProvider('LIVE_ADAPTER_NOT_IMPLEMENTED', [], 'carrier');
  }
  return new UnavailableMaskedCallProvider(`UNSUPPORTED_PROVIDER:${selected}`, [], selected);
}

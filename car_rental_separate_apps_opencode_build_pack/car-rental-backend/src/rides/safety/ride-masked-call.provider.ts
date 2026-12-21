import { ServiceUnavailableException } from '@nestjs/common';
import {
  RIDE_CALL_PURPOSES,
  RIDE_DEV_MASKED_CALL_NUMBER,
  type RideCallPurpose,
} from './ride-communication.rules';

/**
 * Local Rides masked-call provider port (Phase 6.5).
 *
 * Mirrors the existing delivery provider selection/fail-closed conventions:
 *  - `none` (default): no provider, every session request fails closed 503.
 *  - `stub`: non-production only; returns a labelled non-dialable placeholder.
 *  - `carrier`: reserved live selection; adapter not integrated yet, fails
 *    closed 503 rather than pretending a static relay pool is live.
 *
 * Reuse: when `RIDES_MASKED_CALL_PROVIDER` is unset, selection may fall back to
 * `DELIVERY_MASKED_CALL_PROVIDER` so both verticals share one messaging/call
 * provider configuration. Inputs contain internal IDs only; raw phone numbers
 * never cross this port.
 */

export const RIDE_MASKED_CALL_PROVIDER_ENV = 'RIDES_MASKED_CALL_PROVIDER';
export const RIDE_MASKED_CALL_PROVIDER_FALLBACK_ENV = 'DELIVERY_MASKED_CALL_PROVIDER';
export const RIDE_MASKED_CALL_ERROR_CODE = 'RIDE_PROVIDER_NOT_CONFIGURED';

export type RideMaskedCallProviderMode = 'dev' | 'live' | 'unavailable';

export interface CreateRideMaskedCallSessionInput {
  companyId: string;
  rideId: string;
  riderId?: string;
  actorRole: 'customer' | 'rider';
  purpose: RideCallPurpose;
  ttlSec: number;
  now: Date;
  callSessionId: string;
}

export interface RideMaskedCallSessionResult {
  maskedNumber: string;
  provider: string;
  devMode: boolean;
}

export interface RideMaskedCallProvider {
  readonly name: string;
  readonly selection: string;
  readonly mode: RideMaskedCallProviderMode;
  readonly live: boolean;
  readonly devMode: boolean;
  readonly ready: boolean;
  readonly reason?: string;
  readonly missingEnv: string[];
  createSession(input: CreateRideMaskedCallSessionInput): Promise<RideMaskedCallSessionResult>;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

export function rideMaskedCallUnavailable(
  reason: string,
  extra: Record<string, unknown> = {},
): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: RIDE_MASKED_CALL_ERROR_CODE,
    provider: 'masked-call',
    reason,
    selected: extra.selected ?? 'unknown',
    message: 'Masked call provider is not configured',
    ...extra,
  });
}

export class NoneRideMaskedCallProvider implements RideMaskedCallProvider {
  readonly name = 'none-masked-call';
  readonly selection = 'none';
  readonly mode = 'unavailable' as const;
  readonly live = false;
  readonly devMode = false;
  readonly ready = false;
  readonly reason = 'RIDE_MASKED_CALL_PROVIDER_DISABLED';
  readonly missingEnv: string[] = [];

  async createSession(_input: CreateRideMaskedCallSessionInput): Promise<RideMaskedCallSessionResult> {
    throw rideMaskedCallUnavailable(this.reason, {
      selected: this.selection,
      missingEnv: [RIDE_MASKED_CALL_PROVIDER_ENV],
    });
  }
}

export class StubRideMaskedCallProvider implements RideMaskedCallProvider {
  readonly name = 'stub-masked-call';
  readonly selection = 'stub';
  readonly mode = 'dev' as const;
  readonly live = false;
  readonly devMode = true;
  readonly ready = true;
  readonly reason = 'NON_PRODUCTION_STUB_ADAPTER';
  readonly missingEnv: string[] = [];

  async createSession(_input: CreateRideMaskedCallSessionInput): Promise<RideMaskedCallSessionResult> {
    return {
      maskedNumber: RIDE_DEV_MASKED_CALL_NUMBER,
      provider: this.name,
      devMode: true,
    };
  }
}

export class UnavailableRideMaskedCallProvider implements RideMaskedCallProvider {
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

  async createSession(_input: CreateRideMaskedCallSessionInput): Promise<RideMaskedCallSessionResult> {
    throw rideMaskedCallUnavailable(this.reason, {
      selected: this.selection,
      ...(this.missingEnv.length ? { missingEnv: [...this.missingEnv] } : {}),
    });
  }
}

export function resolveRideMaskedCallProvider(
  env: NodeJS.ProcessEnv = process.env,
): RideMaskedCallProvider {
  const production = clean(env?.NODE_ENV ?? process.env.NODE_ENV).toLowerCase() === 'production';
  const rideSelected = clean(env?.[RIDE_MASKED_CALL_PROVIDER_ENV]).toLowerCase();
  const fallbackSelected = clean(env?.[RIDE_MASKED_CALL_PROVIDER_FALLBACK_ENV]).toLowerCase();
  const selected = rideSelected || fallbackSelected || 'none';

  if (selected === 'none') return new NoneRideMaskedCallProvider();
  if (selected === 'stub') {
    if (production) {
      return new UnavailableRideMaskedCallProvider(
        'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
        [RIDE_MASKED_CALL_PROVIDER_ENV],
        'stub',
      );
    }
    return new StubRideMaskedCallProvider();
  }
  if (selected === 'carrier') {
    return new UnavailableRideMaskedCallProvider('LIVE_ADAPTER_NOT_IMPLEMENTED', [], 'carrier');
  }
  return new UnavailableRideMaskedCallProvider(`UNSUPPORTED_PROVIDER:${selected}`, [], selected);
}

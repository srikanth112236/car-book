import { validateRazorpayDeliveryConfig } from '../../delivery/providers/razorpay-payment.provider';

/**
 * Local Rides payment gateway provider selection (Phase 4.1).
 *
 * Reuses the shared `PaymentProvider` interface/adapters from delivery but
 * selects independently via `RIDES_GATEWAY_PROVIDER`:
 *  - `dev` (non-production only): deterministic local adapter, never marks paid;
 *  - `razorpay`: Razorpay REST adapter using shared RAZORPAY_* credentials.
 *
 * Production with no provider, `dev`, invalid keys, or test keys fails closed
 * with `RIDE_PAYMENT_PROVIDER_UNAVAILABLE` (no payment state changed). Test
 * keys are accepted only outside production; production requires live keys.
 */

export const RIDE_GATEWAY_PROVIDERS = ['dev', 'razorpay'] as const;
export type RideGatewayProviderKey = (typeof RIDE_GATEWAY_PROVIDERS)[number];

export const RIDE_LIVE_GATEWAY_DISCLOSURE =
  'Razorpay order created; payment remains pending until a verified payment webhook is processed.';
export const RIDE_TEST_GATEWAY_DISCLOSURE =
  'Razorpay test-mode order created; no real money is collected.';
export const RIDE_LIVE_GATEWAY_REFUND_DISCLOSURE =
  'Refund submitted to the configured gateway provider; final status is confirmed by a verified refund webhook.';
export const RIDE_TEST_GATEWAY_REFUND_DISCLOSURE =
  'Razorpay test-mode refund created; no real money is returned.';
export const RIDE_DEV_GATEWAY_REFUND_DISCLOSURE =
  'Dev refund adapter (rides): simulated refund processed locally; no real gateway refund was sent and no money was returned.';
export const RIDE_DEV_AUTOPAY_DISCLOSURE =
  'Dev autopay adapter (rides): simulated UPI mandate created locally; no real debit mandate exists and no money was collected. Activation and charges require verified webhooks.';
export const RIDE_LIVE_AUTOPAY_DISCLOSURE =
  'Razorpay UPI autopay subscription created; the mandate is activated and charged only when the customer authorizes it in their UPI app and verified webhooks confirm it.';
export const RIDE_TEST_AUTOPAY_DISCLOSURE =
  'Razorpay test-mode UPI autopay subscription created; no real mandate or money movement occurs in test mode.';

export interface RideGatewayProviderSelection {
  ok: boolean;
  selected: string;
  provider?: RideGatewayProviderKey;
  gatewayMode?: 'dev' | 'test' | 'live';
  reasonCode?: string;
  missingEnv?: string[];
}

function isProduction(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
}

export function resolveRideGatewayProviderSelection(
  env: NodeJS.ProcessEnv = process.env,
): RideGatewayProviderSelection {
  const isProd = isProduction(env);
  const raw = String(env?.RIDES_GATEWAY_PROVIDER ?? '').trim().toLowerCase();
  const selected = raw || (isProd ? '' : 'dev');
  if (!selected) {
    return {
      ok: false,
      selected: '',
      reasonCode: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
      missingEnv: ['RIDES_GATEWAY_PROVIDER'],
    };
  }
  if (!(RIDE_GATEWAY_PROVIDERS as readonly string[]).includes(selected)) {
    return { ok: false, selected, reasonCode: 'UNSUPPORTED_PROVIDER' };
  }
  if (selected === 'dev') {
    if (isProd) {
      return {
        ok: false,
        selected,
        reasonCode: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
        missingEnv: ['RIDES_GATEWAY_PROVIDER'],
      };
    }
    return { ok: true, selected, provider: 'dev', gatewayMode: 'dev' };
  }
  const validation = validateRazorpayDeliveryConfig(env);
  if (!validation.ok) {
    return {
      ok: false,
      selected,
      reasonCode: validation.reason || 'PAYMENT_PROVIDER_NOT_CONFIGURED',
      missingEnv: validation.missingEnv,
    };
  }
  return {
    ok: true,
    selected,
    provider: 'razorpay',
    gatewayMode: validation.mode === 'live' ? 'live' : 'test',
  };
}

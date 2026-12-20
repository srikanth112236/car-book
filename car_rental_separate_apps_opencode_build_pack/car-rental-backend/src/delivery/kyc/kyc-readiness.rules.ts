import { createDeliveryProviders } from '../providers/delivery-provider-config';
import {
  resolveKycManualReviewSlaHours,
  resolveKycRecheckBatchSize,
  resolveKycRecheckIntervalDays,
  resolveKycRecheckWindowDays,
} from './kyc.rules';

/**
 * Delivery KYC/KYB readiness rules (Chunk 8.2).
 *
 * Env/code readiness only. Never fabricates provider accounts, verification
 * results, manual-fallback SLA approval or sandbox evidence.
 */

function validRef(value: unknown): boolean {
  const text = String(value ?? '').trim().toLowerCase();
  return (
    Boolean(text) &&
    text !== 'pending' &&
    text !== 'tbd' &&
    text !== 'none' &&
    text !== 'n/a' &&
    !text.includes('change-me') &&
    !text.includes('change_me') &&
    !text.includes('placeholder')
  );
}

export interface DeliveryKycReadinessCheck {
  id: string;
  ok: boolean;
  required: boolean;
  detail: string;
  missingEnv?: string[];
}

export interface DeliveryKycReadinessReport {
  checkedAt: string;
  production: boolean;
  ok: boolean;
  liveVerificationReady: boolean;
  providerMode: string;
  selectedProvider: string;
  checks: DeliveryKycReadinessCheck[];
  blockers: string[];
  warnings: string[];
  externalEvidence: {
    providerAccount: boolean;
    manualFallbackSla: boolean;
  };
  policy: {
    manualReviewSlaHours: number;
    recheckIntervalDays: number;
    recheckWindowDays: number;
    recheckBatchSize: number;
  };
  note: string;
}

export function buildDeliveryKycReadiness(
  input: { env?: NodeJS.ProcessEnv; now?: Date } = {},
): DeliveryKycReadinessReport {
  const env = input.env ?? process.env;
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const production = String(env?.NODE_ENV || '').trim().toLowerCase() === 'production';
  const bundle = createDeliveryProviders(env);
  const status = bundle.statuses.find((entry) => entry.key === 'kyc');
  const selectedProvider = status?.selected || '(unset)';
  const providerMode = status?.mode || 'unavailable';
  const liveProvider =
    Boolean(status?.ready) && status?.mode === 'live' && status?.live === true;
  const accountRef = String(env?.DELIVERY_KYC_PROVIDER_ACCOUNT_REF || '').trim();
  const fallbackSlaRef = String(env?.DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF || '').trim();
  const webhookSecret = String(env?.DELIVERY_KYC_WEBHOOK_SECRET || '').trim();
  const checks: DeliveryKycReadinessCheck[] = [];

  checks.push({
    id: 'delivery_enabled',
    ok: bundle.flags.deliveryEnabled,
    required: production,
    detail: bundle.flags.deliveryEnabled ? 'DELIVERY_ENABLED=true' : 'DELIVERY_ENABLED is false',
  });
  checks.push({
    id: 'kyc_live_provider',
    ok: production ? liveProvider : Boolean(status?.ready),
    required: production,
    detail: status
      ? `selected=${selectedProvider}; mode=${providerMode}; provider=${status.providerName}; ready=${status.ready}; live=${status.live}; devMode=${status.devMode}; reason=${status.reason || 'none'}`
      : 'kyc provider status missing',
    ...(status?.missingEnv?.length ? { missingEnv: [...status.missingEnv] } : {}),
  });
  const accountOk = validRef(accountRef);
  checks.push({
    id: 'kyc_provider_account',
    ok: accountOk,
    required: production,
    detail: accountOk
      ? 'DELIVERY_KYC_PROVIDER_ACCOUNT_REF supplied (reference only; account/DPA must be verified by Ops/Legal)'
      : 'DELIVERY_KYC_PROVIDER_ACCOUNT_REF missing/placeholder',
    ...(!accountOk ? { missingEnv: ['DELIVERY_KYC_PROVIDER_ACCOUNT_REF'] } : {}),
  });
  const webhookOk = production
    ? liveProvider && validRef(webhookSecret)
    : Boolean(status?.ready && (liveProvider || status?.mode === 'dev' || status?.mode === 'manual'));
  checks.push({
    id: 'kyc_webhook_secret',
    ok: webhookOk,
    required: production,
    detail: validRef(webhookSecret)
      ? `DELIVERY_KYC_WEBHOOK_SECRET configured; liveProvider=${liveProvider}`
      : production
        ? 'DELIVERY_KYC_WEBHOOK_SECRET missing/placeholder'
        : `DELIVERY_KYC_WEBHOOK_SECRET unset (allowed for ${providerMode} adapter outside production)`,
    ...(!validRef(webhookSecret) ? { missingEnv: ['DELIVERY_KYC_WEBHOOK_SECRET'] } : {}),
  });
  const fallbackOk = validRef(fallbackSlaRef);
  checks.push({
    id: 'kyc_manual_fallback_sla',
    ok: fallbackOk,
    required: production,
    detail: fallbackOk
      ? 'DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF supplied (reference only; Ops SLA sign-off must be verified)'
      : 'DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF missing/placeholder',
    ...(!fallbackOk ? { missingEnv: ['DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF'] } : {}),
  });
  const webhookCodeOk = typeof (bundle.kyc as any)?.verifyWebhook === 'function';
  checks.push({
    id: 'kyc_webhook_code',
    ok: webhookCodeOk,
    required: production,
    detail: webhookCodeOk
      ? 'KycProvider.verifyWebhook wired (dev HMAC / live HTTP / unavailable fail-closed)'
      : 'KycProvider.verifyWebhook missing',
  });
  const policy = {
    manualReviewSlaHours: resolveKycManualReviewSlaHours(env),
    recheckIntervalDays: resolveKycRecheckIntervalDays(env),
    recheckWindowDays: resolveKycRecheckWindowDays(env),
    recheckBatchSize: resolveKycRecheckBatchSize(env),
  };
  checks.push({
    id: 'kyc_review_policy',
    ok: true,
    required: false,
    detail: `manualReviewSlaHours=${policy.manualReviewSlaHours}; recheckIntervalDays=${policy.recheckIntervalDays}; recheckWindowDays=${policy.recheckWindowDays}; recheckBatchSize=${policy.recheckBatchSize}`,
  });

  const blockers = checks
    .filter((check) => check.required && !check.ok)
    .map((check) => `${check.id}: ${check.detail}`);
  const warnings = checks
    .filter((check) => !check.required && !check.ok)
    .map((check) => `${check.id}: ${check.detail}`);
  return {
    checkedAt: now.toISOString(),
    production,
    ok: blockers.length === 0,
    liveVerificationReady:
      liveProvider && accountOk && validRef(webhookSecret) && fallbackOk && webhookCodeOk,
    providerMode,
    selectedProvider,
    checks,
    blockers,
    warnings,
    externalEvidence: {
      providerAccount: accountOk,
      manualFallbackSla: fallbackOk,
    },
    policy,
    note: 'This report checks code/env readiness only. It is not provider KYC verification evidence, a manual-fallback SLA approval or legal/DPA sign-off; real provider credentials, webhook deliveries and sandbox/production verification results must still be attached.',
  };
}

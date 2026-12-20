import { createDeliveryProviders } from './delivery-provider-config';
import { createDeliveryMessagingTransport } from '../notifications/delivery-messaging.transport';

/**
 * Push + SMS/WhatsApp DLT readiness rules (Chunk 8.4).
 *
 * Env-only checks for live OTP provider, live push provider, live HTTP
 * SMS/WhatsApp fallback transport, DLT template IDs and external approval refs
 * (DLT template approval + push provider account). Never fabricates provider
 * credentials, DLT registrations or real-device delivery evidence; missing
 * external items are blockers and liveReady stays false until all pass.
 */

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function looksPlaceholder(value: unknown): boolean {
  const text = clean(value).toLowerCase();
  return (
    !text ||
    text === 'pending' ||
    text === 'tbd' ||
    text === 'none' ||
    text === 'n/a' ||
    text.includes('change-me') ||
    text.includes('change_me') ||
    text.includes('placeholder')
  );
}

function validRef(value: unknown): boolean {
  return !looksPlaceholder(value);
}

export interface DeliveryMessagingReadinessCheck {
  id: string;
  ok: boolean;
  required: boolean;
  detail: string;
  missingEnv?: string[];
}

export interface DeliveryMessagingReadinessReport {
  checkedAt: string;
  production: boolean;
  ok: boolean;
  liveReady: boolean;
  deliveryEnabled: boolean;
  checks: DeliveryMessagingReadinessCheck[];
  blockers: string[];
  warnings: string[];
  externalEvidence: {
    dltTemplateApproval: boolean;
    pushProviderAccount: boolean;
    otpDltTemplate: boolean;
    otpWhatsappTemplate: boolean;
    messagingTemplates: boolean;
  };
  note: string;
}

export interface DeliveryMessagingReadinessInput {
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export function buildDeliveryMessagingReadiness(
  input: DeliveryMessagingReadinessInput = {},
): DeliveryMessagingReadinessReport {
  const env = input.env ?? process.env;
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const production = clean(env?.NODE_ENV).toLowerCase() === 'production';
  const bundle = createDeliveryProviders(env);
  const deliveryEnabled = bundle.flags.deliveryEnabled;
  const checks: DeliveryMessagingReadinessCheck[] = [];

  const statusCheck = (
    id: string,
    label: string,
    status: (typeof bundle.statuses)[number] | undefined,
  ): DeliveryMessagingReadinessCheck => {
    const live = Boolean(status?.live);
    const ready = Boolean(status?.ready);
    return {
      id,
      ok: production ? live && ready : ready,
      required: production,
      detail: status
        ? `selected=${status.selected}; mode=${status.mode}; provider=${status.providerName}; ready=${status.ready}; live=${status.live}; reason=${status.reason || 'none'}`
        : `${label} provider status missing`,
      ...(status?.missingEnv?.length ? { missingEnv: [...status.missingEnv] } : {}),
    };
  };

  checks.push({
    id: 'delivery_enabled',
    ok: deliveryEnabled,
    required: production,
    detail: deliveryEnabled ? 'DELIVERY_ENABLED=true' : 'DELIVERY_ENABLED is false',
  });
  checks.push(statusCheck('otp_provider', 'otp', bundle.statuses.find((s) => s.key === 'otp')));
  checks.push(statusCheck('push_provider', 'push', bundle.statuses.find((s) => s.key === 'push')));

  const transport = createDeliveryMessagingTransport(env) as any;
  const transportLive = Boolean(transport?.live);
  const transportDev = Boolean(transport?.devMode);
  checks.push({
    id: 'messaging_transport',
    ok: production ? transportLive : transportLive || transportDev,
    required: production,
    detail: `DELIVERY_MESSAGING_PROVIDER=${clean(env?.DELIVERY_MESSAGING_PROVIDER) || 'dev'}; adapter=${transport?.name || 'unknown'}; live=${transportLive}; devMode=${transportDev}${transport?.reason ? `; reason=${transport.reason}` : ''}`,
    ...(Array.isArray(transport?.missingEnv) && transport.missingEnv.length
      ? { missingEnv: [...transport.missingEnv] }
      : {}),
  });

  const otpDlt = clean(env?.DELIVERY_OTP_DLT_TEMPLATE_ID);
  checks.push({
    id: 'otp_dlt_template',
    ok: validRef(otpDlt),
    required: production,
    detail: validRef(otpDlt)
      ? 'DELIVERY_OTP_DLT_TEMPLATE_ID supplied (DLT template id; registration still external)'
      : 'DELIVERY_OTP_DLT_TEMPLATE_ID missing/placeholder',
    ...(!validRef(otpDlt) ? { missingEnv: ['DELIVERY_OTP_DLT_TEMPLATE_ID'] } : {}),
  });
  const otpWa = clean(env?.DELIVERY_OTP_WHATSAPP_TEMPLATE_ID);
  checks.push({
    id: 'otp_whatsapp_template',
    ok: validRef(otpWa),
    required: production,
    detail: validRef(otpWa)
      ? 'DELIVERY_OTP_WHATSAPP_TEMPLATE_ID supplied (WhatsApp template; provider approval still external)'
      : 'DELIVERY_OTP_WHATSAPP_TEMPLATE_ID missing/placeholder',
    ...(!validRef(otpWa) ? { missingEnv: ['DELIVERY_OTP_WHATSAPP_TEMPLATE_ID'] } : {}),
  });

  const messagingSmsTemplate = clean(env?.DELIVERY_MESSAGING_SMS_TEMPLATE_ID);
  const messagingWaTemplate = clean(env?.DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID);
  const messagingTemplatesOk = validRef(messagingSmsTemplate) && validRef(messagingWaTemplate);
  checks.push({
    id: 'messaging_dlt_templates',
    ok: messagingTemplatesOk,
    required: production,
    detail: messagingTemplatesOk
      ? 'DELIVERY_MESSAGING_SMS_TEMPLATE_ID + DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID supplied (template registration still external)'
      : 'DELIVERY_MESSAGING_SMS_TEMPLATE_ID / DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID missing/placeholder',
    ...(!messagingTemplatesOk
      ? {
          missingEnv: [
            ...(!validRef(messagingSmsTemplate) ? ['DELIVERY_MESSAGING_SMS_TEMPLATE_ID'] : []),
            ...(!validRef(messagingWaTemplate) ? ['DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID'] : []),
          ],
        }
      : {}),
  });

  const dltRef = clean(env?.DELIVERY_DLT_TEMPLATE_APPROVAL_REF);
  checks.push({
    id: 'dlt_template_approval',
    ok: validRef(dltRef),
    required: production,
    detail: validRef(dltRef)
      ? 'DELIVERY_DLT_TEMPLATE_APPROVAL_REF supplied (reference only; DLT entity/template approval must be verified by Ops/Legal)'
      : 'DELIVERY_DLT_TEMPLATE_APPROVAL_REF missing/placeholder',
    ...(!validRef(dltRef) ? { missingEnv: ['DELIVERY_DLT_TEMPLATE_APPROVAL_REF'] } : {}),
  });
  const pushAccountRef = clean(env?.DELIVERY_PUSH_PROVIDER_ACCOUNT_REF);
  checks.push({
    id: 'push_provider_account',
    ok: validRef(pushAccountRef),
    required: production,
    detail: validRef(pushAccountRef)
      ? 'DELIVERY_PUSH_PROVIDER_ACCOUNT_REF supplied (reference only; Web Push/FCM/APNs account + credentials must be verified)'
      : 'DELIVERY_PUSH_PROVIDER_ACCOUNT_REF missing/placeholder',
    ...(!validRef(pushAccountRef) ? { missingEnv: ['DELIVERY_PUSH_PROVIDER_ACCOUNT_REF'] } : {}),
  });

  const otpStatus = bundle.statuses.find((s) => s.key === 'otp');
  const pushStatus = bundle.statuses.find((s) => s.key === 'push');
  const blockers = checks
    .filter((check) => check.required && !check.ok)
    .map((check) => `${check.id}: ${check.detail}`);
  const warnings = checks
    .filter((check) => !check.required && !check.ok)
    .map((check) => `${check.id}: ${check.detail}`);
  const providersLive = Boolean(otpStatus?.live) && Boolean(pushStatus?.live);
  const allChecksOk = checks.every((check) => check.ok);

  return {
    checkedAt: now.toISOString(),
    production,
    ok: blockers.length === 0,
    liveReady: providersLive && transportLive && allChecksOk,
    deliveryEnabled,
    checks,
    blockers,
    warnings,
    externalEvidence: {
      dltTemplateApproval: validRef(dltRef),
      pushProviderAccount: validRef(pushAccountRef),
      otpDltTemplate: validRef(otpDlt),
      otpWhatsappTemplate: validRef(otpWa),
      messagingTemplates: messagingTemplatesOk,
    },
    note: 'This report checks code/env readiness only. It is not DLT registration/approval, push provider account/credentials approval or real-device Push/SMS/WhatsApp delivery evidence; owner references and provider sandbox/production receipts must still be attached.',
  };
}

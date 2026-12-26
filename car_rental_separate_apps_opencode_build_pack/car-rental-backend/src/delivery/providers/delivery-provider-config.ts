import { DevRoutingProvider } from './dev-routing.provider';
import { DevOtpProvider } from './dev-otp.provider';
import { DevPushProvider } from './dev-push.provider';
import { DevPaymentProvider } from './dev-payment.provider';
import {
  RazorpayPaymentProvider,
  validateRazorpayDeliveryConfig,
} from './razorpay-payment.provider';
import { DevKycProvider } from './dev-kyc.provider';
import { HttpKycProvider, validateHttpKycConfig } from './http-kyc.provider';
import { DevMapTileProvider } from './dev-map.provider';
import { DevGeocodingProvider } from './dev-geocoding.provider';
import { ManualKycProvider } from './manual-kyc.provider';
import { ManualEntryKycProvider } from './manual-entry-kyc.provider';
import {
  createLiveRoutingProvider,
  validateLiveRoutingConfig,
} from './live-routing.providers';
import {
  createLiveMapProvider,
  validateLiveMapConfig,
} from './live-map.providers';
import {
  createLiveGeocodingProvider,
  validateLiveGeocodingConfig,
} from './live-geocoding.providers';
import {
  createLivePushProvider,
  validateLivePushConfig,
} from './live-push.providers';
import {
  createLiveOtpProvider,
  validateLiveOtpConfig,
} from './live-otp.providers';
import {
  GeocodingProvider,
  KycProvider,
  MapTileProvider,
  OtpProvider,
  PaymentProvider,
  PushProvider,
  RoutingProvider,
} from './provider.interfaces';
import {
  UnavailableGeocodingProvider,
  UnavailableKycProvider,
  UnavailableMapTileProvider,
  UnavailableOtpProvider,
  UnavailablePaymentProvider,
  UnavailablePushProvider,
  UnavailableRoutingProvider,
} from './unavailable.providers';
import {
  MASKED_CALL_PROVIDER_ENV,
  resolveMaskedCallProvider,
  type MaskedCallProvider,
} from './masked-call.provider';

export type DeliveryProviderKey =
  | 'routing'
  | 'otp'
  | 'push'
  | 'payment'
  | 'kyc'
  | 'map'
  | 'geocoding'
  | 'masked_call';

export interface DeliveryProviderRequirement {
  key: DeliveryProviderKey;
  envVar: string;
  supportedLive: string[];
  manualValues?: string[];
  requiredEnvByValue: Record<string, string[]>;
  purpose: string;
}

/**
 * Provider selection + credential requirements (Chunk 0.3 / D11 provider order).
 * Live adapters are wired for payment (Razorpay), KYC (generic HTTP), routing
 * (OSRM/Google/Mapbox), map tiles (OSM/Mapbox), geocoding (OSM/Google/Mapbox),
 * OTP (MSG91/Twilio) and push (Web Push/FCM/APNs/multi) when credentials
 * validate (production requires live keys + HTTPS where applicable). Provider
 * values outside the supported list fail closed with UNSUPPORTED_PROVIDER;
 * production dev selection fails closed with DEV_ADAPTER_DISABLED_IN_PRODUCTION.
 */
export const DELIVERY_PROVIDER_REQUIREMENTS: Record<DeliveryProviderKey, DeliveryProviderRequirement> = {
  routing: {
    key: 'routing',
    envVar: 'DELIVERY_ROUTING_PROVIDER',
    supportedLive: ['osrm', 'google', 'mapbox'],
    requiredEnvByValue: {
      osrm: ['DELIVERY_OSRM_BASE_URL'],
      google: ['DELIVERY_ROUTING_API_KEY'],
      mapbox: ['DELIVERY_ROUTING_API_KEY'],
    },
    purpose: 'Road distance <=40 km cap, ETA and scoring (D2 fail-closed)',
  },
  otp: {
    key: 'otp',
    envVar: 'DELIVERY_OTP_PROVIDER',
    supportedLive: ['msg91', 'twilio'],
    requiredEnvByValue: {
      msg91: ['DELIVERY_OTP_API_KEY', 'DELIVERY_OTP_SENDER_ID', 'DELIVERY_OTP_DLT_TEMPLATE_ID'],
      twilio: ['DELIVERY_OTP_API_KEY', 'DELIVERY_OTP_SENDER_ID', 'DELIVERY_OTP_DLT_TEMPLATE_ID'],
    },
    purpose: 'Rider login OTP and pickup/drop handover OTP (DLT-registered templates)',
  },
  push: {
    key: 'push',
    envVar: 'DELIVERY_PUSH_PROVIDER',
    supportedLive: ['webpush', 'fcm', 'apns', 'multi'],
    requiredEnvByValue: {
      webpush: ['WEB_PUSH_VAPID_PUBLIC_KEY', 'WEB_PUSH_VAPID_PRIVATE_KEY'],
      fcm: ['DELIVERY_FCM_SERVER_KEY'],
      apns: [
        'DELIVERY_APNS_KEY_ID',
        'DELIVERY_APNS_TEAM_ID',
        'DELIVERY_APNS_PRIVATE_KEY',
        'DELIVERY_APNS_BUNDLE_ID',
      ],
      multi: [
        'WEB_PUSH_VAPID_PUBLIC_KEY',
        'WEB_PUSH_VAPID_PRIVATE_KEY',
        'DELIVERY_FCM_SERVER_KEY',
        'DELIVERY_APNS_KEY_ID',
        'DELIVERY_APNS_TEAM_ID',
        'DELIVERY_APNS_PRIVATE_KEY',
        'DELIVERY_APNS_BUNDLE_ID',
      ],
    },
    purpose: 'High-priority offer and job state push notifications (webpush/fcm/apns or multi)',
  },
  payment: {
    key: 'payment',
    envVar: 'DELIVERY_PAYMENT_PROVIDER',
    supportedLive: ['razorpay'],
    requiredEnvByValue: {
      razorpay: ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'],
    },
    purpose: 'Rider plan purchase, delivery booking payment and signed webhooks',
  },
  kyc: {
    key: 'kyc',
    envVar: 'DELIVERY_KYC_PROVIDER',
    supportedLive: ['provider'],
    manualValues: ['manual', 'manual_entry'],
    requiredEnvByValue: {
      provider: [
        'DELIVERY_KYC_API_KEY',
        'DELIVERY_KYC_BASE_URL',
        'DELIVERY_KYC_WEBHOOK_SECRET',
      ],
    },
    purpose: 'Rider KYC/KYB/RC/insurance/PUC verification + signed result webhook (manual fallback available)',
  },
  map: {
    key: 'map',
    envVar: 'DELIVERY_MAP_PROVIDER',
    supportedLive: ['osm', 'mapbox', 'google'],
    requiredEnvByValue: {
      osm: ['DELIVERY_MAP_TILE_URL'],
      mapbox: ['DELIVERY_MAPBOX_TOKEN'],
      google: ['DELIVERY_ROUTING_API_KEY'],
    },
    purpose: 'Customer tracking map tiles/embed and route polyline rendering',
  },
  geocoding: {
    key: 'geocoding',
    envVar: 'DELIVERY_GEOCODING_PROVIDER',
    supportedLive: ['osm', 'google', 'mapbox'],
    requiredEnvByValue: {
      osm: ['DELIVERY_GEOCODING_BASE_URL'],
      google: ['DELIVERY_ROUTING_API_KEY'],
      mapbox: ['DELIVERY_ROUTING_API_KEY'],
    },
    purpose: 'Address text -> coordinates (OSM Nominatim / Google / Mapbox); results explicit about source',
  },
  masked_call: {
    key: 'masked_call',
    envVar: MASKED_CALL_PROVIDER_ENV,
    supportedLive: ['carrier'],
    requiredEnvByValue: {},
    purpose: 'Masked call sessions (relay number only; no raw personal phone exposure)',
  },
};

export interface DeliveryFeatureFlags {
  deliveryEnabled: boolean;
  codEnabled: boolean;
  approximateDistanceAllowed: boolean;
}

export function parseBooleanEnv(value: string | undefined, fallback = false): boolean {
  if (value === undefined || String(value).trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

export function resolveDeliveryFeatureFlags(env: NodeJS.ProcessEnv = process.env): DeliveryFeatureFlags {
  return {
    deliveryEnabled: parseBooleanEnv(env.DELIVERY_ENABLED, false),
    codEnabled: parseBooleanEnv(env.DELIVERY_COD_ENABLED, false),
    approximateDistanceAllowed: parseBooleanEnv(env.DELIVERY_APPROXIMATE_DISTANCE_ALLOWED, false),
  };
}

export function isProductionEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env.NODE_ENV || '').trim().toLowerCase() === 'production';
}

export interface DeliveryProviderStatus {
  key: DeliveryProviderKey;
  envVar: string;
  selected: string;
  providerName: string;
  mode: 'dev' | 'manual' | 'live' | 'unavailable';
  ready: boolean;
  live: boolean;
  devMode: boolean;
  missingEnv: string[];
  reason?: string;
}

export interface DeliveryProviderBundle {
  routing: RoutingProvider;
  otp: OtpProvider;
  push: PushProvider;
  payment: PaymentProvider;
  kyc: KycProvider;
  map: MapTileProvider;
  geocoding: GeocodingProvider;
  maskedCall: MaskedCallProvider;
  flags: DeliveryFeatureFlags;
  statuses: DeliveryProviderStatus[];
}

type ResolvedAdapter<T> = { adapter: T; status: DeliveryProviderStatus };

function unavailableStatus(
  key: DeliveryProviderKey,
  req: DeliveryProviderRequirement,
  selected: string,
  reason: string,
  missingEnv: string[] = [],
): DeliveryProviderStatus {
  return {
    key,
    envVar: req.envVar,
    selected: selected || '(unset)',
    providerName: 'unavailable',
    mode: 'unavailable',
    ready: false,
    live: false,
    devMode: false,
    missingEnv,
    reason,
  };
}

function resolveAdapter<T>(
  key: DeliveryProviderKey,
  env: NodeJS.ProcessEnv,
  isProd: boolean,
  buildDev: () => T,
  buildManual: (() => T) | undefined,
  buildUnavailable: (reason: string, missingEnv: string[]) => T,
  liveOptions: {
    buildLive?: (selected: string) => T;
    validateLive?: (
      env: NodeJS.ProcessEnv,
      selected: string,
    ) => { ok: boolean; reason?: string; missingEnv?: string[] };
  } = {},
): ResolvedAdapter<T> {
  const req = DELIVERY_PROVIDER_REQUIREMENTS[key];
  const selected = String(env[req.envVar] || '').trim().toLowerCase() || (isProd ? '' : 'dev');

  if (!selected) {
    const status = unavailableStatus(key, req, selected, 'NOT_CONFIGURED', [req.envVar]);
    return { adapter: buildUnavailable('NOT_CONFIGURED', [req.envVar]), status };
  }

  if (selected === 'dev') {
    if (isProd) {
      const status = unavailableStatus(key, req, selected, 'DEV_ADAPTER_DISABLED_IN_PRODUCTION', [req.envVar]);
      return { adapter: buildUnavailable('DEV_ADAPTER_DISABLED_IN_PRODUCTION', [req.envVar]), status };
    }
    const adapter = buildDev();
    return {
      adapter,
      status: {
        key,
        envVar: req.envVar,
        selected,
        providerName: (adapter as { name?: string })?.name || 'dev',
        mode: 'dev',
        ready: true,
        live: false,
        devMode: true,
        missingEnv: [],
        reason: 'DEV_ADAPTER',
      },
    };
  }

  if (req.manualValues?.includes(selected) && buildManual) {
    // `manual_entry` is a non-production bypass for manual number-entry before
    // a provider API is connected; production only allows review-only `manual`.
    if (selected === 'manual_entry' && isProd) {
      const status = unavailableStatus(
        key,
        req,
        selected,
        'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
        [req.envVar],
      );
      return { adapter: buildUnavailable('DEV_ADAPTER_DISABLED_IN_PRODUCTION', [req.envVar]), status };
    }
    const adapter = buildManual();
    const isManualEntry = selected === 'manual_entry';
    return {
      adapter,
      status: {
        key,
        envVar: req.envVar,
        selected,
        providerName: (adapter as { name?: string })?.name || selected,
        mode: isManualEntry ? 'dev' : 'manual',
        ready: true,
        live: false,
        devMode: isManualEntry,
        missingEnv: [],
        reason: isManualEntry ? 'MANUAL_ENTRY_NON_PRODUCTION' : 'MANUAL_REVIEW',
      },
    };
  }

  if (!req.supportedLive.includes(selected)) {
    const status = unavailableStatus(key, req, selected, `UNSUPPORTED_PROVIDER:${selected}`);
    return { adapter: buildUnavailable(`UNSUPPORTED_PROVIDER:${selected}`, []), status };
  }

  const required = req.requiredEnvByValue[selected] || [];
  const missing = required.filter((name) => !String(env[name] || '').trim());
  if (missing.length) {
    const status = unavailableStatus(key, req, selected, 'MISSING_PROVIDER_CREDENTIALS', missing);
    return { adapter: buildUnavailable('MISSING_PROVIDER_CREDENTIALS', missing), status };
  }

  if (!liveOptions.buildLive) {
    // Credentials present but the live adapter is delivered in a later Track 8 chunk. Fail closed.
    const status = unavailableStatus(key, req, selected, 'LIVE_ADAPTER_NOT_IMPLEMENTED', []);
    return { adapter: buildUnavailable('LIVE_ADAPTER_NOT_IMPLEMENTED', []), status };
  }
  const validation = liveOptions.validateLive?.(env, selected) ?? { ok: true };
  if (!validation.ok) {
    const reason = validation.reason || 'INVALID_PROVIDER_CREDENTIALS';
    const missing = validation.missingEnv ?? [];
    const status = unavailableStatus(key, req, selected, reason, missing);
    return { adapter: buildUnavailable(reason, missing), status };
  }
  const adapter = liveOptions.buildLive(selected);
  return {
    adapter,
    status: {
      key,
      envVar: req.envVar,
      selected,
      providerName: (adapter as { name?: string })?.name || selected,
      mode: 'live',
      ready: true,
      live: Boolean((adapter as { live?: boolean })?.live),
      devMode: false,
      missingEnv: [],
      reason: 'LIVE_ADAPTER',
    },
  };
}

export function createDeliveryProviders(env: NodeJS.ProcessEnv = process.env): DeliveryProviderBundle {
  const isProd = isProductionEnv(env);
  const routing = resolveAdapter<RoutingProvider>(
    'routing',
    env,
    isProd,
    () => new DevRoutingProvider(),
    undefined,
    (reason, missing) => new UnavailableRoutingProvider(reason, missing),
    {
      buildLive: (selected) => createLiveRoutingProvider(selected, env),
      validateLive: (liveEnv, selected) => validateLiveRoutingConfig(selected, liveEnv),
    },
  );
  const otp = resolveAdapter<OtpProvider>(
    'otp',
    env,
    isProd,
    () => new DevOtpProvider(env),
    undefined,
    (reason, missing) => new UnavailableOtpProvider(reason, missing),
    {
      buildLive: (selected) => createLiveOtpProvider(selected, env),
      validateLive: (liveEnv, selected) => validateLiveOtpConfig(selected, liveEnv),
    },
  );
  const push = resolveAdapter<PushProvider>(
    'push',
    env,
    isProd,
    () => new DevPushProvider(),
    undefined,
    (reason, missing) => new UnavailablePushProvider(reason, missing),
    {
      buildLive: (selected) => createLivePushProvider(selected, env),
      validateLive: (liveEnv, selected) => validateLivePushConfig(selected, liveEnv),
    },
  );
  const payment = resolveAdapter<PaymentProvider>(
    'payment',
    env,
    isProd,
    () => new DevPaymentProvider(env),
    undefined,
    (reason, missing) => new UnavailablePaymentProvider(reason, missing),
    {
      buildLive: () => new RazorpayPaymentProvider(env),
      validateLive: (liveEnv) => validateRazorpayDeliveryConfig(liveEnv),
    },
  );
  const kyc = resolveAdapter<KycProvider>(
    'kyc',
    env,
    isProd,
    () => new DevKycProvider(env),
    () =>
      String(env.DELIVERY_KYC_PROVIDER || '').trim().toLowerCase() === 'manual_entry'
        ? new ManualEntryKycProvider()
        : new ManualKycProvider(),
    (reason, missing) => new UnavailableKycProvider(reason, missing),
    {
      buildLive: () => new HttpKycProvider(env),
      validateLive: (liveEnv) => validateHttpKycConfig(liveEnv),
    },
  );
  const map = resolveAdapter<MapTileProvider>(
    'map',
    env,
    isProd,
    () => new DevMapTileProvider(),
    undefined,
    (reason, missing) => new UnavailableMapTileProvider(reason, missing),
    {
      buildLive: (selected) => createLiveMapProvider(selected, env),
      validateLive: (liveEnv, selected) => validateLiveMapConfig(selected, liveEnv),
    },
  );
  const geocoding = resolveAdapter<GeocodingProvider>(
    'geocoding',
    env,
    isProd,
    () => new DevGeocodingProvider(),
    undefined,
    (reason, missing) => new UnavailableGeocodingProvider(reason, missing),
    {
      buildLive: (selected) => createLiveGeocodingProvider(selected, env),
      validateLive: (liveEnv, selected) => validateLiveGeocodingConfig(selected, liveEnv),
    },
  );
  const maskedCall = resolveMaskedCallProvider(env);
  const maskedCallStatus: DeliveryProviderStatus = {
    key: 'masked_call',
    envVar: MASKED_CALL_PROVIDER_ENV,
    selected: maskedCall.selection || 'none',
    providerName: maskedCall.name,
    mode: maskedCall.mode,
    ready: maskedCall.ready,
    live: maskedCall.live,
    devMode: maskedCall.devMode,
    missingEnv: [...maskedCall.missingEnv],
    ...(maskedCall.reason ? { reason: maskedCall.reason } : {}),
  };

  return {
    routing: routing.adapter,
    otp: otp.adapter,
    push: push.adapter,
    payment: payment.adapter,
    kyc: kyc.adapter,
    map: map.adapter,
    geocoding: geocoding.adapter,
    maskedCall,
    flags: resolveDeliveryFeatureFlags(env),
    statuses: [
      routing.status,
      otp.status,
      push.status,
      payment.status,
      kyc.status,
      map.status,
      geocoding.status,
      maskedCallStatus,
    ],
  };
}

export interface DeliveryProviderEnvCheck {
  ok: boolean;
  production: boolean;
  problems: string[];
  warnings: string[];
  statuses: DeliveryProviderStatus[];
  flags: DeliveryFeatureFlags;
}

/** Env checklist used by scripts/check-delivery-providers.js and ops health. */
export function checkDeliveryProviderEnv(env: NodeJS.ProcessEnv = process.env): DeliveryProviderEnvCheck {
  const production = isProductionEnv(env);
  const bundle = createDeliveryProviders(env);
  const problems: string[] = [];
  const warnings: string[] = [];

  if (production) {
    for (const status of bundle.statuses) {
      if (!status.ready) {
        const missing = status.missingEnv.length ? ` missing: ${status.missingEnv.join(', ')}` : '';
        problems.push(`${status.key}: ${status.reason || 'not ready'} (${status.envVar}=${status.selected})${missing}`);
      }
      if (status.devMode) problems.push(`${status.key}: dev adapter is not allowed in production`);
    }
    if (!bundle.flags.deliveryEnabled) {
      problems.push('DELIVERY_ENABLED must be true in production');
    }
  } else {
    for (const status of bundle.statuses) {
      if (status.mode === 'dev') warnings.push(`${status.key}: using dev adapter (${status.envVar}=${status.selected}); production must use a live provider`);
      if (!status.ready) warnings.push(`${status.key}: unavailable (${status.reason || 'unknown'}) (${status.envVar}=${status.selected}); no production fallback`);
    }
    if (!bundle.flags.deliveryEnabled) warnings.push('DELIVERY_ENABLED is false (delivery endpoints should stay disabled)');
  }

  return {
    ok: problems.length === 0,
    production,
    problems,
    warnings,
    statuses: bundle.statuses,
    flags: bundle.flags,
  };
}

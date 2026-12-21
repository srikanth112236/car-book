import {
  BadRequestException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import {
  RIDE_PAYMENT_MODES,
  RIDE_SETTLEMENT_MODES,
  type RidePaymentMode,
  type RideSettlementMode,
} from '../contracts/ride-domain';
import { isRidePaymentProduction, resolveRideSettlementMode } from './ride-payment.rules';

/**
 * Pure Local Rides compliance-gated launch-mode rules (Phase 5.6).
 *
 * Per-zone `launchConfig` lets ops/finance keep cash/personal QR and
 * settlement features (split settlement, accelerated payouts, manual batch
 * payouts) disabled per zone until Route/PA approval + finance sign-off refs
 * are recorded. Presence of an approval ref is evidence of sign-off only; it
 * is never fabricated by code.
 *
 * - Non-production with no zone config keeps the existing dev adapter behavior
 *   (non-live, never marks money paid) so local development/tests still run.
 * - Production with no zone config fails closed for every payment mode /
 *   settlement feature (`ZONE_LAUNCH_CONFIG_MISSING`).
 * - An explicit zone config is enforced in every environment (disabled mode /
 *   disabled flags / missing approval refs block).
 * - Manual batch payouts ALWAYS require explicit zone `manualBatchPayout` +
 *   zone legal/finance approval refs AND global env legal/finance approval
 *   refs, in every environment (evaluation is fail-closed with no legacy
 *   fallback).
 */

export const RIDE_LAUNCH_CONFIG_INVALID = 'RIDE_LAUNCH_CONFIG_INVALID';
export const RIDE_MANUAL_PAYOUT_INVALID = 'RIDE_MANUAL_PAYOUT_INVALID';
export const RIDE_MANUAL_PAYOUT_ID_PREFIX = 'rmp_';

export const RIDE_LAUNCH_SETTLEMENT_FEATURES = [
  'splitSettlement',
  'instantPayout',
  'manualBatchPayout',
] as const;
export type RideLaunchSettlementFeature = (typeof RIDE_LAUNCH_SETTLEMENT_FEATURES)[number];

export const RIDE_LAUNCH_APPROVAL_FIELDS = [
  'routePaApprovalRef',
  'financeSignoffRef',
  'legalApprovalRef',
  'gstApprovalRef',
  'reconRef',
  'escrowPolicyRef',
  'refundPolicyRef',
  'legalAggregatorApprovalRef',
  'cashPilotApprovalRef',
] as const;
export type RideLaunchApprovalField = (typeof RIDE_LAUNCH_APPROVAL_FIELDS)[number];
export type RideZoneLaunchApprovals = Partial<Record<RideLaunchApprovalField, string>>;

export const RIDE_MANUAL_PAYOUT_ENV = {
  legalApprovalRef: 'RIDES_MANUAL_PAYOUT_LEGAL_APPROVAL_REF',
  financeApprovalRef: 'RIDES_MANUAL_PAYOUT_FINANCE_APPROVAL_REF',
} as const;

export const RIDE_MANUAL_PAYOUT_METHODS = ['bank', 'upi'] as const;
export type RideManualPayoutMethod = (typeof RIDE_MANUAL_PAYOUT_METHODS)[number];

export const RIDE_LAUNCH_BLOCKERS = {
  launchConfigMissing: 'ZONE_LAUNCH_CONFIG_MISSING',
  launchDisabled: 'ZONE_LAUNCH_DISABLED',
  financeSignoffRequired: 'ZONE_FINANCE_SIGNOFF_REF_REQUIRED',
  routePaApprovalRequired: 'ZONE_ROUTE_PA_APPROVAL_REF_REQUIRED',
  legalApprovalRequired: 'ZONE_LEGAL_APPROVAL_REF_REQUIRED',
  cashPilotApprovalRequired: 'ZONE_CASH_PILOT_APPROVAL_REF_REQUIRED',
  cashPersonalQrDisabled: 'ZONE_CASH_PERSONAL_QR_DISABLED',
  companyQrDisabled: 'ZONE_COMPANY_QR_DISABLED',
  onlinePaymentsDisabled: 'ZONE_ONLINE_PAYMENTS_DISABLED',
  splitSettlementDisabled: 'ZONE_SPLIT_SETTLEMENT_DISABLED',
  splitSettlementModeRequired: 'ZONE_SPLIT_SETTLEMENT_MODE_REQUIRED',
  instantPayoutDisabled: 'ZONE_INSTANT_PAYOUT_DISABLED',
  instantSettlementModeRequired: 'ZONE_INSTANT_SETTLEMENT_MODE_REQUIRED',
  manualPayoutDisabled: 'ZONE_MANUAL_PAYOUT_DISABLED',
  manualPayoutEnvLegalRequired: 'MANUAL_PAYOUT_LEGAL_APPROVAL_REF_REQUIRED',
  manualPayoutEnvFinanceRequired: 'MANUAL_PAYOUT_FINANCE_APPROVAL_REF_REQUIRED',
} as const;
export type RideLaunchBlockerCode = (typeof RIDE_LAUNCH_BLOCKERS)[keyof typeof RIDE_LAUNCH_BLOCKERS];

export const RIDE_LAUNCH_CONFIG_DISCLOSURE =
  'Per-zone launch mode gates cash/personal QR and settlement features behind recorded Route/PA approval and finance sign-off references. Missing/invalid configuration fails closed in production; dev adapters remain non-live and never move money.';

export interface RideZoneLaunchConfig {
  launchMode: RideSettlementMode;
  cashAndPersonalQrEnabled: boolean;
  settlementFeatures: Record<RideLaunchSettlementFeature, boolean>;
  approvals: RideZoneLaunchApprovals;
  notes?: string;
}

export interface RideLaunchGateEvaluation {
  enabled: boolean;
  blockers: string[];
}

export interface RideZoneLaunchReadiness {
  production: boolean;
  configured: boolean;
  enforced: boolean;
  launchMode: RideSettlementMode;
  cashAndPersonalQrEnabled: boolean;
  settlementFeatures: Record<RideLaunchSettlementFeature, boolean>;
  approvals: RideZoneLaunchApprovals;
  approvalFieldsPresent: Record<RideLaunchApprovalField, boolean>;
  paymentModes: Record<RidePaymentMode, RideLaunchGateEvaluation>;
  features: Record<RideLaunchSettlementFeature, RideLaunchGateEvaluation>;
  blockers: string[];
  disclosure: string;
}

export interface RideManualPayoutApprovalEvaluation {
  approved: boolean;
  configured: boolean;
  launchMode: RideSettlementMode;
  blockers: string[];
  zoneApprovals: {
    legalApprovalRef?: string;
    financeSignoffRef?: string;
    routePaApprovalRef?: string;
  };
  envApprovals: {
    legalApprovalRef?: string;
    financeApprovalRef?: string;
  };
}

export interface NormalizedRideManualPayoutRequest {
  zoneId: string;
  method: RideManualPayoutMethod;
  riderIds: string[];
  notes?: string;
}

const CONFIG_KEYS = new Set([
  'launchMode',
  'cashAndPersonalQrEnabled',
  'settlementFeatures',
  'approvals',
  'notes',
]);
const APPROVAL_KEY_SET = new Set<string>(RIDE_LAUNCH_APPROVAL_FIELDS);
const FEATURE_KEY_SET = new Set<string>(RIDE_LAUNCH_SETTLEMENT_FEATURES);
const APPROVAL_REF_MAX_LENGTH = 160;
const LAUNCH_NOTES_MAX_LENGTH = 500;

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function invalidConfig(message: string, reasonCode: string): BadRequestException {
  return new BadRequestException({
    code: RIDE_LAUNCH_CONFIG_INVALID,
    reasonCode,
    message,
  });
}

function invalidManualPayout(message: string, reasonCode: string): BadRequestException {
  return new BadRequestException({
    code: RIDE_MANUAL_PAYOUT_INVALID,
    reasonCode,
    message,
  });
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function uniqueBlockers(blockers: Array<string | undefined>): string[] {
  const out: string[] = [];
  for (const blocker of blockers) {
    if (blocker && !out.includes(blocker)) out.push(blocker);
  }
  return out;
}

export function defaultRideZoneLaunchConfig(): RideZoneLaunchConfig {
  return {
    launchMode: 'disabled',
    cashAndPersonalQrEnabled: false,
    settlementFeatures: {
      splitSettlement: false,
      instantPayout: false,
      manualBatchPayout: false,
    },
    approvals: {},
  };
}

/**
 * Validate + normalize admin zone launch config input. Throws 400
 * `RIDE_LAUNCH_CONFIG_INVALID` on unknown keys/types/out-of-range refs.
 * Undefined/null input resolves to the safe disabled default.
 */
export function normalizeRideZoneLaunchConfig(input: unknown): RideZoneLaunchConfig {
  if (input === undefined || input === null) return defaultRideZoneLaunchConfig();
  if (!isPlainObject(input)) {
    throw invalidConfig('launchConfig must be an object', 'INVALID_LAUNCH_CONFIG');
  }
  for (const key of Object.keys(input)) {
    if (!CONFIG_KEYS.has(key)) {
      throw invalidConfig(`launchConfig has unknown field '${key}'`, 'UNKNOWN_FIELD');
    }
  }
  const rawMode = input.launchMode;
  let launchMode: RideSettlementMode = 'disabled';
  if (rawMode !== undefined && rawMode !== null && String(rawMode).trim() !== '') {
    const mode = String(rawMode).trim().toLowerCase();
    if (!(RIDE_SETTLEMENT_MODES as readonly string[]).includes(mode)) {
      throw invalidConfig(
        `launchMode must be one of ${RIDE_SETTLEMENT_MODES.join(', ')}`,
        'INVALID_LAUNCH_MODE',
      );
    }
    launchMode = mode as RideSettlementMode;
  }

  let cashAndPersonalQrEnabled = false;
  if (input.cashAndPersonalQrEnabled !== undefined && input.cashAndPersonalQrEnabled !== null) {
    if (typeof input.cashAndPersonalQrEnabled !== 'boolean') {
      throw invalidConfig('cashAndPersonalQrEnabled must be a boolean', 'INVALID_BOOLEAN');
    }
    cashAndPersonalQrEnabled = input.cashAndPersonalQrEnabled;
  }

  const settlementFeatures: Record<RideLaunchSettlementFeature, boolean> = {
    splitSettlement: false,
    instantPayout: false,
    manualBatchPayout: false,
  };
  if (input.settlementFeatures !== undefined && input.settlementFeatures !== null) {
    if (!isPlainObject(input.settlementFeatures)) {
      throw invalidConfig('settlementFeatures must be an object of booleans', 'INVALID_SETTLEMENT_FEATURES');
    }
    for (const [key, value] of Object.entries(input.settlementFeatures)) {
      if (!FEATURE_KEY_SET.has(key)) {
        throw invalidConfig(
          `settlementFeatures has unknown field '${key}'`,
          'UNKNOWN_SETTLEMENT_FEATURE',
        );
      }
      if (typeof value !== 'boolean') {
        throw invalidConfig(`settlementFeatures.${key} must be a boolean`, 'INVALID_BOOLEAN');
      }
      settlementFeatures[key as RideLaunchSettlementFeature] = value;
    }
  }

  const approvals: RideZoneLaunchApprovals = {};
  if (input.approvals !== undefined && input.approvals !== null) {
    if (!isPlainObject(input.approvals)) {
      throw invalidConfig('approvals must be an object of approval reference strings', 'INVALID_APPROVALS');
    }
    for (const [key, value] of Object.entries(input.approvals)) {
      if (!APPROVAL_KEY_SET.has(key)) {
        throw invalidConfig(`approvals has unknown field '${key}'`, 'UNKNOWN_APPROVAL_FIELD');
      }
      if (value === undefined || value === null || String(value).trim() === '') continue;
      if (typeof value !== 'string') {
        throw invalidConfig(`approvals.${key} must be a string reference`, 'INVALID_APPROVAL_REF');
      }
      const ref = value.trim();
      if (ref.length > APPROVAL_REF_MAX_LENGTH) {
        throw invalidConfig(
          `approvals.${key} must be ${APPROVAL_REF_MAX_LENGTH} characters or fewer`,
          'APPROVAL_REF_TOO_LONG',
        );
      }
      approvals[key as RideLaunchApprovalField] = ref;
    }
  }

  let notes: string | undefined;
  if (input.notes !== undefined && input.notes !== null && String(input.notes).trim() !== '') {
    if (typeof input.notes !== 'string') {
      throw invalidConfig('notes must be a string', 'INVALID_NOTES');
    }
    const text = input.notes.trim();
    if (text.length > LAUNCH_NOTES_MAX_LENGTH) {
      throw invalidConfig(
        `notes must be ${LAUNCH_NOTES_MAX_LENGTH} characters or fewer`,
        'NOTES_TOO_LONG',
      );
    }
    notes = text;
  }

  return {
    launchMode,
    cashAndPersonalQrEnabled,
    settlementFeatures,
    approvals,
    ...(notes ? { notes } : {}),
  };
}

/** Safe normalization for persisted docs/snapshots (invalid input -> disabled default). */
export function readPersistedRideZoneLaunchConfig(input: unknown): RideZoneLaunchConfig {
  if (input === undefined || input === null) return defaultRideZoneLaunchConfig();
  try {
    return normalizeRideZoneLaunchConfig(input);
  } catch {
    return defaultRideZoneLaunchConfig();
  }
}

export function hasExplicitRideZoneLaunchConfig(zoneOrSnapshot: any): boolean {
  return Boolean(
    zoneOrSnapshot &&
      typeof zoneOrSnapshot === 'object' &&
      zoneOrSnapshot.launchConfig !== undefined &&
      zoneOrSnapshot.launchConfig !== null,
  );
}

/** Resolve zone launch config from a ride's immutable creation-time zone snapshot. */
export function resolveRideZoneLaunchConfigFromRide(
  ride: Record<string, any> | null | undefined,
): RideZoneLaunchConfig | undefined {
  const raw = ride?.dispatch?.zoneSnapshot?.launchConfig;
  if (raw === undefined || raw === null) return undefined;
  return readPersistedRideZoneLaunchConfig(raw);
}

function emptyReadiness(input: {
  production: boolean;
  configured: boolean;
  enforced: boolean;
  config: RideZoneLaunchConfig;
  blockers: string[];
}): RideZoneLaunchReadiness {
  const gate = (enabled: boolean, blockers: string[] = []): RideLaunchGateEvaluation => ({
    enabled,
    blockers,
  });
  const paymentModes = {} as Record<RidePaymentMode, RideLaunchGateEvaluation>;
  for (const mode of RIDE_PAYMENT_MODES) {
    paymentModes[mode] = gate(!input.enforced, input.enforced ? input.blockers : []);
  }
  const features = {} as Record<RideLaunchSettlementFeature, RideLaunchGateEvaluation>;
  for (const feature of RIDE_LAUNCH_SETTLEMENT_FEATURES) {
    features[feature] = gate(!input.enforced, input.enforced ? input.blockers : []);
  }
  const approvalFieldsPresent = {} as Record<RideLaunchApprovalField, boolean>;
  for (const field of RIDE_LAUNCH_APPROVAL_FIELDS) {
    approvalFieldsPresent[field] = Boolean(input.config.approvals[field]);
  }
  return {
    production: input.production,
    configured: input.configured,
    enforced: input.enforced,
    launchMode: input.config.launchMode,
    cashAndPersonalQrEnabled: input.config.cashAndPersonalQrEnabled,
    settlementFeatures: { ...input.config.settlementFeatures },
    approvals: { ...input.config.approvals },
    approvalFieldsPresent,
    paymentModes,
    features,
    blockers: input.enforced ? uniqueBlockers(input.blockers) : [],
    disclosure: RIDE_LAUNCH_CONFIG_DISCLOSURE,
  };
}

/**
 * Evaluate the effective per-zone launch readiness for the supplied config
 * snapshot + environment. Absent config is legacy-permissive outside
 * production and fail-closed in production.
 */
export function resolveRideZoneLaunchReadiness(
  launchConfigLike: unknown,
  env: NodeJS.ProcessEnv = process.env,
): RideZoneLaunchReadiness {
  const production = isRidePaymentProduction(env);
  const configured = launchConfigLike !== undefined && launchConfigLike !== null;
  const config = configured
    ? readPersistedRideZoneLaunchConfig(launchConfigLike)
    : defaultRideZoneLaunchConfig();
  const enforced = configured || production;
  if (!enforced) {
    return emptyReadiness({
      production,
      configured: false,
      enforced: false,
      config,
      blockers: [],
    });
  }
  if (!configured) {
    return emptyReadiness({
      production,
      configured: false,
      enforced: true,
      config,
      blockers: [RIDE_LAUNCH_BLOCKERS.launchConfigMissing],
    });
  }

  const modeEnabled = config.launchMode !== 'disabled';
  const routeMode =
    config.launchMode === 'route_split' || config.launchMode === 'route_split_instant';
  const instantMode = config.launchMode === 'route_split_instant';
  const financeOk = Boolean(config.approvals.financeSignoffRef);
  const routeOk = Boolean(config.approvals.routePaApprovalRef);
  const legalOk = Boolean(config.approvals.legalApprovalRef);
  const cashPilotOk = Boolean(config.approvals.cashPilotApprovalRef);

  const baseBlockers = uniqueBlockers([
    modeEnabled ? undefined : RIDE_LAUNCH_BLOCKERS.launchDisabled,
    financeOk ? undefined : RIDE_LAUNCH_BLOCKERS.financeSignoffRequired,
  ]);

  const paymentModes = {} as Record<RidePaymentMode, RideLaunchGateEvaluation>;
  const features = {} as Record<RideLaunchSettlementFeature, RideLaunchGateEvaluation>;

  // online: prepaid_direct / route_split* with finance sign-off
  // (route_split* additionally requires Route/PA approval).
  const onlineBlockers = uniqueBlockers([
    ...baseBlockers,
    !modeEnabled ? RIDE_LAUNCH_BLOCKERS.onlinePaymentsDisabled : undefined,
    routeMode && !routeOk ? RIDE_LAUNCH_BLOCKERS.routePaApprovalRequired : undefined,
  ]);
  paymentModes.online = {
    enabled: onlineBlockers.length === 0,
    blockers: onlineBlockers,
  };

  // company QR: route_split* + split settlement feature + finance + Route/PA.
  const companyQrBlockers = uniqueBlockers([
    ...baseBlockers,
    routeMode ? undefined : RIDE_LAUNCH_BLOCKERS.companyQrDisabled,
    config.settlementFeatures.splitSettlement
      ? undefined
      : RIDE_LAUNCH_BLOCKERS.splitSettlementDisabled,
    routeMode && !routeOk ? RIDE_LAUNCH_BLOCKERS.routePaApprovalRequired : undefined,
  ]);
  paymentModes.company_qr = {
    enabled: companyQrBlockers.length === 0,
    blockers: companyQrBlockers,
  };

  // cash / personal QR: explicitly enabled flag + finance + Route/PA (or
  // explicit cash pilot approval ref). Off by default.
  const cashRouteOk = routeMode ? routeOk : cashPilotOk;
  const cashBlockers = uniqueBlockers([
    ...baseBlockers,
    modeEnabled ? undefined : RIDE_LAUNCH_BLOCKERS.cashPersonalQrDisabled,
    config.cashAndPersonalQrEnabled
      ? undefined
      : RIDE_LAUNCH_BLOCKERS.cashPersonalQrDisabled,
    modeEnabled && !cashRouteOk
      ? routeMode
        ? RIDE_LAUNCH_BLOCKERS.routePaApprovalRequired
        : RIDE_LAUNCH_BLOCKERS.cashPilotApprovalRequired
      : undefined,
  ]);
  paymentModes.cash = {
    enabled: cashBlockers.length === 0,
    blockers: cashBlockers,
  };

  // split settlement feature: route_split* + feature flag + finance + Route/PA.
  const splitBlockers = uniqueBlockers([
    ...baseBlockers,
    modeEnabled
      ? routeMode
        ? undefined
        : RIDE_LAUNCH_BLOCKERS.splitSettlementModeRequired
      : undefined,
    config.settlementFeatures.splitSettlement
      ? undefined
      : RIDE_LAUNCH_BLOCKERS.splitSettlementDisabled,
    routeMode && !routeOk ? RIDE_LAUNCH_BLOCKERS.routePaApprovalRequired : undefined,
  ]);
  features.splitSettlement = {
    enabled: splitBlockers.length === 0,
    blockers: splitBlockers,
  };

  // instant/same-day payout feature: route_split_instant + feature flags + refs.
  const instantBlockers = uniqueBlockers([
    ...baseBlockers,
    modeEnabled
      ? instantMode
        ? undefined
        : RIDE_LAUNCH_BLOCKERS.instantSettlementModeRequired
      : undefined,
    config.settlementFeatures.instantPayout
      ? undefined
      : RIDE_LAUNCH_BLOCKERS.instantPayoutDisabled,
    config.settlementFeatures.splitSettlement
      ? undefined
      : RIDE_LAUNCH_BLOCKERS.splitSettlementDisabled,
    routeMode && !routeOk ? RIDE_LAUNCH_BLOCKERS.routePaApprovalRequired : undefined,
  ]);
  features.instantPayout = {
    enabled: instantBlockers.length === 0,
    blockers: instantBlockers,
  };

  // manual batch payout feature: enabled mode + flag + finance + legal refs.
  // Global env legal/finance refs are enforced separately by
  // evaluateRideManualPayoutApproval.
  const manualBlockers = uniqueBlockers([
    ...baseBlockers,
    config.settlementFeatures.manualBatchPayout
      ? undefined
      : RIDE_LAUNCH_BLOCKERS.manualPayoutDisabled,
    legalOk ? undefined : RIDE_LAUNCH_BLOCKERS.legalApprovalRequired,
  ]);
  features.manualBatchPayout = {
    enabled: manualBlockers.length === 0,
    blockers: manualBlockers,
  };

  const approvalFieldsPresent = {} as Record<RideLaunchApprovalField, boolean>;
  for (const field of RIDE_LAUNCH_APPROVAL_FIELDS) {
    approvalFieldsPresent[field] = Boolean(config.approvals[field]);
  }

  return {
    production,
    configured: true,
    enforced: true,
    launchMode: config.launchMode,
    cashAndPersonalQrEnabled: config.cashAndPersonalQrEnabled,
    settlementFeatures: { ...config.settlementFeatures },
    approvals: { ...config.approvals },
    approvalFieldsPresent,
    paymentModes,
    features,
    blockers: uniqueBlockers([
      ...baseBlockers,
      ...paymentModes.online.blockers,
      ...(routeMode ? paymentModes.company_qr.blockers : []),
      ...(config.cashAndPersonalQrEnabled ? paymentModes.cash.blockers : []),
      ...(config.settlementFeatures.splitSettlement ? features.splitSettlement.blockers : []),
      ...(config.settlementFeatures.instantPayout ? features.instantPayout.blockers : []),
      ...(config.settlementFeatures.manualBatchPayout ? features.manualBatchPayout.blockers : []),
    ]),
    disclosure: RIDE_LAUNCH_CONFIG_DISCLOSURE,
  };
}

export interface RideZonePaymentGateResult {
  enforced: boolean;
  allowed: boolean;
  blockers: string[];
  reasonCode?: string;
}

export function evaluateRideZonePaymentModeGate(
  mode: RidePaymentMode | string,
  launchConfigLike: unknown,
  env: NodeJS.ProcessEnv = process.env,
): RideZonePaymentGateResult {
  const normalized = String(mode ?? '').trim().toLowerCase();
  if (!(RIDE_PAYMENT_MODES as readonly string[]).includes(normalized)) {
    return {
      enforced: false,
      allowed: false,
      blockers: [],
      reasonCode: 'UNKNOWN_PAYMENT_MODE',
    };
  }
  const readiness = resolveRideZoneLaunchReadiness(launchConfigLike, env);
  if (!readiness.enforced) {
    return { enforced: false, allowed: true, blockers: [] };
  }
  const gate = readiness.paymentModes[normalized as RidePaymentMode];
  return {
    enforced: true,
    allowed: gate.enabled,
    blockers: gate.blockers,
    ...(gate.enabled ? {} : { reasonCode: gate.blockers[0] }),
  };
}

/** Fail-closed 503 gate used by payment order/QR/mode routes after global gates. */
export function assertRideZonePaymentGate(
  mode: RidePaymentMode | string,
  launchConfigLike: unknown,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const gate = evaluateRideZonePaymentModeGate(mode, launchConfigLike, env);
  if (!gate.enforced || gate.allowed) return;
  throw new ServiceUnavailableException({
    code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
    reasonCode: gate.reasonCode || RIDE_LAUNCH_BLOCKERS.launchConfigMissing,
    message: `Payment mode ${mode} is blocked by the zone launch compliance gates`,
    mode,
    blockers: gate.blockers,
  });
}

/**
 * Ride-creation / quote-time check: reject a zone-disabled payment mode with
 * the locked 422 RIDE_PAYMENT_MODE_NOT_ALLOWED code + reason/blockers.
 */
export function assertRideZonePaymentModeAllowedForCreate(
  mode: RidePaymentMode | string,
  launchConfigLike: unknown,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const normalized = String(mode ?? '').trim().toLowerCase();
  if (!(RIDE_PAYMENT_MODES as readonly string[]).includes(normalized)) {
    throw new UnprocessableEntityException({
      code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
      reasonCode: 'UNKNOWN_PAYMENT_MODE',
      message: `Unknown payment mode ${mode}`,
      paymentMode: mode,
    });
  }
  const gate = evaluateRideZonePaymentModeGate(normalized, launchConfigLike, env);
  if (!gate.enforced || gate.allowed) return;
  throw new UnprocessableEntityException({
    code: 'RIDE_PAYMENT_MODE_NOT_ALLOWED',
    reasonCode: gate.reasonCode || RIDE_LAUNCH_BLOCKERS.launchConfigMissing,
    message: `Payment mode ${normalized} is not allowed by the zone launch compliance gates`,
    paymentMode: normalized,
    blockers: gate.blockers,
  });
}

export function evaluateRideZoneSettlementFeature(
  launchConfigLike: unknown,
  feature: RideLaunchSettlementFeature,
  env: NodeJS.ProcessEnv = process.env,
): RideZonePaymentGateResult {
  const readiness = resolveRideZoneLaunchReadiness(launchConfigLike, env);
  if (!readiness.enforced) {
    return { enforced: false, allowed: true, blockers: [] };
  }
  const gate = readiness.features[feature];
  return {
    enforced: true,
    allowed: gate.enabled,
    blockers: gate.blockers,
    ...(gate.enabled ? {} : { reasonCode: gate.blockers[0] }),
  };
}

/** Fail-closed 503 gate for split settlement / instant payout / manual payout. */
export function assertRideZoneSettlementFeature(
  launchConfigLike: unknown,
  feature: RideLaunchSettlementFeature,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const gate = evaluateRideZoneSettlementFeature(launchConfigLike, feature, env);
  if (!gate.enforced || gate.allowed) return;
  throw new ServiceUnavailableException({
    code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
    reasonCode: gate.reasonCode || RIDE_LAUNCH_BLOCKERS.launchConfigMissing,
    message: `Settlement feature ${feature} is blocked by the zone launch compliance gates`,
    feature,
    blockers: gate.blockers,
  });
}

/**
 * Manual batch payout approval evaluation (always explicit, every env):
 * zone launchConfig must exist, be enabled, set `manualBatchPayout=true`, and
 * carry legal + finance approval refs; global env legal + finance approval
 * refs must also be present. Any missing evidence fails closed.
 */
export function evaluateRideManualPayoutApproval(
  launchConfigLike: unknown,
  env: NodeJS.ProcessEnv = process.env,
): RideManualPayoutApprovalEvaluation {
  const configured = launchConfigLike !== undefined && launchConfigLike !== null;
  const config = configured
    ? readPersistedRideZoneLaunchConfig(launchConfigLike)
    : defaultRideZoneLaunchConfig();
  const zoneLegal = clean(config.approvals.legalApprovalRef) || undefined;
  const zoneFinance = clean(config.approvals.financeSignoffRef) || undefined;
  const zoneRoute = clean(config.approvals.routePaApprovalRef) || undefined;
  const envLegal = clean(env?.[RIDE_MANUAL_PAYOUT_ENV.legalApprovalRef]) || undefined;
  const envFinance = clean(env?.[RIDE_MANUAL_PAYOUT_ENV.financeApprovalRef]) || undefined;
  const blockers = uniqueBlockers([
    configured ? undefined : RIDE_LAUNCH_BLOCKERS.launchConfigMissing,
    configured && config.launchMode === 'disabled'
      ? RIDE_LAUNCH_BLOCKERS.launchDisabled
      : undefined,
    configured && !config.settlementFeatures.manualBatchPayout
      ? RIDE_LAUNCH_BLOCKERS.manualPayoutDisabled
      : undefined,
    configured && !zoneFinance ? RIDE_LAUNCH_BLOCKERS.financeSignoffRequired : undefined,
    configured && !zoneLegal ? RIDE_LAUNCH_BLOCKERS.legalApprovalRequired : undefined,
    envLegal ? undefined : RIDE_LAUNCH_BLOCKERS.manualPayoutEnvLegalRequired,
    envFinance ? undefined : RIDE_LAUNCH_BLOCKERS.manualPayoutEnvFinanceRequired,
  ]);
  return {
    approved: blockers.length === 0,
    configured,
    launchMode: config.launchMode,
    blockers,
    zoneApprovals: {
      ...(zoneLegal ? { legalApprovalRef: zoneLegal } : {}),
      ...(zoneFinance ? { financeSignoffRef: zoneFinance } : {}),
      ...(zoneRoute ? { routePaApprovalRef: zoneRoute } : {}),
    },
    envApprovals: {
      ...(envLegal ? { legalApprovalRef: envLegal } : {}),
      ...(envFinance ? { financeApprovalRef: envFinance } : {}),
    },
  };
}

export function assertRideManualPayoutApproved(
  launchConfigLike: unknown,
  env: NodeJS.ProcessEnv = process.env,
): RideManualPayoutApprovalEvaluation {
  const evaluation = evaluateRideManualPayoutApproval(launchConfigLike, env);
  if (evaluation.approved) return evaluation;
  throw new ServiceUnavailableException({
    code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
    reasonCode: evaluation.blockers[0] || RIDE_LAUNCH_BLOCKERS.launchConfigMissing,
    message:
      'Manual batch payout requires explicit per-zone legal/finance approval references and global manual payout approval references',
    launchMode: evaluation.launchMode,
    blockers: evaluation.blockers,
  });
}

export function normalizeRideManualPayoutRequest(
  input: unknown,
): NormalizedRideManualPayoutRequest {
  if (!isPlainObject(input)) {
    throw invalidManualPayout('Manual payout batch payload is required', 'INVALID_PAYLOAD');
  }
  const allowedKeys = new Set(['zoneId', 'method', 'riderIds', 'notes']);
  for (const key of Object.keys(input)) {
    if (!allowedKeys.has(key)) {
      throw invalidManualPayout(`Manual payout batch has unknown field '${key}'`, 'UNKNOWN_FIELD');
    }
  }
  const zoneId = clean(input.zoneId);
  if (!zoneId) throw invalidManualPayout('zoneId is required', 'ZONE_ID_REQUIRED');
  if (zoneId.length > 120) throw invalidManualPayout('zoneId must be 120 characters or fewer', 'INVALID_ZONE_ID');
  const method = clean(input.method).toLowerCase() as RideManualPayoutMethod;
  if (!(RIDE_MANUAL_PAYOUT_METHODS as readonly string[]).includes(method)) {
    throw invalidManualPayout(
      `method must be one of ${RIDE_MANUAL_PAYOUT_METHODS.join(', ')}`,
      'INVALID_METHOD',
    );
  }
  if (!Array.isArray(input.riderIds) || input.riderIds.length === 0) {
    throw invalidManualPayout('riderIds must contain 1-200 rider ids', 'RIDER_IDS_REQUIRED');
  }
  if (input.riderIds.length > 200) {
    throw invalidManualPayout('riderIds must contain 1-200 rider ids', 'TOO_MANY_RIDERS');
  }
  const riderIds: string[] = [];
  for (const raw of input.riderIds) {
    const riderId = clean(raw);
    if (!riderId) throw invalidManualPayout('riderIds must not contain empty values', 'INVALID_RIDER_ID');
    if (riderId.length > 120) {
      throw invalidManualPayout('riderIds must be 120 characters or fewer', 'INVALID_RIDER_ID');
    }
    if (riderIds.includes(riderId)) {
      throw invalidManualPayout(`Duplicate riderId ${riderId}`, 'DUPLICATE_RIDER_ID');
    }
    riderIds.push(riderId);
  }
  let notes: string | undefined;
  if (input.notes !== undefined && input.notes !== null && String(input.notes).trim() !== '') {
    if (typeof input.notes !== 'string') {
      throw invalidManualPayout('notes must be a string', 'INVALID_NOTES');
    }
    const text = input.notes.trim();
    if (text.length > 500) {
      throw invalidManualPayout('notes must be 500 characters or fewer', 'NOTES_TOO_LONG');
    }
    notes = text;
  }
  return { zoneId, method, riderIds, ...(notes ? { notes } : {}) };
}

/** Deterministic manual batch id per company/zone/method/riders/idempotency key. */
export function deterministicRideManualPayoutBatchId(input: {
  companyId: string;
  zoneId: string;
  method: string;
  riderIds: string[];
  idempotencyKey: string;
}): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        'ride_manual_payout_batch_v1',
        clean(input.companyId),
        clean(input.zoneId),
        clean(input.method).toLowerCase(),
        [...input.riderIds].map((id) => clean(id)).sort(),
        clean(input.idempotencyKey),
      ]),
    )
    .digest('hex');
  return `${RIDE_MANUAL_PAYOUT_ID_PREFIX}${digest.slice(0, 24)}`;
}

export { resolveRideSettlementMode };

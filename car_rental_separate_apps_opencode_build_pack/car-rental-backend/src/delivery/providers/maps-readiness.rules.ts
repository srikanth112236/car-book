import { createDeliveryProviders } from './delivery-provider-config';
import {
  parseDailyCallBudget,
  resolveGeocodingDailyCallBudget,
  resolveRoutingDailyCallBudget,
} from './provider-budget.rules';

/**
 * Maps/routing/geocoding readiness rules (Chunk 8.3).
 *
 * Env-only checks for live routing, map tile and geocoding provider readiness,
 * external maps budget approval reference and server-side daily call caps.
 * Never fabricates provider accounts, quotas, budget approval or sandbox route
 * matrix evidence: missing external references are reported as blockers and
 * liveReady stays false until all required checks pass.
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

export interface DeliveryMapsReadinessCheck {
  id: string;
  ok: boolean;
  required: boolean;
  detail: string;
  missingEnv?: string[];
}

export interface DeliveryMapsReadinessReport {
  checkedAt: string;
  production: boolean;
  ok: boolean;
  liveReady: boolean;
  deliveryEnabled: boolean;
  checks: DeliveryMapsReadinessCheck[];
  blockers: string[];
  warnings: string[];
  externalEvidence: {
    mapsBudgetApproval: boolean;
    routingBudgetCap: boolean;
    geocodingBudgetCap: boolean;
  };
  budgets: {
    routingDailyCallBudget: number;
    geocodingDailyCallBudget: number;
  };
  note: string;
}

export interface DeliveryMapsReadinessInput {
  env?: NodeJS.ProcessEnv;
  now?: Date;
}

export function buildDeliveryMapsReadiness(
  input: DeliveryMapsReadinessInput = {},
): DeliveryMapsReadinessReport {
  const env = input.env ?? process.env;
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const production = clean(env?.NODE_ENV).toLowerCase() === 'production';
  const bundle = createDeliveryProviders(env);
  const deliveryEnabled = bundle.flags.deliveryEnabled;
  const checks: DeliveryMapsReadinessCheck[] = [];

  const routingStatus = bundle.statuses.find((status) => status.key === 'routing');
  const mapStatus = bundle.statuses.find((status) => status.key === 'map');
  const geocodingStatus = bundle.statuses.find((status) => status.key === 'geocoding');
  const providerCheck = (
    id: string,
    label: string,
    status: (typeof bundle.statuses)[number] | undefined,
  ): DeliveryMapsReadinessCheck => {
    const live = Boolean(status?.live);
    const ready = Boolean(status?.ready);
    const ok = production ? live && ready : ready;
    return {
      id,
      ok,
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
  checks.push(providerCheck('routing_provider', 'routing', routingStatus));
  checks.push(providerCheck('map_provider', 'map', mapStatus));
  checks.push(providerCheck('geocoding_provider', 'geocoding', geocodingStatus));

  const budgetRef = clean(env?.DELIVERY_MAPS_BUDGET_APPROVAL_REF);
  checks.push({
    id: 'maps_budget_approval',
    ok: validRef(budgetRef),
    required: production,
    detail: validRef(budgetRef)
      ? 'DELIVERY_MAPS_BUDGET_APPROVAL_REF supplied (reference only; provider quota/budget approval must be verified by Finance/Ops)'
      : 'DELIVERY_MAPS_BUDGET_APPROVAL_REF missing/placeholder',
    ...(!validRef(budgetRef) ? { missingEnv: ['DELIVERY_MAPS_BUDGET_APPROVAL_REF'] } : {}),
  });

  const routingCap = parseDailyCallBudget(env?.DELIVERY_ROUTING_DAILY_CALL_BUDGET);
  checks.push({
    id: 'routing_daily_budget',
    ok: resolveRoutingDailyCallBudget(env) > 0,
    required: production,
    detail:
      routingCap > 0
        ? `DELIVERY_ROUTING_DAILY_CALL_BUDGET=${routingCap} calls/day (in-process safety cap; provider quota still external)`
        : 'DELIVERY_ROUTING_DAILY_CALL_BUDGET missing/invalid (positive integer calls/day required)',
    ...(routingCap > 0 ? {} : { missingEnv: ['DELIVERY_ROUTING_DAILY_CALL_BUDGET'] }),
  });

  const geocodingCap = parseDailyCallBudget(env?.DELIVERY_GEOCODING_DAILY_CALL_BUDGET);
  checks.push({
    id: 'geocoding_daily_budget',
    ok: resolveGeocodingDailyCallBudget(env) > 0,
    required: production,
    detail:
      geocodingCap > 0
        ? `DELIVERY_GEOCODING_DAILY_CALL_BUDGET=${geocodingCap} calls/day (in-process safety cap; provider quota still external)`
        : 'DELIVERY_GEOCODING_DAILY_CALL_BUDGET missing/invalid (positive integer calls/day required)',
    ...(geocodingCap > 0 ? {} : { missingEnv: ['DELIVERY_GEOCODING_DAILY_CALL_BUDGET'] }),
  });

  const blockers = checks
    .filter((check) => check.required && !check.ok)
    .map((check) => `${check.id}: ${check.detail}`);
  const warnings = checks
    .filter((check) => !check.required && !check.ok)
    .map((check) => `${check.id}: ${check.detail}`);
  const providersLive =
    Boolean(routingStatus?.live) && Boolean(mapStatus?.live) && Boolean(geocodingStatus?.live);
  const allChecksOk = checks.every((check) => check.ok);

  return {
    checkedAt: now.toISOString(),
    production,
    ok: blockers.length === 0,
    liveReady: providersLive && allChecksOk,
    deliveryEnabled,
    checks,
    blockers,
    warnings,
    externalEvidence: {
      mapsBudgetApproval: validRef(budgetRef),
      routingBudgetCap: routingCap > 0,
      geocodingBudgetCap: geocodingCap > 0,
    },
    budgets: {
      routingDailyCallBudget: routingCap,
      geocodingDailyCallBudget: geocodingCap,
    },
    note: 'This report checks code/env readiness only. It is not provider account/quota approval, budget approval or live sandbox route matrix/ETA evidence; owner references and real provider smoke tests must still be attached.',
  };
}

import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '@/lib/api-client';
import { ridesConfigApi, type RidePassAdminConfigView } from '../api/rides-config.api';
import { formatPassPlanValue } from '../lib/rides-admin-view';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

const PLAN_DISPLAY_KEYS: Array<{ key: string; label: string }> = [
  { key: 'planId', label: 'Plan ID' },
  { key: 'planName', label: 'Plan name' },
  { key: 'pricePaise', label: 'Monthly price' },
  { key: 'currency', label: 'Currency' },
  { key: 'billingPeriodMonths', label: 'Billing period (months)' },
  { key: 'feeWaivedRidesPerMonth', label: 'Fee-waived rides / IST month' },
  { key: 'freeCancellationsPerMonth', label: 'Free cancellations / IST month' },
  { key: 'rentalCouponPaise', label: 'Rental coupon value' },
  { key: 'rentalCouponMinBookingPaise', label: 'Rental coupon min booking subtotal' },
  { key: 'rentalCouponsPerMonth', label: 'Rental coupons / IST month' },
  { key: 'deliveryInsuranceCoverPaise', label: 'Delivery insurance cover (hook)' },
  { key: 'deliveryInsuranceClaimsPerMonth', label: 'Delivery insurance claims / IST month' },
  { key: 'surgeCapBps', label: 'Surge cap (hook, inactive until surge exists)' },
];

/**
 * WheelHouse Pass plan config screen (Phase 7.3): read-only view of the
 * environment-resolved pass plan config (locked defaults + clamped RIDE_PASS_*
 * env overrides), defaults/bounds/env keys, and feature flag readiness. Plan
 * config is snapshotted per pass; v1 has no admin write path.
 */
export function RidesPassConfigPage() {
  const [config, setConfig] = useState<RidePassAdminConfigView | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const next = await ridesConfigApi.getPassConfig();
      setConfig(next);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const planKeys = config ? Object.keys(config.plan ?? {}) : [];
  const defaultKeys = config
    ? Array.from(new Set([...Object.keys(config.defaults ?? {}), ...planKeys])).sort()
    : [];

  return (
    <div data-testid="rides-pass-config-page" className="space-y-4">
      <PageHeader
        title="Rides pass config"
        description="WheelHouse Pass plan configuration screen: resolved environment-managed plan values, locked defaults, safe bounds, env key mapping and pass feature flag state."
        actions={
          <Button variant="secondary" loading={refreshing} onClick={() => void load()} data-testid="rides-pass-config-refresh">
            Refresh
          </Button>
        }
      />

      {error ? (
        <p role="alert" data-testid="rides-pass-config-error" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p data-testid="rides-pass-config-loading" className="text-sm text-ink-soft">Loading pass plan config...</p>
      ) : config ? (
        <>
          <Card data-testid="rides-pass-config-banner" className="border-amber-200 bg-amber-50">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle>Environment-managed configuration (read-only)</CardTitle>
                <CardDescription>{config.disclosure}</CardDescription>
              </div>
              <Badge tone={config.editable ? 'warn' : 'neutral'}>
                {config.editable ? 'editable' : 'read-only'}
              </Badge>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              <Badge tone={config.passEnabled ? 'ok' : 'warn'}>
                {config.featureFlag}: {config.passEnabled ? 'enabled' : 'disabled'}
              </Badge>
              <Badge tone={config.ridesEnabled ? 'ok' : 'warn'}>
                RIDES_ENABLED: {config.ridesEnabled ? 'enabled' : 'disabled'}
              </Badge>
              <Badge tone="neutral">source: {config.source}</Badge>
            </div>
          </Card>

          <Card data-testid="rides-pass-config-plan">
            <CardTitle>Resolved plan config</CardTitle>
            <CardDescription>
              Resolved from locked defaults plus clamped RIDE_PASS_* environment overrides. Existing passes keep their snapshotted plan values until renewal/repurchase.
            </CardDescription>
            <dl className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {PLAN_DISPLAY_KEYS.map(({ key, label }) =>
                config.plan[key] !== undefined ? (
                  <div key={key} data-testid={`rides-pass-plan-${key}`} className="rounded-xl border border-line/70 bg-white/70 p-2.5 text-xs">
                    <dt className="text-[10px] font-bold uppercase tracking-wide text-ink-mute">{label}</dt>
                    <dd className="mt-0.5 font-semibold text-ink">{formatPassPlanValue(key, config.plan[key])}</dd>
                    <dd className="mt-0.5 break-words text-[10px] text-ink-mute">{String(config.plan[key])}</dd>
                  </div>
                ) : null,
              )}
            </dl>
            {config.plan.disclosure ? (
              <p data-testid="rides-pass-plan-disclosure" className="mt-3 rounded-xl border border-line/70 bg-white/60 p-2.5 text-[11px] leading-relaxed text-ink-soft">
                {String(config.plan.disclosure)}
              </p>
            ) : null}
          </Card>

          <div className="grid gap-3 lg:grid-cols-2">
            <Card data-testid="rides-pass-config-defaults">
              <CardTitle>Defaults vs effective values</CardTitle>
              <CardDescription>Locked defaults and current resolved values differ only when env overrides are set (within safe bounds).</CardDescription>
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-left text-xs">
                  <thead className="uppercase tracking-wide text-ink-mute">
                    <tr>
                      <th className="py-2 pr-3">Field</th>
                      <th className="py-2 pr-3">Default</th>
                      <th className="py-2 pr-3">Effective</th>
                    </tr>
                  </thead>
                  <tbody>
                    {defaultKeys.map((key) => (
                      <tr key={key} data-testid={`rides-pass-default-row-${key}`} className="border-t border-line/60">
                        <td className="py-1.5 pr-3 font-mono">{key}</td>
                        <td className="py-1.5 pr-3">{formatPassPlanValue(key, config.defaults?.[key])}</td>
                        <td className="py-1.5 pr-3 font-semibold">{formatPassPlanValue(key, config.plan?.[key])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <div className="space-y-3">
              <Card data-testid="rides-pass-config-env-keys">
                <CardTitle>Environment variable mapping</CardTitle>
                <CardDescription>Update these variables in the environment and restart/redeploy to change plan values; no admin mutation endpoint exists in v1.</CardDescription>
                <ul className="mt-3 space-y-1 text-xs">
                  {Object.entries(config.envKeys ?? {}).map(([field, envKey]) => (
                    <li key={field} data-testid={`rides-pass-env-${field}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line/60 bg-white/60 px-2.5 py-1.5">
                      <span className="font-mono">{field}</span>
                      <span className="font-mono font-semibold text-ink">{String(envKey)}</span>
                    </li>
                  ))}
                </ul>
              </Card>

              <Card data-testid="rides-pass-config-bounds">
                <CardTitle>Safe clamp bounds</CardTitle>
                <div className="mt-3 overflow-x-auto">
                  <table className="min-w-full text-left text-xs">
                    <thead className="uppercase tracking-wide text-ink-mute">
                      <tr>
                        <th className="py-2 pr-3">Field</th>
                        <th className="py-2 pr-3">Min</th>
                        <th className="py-2">Max</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(config.bounds ?? {}).map(([field, bound]) => (
                        <tr key={field} className="border-t border-line/60">
                          <td className="py-1.5 pr-3 font-mono">{field}</td>
                          <td className="py-1.5 pr-3">{String((bound as any)?.min ?? 'n/a')}</td>
                          <td className="py-1.5">{String((bound as any)?.max ?? 'n/a')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

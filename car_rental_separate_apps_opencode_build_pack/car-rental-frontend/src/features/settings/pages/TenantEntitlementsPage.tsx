import { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr } from '@/lib/format';
import {
  registerFeatureCatalogue,
  type FeatureCatalogueFeature,
  type FeatureCatalogueLimit,
} from '@/app/feature-labels';

/** Turn internal status values into words a business owner understands. */
const STATUS_LABELS: Record<string, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' }> = {
  active: { label: 'Active', tone: 'ok' },
  trial: { label: 'Free trial', tone: 'warn' },
  trial_pending_payment: { label: 'Trial — payment pending', tone: 'warn' },
  trial_expired: { label: 'Trial ended', tone: 'danger' },
  suspended: { label: 'Paused', tone: 'danger' },
  expired_wiped: { label: 'Expired', tone: 'danger' },
};

function statusInfo(status?: string) {
  return STATUS_LABELS[String(status || '').toLowerCase()] ?? { label: 'Not set', tone: 'neutral' as const };
}

export function TenantEntitlementsPage() {
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = async () => {
    setLoading(true);
    setFailed(false);
    try {
      const res = await api<any>('/saas/entitlements');
      registerFeatureCatalogue(res?.catalogue);
      setData(res);
    } catch (err: any) {
      setFailed(true);
      toast(err?.message || 'We could not load your plan. Please try again.', 'danger');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const status = statusInfo(data?.tenantStatus);
  const planName = data?.plan?.name || 'No plan yet';
  const monthlyPrice = Number(data?.plan?.priceMonthlyINR ?? 0);

  // The feature/limit catalogue comes from the backend single source of truth.
  const catalogueFeatures: FeatureCatalogueFeature[] = data?.catalogue?.features || [];
  const catalogueLimits: FeatureCatalogueLimit[] = data?.catalogue?.limits || [];

  const limits = catalogueLimits.map((row) => {
    const limit = Number(data?.limits?.[row.key] ?? 0);
    const metered = Boolean(row.usageKey);
    const used = metered ? Number(data?.usage?.[row.usageKey as string] ?? 0) : 0;
    const percent = limit > 0 && metered ? Math.min(100, Math.round((used / limit) * 100)) : null;
    const atLimit = limit > 0 && metered && used >= limit;
    const almost = !atLimit && percent !== null && percent >= 80;
    return { ...row, metered, limit, used, percent, atLimit, almost };
  });

  const included = catalogueFeatures.filter((feature) => data?.features?.[feature.key]);
  const notIncluded = catalogueFeatures.filter((feature) => !data?.features?.[feature.key]);

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <PageHeader
        title="Plan and usage"
        description="A simple view of what your plan includes and how much of it you have used."
        actions={<Button variant="secondary" onClick={() => void load()} loading={loading}>Refresh</Button>}
      />

      {loading && !data ? (
        <Card>
          <p className="text-sm text-ink-soft">Loading your plan…</p>
        </Card>
      ) : failed && !data ? (
        <Card>
          <p className="text-sm text-ink-soft">We could not load your plan details right now.</p>
          <Button className="mt-3" variant="secondary" onClick={() => void load()}>Try again</Button>
        </Card>
      ) : data ? (
        <>
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-ink-mute">Current plan</p>
                <p className="mt-1 text-xl font-bold text-ink">{planName}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {data?.plan ? (
                    <Badge tone={status.tone}>{status.label}</Badge>
                  ) : (
                    <span className="text-sm text-ink-soft">
                      Your workspace is active — choose a plan whenever you are ready.
                    </span>
                  )}
                  {monthlyPrice > 0 && (
                    <span className="text-sm text-ink-soft">{inr(monthlyPrice)} per month</span>
                  )}
                </div>
              </div>
              <Button onClick={() => window.location.assign('/admin/saas-billing')}>
                {data?.plan ? 'Change or upgrade plan' : 'Choose a plan'}
              </Button>
            </div>
          </Card>

          <Card>
            <CardTitle>What you are using</CardTitle>
            <p className="mt-1 text-sm text-ink-soft">
              Each row shows how much you have used and how much your plan allows.
            </p>
            <div className="mt-4 space-y-4">
              {limits.map((row) => (
                <div key={row.key} className="rounded-lg border border-line p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <div className="font-semibold text-ink">{row.label}</div>
                      <div className="text-xs text-ink-mute">{row.hint}</div>
                    </div>
                    <span className="text-sm text-ink-soft">
                      {row.metered ? (
                        <>
                          <strong className="text-ink">{row.used.toLocaleString()}</strong>
                          {row.limit > 0 ? ` of ${row.limit.toLocaleString()} used` : ' used · no limit'}
                        </>
                      ) : (
                        <>{row.limit > 0 ? `${row.limit.toLocaleString()} included` : 'No limit'}</>
                      )}
                    </span>
                  </div>
                  {row.metered && row.limit > 0 ? (
                    <>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-line" aria-hidden="true">
                        <div
                          className={`h-full rounded-full ${row.atLimit ? 'bg-danger' : row.almost ? 'bg-warn' : 'bg-brand-600'}`}
                          style={{ width: `${row.percent ?? 0}%` }}
                        />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span className="text-xs text-ink-mute">{row.percent}% used</span>
                        <span className={`text-xs font-semibold ${row.atLimit ? 'text-danger' : row.almost ? 'text-warn' : 'text-ok'}`}>
                          {row.atLimit ? 'Limit reached — upgrade to add more' : row.almost ? 'Nearly full' : 'Within your limit'}
                        </span>
                      </div>
                    </>
                  ) : row.metered ? (
                    <p className="mt-1.5 text-xs text-ink-mute">No limit on this item with your plan.</p>
                  ) : (
                    <p className="mt-1.5 text-xs text-ink-mute">Plan-level allowance managed by the platform.</p>
                  )}
                </div>
              ))}
            </div>
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardTitle>Included in your plan</CardTitle>
              <ul className="mt-3 space-y-2 text-sm">
                {included.length ? (
                  included.map((feature) => (
                    <li key={feature.key} className="flex items-start gap-2 rounded-lg border border-line px-3 py-2">
                      <span className="text-ok" aria-hidden="true">✓</span>
                      <span>
                        <span className="block text-ink">{feature.label}</span>
                        {feature.description && <span className="block text-xs text-ink-mute">{feature.description}</span>}
                      </span>
                    </li>
                  ))
                ) : (
                  <li className="text-sm text-ink-mute">Nothing has been added to this plan yet.</li>
                )}
              </ul>
            </Card>

            <Card>
              <CardTitle>Not included</CardTitle>
              <p className="mt-1 text-xs text-ink-mute">You can add these at any time from subscription billing.</p>
              <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                {notIncluded.length ? (
                  notIncluded.map((feature) => (
                    <li key={feature.key} className="flex items-start gap-2 rounded-lg border border-line px-3 py-2 text-ink-soft">
                      <span className="text-ink-mute" aria-hidden="true">—</span>
                      <span>{feature.label}</span>
                    </li>
                  ))
                ) : (
                  <li className="text-sm text-ink-mute">Everything is already part of your plan.</li>
                )}
              </ul>
            </Card>
          </div>

          {notIncluded.length > 0 && (
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle>Need more features?</CardTitle>
                  <p className="mt-1 text-sm text-ink-soft">
                    Moving to a higher plan usually costs less than adding items one by one.
                  </p>
                </div>
                <Button onClick={() => window.location.assign('/admin/saas-billing')}>See available plans</Button>
              </div>
            </Card>
          )}
        </>
      ) : (
        <Card>
          <p className="text-sm text-ink-soft">No plan details are available yet. Please refresh in a moment.</p>
        </Card>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { useToast } from '@/shared/components/feedback/Toast';

type FeatureChoice = 'inherit' | 'on' | 'off';

const PLAN_STATUS_TONE: Record<string, 'ok' | 'warn' | 'danger' | 'neutral'> = {
  active: 'ok',
  trial_active: 'warn',
  trial_pending_payment: 'warn',
  past_due: 'warn',
  suspended: 'danger',
  trial_expired: 'danger',
  expired_wiped: 'danger',
  frozen: 'danger',
};

function formatLimit(value: number | undefined, unlimited?: boolean): string {
  const numeric = Number(value ?? 0);
  if (numeric === 0 && unlimited !== false) return 'Unlimited';
  return numeric.toLocaleString();
}

export function SuperadminTenant360Page() {
  const { id } = useParams<{ id: string }>();
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [entitlements, setEntitlements] = useState<any>(null);
  const [featureChoices, setFeatureChoices] = useState<Record<string, FeatureChoice>>({});
  const [limitChoices, setLimitChoices] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const applyEntitlements = (payload: any) => {
    setEntitlements(payload);
    const nextFeatureChoices: Record<string, FeatureChoice> = {};
    for (const feature of payload?.catalogue?.features || []) {
      const override = payload?.overrides?.features?.[feature.key];
      nextFeatureChoices[feature.key] = override === undefined || override === null
        ? 'inherit'
        : override
          ? 'on'
          : 'off';
    }
    setFeatureChoices(nextFeatureChoices);
    const nextLimitChoices: Record<string, string> = {};
    for (const limit of payload?.catalogue?.limits || []) {
      if (!limit.overrideKey) continue;
      const raw = payload?.overrides?.limits?.[limit.overrideKey] ?? payload?.overrides?.limits?.[limit.key];
      nextLimitChoices[limit.key] = raw === undefined || raw === null ? '' : String(raw);
    }
    setLimitChoices(nextLimitChoices);
  };

  const load = async () => {
    setLoading(true);
    const tenantKey = encodeURIComponent(id || '');
    try {
      const [detail, ent] = await Promise.all([
        api<any>(`/superadmin/tenants/${tenantKey}/360`),
        api<any>(`/superadmin/tenants/${tenantKey}/entitlements`),
      ]);
      setData(detail);
      applyEntitlements(ent);
    } catch (err: any) {
      toast(err?.message || 'Failed to load tenant 360', 'danger');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, [id]);

  const saveEntitlements = async () => {
    const catalogue = entitlements?.catalogue;
    if (!catalogue) return;
    setSaving(true);
    try {
      const featureOverrides: Record<string, boolean | null> = {};
      for (const feature of catalogue.features || []) {
        const choice = featureChoices[feature.key] || 'inherit';
        featureOverrides[feature.key] = choice === 'inherit' ? null : choice === 'on';
      }
      const limitOverrides: Record<string, number | null> = {};
      for (const limit of catalogue.limits || []) {
        if (!limit.overrideKey) continue;
        const raw = String(limitChoices[limit.key] ?? '').trim();
        if (raw === '') {
          limitOverrides[limit.overrideKey] = null;
          continue;
        }
        const numeric = Number(raw);
        if (!Number.isFinite(numeric) || numeric < 0) {
          toast(`${limit.label} override must be a non-negative number.`, 'danger');
          return;
        }
        limitOverrides[limit.overrideKey] = numeric;
      }
      await api(`/superadmin/tenants/${encodeURIComponent(id || '')}/entitlements`, {
        method: 'PATCH',
        body: { featureOverrides, limitOverrides },
      });
      toast('Tenant entitlements updated.', 'ok');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to update tenant entitlements.', 'danger');
    } finally {
      setSaving(false);
    }
  };

  if (loading && !data) return <div className="p-6 text-sm text-ink-mute">Loading tenant 360...</div>;
  if (!data) return <div className="p-6 text-sm text-ink-mute">Tenant not found.</div>;

  const catalogue = entitlements?.catalogue || {};
  const features: any[] = catalogue.features || [];
  const limits: any[] = catalogue.limits || [];
  const overrides = entitlements?.overrides || {};
  const effectiveFeatures = entitlements?.features || {};
  const planFeatures = entitlements?.planFeatures || {};
  const planLimits = entitlements?.planLimits || {};
  const effectiveLimits = entitlements?.limits || {};
  const usage = entitlements?.usage || {};
  const tenantMeta = entitlements?.tenant || data.tenant || {};
  const planName = entitlements?.plan?.name || data.plan?.name || 'No plan';
  const planCode = entitlements?.plan?.code || data.plan?.code || '';
  const status = String(tenantMeta?.status || data.tenant?.status || entitlements?.tenantStatus || 'unknown');
  const expiresAt = tenantMeta?.subscriptionExpiresAt || tenantMeta?.trialExpiresAt || null;

  return (
    <div className="space-y-6 max-w-7xl mx-auto p-6">
      <PageHeader
        title={`Tenant 360 — ${data.tenant?.name || id}`}
        description={`${data.tenant?.companyId || ''} · ${data.tenant?.adminEmail || ''}`}
        actions={<Button variant="secondary" onClick={() => void load()}>Refresh</Button>}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          ['Branches', data.counts?.branches],
          ['Vehicles', data.counts?.vehicles],
          ['Bookings', data.counts?.bookings],
          ['Customers', data.counts?.customers],
          ['Active users', data.counts?.activeUsers],
        ].map(([label, value]) => (
          <Card key={String(label)}>
            <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">{label}</div>
            <div className="mt-1 text-xl font-bold text-ink">{value ?? 0}</div>
          </Card>
        ))}
      </div>

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Plan &amp; entitlements</CardTitle>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <span className="font-bold text-ink">{planName}</span>
              {planCode && <span className="font-mono text-xs text-ink-mute">{planCode}</span>}
              <Badge tone={PLAN_STATUS_TONE[status] || 'neutral'}>{status}</Badge>
              {expiresAt && (
                <span className="text-xs text-ink-mute">
                  Expires {new Date(expiresAt).toLocaleDateString()}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-ink-soft">
              Tenant overrides beat the plan matrix and branch settings. Leave a feature on “Inherit plan”
              or a limit blank to clear its override.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => window.location.assign('/superadmin/plans')}>
              Edit plan catalogue
            </Button>
            <Button onClick={() => void saveEntitlements()} loading={saving} disabled={!entitlements?.catalogue}>
              Save entitlements
            </Button>
          </div>
        </div>

        <div className="mt-5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-ink-mute">
            Feature gates ({features.length})
          </h3>
          <p className="mt-1 text-xs text-ink-soft">
            Plan default comes from the plan matrix. A tenant override here applies to the whole workspace.
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-[760px] w-full text-left text-xs">
              <thead className="border-b border-line text-[10px] uppercase tracking-wider text-ink-mute">
                <tr>
                  <th className="py-2 pr-3">Feature</th>
                  <th className="py-2 pr-3">Plan default</th>
                  <th className="py-2 pr-3">Effective</th>
                  <th className="py-2 pr-3">Source</th>
                  <th className="py-2">Tenant override</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                {features.map((feature) => {
                  const hasOverride = overrides?.features?.[feature.key] !== undefined;
                  const effective = Boolean(effectiveFeatures[feature.key]);
                  const planDefault = Boolean(planFeatures[feature.key]);
                  return (
                    <tr key={feature.key}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-ink">{feature.label}</div>
                        {feature.description && <div className="text-[11px] text-ink-mute">{feature.description}</div>}
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge tone={planDefault ? 'ok' : 'neutral'}>{planDefault ? 'On' : 'Off'}</Badge>
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge tone={effective ? 'ok' : 'neutral'}>{effective ? 'On' : 'Off'}</Badge>
                      </td>
                      <td className="py-2.5 pr-3">
                        <span className={hasOverride ? 'font-semibold text-warn' : 'text-ink-mute'}>
                          {hasOverride ? 'Custom override' : 'Plan default'}
                        </span>
                      </td>
                      <td className="py-2.5">
                        <select
                          aria-label={`Override for ${feature.label}`}
                          value={featureChoices[feature.key] || 'inherit'}
                          onChange={(event) => setFeatureChoices((prev) => ({
                            ...prev,
                            [feature.key]: event.target.value as FeatureChoice,
                          }))}
                          className="rounded-lg border border-line bg-surface px-2 py-1.5 text-xs text-ink"
                        >
                          <option value="inherit">Inherit plan ({planDefault ? 'On' : 'Off'})</option>
                          <option value="on">Force On</option>
                          <option value="off">Force Off</option>
                        </select>
                      </td>
                    </tr>
                  );
                })}
                {features.length === 0 && (
                  <tr><td colSpan={5} className="py-4 text-ink-mute">No feature catalogue available.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="mt-6">
          <h3 className="text-xs font-bold uppercase tracking-wider text-ink-mute">
            Usage limits ({limits.length})
          </h3>
          <p className="mt-1 text-xs text-ink-soft">
            0 means unlimited. Blank override inherits the plan limit; edit a value to set a tenant-specific cap.
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-[760px] w-full text-left text-xs">
              <thead className="border-b border-line text-[10px] uppercase tracking-wider text-ink-mute">
                <tr>
                  <th className="py-2 pr-3">Limit</th>
                  <th className="py-2 pr-3">Plan limit</th>
                  <th className="py-2 pr-3">Effective limit</th>
                  <th className="py-2 pr-3">Used</th>
                  <th className="py-2">Tenant override</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                {limits.map((limit) => {
                  const used = limit.usageKey ? Number(usage?.[limit.usageKey] ?? 0) : null;
                  const overrideValue = limit.overrideKey ? overrides?.limits?.[limit.overrideKey] : undefined;
                  return (
                    <tr key={limit.key}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-ink">{limit.label}</div>
                        {limit.hint && <div className="text-[11px] text-ink-mute">{limit.hint}</div>}
                      </td>
                      <td className="py-2.5 pr-3">{formatLimit(planLimits[limit.key], limit.unlimited)}</td>
                      <td className="py-2.5 pr-3 font-semibold text-ink">
                        {formatLimit(effectiveLimits[limit.key], limit.unlimited)}
                        {overrideValue !== undefined && overrideValue !== null && (
                          <span className="ml-1.5 text-[10px] font-bold uppercase text-warn">override</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-ink-soft">
                        {used === null ? 'Not metered' : used.toLocaleString()}
                      </td>
                      <td className="py-2.5">
                        {limit.overrideKey ? (
                          <input
                            type="number"
                            min={0}
                            aria-label={`Limit override for ${limit.label}`}
                            placeholder={`Inherit (${formatLimit(planLimits[limit.key], limit.unlimited)})`}
                            value={limitChoices[limit.key] ?? ''}
                            onChange={(event) => setLimitChoices((prev) => ({
                              ...prev,
                              [limit.key]: event.target.value,
                            }))}
                            className="w-36 rounded-lg border border-line bg-surface px-2 py-1.5 text-xs text-ink"
                          />
                        ) : (
                          <span className="text-[11px] text-ink-mute">Plan only</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {limits.length === 0 && (
                  <tr><td colSpan={5} className="py-4 text-ink-mute">No limit catalogue available.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Workspace memberships ({data.memberships?.length || 0})</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
            {(data.memberships || []).map((m: any) => (
              <li key={m._id} className="rounded border border-line p-2">
                <div className="font-mono">{m.userId}</div>
                <div className="text-ink-mute">Roles: {(m.roleIds || []).join(', ') || '—'} · {m.allBranches ? 'all branches' : `${(m.branchIds || []).length} branch(es)`}</div>
              </li>
            ))}
            {(data.memberships || []).length === 0 && <li className="text-ink-mute">No membership rows.</li>}
          </ul>
        </Card>

        <Card>
          <CardTitle>Recent support tickets</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
            {(data.tickets || []).map((t: any) => (
              <li key={t._id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line p-2">
                <span className="font-mono">{t.ticketNumber || t.ticketId}</span>
                <span>{t.subject}</span>
                <Badge tone={t.status === 'resolved' ? 'ok' : 'warn'}>{t.status}</Badge>
              </li>
            ))}
            {(data.tickets || []).length === 0 && <li className="text-ink-mute">No tickets.</li>}
          </ul>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Contracts &amp; recent SaaS payments</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
            {(data.contracts || []).map((c: any) => (
              <li key={c._id} className="rounded border border-line p-2">
                <div className="font-semibold">{c.contractNumber} · {c.status}</div>
                <div className="text-ink-mute">Ends {c.endDate ? new Date(c.endDate).toLocaleDateString() : '—'}</div>
              </li>
            ))}
            {(data.saasPayments || []).map((p: any) => (
              <li key={p._id} className="rounded border border-line p-2">
                <div className="font-semibold">₹{Number(p.amountINR || 0).toLocaleString()} · {p.status}</div>
                <div className="text-ink-mute">{p.paymentType || 'subscription'} · {p.createdAt ? new Date(p.createdAt).toLocaleDateString() : ''}</div>
              </li>
            ))}
            {(data.contracts || []).length === 0 && (data.saasPayments || []).length === 0 && <li className="text-ink-mute">No contracts or payments.</li>}
          </ul>
        </Card>

        <Card>
          <CardTitle>Recent login audit</CardTitle>
          <ul className="mt-3 space-y-2 text-xs">
            {(data.audits || []).map((a: any) => (
              <li key={a._id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line p-2">
                <span>{a.email}</span>
                <span className="text-ink-mute">{a.reason || a.userAgent || 'login'}</span>
                <span>{a.createdAt ? new Date(a.createdAt).toLocaleString() : ''}</span>
              </li>
            ))}
            {(data.audits || []).length === 0 && <li className="text-ink-mute">No audit events.</li>}
          </ul>
        </Card>
      </div>

      <Link to="/superadmin/tenants" className="inline-block text-xs font-bold text-brand-700">← Back to tenants</Link>
    </div>
  );
}

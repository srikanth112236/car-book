import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '@/lib/api-client';
import {
  ridesEngagementApi,
  validateEngagementTemplatePatch,
  type EngagementChannelPolicy,
  type EngagementMetrics,
  type EngagementTemplateConfig,
} from '@/features/rides-admin/api/rides-engagement.api';
import {
  ENGAGEMENT_CHANNEL_POLICY_OPTIONS,
  ENGAGEMENT_POLICY_DISCLOSURE,
  buildEngagementTemplatePatch,
  engagementAudienceLabel,
  engagementCategoryLabel,
  engagementChannelPolicyLabel,
  engagementSmsFallbackDisclosure,
  engagementTopicLabel,
  formatEngagementCount,
  formatEngagementPercent,
} from '@/features/rides-admin/lib/rides-engagement-view';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

type TemplateDraft = Pick<
  EngagementTemplateConfig,
  'enabled' | 'smsFallbackEnabled' | 'channelPolicy'
>;

function draftFor(template: EngagementTemplateConfig): TemplateDraft {
  return {
    enabled: template.enabled === true,
    smsFallbackEnabled: template.smsFallbackEnabled === true,
    channelPolicy: template.channelPolicy,
  };
}

function metricCard(label: string, value: number, hint?: string, tone?: 'warn' | 'danger') {
  const toneClass =
    tone === 'danger' ? 'text-rose-700' : tone === 'warn' ? 'text-amber-700' : 'text-ink';
  return (
    <Card key={label} className="p-4">
      <CardDescription>{label}</CardDescription>
      <div className={`mt-1 text-2xl font-extrabold tabular-nums ${toneClass}`}>
        {formatEngagementCount(value)}
      </div>
      {hint ? <div className="text-[11px] text-ink-mute">{hint}</div> : null}
    </Card>
  );
}

/**
 * Local Rides admin engagement console (Phase 7): per-template enable/channel
 * controls, SMS hard-block disclosure, delivery/action conversion metrics and
 * daily channel series. Backend guardrails remain authoritative.
 */
export function RidesEngagementPage() {
  const [templates, setTemplates] = useState<EngagementTemplateConfig[]>([]);
  const [drafts, setDrafts] = useState<Record<string, TemplateDraft>>({});
  const [metrics, setMetrics] = useState<EngagementMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [companyFilter, setCompanyFilter] = useState('');
  const [companyId, setCompanyId] = useState('');

  const load = useCallback(
    async (showSpinner = true) => {
      if (showSpinner) setRefreshing(true);
      try {
        const [rows, nextMetrics] = await Promise.all([
          ridesEngagementApi.listTemplates(),
          ridesEngagementApi.metrics(companyId || undefined),
        ]);
        const safeRows = Array.isArray(rows) ? rows : [];
        setTemplates(safeRows);
        setDrafts(
          Object.fromEntries(safeRows.map((row) => [row.templateId, draftFor(row)])),
        );
        setMetrics(nextMetrics);
        setError(null);
      } catch (err) {
        setError(errorText(err));
      } finally {
        setRefreshing(false);
        setLoading(false);
      }
    },
    [companyId],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  const patchDraft = (templateId: string, patch: Partial<TemplateDraft>) => {
    setDrafts((prev) => ({
      ...prev,
      [templateId]: { ...(prev[templateId] ?? { enabled: true, smsFallbackEnabled: false, channelPolicy: 'in_app_fcm' }), ...patch },
    }));
  };

  const saveTemplate = async (template: EngagementTemplateConfig) => {
    const draft = drafts[template.templateId] ?? draftFor(template);
    const patch = buildEngagementTemplatePatch(template, draft);
    setError(null);
    setNotice(null);
    if (!patch) {
      setNotice(`No changes to save for ${template.templateId}.`);
      return;
    }
    const check = validateEngagementTemplatePatch(patch);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setSavingId(template.templateId);
    try {
      const updated = await ridesEngagementApi.updateTemplate(template.templateId, patch);
      setTemplates((prev) =>
        prev.map((row) => (row.templateId === updated.templateId ? updated : row)),
      );
      setDrafts((prev) => ({ ...prev, [updated.templateId]: draftFor(updated) }));
      setNotice(`Saved ${updated.templateId}.`);
      const nextMetrics = await ridesEngagementApi
        .metrics(companyId || undefined)
        .catch(() => null);
      if (nextMetrics) setMetrics(nextMetrics);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div data-testid="rides-engagement-page" className="space-y-4">
      <PageHeader
        title="Engagement pushes"
        description="Daily interactive push templates, unified inbox channel routing and conversion metrics for Local Rides."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" loading={refreshing} onClick={() => void load()}>
              Refresh
            </Button>
          </div>
        }
      />

      <p
        data-testid="rides-engagement-policy"
        className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
      >
        {ENGAGEMENT_POLICY_DISCLOSURE}
      </p>

      {error ? (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      ) : null}

      <Card className="p-4">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setCompanyId(companyFilter.trim());
          }}
        >
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-ink-mute">
            Tenant scope (platform superadmin only)
            <Input
              value={companyFilter}
              onChange={(event) => setCompanyFilter(event.target.value)}
              placeholder="companyId (blank = your tenant)"
              className="h-10 w-64 text-xs"
            />
          </label>
          <Button type="submit" variant="secondary" loading={refreshing}>
            Apply scope
          </Button>
        </form>
      </Card>

      {metrics ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {metricCard('In-app inbox sends', metrics.inAppCount)}
          {metricCard('FCM sends', metrics.fcmCount)}
          {metricCard('SMS fallback sends', metrics.smsCount, 'Critical events only')}
          {metricCard(
            'SMS blocked by policy',
            metrics.smsBlockedByPolicyCount,
            'Guardrail blocks',
            metrics.smsBlockedByPolicyCount > 0 ? 'warn' : undefined,
          )}
          {metricCard('Pruned invalid tokens', metrics.prunedTokensCount)}
          {metricCard('Daily cap hits', metrics.capHits, 'Max 2/user/IST day', metrics.capHits > 0 ? 'warn' : undefined)}
          {metricCard('Quiet-hour blocks', metrics.quietHoursBlocks, '22:00-07:00 IST')}
          {metricCard('Auto-muted blocks', metrics.mutedBlocks, '2 consecutive skips -> 7 days', metrics.mutedBlocks > 0 ? 'warn' : undefined)}
          {metricCard('Sends today (IST)', metrics.dailySendCount)}
          {metricCard(
            'Templates configured',
            templates.length,
            `${templates.filter((row) => row.enabled).length} enabled`,
          )}
        </div>
      ) : null}

      {loading ? (
        <Card className="p-6 text-sm text-ink-mute">Loading engagement templates…</Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="border-b border-line px-4 py-3">
            <CardTitle>Template controls</CardTitle>
            <CardDescription>
              Disable a template or change its channel policy. Engagement templates are never sent over SMS/WhatsApp
              even if fallback is recorded as on.
            </CardDescription>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-ink-soft">
              <thead className="bg-slate-50 text-[11px] uppercase text-ink-mute">
                <tr>
                  <th className="p-2.5">Template</th>
                  <th className="p-2.5">Audience</th>
                  <th className="p-2.5">Topic</th>
                  <th className="p-2.5">Category</th>
                  <th className="p-2.5">Enabled</th>
                  <th className="p-2.5">Channel policy</th>
                  <th className="p-2.5">SMS fallback</th>
                  <th className="p-2.5">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {templates.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-6 text-center text-ink-mute">
                      No engagement templates returned for this scope.
                    </td>
                  </tr>
                ) : (
                  templates.map((template) => {
                    const draft = drafts[template.templateId] ?? draftFor(template);
                    const dirty = buildEngagementTemplatePatch(template, draft) !== null;
                    const saving = savingId === template.templateId;
                    return (
                      <tr key={template.templateId} data-testid={`engagement-template-${template.templateId}`}>
                        <td className="p-2.5">
                          <div className="font-mono font-semibold text-ink">{template.templateId}</div>
                          {template.notificationCategory ? (
                            <div className="text-[11px] text-ink-mute">
                              Action category: {template.notificationCategory}
                            </div>
                          ) : null}
                        </td>
                        <td className="p-2.5">{engagementAudienceLabel(template.audience)}</td>
                        <td className="p-2.5">{engagementTopicLabel(template.topic)}</td>
                        <td className="p-2.5">{engagementCategoryLabel(template.category)}</td>
                        <td className="p-2.5">
                          <label className="inline-flex items-center gap-2">
                            <input
                              type="checkbox"
                              data-testid={`engagement-template-enabled-${template.templateId}`}
                              checked={draft.enabled}
                              onChange={(event) =>
                                patchDraft(template.templateId, { enabled: event.target.checked })
                              }
                            />
                            <span>{draft.enabled ? 'Enabled' : 'Disabled'}</span>
                          </label>
                        </td>
                        <td className="p-2.5">
                          <select
                            data-testid={`engagement-template-policy-${template.templateId}`}
                            value={draft.channelPolicy}
                            onChange={(event) =>
                              patchDraft(template.templateId, {
                                channelPolicy: event.target.value as EngagementChannelPolicy,
                              })
                            }
                            className="h-9 rounded-md border border-line bg-surface px-2 text-xs text-ink"
                          >
                            {ENGAGEMENT_CHANNEL_POLICY_OPTIONS.map((policy) => (
                              <option key={policy} value={policy}>
                                {engagementChannelPolicyLabel(policy)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="max-w-[230px] p-2.5">
                          <div className="font-semibold text-ink">
                            {template.smsFallbackEnabled ? 'Recorded on' : 'Off'}
                          </div>
                          <div className="text-[11px] text-ink-mute">
                            {engagementSmsFallbackDisclosure(template.smsFallbackEnabled)}
                          </div>
                        </td>
                        <td className="p-2.5">
                          <Button
                            variant="secondary"
                            loading={saving}
                            disabled={!dirty && !saving}
                            onClick={() => void saveTemplate(template)}
                          >
                            Save
                          </Button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {metrics ? (
        <>
          <Card className="overflow-hidden">
            <div className="border-b border-line px-4 py-3">
              <CardTitle>By template</CardTitle>
              <CardDescription>
                Sends, channel split, action feedback and conversion rates per template.
              </CardDescription>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-ink-soft">
                <thead className="bg-slate-50 text-[11px] uppercase text-ink-mute">
                  <tr>
                    <th className="p-2.5">Template</th>
                    <th className="p-2.5">Sends</th>
                    <th className="p-2.5">In-app</th>
                    <th className="p-2.5">FCM</th>
                    <th className="p-2.5">SMS</th>
                    <th className="p-2.5">Opened</th>
                    <th className="p-2.5">Booked</th>
                    <th className="p-2.5">Snoozed</th>
                    <th className="p-2.5">Skipped</th>
                    <th className="p-2.5">Dismissed</th>
                    <th className="p-2.5">Open rate</th>
                    <th className="p-2.5">Booking rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(metrics.byTemplate ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={12} className="p-6 text-center text-ink-mute">
                        No engagement sends recorded for this scope yet.
                      </td>
                    </tr>
                  ) : (
                    metrics.byTemplate.map((row) => (
                      <tr key={row.templateId}>
                        <td className="p-2.5 font-mono font-semibold text-ink">{row.templateId}</td>
                        <td className="p-2.5 tabular-nums">{formatEngagementCount(row.sends)}</td>
                        <td className="p-2.5 tabular-nums">{formatEngagementCount(row.inApp)}</td>
                        <td className="p-2.5 tabular-nums">{formatEngagementCount(row.fcm)}</td>
                        <td className="p-2.5 tabular-nums">{formatEngagementCount(row.sms)}</td>
                        <td className="p-2.5 tabular-nums">{formatEngagementCount(row.opened)}</td>
                        <td className="p-2.5 tabular-nums">{formatEngagementCount(row.booked)}</td>
                        <td className="p-2.5 tabular-nums">{formatEngagementCount(row.snoozed15m)}</td>
                        <td className="p-2.5 tabular-nums">{formatEngagementCount(row.skipped)}</td>
                        <td className="p-2.5 tabular-nums">{formatEngagementCount(row.dismissed)}</td>
                        <td className="p-2.5 tabular-nums">{formatEngagementPercent(row.openRatePct)}</td>
                        <td className="p-2.5 tabular-nums">{formatEngagementPercent(row.bookingRatePct)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="border-b border-line px-4 py-3">
              <CardTitle>Daily channel series</CardTitle>
              <CardDescription>IST-day send counts by channel for this scope.</CardDescription>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-ink-soft">
                <thead className="bg-slate-50 text-[11px] uppercase text-ink-mute">
                  <tr>
                    <th className="p-2.5">IST date</th>
                    <th className="p-2.5">Sends</th>
                    <th className="p-2.5">In-app</th>
                    <th className="p-2.5">FCM</th>
                    <th className="p-2.5">SMS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(metrics.daily ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-ink-mute">
                        No daily engagement series yet for this scope.
                      </td>
                    </tr>
                  ) : (
                    [...(metrics.daily ?? [])]
                      .sort((a, b) => String(b.istDate).localeCompare(String(a.istDate)))
                      .map((row) => (
                        <tr key={row.istDate}>
                          <td className="p-2.5 font-mono font-semibold text-ink">{row.istDate}</td>
                          <td className="p-2.5 tabular-nums">{formatEngagementCount(row.sends)}</td>
                          <td className="p-2.5 tabular-nums">{formatEngagementCount(row.inApp)}</td>
                          <td className="p-2.5 tabular-nums">{formatEngagementCount(row.fcm)}</td>
                          <td className="p-2.5 tabular-nums">{formatEngagementCount(row.sms)}</td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : null}
    </div>
  );
}

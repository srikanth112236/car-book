import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { useToast } from '@/shared/components/feedback/Toast';
import { notificationOpsApi, type OpsDeliveryFilters, type OpsDeliveryRow } from '../api/ops.api';

const STATUS_TONES: Record<string, 'ok' | 'warn' | 'danger' | 'neutral' | 'info'> = {
  sent: 'ok',
  read: 'ok',
  pending: 'warn',
  failed: 'danger',
};

function truncate(value: string | undefined, max = 60): string {
  const text = String(value || '');
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}...`;
}

function formatDate(value?: string): string {
  if (!value) return '-';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '-';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function NotificationOpsConsole({ scope }: { scope: 'tenant' | 'platform' }) {
  const toast = useToast();
  const qc = useQueryClient();
  const apiScope = notificationOpsApi[scope];
  const [days, setDays] = useState(14);
  const [status, setStatus] = useState('');
  const [channel, setChannel] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState('');
  const [pruning, setPruning] = useState(false);

  const filters: OpsDeliveryFilters = useMemo(
    () => ({
      status: status || undefined,
      channel: channel || undefined,
      search: search || undefined,
      page,
      limit: 25,
    }),
    [status, channel, search, page],
  );

  const analytics = useQuery({
    queryKey: ['notification-ops', scope, 'analytics', days],
    queryFn: () => apiScope.analytics(days),
    retry: false,
  });
  const deliveries = useQuery({
    queryKey: ['notification-ops', scope, 'deliveries', filters],
    queryFn: () => apiScope.deliveries(filters),
    retry: false,
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['notification-ops', scope] });
  };

  const retryRow = async (row: OpsDeliveryRow) => {
    setBusyId(row._id);
    try {
      await apiScope.retry(row._id);
      toast('Retry queued for delivery.', 'ok');
      refresh();
    } catch (err: any) {
      toast(err?.message || 'Could not retry notification', 'danger');
    } finally {
      setBusyId('');
    }
  };

  const runPrune = async () => {
    if (!window.confirm('Delete delivered/failed notification rows older than the retention window?')) {
      return;
    }
    setPruning(true);
    try {
      const result = await apiScope.prune();
      toast(
        `Pruned ${result.deleted} old row(s); retention ${result.retentionDays} day(s).`,
        'ok',
      );
      refresh();
    } catch (err: any) {
      toast(err?.message || 'Retention cleanup failed', 'danger');
    } finally {
      setPruning(false);
    }
  };

  const applyFilters = () => {
    setSearch(searchDraft.trim());
    setPage(1);
  };

  const resetFilters = () => {
    setStatus('');
    setChannel('');
    setSearchDraft('');
    setSearch('');
    setPage(1);
  };

  const data = analytics.data;
  const stats = data?.totals;
  const maxTrend = Math.max(1, ...(data?.trend || []).map((point) => point.total));
  const rows = deliveries.data?.data ?? [];
  const meta = deliveries.data?.meta;
  const title =
    scope === 'platform'
      ? 'Platform Notification Operations'
      : 'Notification Delivery & Analytics';

  return (
    <div className="space-y-5" data-testid="notification-ops-page">
      <PageHeader
        title={title}
        description={
          scope === 'platform'
            ? 'Cross-tenant notification delivery health, failure triage and retention management.'
            : 'Monitor delivery across in-app, email, SMS, WhatsApp and push; triage failed deliveries and manage retention.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="ops-window" className="text-xs font-semibold text-ink-soft">
              Window
            </label>
            <select
              id="ops-window"
              data-testid="ops-window"
              value={days}
              onChange={(e) => setDays(Number(e.target.value) || 14)}
              className="h-9 rounded-md border border-line bg-surface px-2 text-sm"
            >
              <option value={7}>Last 7 days</option>
              <option value={14}>Last 14 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
            <Button
              size="sm"
              variant="secondary"
              onClick={refresh}
              loading={analytics.isFetching || deliveries.isFetching}
            >
              Refresh
            </Button>
            <Button
              size="sm"
              variant="ghost"
              loading={pruning}
              onClick={() => void runPrune()}
              data-testid="ops-prune"
            >
              Prune old rows
            </Button>
          </div>
        }
      />

      {analytics.isLoading && !data && <Skeleton className="h-28 w-full" />}
      {analytics.error && (
        <ErrorState error={analytics.error} onRetry={() => void analytics.refetch()} />
      )}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {[
              { label: 'Total notifications', value: stats?.total ?? 0, testId: 'ops-total' },
              { label: 'Delivered', value: stats?.sent ?? 0, testId: 'ops-sent' },
              { label: 'Failed', value: stats?.failed ?? 0, testId: 'ops-failed' },
              { label: 'Pending', value: stats?.pending ?? 0, testId: 'ops-pending' },
              {
                label: 'Delivery rate',
                value: `${stats?.deliveryRate ?? 0}%`,
                testId: 'ops-delivery-rate',
              },
            ]
              .map((item) => (
                <Card key={item.testId} className="p-4">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">
                    {item.label}
                  </div>
                  <div
                    className="mt-1 text-2xl font-bold text-ink"
                    data-testid={item.testId}
                  >
                    {item.value}
                  </div>
                </Card>
              ))}
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
            <Card className="p-4">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">Delivery volume by day</CardTitle>
                <Badge tone="neutral">Last {data.windowDays} day(s)</Badge>
              </div>
              <div
                className="mt-4 flex h-44 items-end gap-1 overflow-x-auto"
                data-testid="ops-trend"
              >
                {data.trend.map((point) => (
                  <div
                    key={point.date}
                    className="flex min-w-6 flex-1 flex-col items-center justify-end gap-1"
                    title={`${point.date}: ${point.total} total, ${point.sent} delivered, ${point.failed} failed`}
                  >
                    <div className="flex w-full flex-1 items-end justify-center">
                      <div className="flex w-full max-w-8 flex-col justify-end">
                        {point.failed > 0 && (
                          <div
                            className="w-full rounded-t bg-danger/70"
                            style={{
                              height: `${Math.max(2, Math.round((point.failed / maxTrend) * 120))}px`,
                            }}
                          />
                        )}
                        <div
                          className="w-full rounded-t bg-brand-500/80"
                          style={{
                            height: `${Math.max(point.total ? 3 : 0, Math.round((Math.max(0, point.sent) / maxTrend) * 120))}px`,
                          }}
                        />
                      </div>
                    </div>
                    <span className="text-[9px] text-ink-mute">{point.date.slice(5)}</span>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex items-center gap-4 text-[11px] text-ink-mute">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-brand-500/80" /> Delivered
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-danger/70" /> Failed
                </span>
              </div>
            </Card>

            <Card className="p-4">
              <CardTitle className="text-base">Channel performance</CardTitle>
              <div className="mt-3 overflow-x-auto" data-testid="ops-channel-table">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line text-[10px] uppercase tracking-wide text-ink-mute">
                    <tr>
                      <th className="py-2 pr-2">Channel</th>
                      <th className="py-2 pr-2 text-right">Total</th>
                      <th className="py-2 pr-2 text-right">Delivered</th>
                      <th className="py-2 pr-2 text-right">Failed</th>
                      <th className="py-2 pr-2 text-right">Pending</th>
                      <th className="py-2 text-right">Success</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {data.byChannel.map((row) => (
                      <tr key={row.channel}>
                        <td className="py-2 pr-2">
                          <Badge tone="info">{row.channel}</Badge>
                        </td>
                        <td className="py-2 pr-2 text-right">{row.total}</td>
                        <td className="py-2 pr-2 text-right text-emerald-700">{row.sent}</td>
                        <td className="py-2 pr-2 text-right text-danger">{row.failed}</td>
                        <td className="py-2 pr-2 text-right text-amber-700">{row.pending}</td>
                        <td className="py-2 text-right font-semibold">{row.successRate}%</td>
                      </tr>
                    ))}
                    {!data.byChannel.length && (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-ink-mute">
                          No delivery activity in this window.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card className="p-4">
              <CardTitle className="text-base">Top events</CardTitle>
              <ul className="mt-3 space-y-1.5 text-xs">
                {data.topEvents.slice(0, 8).map((row) => (
                  <li
                    key={row.event}
                    className="flex items-center justify-between gap-2 rounded-md border border-line px-2.5 py-1.5"
                  >
                    <span className="font-mono text-ink">{row.event}</span>
                    <span className="flex items-center gap-2 text-ink-soft">
                      <span>{row.count} total</span>
                      {row.failed > 0 && <Badge tone="danger">{row.failed} failed</Badge>}
                    </span>
                  </li>
                ))}
                {!data.topEvents.length && (
                  <li className="py-4 text-center text-ink-mute">No events in this window.</li>
                )}
              </ul>
            </Card>

            <Card className="p-4">
              <CardTitle className="text-base">
                {scope === 'platform' ? 'Top tenants by volume' : 'Category breakdown'}
              </CardTitle>
              {scope === 'platform' ? (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line text-[10px] uppercase tracking-wide text-ink-mute">
                      <tr>
                        <th className="py-2 pr-2">Tenant</th>
                        <th className="py-2 pr-2 text-right">Total</th>
                        <th className="py-2 pr-2 text-right">Delivered</th>
                        <th className="py-2 text-right">Failed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {(data.topCompanies || []).map((row) => (
                        <tr key={row.companyId}>
                          <td className="py-2 pr-2 font-mono">{row.companyId}</td>
                          <td className="py-2 pr-2 text-right">{row.total}</td>
                          <td className="py-2 pr-2 text-right text-emerald-700">{row.sent}</td>
                          <td className="py-2 text-right text-danger">{row.failed}</td>
                        </tr>
                      ))}
                      {!(data.topCompanies || []).length && (
                        <tr>
                          <td colSpan={4} className="py-6 text-center text-ink-mute">
                            No tenant volume in this window.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              ) : (
                <ul className="mt-3 space-y-1.5 text-xs">
                  {data.byCategory.slice(0, 8).map((row) => (
                    <li
                      key={row.category}
                      className="flex items-center justify-between gap-2 rounded-md border border-line px-2.5 py-1.5"
                    >
                      <span className="font-semibold text-ink">{row.category}</span>
                      <span className="flex items-center gap-2 text-ink-soft">
                        <span>{row.count} total</span>
                        {row.failed > 0 && <Badge tone="danger">{row.failed} failed</Badge>}
                      </span>
                    </li>
                  ))}
                  {!data.byCategory.length && (
                    <li className="py-4 text-center text-ink-mute">No categories in this window.</li>
                  )}
                </ul>
              )}
            </Card>
          </div>

          {data.recentFailures.length > 0 && (
            <Card className="p-4" data-testid="ops-recent-failures">
              <CardTitle className="text-base">Recent failures</CardTitle>
              <div className="mt-3 space-y-2">
                {data.recentFailures.map((row) => (
                  <div
                    key={row._id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/20 bg-danger/5 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="danger">{row.channel}</Badge>
                        <span className="font-semibold text-ink">{row.title}</span>
                        <span className="font-mono text-[11px] text-ink-soft">{row.event}</span>
                      </div>
                      <div className="mt-1 text-[11px] text-ink-soft">
                        {truncate(row.lastError || 'Delivery failed', 120)} - {formatDate(row.createdAt)}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={busyId === row._id}
                      onClick={() => void retryRow(row)}
                    >
                      Retry
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      )}

      <Card className="p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <CardTitle className="text-base">Delivery log</CardTitle>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor="ops-status-filter" className="field-label">
                Status
              </label>
              <select
                id="ops-status-filter"
                data-testid="ops-status-filter"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
                className="mt-1 h-9 rounded-md border border-line bg-surface px-2 text-xs"
              >
                <option value="">All statuses</option>
                <option value="pending">Pending</option>
                <option value="sent">Sent</option>
                <option value="failed">Failed</option>
                <option value="read">Read</option>
              </select>
            </div>
            <div>
              <label htmlFor="ops-channel-filter" className="field-label">
                Channel
              </label>
              <select
                id="ops-channel-filter"
                data-testid="ops-channel-filter"
                value={channel}
                onChange={(e) => {
                  setChannel(e.target.value);
                  setPage(1);
                }}
                className="mt-1 h-9 rounded-md border border-line bg-surface px-2 text-xs"
              >
                <option value="">All channels</option>
                {['in-app', 'email', 'sms', 'whatsapp', 'push'].map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-48">
              <label htmlFor="ops-search" className="field-label">
                Search
              </label>
              <input
                id="ops-search"
                data-testid="ops-search"
                value={searchDraft}
                onChange={(e) => setSearchDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') applyFilters();
                }}
                placeholder="Title, recipient, event or error"
                className="mt-1 h-9 w-full rounded-md border border-line bg-surface px-2 text-xs"
              />
            </div>
            <Button size="sm" onClick={applyFilters} data-testid="ops-apply-filters">
              Apply
            </Button>
            <Button size="sm" variant="ghost" onClick={resetFilters}>
              Reset
            </Button>
          </div>
        </div>

        {deliveries.error && (
          <div className="mt-3">
            <ErrorState error={deliveries.error} onRetry={() => void deliveries.refetch()} />
          </div>
        )}
        <div className="mt-3 overflow-x-auto" data-testid="ops-delivery-table">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line text-[10px] uppercase tracking-wide text-ink-mute">
              <tr>
                <th className="py-2 pr-3">When</th>
                <th className="py-2 pr-3">Event / category</th>
                <th className="py-2 pr-3">Channel</th>
                <th className="py-2 pr-3">Recipient</th>
                <th className="py-2 pr-3">Title</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Attempts</th>
                <th className="py-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((row) => (
                <tr key={row._id} data-testid="ops-delivery-row" data-status={row.status}>
                  <td className="whitespace-nowrap py-2 pr-3 text-ink-soft">
                    {formatDate(row.createdAt)}
                  </td>
                  <td className="py-2 pr-3">
                    <div className="font-mono text-ink">{row.event}</div>
                    <div className="text-[10px] text-ink-mute">
                      {String(row.data?.category || row.data?.templateKey || 'system')}
                    </div>
                  </td>
                  <td className="py-2 pr-3">
                    <Badge tone="info">{row.channel}</Badge>
                  </td>
                  <td className="max-w-44 truncate py-2 pr-3 text-ink-soft">
                    {truncate(row.to || row.userId || row.customerId || '(company feed)', 28)}
                  </td>
                  <td className="max-w-72 py-2 pr-3">
                    <div className="font-semibold text-ink">{truncate(row.title, 60)}</div>
                    {row.lastError && (
                      <div className="text-[10px] text-danger">{truncate(row.lastError, 80)}</div>
                    )}
                  </td>
                  <td className="py-2 pr-3">
                    <Badge tone={STATUS_TONES[row.status] || 'neutral'}>{row.status}</Badge>
                  </td>
                  <td className="py-2 pr-3 text-ink-soft">{row.attempts ?? 0}</td>
                  <td className="py-2">
                    {row.status === 'failed' || row.status === 'pending' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={busyId === row._id}
                        onClick={() => void retryRow(row)}
                        data-testid={`ops-retry-${row._id}`}
                      >
                        Retry
                      </Button>
                    ) : (
                      <span className="text-[11px] text-ink-mute">-</span>
                    )}
                  </td>
                </tr>
              ))}
              {!deliveries.isLoading && !rows.length && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-ink-mute">
                    No notifications match these filters.
                  </td>
                </tr>
              )}
              {deliveries.isLoading && !rows.length && (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-ink-mute">
                    Loading delivery log...
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {meta && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-soft">
            <span>
              Page {meta.page} of {Math.max(1, meta.pages)} - {meta.total} row(s)
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={page <= 1}
                onClick={() => setPage((prev) => Math.max(1, prev - 1))}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={page >= Math.max(1, meta.pages)}
                onClick={() => setPage((prev) => prev + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

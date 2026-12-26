import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import {
  newRidesSupportIdempotencyKey,
  ridesSupportApi,
  type RideSupportMetrics,
  type RideSupportTicket,
  type RideSupportTicketSummary,
} from '@/features/rides-admin/api/rides-support.api';
import {
  SUPPORT_CATEGORY_OPTIONS,
  SUPPORT_PRIORITY_OPTIONS,
  SUPPORT_STATUS_OPTIONS,
  buildSupportSlaBadge,
  formatSupportDuration,
  supportCategoryLabel,
  supportEscalationLabel,
  supportPriorityBadgeTone,
  supportRequesterLabel,
  supportStatusBadgeTone,
  supportStatusLabel,
  validateSupportEscalationReason,
  validateSupportReply,
} from '@/features/rides-admin/lib/rides-support-view';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

function formatDateTime(value?: string | null): string {
  if (!value) return 'n/a';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'n/a';
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function actorLabel(message: { senderType: string; senderId?: string }): string {
  const role =
    message.senderType === 'support'
      ? 'Support'
      : message.senderType === 'rider'
        ? 'Captain'
        : 'Customer';
  return message.senderId ? `${role} (${message.senderId})` : role;
}

/**
 * Local Rides admin support queue (P2.4): SLA-badged tenant queue, assignment,
 * status/priority updates, staff replies with waiting-on-customer pause, ticket
 * escalation and support metrics by category/tenant.
 */
export function RidesSupportPage() {
  const [queue, setQueue] = useState<RideSupportTicketSummary[]>([]);
  const [metrics, setMetrics] = useState<RideSupportMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [breachedFilter, setBreachedFilter] = useState('');

  const [selectedId, setSelectedId] = useState<string>('');
  const [detail, setDetail] = useState<RideSupportTicket | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusDraft, setStatusDraft] = useState('open');
  const [priorityDraft, setPriorityDraft] = useState('medium');
  const [assigneeDraft, setAssigneeDraft] = useState('');
  const [replyText, setReplyText] = useState('');
  const [requestInfo, setRequestInfo] = useState(false);
  const [escalationReason, setEscalationReason] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const loadQueue = useCallback(
    async (showSpinner = true) => {
      if (showSpinner) setRefreshing(true);
      try {
        const [rows, nextMetrics] = await Promise.all([
          ridesSupportApi.listQueue({
            ...(statusFilter ? { status: statusFilter } : {}),
            ...(categoryFilter ? { category: categoryFilter } : {}),
            ...(priorityFilter ? { priority: priorityFilter } : {}),
            ...(assigneeFilter.trim() ? { assignee: assigneeFilter.trim() } : {}),
            ...(breachedFilter ? { breached: breachedFilter } : {}),
            page: 1,
            limit: 50,
          }),
          ridesSupportApi.metrics(),
        ]);
        setQueue(Array.isArray(rows) ? rows : []);
        setMetrics(nextMetrics);
        setError(null);
      } catch (err) {
        setError(errorText(err));
      } finally {
        setRefreshing(false);
        setLoading(false);
      }
    },
    [statusFilter, categoryFilter, priorityFilter, assigneeFilter, breachedFilter],
  );

  useEffect(() => {
    void loadQueue(false);
  }, [loadQueue]);

  const openTicket = useCallback(async (ticketId: string) => {
    if (!ticketId) return;
    setSelectedId(ticketId);
    setDetailLoading(true);
    setError(null);
    try {
      const next = await ridesSupportApi.getTicket(ticketId);
      setDetail(next);
      setStatusDraft(next.status);
      setPriorityDraft(next.priority);
      setAssigneeDraft(next.assignee ?? '');
      setReplyText('');
      setRequestInfo(false);
      setEscalationReason('');
    } catch (err) {
      setDetail(null);
      setError(errorText(err));
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const refreshAll = async () => {
    await loadQueue(false);
    if (selectedId) await openTicket(selectedId);
  };

  const onApplyFilters = (event: FormEvent) => {
    event.preventDefault();
    void loadQueue();
  };

  const saveUpdate = async () => {
    if (!selectedId || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await ridesSupportApi.updateTicket(
        selectedId,
        {
          status: statusDraft,
          priority: priorityDraft,
          assignee: assigneeDraft.trim() ? assigneeDraft.trim() : null,
        },
        newRidesSupportIdempotencyKey('rides-support-update'),
      );
      setDetail(next);
      setStatusDraft(next.status);
      setPriorityDraft(next.priority);
      setAssigneeDraft(next.assignee ?? '');
      setNotice(`Ticket ${next.ticketId} updated (${supportStatusLabel(next.status)}).`);
      await loadQueue(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const sendReply = async () => {
    if (!selectedId || busy) return;
    const validation = validateSupportReply(replyText, 0);
    if (!validation.ok) {
      setError(validation.error ?? 'Invalid reply');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await ridesSupportApi.reply(
        selectedId,
        {
          text: replyText.trim(),
          ...(requestInfo ? { requestCustomerInfo: true } : {}),
        },
        newRidesSupportIdempotencyKey('rides-support-reply'),
      );
      setDetail(next);
      setStatusDraft(next.status);
      setPriorityDraft(next.priority);
      setAssigneeDraft(next.assignee ?? '');
      setReplyText('');
      setRequestInfo(false);
      setNotice(
        next.slaPaused
          ? `Reply sent; SLA paused while waiting on ${supportRequesterLabel(next).toLowerCase()}.`
          : `Reply sent. ${supportStatusLabel(next.status)}.`,
      );
      await loadQueue(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const escalate = async () => {
    if (!selectedId || busy) return;
    const validation = validateSupportEscalationReason(escalationReason);
    if (!validation.ok) {
      setError(validation.error ?? 'Invalid escalation reason');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await ridesSupportApi.escalate(
        selectedId,
        escalationReason.trim(),
        newRidesSupportIdempotencyKey('rides-support-escalate'),
      );
      setDetail(next);
      setStatusDraft(next.status);
      setEscalationReason('');
      setNotice(`Ticket ${next.ticketId} escalated (${supportEscalationLabel(next.escalationLevel)}).`);
      await loadQueue(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="rides-support-page" className="space-y-4">
      <PageHeader
        title="Rides support queue"
        description="SLA-badged captain/customer tickets, assignment, replies, escalations and metrics by tenant/category."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" loading={refreshing} onClick={() => void loadQueue()}>
              Refresh queue
            </Button>
          </div>
        }
      />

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

      {metrics ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
            <Card className="p-4">
              <CardDescription>Total tickets</CardDescription>
              <div className="mt-1 text-2xl font-extrabold tabular-nums text-ink">{metrics.totals.total}</div>
            </Card>
            <Card className="p-4">
              <CardDescription>Open</CardDescription>
              <div className="mt-1 text-2xl font-extrabold tabular-nums text-ink">{metrics.totals.open}</div>
            </Card>
            <Card className="p-4">
              <CardDescription>Resolved</CardDescription>
              <div className="mt-1 text-2xl font-extrabold tabular-nums text-ink">{metrics.totals.resolved}</div>
            </Card>
            <Card className="p-4">
              <CardDescription>SLA breaches</CardDescription>
              <div className="mt-1 text-2xl font-extrabold tabular-nums text-rose-700">{metrics.totals.slaBreaches}</div>
              <div className="text-[11px] text-ink-mute">
                FR {metrics.totals.firstResponseBreaches} · Res {metrics.totals.resolutionBreaches}
              </div>
            </Card>
            <Card className="p-4">
              <CardDescription>Avg first response</CardDescription>
              <div className="mt-1 text-2xl font-extrabold tabular-nums text-ink">
                {metrics.totals.avgFirstResponseMins}m
              </div>
            </Card>
            <Card className="p-4">
              <CardDescription>Avg resolution</CardDescription>
              <div className="mt-1 text-2xl font-extrabold tabular-nums text-ink">
                {formatSupportDuration(metrics.totals.avgResolutionMins * 60_000)}
              </div>
            </Card>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card className="overflow-hidden">
              <div className="border-b border-line px-4 py-3">
                <CardTitle>By category</CardTitle>
                <CardDescription>Ticket volume, open/resolved and SLA breaches per category.</CardDescription>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-ink-soft">
                  <thead className="bg-slate-50 text-[11px] uppercase text-ink-mute">
                    <tr>
                      <th className="p-2.5">Category</th>
                      <th className="p-2.5">Total</th>
                      <th className="p-2.5">Open</th>
                      <th className="p-2.5">Resolved</th>
                      <th className="p-2.5">Breached</th>
                      <th className="p-2.5">Avg FR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {metrics.byCategory.map((row) => (
                      <tr key={row.category}>
                        <td className="p-2.5 font-semibold text-ink">{supportCategoryLabel(row.category)}</td>
                        <td className="p-2.5 tabular-nums">{row.total}</td>
                        <td className="p-2.5 tabular-nums">{row.open}</td>
                        <td className="p-2.5 tabular-nums">{row.resolved}</td>
                        <td className="p-2.5 tabular-nums">{row.breached}</td>
                        <td className="p-2.5 tabular-nums">{row.avgFirstResponseMins}m</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card className="overflow-hidden">
              <div className="border-b border-line px-4 py-3">
                <CardTitle>By tenant</CardTitle>
                <CardDescription>Tenant-scoped team view; platform superadmin sees all tenants.</CardDescription>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs text-ink-soft">
                  <thead className="bg-slate-50 text-[11px] uppercase text-ink-mute">
                    <tr>
                      <th className="p-2.5">Tenant</th>
                      <th className="p-2.5">Total</th>
                      <th className="p-2.5">Open</th>
                      <th className="p-2.5">Resolved</th>
                      <th className="p-2.5">Escalated</th>
                      <th className="p-2.5">Breached</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {metrics.byTenant.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-ink-mute">
                          No tickets yet for this scope.
                        </td>
                      </tr>
                    ) : (
                      metrics.byTenant.map((row) => (
                        <tr key={row.companyId}>
                          <td className="p-2.5 font-mono font-semibold text-ink">{row.companyId}</td>
                          <td className="p-2.5 tabular-nums">{row.total}</td>
                          <td className="p-2.5 tabular-nums">{row.open}</td>
                          <td className="p-2.5 tabular-nums">{row.resolved}</td>
                          <td className="p-2.5 tabular-nums">{row.escalated}</td>
                          <td className="p-2.5 tabular-nums">{row.breached}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        </>
      ) : null}

      <Card className="p-4">
        <form onSubmit={onApplyFilters} className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-ink-mute">
            Status
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-10 rounded-md border border-line bg-surface px-2 text-xs text-ink"
            >
              <option value="">All</option>
              {SUPPORT_STATUS_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {supportStatusLabel(value)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-ink-mute">
            Category
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="h-10 rounded-md border border-line bg-surface px-2 text-xs text-ink"
            >
              <option value="">All</option>
              {SUPPORT_CATEGORY_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {supportCategoryLabel(value)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-ink-mute">
            Priority
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="h-10 rounded-md border border-line bg-surface px-2 text-xs text-ink"
            >
              <option value="">All</option>
              {SUPPORT_PRIORITY_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-ink-mute">
            Assignee
            <Input
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
              placeholder="agent id or unassigned"
              className="h-10 w-44 text-xs"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-semibold text-ink-mute">
            SLA
            <select
              value={breachedFilter}
              onChange={(e) => setBreachedFilter(e.target.value)}
              className="h-10 rounded-md border border-line bg-surface px-2 text-xs text-ink"
            >
              <option value="">Any</option>
              <option value="true">Breached only</option>
              <option value="false">Not breached</option>
            </select>
          </label>
          <Button type="submit" variant="secondary" loading={refreshing}>
            Apply filters
          </Button>
        </form>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <div>
              <CardTitle>Queue</CardTitle>
              <CardDescription>{queue.length} ticket(s) in this tenant scope.</CardDescription>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-ink-soft">
              <thead className="border-b border-line bg-slate-50 text-[11px] uppercase text-ink-mute">
                <tr>
                  <th className="p-3">Ticket</th>
                  <th className="p-3">Requester</th>
                  <th className="p-3">Subject</th>
                  <th className="p-3">SLA</th>
                  <th className="p-3">Assignee</th>
                  <th className="p-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-ink-mute">
                      Loading support queue...
                    </td>
                  </tr>
                ) : queue.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-ink-mute">
                      No support tickets match the current filters.
                    </td>
                  </tr>
                ) : (
                  queue.map((ticket) => {
                    const slaBadge = buildSupportSlaBadge(ticket, nowMs);
                    const selected = selectedId === ticket.ticketId;
                    return (
                      <tr
                        key={ticket.ticketId}
                        onClick={() => void openTicket(ticket.ticketId)}
                        className={`cursor-pointer align-top hover:bg-slate-50 ${selected ? 'bg-blue-50/60' : ''}`}
                        data-testid={`rides-support-row-${ticket.ticketId}`}
                      >
                        <td className="p-3 font-mono font-semibold text-ink">{ticket.ticketId}</td>
                        <td className="p-3">
                          <div className="font-semibold text-ink">{supportRequesterLabel(ticket)}</div>
                          {ticket.rideId ? (
                            <div className="font-mono text-[11px] text-ink-mute">{ticket.rideId}</div>
                          ) : null}
                        </td>
                        <td className="p-3">
                          <div className="font-semibold text-ink">{ticket.subject}</div>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            <Badge tone="neutral">{supportCategoryLabel(ticket.category)}</Badge>
                            <Badge tone={supportPriorityBadgeTone(ticket.priority)}>{ticket.priority}</Badge>
                            {ticket.escalationLevel > 0 ? (
                              <Badge tone="danger">L{ticket.escalationLevel}</Badge>
                            ) : null}
                          </div>
                        </td>
                        <td className="p-3">
                          <Badge tone={slaBadge.tone}>{slaBadge.label}</Badge>
                          <div className="mt-1 text-[11px] text-ink-mute">{slaBadge.detail}</div>
                        </td>
                        <td className="p-3">{ticket.assignee || 'Unassigned'}</td>
                        <td className="p-3">
                          <Badge tone={supportStatusBadgeTone(ticket.status)}>
                            {supportStatusLabel(ticket.status)}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="p-4">
          {detailLoading ? (
            <div className="p-8 text-center text-xs text-ink-mute">Loading ticket detail...</div>
          ) : !detail ? (
            <div className="p-8 text-center text-xs text-ink-mute">
              Select a ticket from the queue to view its SLA, timeline, messages and reply form.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line pb-3">
                <div>
                  <div className="font-mono text-xs font-bold text-ink-mute">{detail.ticketId}</div>
                  <h2 className="text-base font-bold text-ink">{detail.subject}</h2>
                  <p className="mt-1 text-xs text-ink-soft">
                    {supportRequesterLabel(detail)} · {supportCategoryLabel(detail.category)} · {detail.priority}
                    {detail.rideId ? ` · ride ${detail.rideId}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={supportStatusBadgeTone(detail.status)}>
                    {supportStatusLabel(detail.status)}
                  </Badge>
                  <Badge tone={buildSupportSlaBadge(detail, nowMs).tone}>
                    {buildSupportSlaBadge(detail, nowMs).label}
                  </Badge>
                </div>
              </div>

              <div className="grid gap-2 text-xs sm:grid-cols-2">
                <div className="rounded-lg border border-line bg-slate-50/70 p-2.5">
                  <div className="font-semibold text-ink">SLA</div>
                  <div className="mt-1 text-ink-soft">{buildSupportSlaBadge(detail, nowMs).detail}</div>
                  <div className="mt-1 text-[11px] text-ink-mute">
                    First response due {formatDateTime(detail.firstResponseDueAt)}
                    {detail.firstRespondedAt ? ` · met ${formatDateTime(detail.firstRespondedAt)}` : ''}
                  </div>
                  <div className="text-[11px] text-ink-mute">
                    Resolution due {formatDateTime(detail.resolutionDueAt)}
                    {detail.resolvedAt ? ` · resolved ${formatDateTime(detail.resolvedAt)}` : ''}
                  </div>
                  {detail.slaPausedTotalMs > 0 ? (
                    <div className="text-[11px] text-ink-mute">
                      Paused total {formatSupportDuration(detail.slaPausedTotalMs)}
                    </div>
                  ) : null}
                </div>
                <div className="rounded-lg border border-line bg-slate-50/70 p-2.5">
                  <div className="font-semibold text-ink">Escalation</div>
                  <div className="mt-1 text-ink-soft">{supportEscalationLabel(detail.escalationLevel)}</div>
                  {detail.escalationReason ? (
                    <div className="mt-1 text-[11px] text-ink-mute">{detail.escalationReason}</div>
                  ) : null}
                  {detail.reopenedCount > 0 ? (
                    <div className="mt-1 text-[11px] text-ink-mute">Reopened {detail.reopenedCount}x</div>
                  ) : null}
                </div>
              </div>

              <div className="rounded-lg border border-line p-3">
                <div className="text-xs font-bold text-ink">Description</div>
                <p className="mt-1 whitespace-pre-wrap text-xs text-ink-soft">{detail.description}</p>
              </div>

              <div className="rounded-lg border border-line p-3 space-y-2">
                <div className="text-xs font-bold text-ink">Assign / update ticket</div>
                <div className="grid gap-2 sm:grid-cols-3">
                  <select
                    value={statusDraft}
                    onChange={(e) => setStatusDraft(e.target.value)}
                    className="h-10 rounded-md border border-line bg-surface px-2 text-xs text-ink"
                    aria-label="Ticket status"
                  >
                    {SUPPORT_STATUS_OPTIONS.map((value) => (
                      <option key={value} value={value}>
                        {supportStatusLabel(value)}
                      </option>
                    ))}
                  </select>
                  <select
                    value={priorityDraft}
                    onChange={(e) => setPriorityDraft(e.target.value)}
                    className="h-10 rounded-md border border-line bg-surface px-2 text-xs text-ink"
                    aria-label="Ticket priority"
                  >
                    {SUPPORT_PRIORITY_OPTIONS.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                  <Input
                    value={assigneeDraft}
                    onChange={(e) => setAssigneeDraft(e.target.value)}
                    placeholder="Assignee (blank = unassigned)"
                    className="h-10 text-xs"
                    aria-label="Assignee"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy} onClick={() => void saveUpdate()}>
                    Save update
                  </Button>
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => void refreshAll()}>
                    Refresh ticket
                  </Button>
                </div>
              </div>

              <div className="rounded-lg border border-line p-3 space-y-2">
                <div className="text-xs font-bold text-ink">Messages ({detail.messages.length})</div>
                <div className="max-h-64 space-y-2 overflow-y-auto">
                  {detail.messages.map((message) => (
                    <div key={message.messageId} className="rounded-md border border-line bg-slate-50/70 p-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-mute">
                        <span className="font-semibold text-ink-soft">{actorLabel(message)}</span>
                        <span>{formatDateTime(message.createdAt)}</span>
                      </div>
                      {message.text ? (
                        <div className="mt-1 whitespace-pre-wrap text-ink">{message.text}</div>
                      ) : null}
                      {message.attachments.length > 0 ? (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {message.attachments.map((attachment) =>
                            attachment.url ? (
                              <a
                                key={attachment.attachmentId}
                                href={attachment.url}
                                target="_blank"
                                rel="noreferrer"
                                className="rounded border border-brand-200 bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-800 hover:underline"
                              >
                                {attachment.fileName} ({Math.max(1, Math.round(attachment.sizeBytes / 1024))} KB)
                              </a>
                            ) : (
                              <span
                                key={attachment.attachmentId}
                                className="rounded border border-line px-2 py-0.5 text-[11px] text-ink-mute"
                              >
                                {attachment.fileName}
                              </span>
                            ),
                          )}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
                <textarea
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  rows={3}
                  placeholder="Write a reply to the requester..."
                  className="w-full rounded-md border border-line bg-surface p-2 text-xs text-ink"
                />
                <label className="flex items-center gap-2 text-xs text-ink-soft">
                  <input
                    type="checkbox"
                    checked={requestInfo}
                    onChange={(e) => setRequestInfo(e.target.checked)}
                  />
                  Waiting on customer (pause SLA when policy allows)
                </label>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-ink-mute">{replyText.length}/4000</span>
                  <Button size="sm" disabled={busy || !replyText.trim()} onClick={() => void sendReply()}>
                    Send reply
                  </Button>
                </div>
              </div>

              <div className="rounded-lg border border-line p-3 space-y-2">
                <div className="text-xs font-bold text-ink">Escalate ticket</div>
                <div className="flex flex-wrap gap-2">
                  <Input
                    value={escalationReason}
                    onChange={(e) => setEscalationReason(e.target.value)}
                    placeholder="Escalation reason (3-1000 chars)"
                    className="min-w-48 flex-1 text-xs"
                    aria-label="Escalation reason"
                  />
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={busy || detail.status === 'resolved' || detail.status === 'closed'}
                    onClick={() => void escalate()}
                  >
                    Escalate
                  </Button>
                </div>
              </div>

              <div className="rounded-lg border border-line p-3">
                <div className="text-xs font-bold text-ink">Timeline ({detail.events.length})</div>
                <div className="mt-2 max-h-56 space-y-2 overflow-y-auto">
                  {detail.events.map((event) => (
                    <div key={event.eventId} className="flex items-start justify-between gap-2 text-xs">
                      <div>
                        <div className="font-semibold text-ink-soft">
                          {event.type.replace(/_/g, ' ')}
                          {event.fromStatus || event.toStatus
                            ? ` (${event.fromStatus ?? '-'} -> ${event.toStatus ?? '-'})`
                            : ''}
                        </div>
                        {event.text ? <div className="text-[11px] text-ink-mute">{event.text}</div> : null}
                      </div>
                      <div className="shrink-0 text-right text-[11px] text-ink-mute">
                        <div>{event.actorType}</div>
                        <div>{formatDateTime(event.createdAt)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

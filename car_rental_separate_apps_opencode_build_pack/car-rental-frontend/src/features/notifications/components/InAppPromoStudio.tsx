import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Copy, Pencil, Plus, Search, Send, Trash2, X } from 'lucide-react';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { useToast } from '@/shared/components/feedback/Toast';
import {
  inAppPromosApi,
  type InAppPromoTemplate,
} from '../api/inAppPromos.api';
import { InAppPromoEditorPanel } from './InAppPromoEditorPanel';
import { PromoScheduleModal } from './PromoScheduleModal';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function scheduleSummary(tpl: InAppPromoTemplate): string {
  const days = tpl.scheduleDays?.length
    ? tpl.scheduleDays.map((d) => DAY_LABELS[d]).join(', ')
    : 'Daily';
  const win = tpl.windowStart && tpl.windowEnd ? ` · ${tpl.windowStart}–${tpl.windowEnd}` : '';
  return `${days}${win}`;
}

export function InAppPromoStudio() {
  const toast = useToast();
  const qc = useQueryClient();

  const query = useQuery({
    queryKey: ['superadmin', 'in-app-promos'],
    queryFn: () => inAppPromosApi.list(),
    retry: false,
  });

  const logsQuery = useQuery({
    queryKey: ['superadmin', 'in-app-promos-logs'],
    queryFn: () => inAppPromosApi.broadcastLogs(20),
    retry: false,
  });

  const [mode, setMode] = useState<'list' | 'edit'>('list');
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Partial<InAppPromoTemplate>>({});
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'live' | 'draft'>('all');
  const [timerMode, setTimerMode] = useState<'flash' | 'delay'>('flash');
  const [timerMinutes, setTimerMinutes] = useState<number>(30);
  const [scheduleTpl, setScheduleTpl] = useState<InAppPromoTemplate | null>(null);
  const [busy, setBusy] = useState(false);

  const templates = query.data?.data || [];
  const broadcastLogs = logsQuery.data?.data || [];

  const filtered = templates.filter((tpl) => {
    if (statusFilter === 'live' && !tpl.active) return false;
    if (statusFilter === 'draft' && tpl.active) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        tpl.name.toLowerCase().includes(q) ||
        tpl.key.toLowerCase().includes(q) ||
        tpl.format.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const totals = templates.reduce(
    (acc, t) => ({
      views: acc.views + (t.metrics?.impressions ?? 0),
      clicks: acc.clicks + (t.metrics?.clicks ?? 0),
      claims: acc.claims + (t.metrics?.claims ?? 0),
      dismisses: acc.dismisses + (t.metrics?.dismisses ?? 0),
    }),
    { views: 0, clicks: 0, claims: 0, dismisses: 0 },
  );
  const overallCtr = totals.views > 0 ? ((totals.clicks / totals.views) * 100).toFixed(1) : '0.0';
  const winnerId =
    [...templates]
      .filter((t) => (t.metrics?.impressions ?? 0) > 0)
      .sort((a, b) => (b.metrics?.ctr ?? 0) - (a.metrics?.ctr ?? 0))[0]?._id ?? null;

  async function refresh() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['superadmin', 'in-app-promos'] }),
      qc.invalidateQueries({ queryKey: ['superadmin', 'in-app-promos-logs'] }),
    ]);
  }

  function openEdit(tpl: InAppPromoTemplate) {
    setCreating(false);
    setSelectedId(tpl._id);
    setDraft(tpl);
    setMode('edit');
  }

  function openCreate() {
    setCreating(true);
    setSelectedId(null);
    setDraft({
      key: '',
      name: '',
      format: 'bottom_sheet',
      audience: 'customer',
      title: '',
      body: '',
      ctaLabel: 'Book now',
      deepLink: '/book',
      couponCode: '',
      imageUrl: '',
      accentColor: '#0F766E',
      trigger: 'app_open',
      segmentFilter: [],
      priority: 100,
      cooldownHours: 24,
      maxImpressionsPerUser: 3,
      totalClaimsLimit: 0,
      scheduleDays: [],
      windowStart: '',
      windowEnd: '',
      timezone: 'Asia/Kolkata',
      interactiveConfig: {},
      active: false,
    });
    setMode('edit');
  }

  async function handleSeed() {
    setBusy(true);
    try {
      const res = await inAppPromosApi.seed();
      toast(`Seeded ${res.inserted} new templates (${res.total} total)`, 'ok');
      await refresh();
    } catch (e: any) {
      toast(e?.message || 'Seed failed', 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function handleSave() {
    if (!draft.name?.trim() || !draft.title?.trim()) {
      toast('Name and headline are required', 'danger');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name: draft.name,
        format: draft.format,
        title: draft.title,
        body: draft.body || '',
        ctaLabel: draft.ctaLabel || 'Book now',
        deepLink: draft.deepLink || '/book',
        couponCode: draft.couponCode || '',
        imageUrl: draft.imageUrl || '',
        accentColor: draft.accentColor || '#0F766E',
        trigger: draft.trigger || 'app_open',
        segmentFilter: draft.segmentFilter || [],
        priority: Number(draft.priority ?? 100),
        cooldownHours: Number(draft.cooldownHours ?? 24),
        maxImpressionsPerUser: Number(draft.maxImpressionsPerUser ?? 3),
        totalClaimsLimit: Number(draft.totalClaimsLimit ?? 0),
        interactiveConfig: draft.interactiveConfig || {},
        startsAt: draft.startsAt || null,
        endsAt: draft.endsAt || null,
        scheduleDays: draft.scheduleDays || [],
        windowStart: draft.windowStart || '',
        windowEnd: draft.windowEnd || '',
        timezone: draft.timezone || 'Asia/Kolkata',
      };
      if (creating) {
        const key = (draft.key || draft.name || '')
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9_]+/g, '_');
        if (!key) {
          toast('Unique key is required', 'danger');
          setBusy(false);
          return;
        }
        const res = await inAppPromosApi.create({ ...payload, key, active: false });
        toast('Template created', 'ok');
        await refresh();
        openEdit(res.data);
      } else if (selectedId) {
        await inAppPromosApi.update(selectedId, payload);
        toast('Changes saved', 'ok');
        await refresh();
      }
    } catch (e: any) {
      toast(e?.message || 'Save failed', 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggle(tpl: InAppPromoTemplate) {
    setBusy(true);
    try {
      const res = await inAppPromosApi.toggle(tpl._id, !tpl.active);
      toast(res.data.active ? 'Template published' : 'Template paused', 'ok');
      if (selectedId === tpl._id) setDraft(res.data);
      await refresh();
    } catch (e: any) {
      toast(e?.message || 'Toggle failed', 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function handleDuplicate(tpl: InAppPromoTemplate) {
    setBusy(true);
    try {
      const res = await inAppPromosApi.duplicate(tpl._id);
      toast('Duplicated as draft', 'ok');
      await refresh();
      openEdit(res.data);
    } catch (e: any) {
      toast(e?.message || 'Duplicate failed', 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(tpl: InAppPromoTemplate) {
    if (!window.confirm(`Delete "${tpl.name}"?`)) return;
    setBusy(true);
    try {
      await inAppPromosApi.remove(tpl._id);
      toast('Template deleted', 'ok');
      if (selectedId === tpl._id) setMode('list');
      await refresh();
    } catch (e: any) {
      toast(e?.message || 'Delete failed', 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSchedule(id: string, patch: Partial<InAppPromoTemplate>) {
    setBusy(true);
    try {
      await inAppPromosApi.update(id, patch);
      toast('Schedule saved', 'ok');
      await refresh();
    } catch (e: any) {
      toast(e?.message || 'Failed to save schedule', 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function handleBroadcast(
    id: string,
    dryRun: boolean,
    override?: { durationMinutes: number; delayMinutes: number },
  ) {
    setBusy(true);
    try {
      const clamped = Math.max(0, Math.min(120, Math.round(timerMinutes || 0)));
      const durationMinutes =
        override !== undefined ? override.durationMinutes : timerMode === 'flash' ? clamped : 0;
      const delayMinutes =
        override !== undefined ? override.delayMinutes : timerMode === 'delay' ? clamped : 0;
      const res = await inAppPromosApi.broadcast(id, {
        dryRun,
        durationMinutes,
        delayMinutes,
      });
      toast(
        dryRun
          ? `Dry run ready (${res.scope})`
          : res.scheduled
            ? `Scheduled in ${res.delayMinutes}m`
            : durationMinutes > 0
              ? `Live · auto-expires in ${res.durationMinutes}m`
              : `Broadcast sent (${res.scope})`,
        'ok',
      );
      await qc.invalidateQueries({ queryKey: ['superadmin', 'in-app-promos-logs'] });
    } catch (e: any) {
      toast(e?.message || 'Broadcast failed', 'danger');
    } finally {
      setBusy(false);
    }
  }

  if (query.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  if (query.isError) {
    return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  }

  const activeTpl = templates.find((t) => t._id === selectedId);

  return (
    <div className="space-y-4">
      {/* Compact KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          { label: 'Views', value: totals.views },
          { label: 'Clicks / copy', value: totals.clicks },
          { label: 'Claims', value: totals.claims },
          { label: 'Dismisses', value: totals.dismisses },
          { label: 'Avg CTR', value: `${overallCtr}%` },
        ].map((kpi) => (
          <Card key={kpi.label}>
            <div className="text-[11px] font-medium text-neutral-500">{kpi.label}</div>
            <div className="mt-1 text-xl font-semibold tabular-nums text-neutral-900">
              {kpi.value}
            </div>
          </Card>
        ))}
      </div>

      {/* Main Templates Table Card */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Mobile promo templates</CardTitle>
            <p className="mt-0.5 text-xs text-neutral-500">
              {templates.length} templates · Click Edit to open the split builder & live phone preview.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={handleSeed} disabled={busy}>
              Seed 10
            </Button>
            <Button onClick={openCreate} disabled={busy}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              New template
            </Button>
          </div>
        </div>

        {/* Toolbar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-neutral-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, key, format..."
              className="h-9 w-full rounded-lg border border-neutral-200 bg-neutral-50 pl-8 pr-3 text-xs text-neutral-900 focus:border-neutral-900 focus:bg-white focus:outline-none"
            />
          </div>
          <div className="flex gap-1 rounded-lg bg-neutral-100 p-0.5">
            {(['all', 'live', 'draft'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-md px-3 py-1 text-xs font-medium capitalize transition ${
                  statusFilter === st ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-600'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        {/* Dense Table */}
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-neutral-200 text-[11px] font-medium text-neutral-500">
              <tr>
                <th className="py-2.5 pr-3">Template</th>
                <th className="py-2.5 pr-3">Format</th>
                <th className="py-2.5 pr-3">Trigger</th>
                <th className="py-2.5 pr-3">Schedule</th>
                <th className="py-2.5 pr-3 text-right">Views</th>
                <th className="py-2.5 pr-3 text-right">CTR</th>
                <th className="py-2.5 pr-3">Status</th>
                <th className="py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-neutral-500">
                    No templates match this filter.
                  </td>
                </tr>
              ) : (
                filtered.map((tpl) => (
                  <tr key={tpl._id} className="transition hover:bg-neutral-50/80">
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2.5">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: tpl.accentColor || '#0F766E' }}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-semibold text-neutral-900">
                            <span className="truncate">{tpl.name}</span>
                            {tpl._id === winnerId && <Badge tone="info">Top CTR</Badge>}
                          </div>
                          <div className="truncate font-mono text-[10px] text-neutral-400">
                            {tpl.key}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-neutral-600">
                      {tpl.format.replace(/_/g, ' ')}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-neutral-600">
                      {tpl.trigger.replace(/_/g, ' ')}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-neutral-500">
                      {scheduleSummary(tpl)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums text-neutral-700">
                      {tpl.metrics?.impressions ?? 0}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums font-medium text-neutral-900">
                      {tpl.metrics?.ctr ?? 0}%
                    </td>
                    <td className="py-2.5 pr-3">
                      <button
                        type="button"
                        onClick={() => handleToggle(tpl)}
                        disabled={busy}
                        title="Toggle Live / Draft"
                      >
                        <Badge tone={tpl.active ? 'ok' : 'neutral'}>
                          {tpl.active ? 'Live' : 'Draft'}
                        </Badge>
                      </button>
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(tpl)}
                          title="Edit"
                          className="rounded-md p-1.5 text-neutral-600 hover:bg-neutral-200 hover:text-neutral-900"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setScheduleTpl(tpl)}
                          title="Schedule & timer send"
                          className="rounded-md p-1.5 text-neutral-600 hover:bg-blue-50 hover:text-blue-700"
                        >
                          <CalendarClock className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleBroadcast(tpl._id, false)}
                          disabled={busy}
                          title="Broadcast live now"
                          className="rounded-md p-1.5 text-neutral-600 hover:bg-emerald-50 hover:text-emerald-700"
                        >
                          <Send className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicate(tpl)}
                          disabled={busy}
                          title="Duplicate"
                          className="rounded-md p-1.5 text-neutral-600 hover:bg-neutral-200 hover:text-neutral-900"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(tpl)}
                          disabled={busy}
                          title="Delete"
                          className="rounded-md p-1.5 text-neutral-500 hover:bg-red-50 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Broadcast Audit Log */}
      <Card>
        <CardTitle>Broadcast audit log</CardTitle>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-neutral-200 text-[11px] font-medium text-neutral-500">
              <tr>
                <th className="py-2 pr-3">Sent</th>
                <th className="py-2 pr-3">Template</th>
                <th className="py-2 pr-3">Format</th>
                <th className="py-2 pr-3">Mode</th>
                <th className="py-2 pr-3">Scope</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {broadcastLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-neutral-500">
                    No broadcasts recorded yet.
                  </td>
                </tr>
              ) : (
                broadcastLogs.map((log) => (
                  <tr key={log._id}>
                    <td className="py-2 pr-3 whitespace-nowrap tabular-nums text-neutral-500">
                      {log.createdAt
                        ? new Date(log.createdAt).toLocaleString(undefined, {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })
                        : '-'}
                    </td>
                    <td className="py-2 pr-3 font-medium text-neutral-900">
                      {log.templateName || log.templateKey}
                    </td>
                    <td className="py-2 pr-3 text-neutral-600">{log.format}</td>
                    <td className="py-2 pr-3 text-neutral-600">
                      {log.delayMinutes > 0
                        ? `Delay ${log.delayMinutes}m`
                        : log.durationMinutes > 0
                          ? `Flash ${log.durationMinutes}m`
                          : 'Instant'}
                    </td>
                    <td className="py-2 pr-3 text-neutral-500">{log.scope}</td>
                    <td className="py-2">
                      <Badge tone={log.dryRun ? 'warn' : 'ok'}>
                        {log.dryRun ? 'Dry run' : 'Sent'}
                      </Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Add / Edit Modal (keeps table visible underneath) */}
      {mode === 'edit' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/50 p-4 backdrop-blur-[2px]">
          <div className="absolute inset-0" onClick={() => setMode('list')} />
          <div className="relative z-10 flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-neutral-50 shadow-2xl">
            <button
              type="button"
              onClick={() => setMode('list')}
              aria-label="Close editor"
              className="absolute right-3 top-3 z-20 rounded-lg bg-white p-1.5 text-neutral-500 shadow-sm ring-1 ring-neutral-200 hover:bg-neutral-100 hover:text-neutral-900"
            >
              <X className="h-4 w-4" />
            </button>
            <div className="overflow-y-auto p-4 sm:p-5">
              <InAppPromoEditorPanel
                creating={creating}
                draft={draft}
                setDraft={setDraft}
                busy={busy}
                timerMode={timerMode}
                setTimerMode={setTimerMode}
                timerMinutes={timerMinutes}
                setTimerMinutes={setTimerMinutes}
                onBack={() => setMode('list')}
                onSave={handleSave}
                onToggle={() => activeTpl && handleToggle(activeTpl)}
                onDuplicate={() => activeTpl && handleDuplicate(activeTpl)}
                onDelete={() => activeTpl && handleDelete(activeTpl)}
                onBroadcast={(dryRun) => selectedId && handleBroadcast(selectedId, dryRun)}
              />
            </div>
          </div>
        </div>
      )}

      {/* Dedicated Schedule & Instant Timer Modal */}
      <PromoScheduleModal
        template={scheduleTpl}
        busy={busy}
        onClose={() => setScheduleTpl(null)}
        onSaveSchedule={handleSaveSchedule}
        onBroadcast={async (id, opts) => {
          await handleBroadcast(id, opts.dryRun, {
            durationMinutes: opts.durationMinutes,
            delayMinutes: opts.delayMinutes,
          });
        }}
      />
    </div>
  );
}

import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  useCancelFollowUp,
  useCompleteFollowUp,
  useFollowUpBoard,
  useFollowUps,
  useRescheduleFollowUp,
  useStaffMap,
} from '@/features/leads/hooks/useLeads';
import { useCan } from '@/app/permissions';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { useBranchStore } from '@/app/branch-store';
import { useToast } from '@/shared/components/feedback/Toast';
import {
  FOLLOWUP_OUTCOME_LABELS,
  nextLeadStatuses,
  type FollowUpBoardItem,
  type FollowUpBucket,
  type FollowUpOutcome,
} from '@/features/leads/types';

function relativeDue(dueAt: string): string {
  const diff = new Date(dueAt).getTime() - Date.now();
  const abs = Math.abs(diff);
  const mins = Math.round(abs / 60000);
  const hrs = Math.round(abs / 3600000);
  const days = Math.round(abs / 86400000);
  const span = mins < 60 ? `${mins}m` : hrs < 48 ? `${hrs}h` : `${days}d`;
  return diff < 0 ? `${span} overdue` : `due in ${span}`;
}

const BUCKET_META: Record<FollowUpBucket, { label: string; tone: 'danger' | 'warn' | 'info' }> = {
  overdue: { label: 'Overdue', tone: 'danger' },
  today: { label: 'Due today', tone: 'warn' },
  upcoming: { label: 'Upcoming', tone: 'info' },
};

const STAGE_ORDER = ['New', 'Contacted', 'Qualified', 'Quote Sent', 'Negotiation', 'Confirmed'];
const TERMINAL_STAGES = ['Lost', 'Cancelled'];

function CompleteDialog({
  item,
  onClose,
}: {
  item: FollowUpBoardItem;
  onClose: () => void;
}) {
  const toast = useToast();
  const { mutate: complete, isPending } = useCompleteFollowUp();
  const { data: history } = useFollowUps(item.lead?._id);
  const [outcome, setOutcome] = useState<FollowUpOutcome | ''>('');
  const [note, setNote] = useState('');
  const [nextDue, setNextDue] = useState('');
  const [moveTo, setMoveTo] = useState('');
  const [ackBackward, setAckBackward] = useState(false);
  const stageOptions = item.lead ? nextLeadStatuses(item.lead.status) : [];

  const prevOutcomes = (history ?? [])
    .filter((f) => f.status === 'completed' && (f.outcome || f.resultNote))
    .sort((a, b) => new Date(b.completedAt ?? b.dueAt).getTime() - new Date(a.completedAt ?? a.dueAt).getTime())
    .slice(0, 3);

  // Backward / terminal detection against pipeline order.
  const currentIdx = item.lead ? STAGE_ORDER.indexOf(item.lead.status) : -1;
  const targetIdx = moveTo ? STAGE_ORDER.indexOf(moveTo) : -1;
  const isTerminalMove = moveTo ? TERMINAL_STAGES.includes(moveTo) : false;
  const isBackwardMove = moveTo && currentIdx >= 0 && targetIdx >= 0 ? targetIdx < currentIdx : false;
  const needsAck = Boolean(moveTo) && (isBackwardMove || isTerminalMove);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!outcome) {
      toast('Pick a call outcome first', 'danger');
      return;
    }
    if (needsAck && !ackBackward) {
      toast('Please confirm the stage warning below first', 'danger');
      return;
    }
    complete(
      {
        id: item._id,
        input: {
          outcome,
          note: note || undefined,
          nextDueAt: nextDue ? new Date(nextDue).toISOString() : undefined,
          moveToStatus: moveTo || undefined,
        },
      },
      { onSuccess: onClose },
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="w-full max-w-lg rounded-2xl border border-line bg-white p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
          <div>
            <h2 className="text-base font-bold">Record follow-up outcome</h2>
            <p className="text-xs text-ink-mute mt-0.5">
              {item.lead ? `${item.lead.leadNumber} · ${item.lead.name} · ${item.lead.phone}` : 'Lead removed'}
              {' · '}Stage: {item.lead?.status ?? '—'}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-ink-mute hover:text-ink" aria-label="Close">
            ✕
          </button>
        </div>
        {prevOutcomes.length > 0 ? (
          <div className="rounded-xl border border-line bg-slate-50 p-3 space-y-1.5">
            <p className="text-[11px] font-extrabold uppercase tracking-wide text-ink-mute">
              Previous outcomes for this lead
            </p>
            {prevOutcomes.map((h) => (
              <p key={h._id} className="text-xs text-ink-soft">
                <span className="font-bold text-ink">
                  {h.outcome ? String(h.outcome).replace(/-/g, ' ') : 'No outcome'}
                </span>
                {h.resultNote ? ` — ${h.resultNote}` : ''}
                <span className="text-ink-mute"> ({new Date(h.completedAt ?? h.dueAt).toLocaleString()})</span>
              </p>
            ))}
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-line bg-slate-50 px-3 py-2 text-xs text-ink-mute">
            First recorded outcome for this lead — it will appear here next time.
          </p>
        )}
        <form onSubmit={submit} className="space-y-4">
          <div>
            <span className="field-label">Call outcome *</span>
            <div className="grid grid-cols-2 gap-1.5 mt-1">
              {(Object.keys(FOLLOWUP_OUTCOME_LABELS) as FollowUpOutcome[]).map((o) => (
                <button
                  key={o}
                  type="button"
                  onClick={() => setOutcome(o)}
                  className={`rounded-lg border px-2.5 py-2 text-left text-xs font-semibold transition ${
                    outcome === o
                      ? 'border-brand-600 bg-brand-50 text-brand-700'
                      : 'border-line bg-white text-ink-soft hover:border-ink-mute'
                  }`}
                >
                  {FOLLOWUP_OUTCOME_LABELS[o]}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label htmlFor="fu-result" className="field-label">
              What did the customer say?
            </label>
            <Textarea
              id="fu-result"
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Asked for Innova quote for 12th, budget ₹9k. Send revised quote on WhatsApp."
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="fu-next" className="field-label">
                Next follow-up (optional)
              </label>
              <Input id="fu-next" type="datetime-local" value={nextDue} onChange={(e) => setNextDue(e.target.value)} />
            </div>
            <div>
              <label htmlFor="fu-stage" className="field-label">
                Move lead stage (optional)
              </label>
              <Select
                id="fu-stage"
                value={moveTo}
                options={[{ value: '', label: 'Keep current stage' }, ...stageOptions.map((s) => ({ value: s, label: s }))]}
                onChange={(v) => {
                  setMoveTo(v);
                  setAckBackward(false);
                }}
              />
            </div>
          </div>
          {needsAck && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2">
              <p className="text-xs font-bold text-amber-900">
                {isTerminalMove && !isBackwardMove
                  ? `⚠️ This will CLOSE the lead as “${moveTo}”. The card leaves the working pipeline.`
                  : `⚠️ You are moving BACKWARD from “${item.lead?.status}” to “${moveTo}”. Are you sure?`}
              </p>
              <label className="flex items-center gap-2 text-xs font-semibold text-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ackBackward}
                  onChange={(e) => setAckBackward(e.target.checked)}
                  className="h-4 w-4 accent-amber-600"
                />
                Yes, I understand — apply this stage move
              </label>
            </div>
          )}
          <p className="text-[11px] text-ink-mute">
            Completing updates the lead timeline, last-contacted time and stage in one step — pipeline stays in sync.
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={isPending} disabled={!outcome}>
              Save outcome
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function RescheduleDialog({ item, onClose }: { item: FollowUpBoardItem; onClose: () => void }) {
  const { mutate: reschedule, isPending } = useRescheduleFollowUp();
  const [due, setDue] = useState('');
  const [note, setNote] = useState(item.note ?? '');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-2xl border border-line bg-white p-6 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
          <div>
            <h2 className="text-base font-bold">Reschedule follow-up</h2>
            <p className="text-xs text-ink-mute mt-0.5">
              {item.lead ? `${item.lead.leadNumber} · ${item.lead.name}` : 'Lead removed'} · currently {new Date(item.dueAt).toLocaleString()}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-ink-mute hover:text-ink" aria-label="Close">
            ✕
          </button>
        </div>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!due) return;
            reschedule(
              { id: item._id, dueAt: new Date(due).toISOString(), note: note || undefined },
              { onSuccess: onClose },
            );
          }}
        >
          <div>
            <label htmlFor="fu-re-due" className="field-label">
              New date & time *
            </label>
            <Input id="fu-re-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
          </div>
          <div>
            <label htmlFor="fu-re-note" className="field-label">
              Note
            </label>
            <Textarea id="fu-re-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={isPending} disabled={!due}>
              Reschedule
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function FollowUpsPage() {
  const can = useCan();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();
  const { data, isLoading, error, refetch } = useFollowUpBoard();
  const { mutate: cancel, isPending: cancelling } = useCancelFollowUp();
  const staffMap = useStaffMap();
  const canEdit = can('leads.edit');

  const [bucket, setBucket] = useState<'all' | FollowUpBucket>('all');
  const [search, setSearch] = useState('');
  const [completing, setCompleting] = useState<FollowUpBoardItem | null>(null);
  const [rescheduling, setRescheduling] = useState<FollowUpBoardItem | null>(null);

  const items = useMemo(() => {
    let list = data?.items ?? [];
    if (activeBranchId !== 'all') {
      list = list.filter((f) => {
        const b = f.lead?.branchId;
        if (b) return b.toLowerCase() === activeBranchId.toLowerCase();
        return false;
      });
    }
    if (bucket !== 'all') list = list.filter((f) => f.bucket === bucket);
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((f) =>
        [f.lead?.leadNumber, f.lead?.name, f.lead?.phone, f.note].filter(Boolean).join(' ').toLowerCase().includes(q),
      );
    }
    return list;
  }, [data, activeBranchId, bucket, search]);

  if (!can('leads.view')) return <AccessDenied permission="leads.view" />;

  const summary = data?.summary ?? { overdue: 0, today: 0, upcoming: 0, completedToday: 0, total: 0 };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Follow-ups"
        description={`Call outcomes drive lead stages — Active Hub: ${activeBranchName}`}
        actions={
          <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
            📍 Hub: {activeBranchName}
          </span>
        }
      />

      {isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {(
              [
                { key: 'overdue', label: 'Overdue', value: summary.overdue, cls: 'border-danger/30 bg-danger/5 text-danger' },
                { key: 'today', label: 'Due today', value: summary.today, cls: 'border-warn/30 bg-warn/5 text-warn' },
                { key: 'upcoming', label: 'Upcoming', value: summary.upcoming, cls: 'border-info/30 bg-info/5 text-info' },
                { key: 'done', label: 'Done today', value: summary.completedToday, cls: 'border-ok/30 bg-ok/5 text-ok' },
              ] as const
            ).map((s) => (
              <div key={s.key} className={`rounded-xl border bg-surface p-3 shadow-card ${s.cls}`}>
                <div className="text-2xl font-extrabold">{s.value}</div>
                <div className="text-xs font-semibold">{s.label}</div>
              </div>
            ))}
          </div>

          <Card>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1 rounded-lg bg-ink-mute/10 p-1">
                {(['all', 'overdue', 'today', 'upcoming'] as const).map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setBucket(b)}
                    className={`rounded-md px-3 py-1.5 text-xs font-bold transition ${
                      bucket === b ? 'bg-white text-ink shadow' : 'text-ink-mute hover:text-ink'
                    }`}
                  >
                    {b === 'all' ? `All (${summary.total})` : `${BUCKET_META[b].label} (${summary[b]})`}
                  </button>
                ))}
              </div>
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search lead no, name, phone…"
                className="max-w-xs"
              />
              <span className="ml-auto text-[11px] text-ink-mute">
                City scope: {activeCity} · Completing a follow-up updates stage + timeline automatically.
              </span>
            </div>
          </Card>

          {items.length === 0 ? (
            <EmptyState
              title={bucket === 'all' ? 'All caught up' : `No ${BUCKET_META[bucket as FollowUpBucket].label.toLowerCase()} follow-ups`}
              description="No pending follow-ups match the selected hub and filters."
            />
          ) : (
            <Card>
              <CardTitle>
                {bucket === 'all' ? 'Due queue' : BUCKET_META[bucket as FollowUpBucket].label} ({items.length})
              </CardTitle>
              <ul className="mt-3 space-y-3">
                {items.map((f) => {
                  const m = BUCKET_META[f.bucket];
                  return (
                    <li key={f._id} className="rounded-xl border border-line bg-white p-4 shadow-card space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={m.tone}>
                          {m.label} · {relativeDue(f.dueAt)}
                        </Badge>
                        {f.lead && <StatusBadge status={f.lead.status} />}
                        {f.lead && <Badge tone={f.lead.priority === 'urgent' ? 'danger' : 'neutral'}>{f.lead.priority}</Badge>}
                        <span className="text-[11px] font-semibold text-ink-mute">Attempt #{f.attemptCount}</span>
                        <span className="ml-auto text-xs font-semibold text-ink-mute">
                          {new Date(f.dueAt).toLocaleString()}
                        </span>
                      </div>

                      {f.lead ? (
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                          <Link
                            to={`/admin/leads/${f.lead._id}`}
                            className="text-sm font-extrabold text-brand-700 hover:underline"
                          >
                            {f.lead.leadNumber}
                          </Link>
                          <span className="text-sm font-semibold">{f.lead.name}</span>
                          <a href={`tel:${f.lead.phone}`} className="text-sm font-mono text-brand-700 hover:underline">
                            📞 {f.lead.phone}
                          </a>
                          {(f.lead.pickup || f.lead.drop) && (
                            <span className="text-xs text-ink-mute">
                              {[f.lead.pickup, f.lead.drop].filter(Boolean).join(' → ')}
                            </span>
                          )}
                          {f.lead.assignedUserId && (
                            <span className="text-[11px] text-ink-mute">
                              Owner: {staffMap.get(f.lead.assignedUserId) ?? f.lead.assignedUserId.slice(-6)}
                            </span>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-danger">Linked lead was deleted.</p>
                      )}

                      {f.note && (
                        <p className="rounded-lg bg-ink-mute/10 px-3 py-2 text-xs text-ink-soft">
                          <span className="font-bold">To discuss: </span>
                          {f.note}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5">
                        {canEdit && (
                          <Button size="sm" onClick={() => setCompleting(f)}>
                            ✓ Record outcome
                          </Button>
                        )}
                        {canEdit && (
                          <Button variant="secondary" size="sm" onClick={() => setRescheduling(f)}>
                            Reschedule
                          </Button>
                        )}
                        {canEdit && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={cancelling}
                            onClick={() => {
                              if (confirm('Cancel this follow-up? The lead stage stays unchanged.')) cancel(f._id);
                            }}
                          >
                            Cancel
                          </Button>
                        )}
                        <span className="ml-auto" />
                        <Link to={`/admin/leads/${f.leadId}`}>
                          <Button variant="secondary" size="sm">
                            Open lead →
                          </Button>
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </>
      )}

      {completing && <CompleteDialog item={completing} onClose={() => setCompleting(null)} />}
      {rescheduling && <RescheduleDialog item={rescheduling} onClose={() => setRescheduling(null)} />}
    </div>
  );
}

import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';
import { Icon } from '@/shared/components/ui/Icon';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { inr } from '@/lib/format';
import { useCan } from '@/app/permissions';
import { BookingTimelineDrawer } from '../components/BookingTimelineDrawer';
import { AssignmentImpactModal } from '../components/AssignmentImpactModal';

type SectionKey =
  | 'unassigned'
  | 'atRisk'
  | 'overdueReturns'
  | 'paymentPending'
  | 'documentsExpiring';

interface CommandItem {
  bookingId?: string;
  id?: string;
  bookingNumber?: string;
  status?: string;
  scheduledAt?: string;
  customer?: { name?: string; phone?: string } | null;
  reason: string;
  priority?: 'critical' | 'high' | 'normal';
  name?: string;
  document?: string;
  daysLeft?: number;
  action?: { label: string; to: string };
  secondary?: { label: string; kind: string; bookingId: string };
}

interface CommandCenter {
  generatedAt: string;
  counts: Record<SectionKey, number> & Record<string, number>;
  sections: Record<SectionKey, CommandItem[]>;
  digest: {
    newLeads: number;
    newBookings: number;
    completedBookings: number;
    cancelledBookings: number;
    paymentsReceived: number;
    revenueReceived: number;
  };
}

const SECTIONS: Array<{
  key: SectionKey;
  label: string;
  hint: string;
  icon: string;
  tone: 'warn' | 'danger' | 'info' | 'brand' | 'ok';
}> = [
  { key: 'unassigned', label: 'Unassigned', hint: 'No vehicle or driver yet', icon: 'booking', tone: 'warn' },
  { key: 'atRisk', label: 'At risk', hint: 'Pickup soon or money unresolved', icon: 'bell', tone: 'danger' },
  { key: 'overdueReturns', label: 'Overdue returns', hint: 'Trip past its window', icon: 'reports', tone: 'danger' },
  { key: 'paymentPending', label: 'Payment pending', hint: 'Outstanding balance', icon: 'finance', tone: 'info' },
  { key: 'documentsExpiring', label: 'Documents expiring', hint: 'Next 30 days', icon: 'fleet', tone: 'brand' },
];

function relativeTime(value?: string) {
  if (!value) return '—';
  const at = new Date(value).getTime();
  if (!Number.isFinite(at)) return '—';
  const diff = at - Date.now();
  const mins = Math.round(diff / 60_000);
  if (Math.abs(mins) < 60) return mins >= 0 ? `in ${mins}m` : `${Math.abs(mins)}m ago`;
  const hours = Math.round(mins / 60);
  if (Math.abs(hours) < 24) return hours >= 0 ? `in ${hours}h` : `${Math.abs(hours)}h ago`;
  const days = Math.round(hours / 24);
  return days >= 0 ? `in ${days}d` : `${Math.abs(days)}d ago`;
}

function PriorityDot({ priority }: { priority?: string }) {
  const color =
    priority === 'critical'
      ? 'bg-danger'
      : priority === 'high'
        ? 'bg-warn'
        : 'bg-ink-mute/60';
  return <span className={`h-2 w-2 shrink-0 rounded-full ${color}`} aria-hidden="true" />;
}

export function CommandCenterPage() {
  const navigate = useNavigate();
  const can = useCan();
  const canAssign = can('drivers.assign');
  const [filter, setFilter] = useState<SectionKey | 'all'>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [timelineId, setTimelineId] = useState<string | null>(null);
  const [impactId, setImpactId] = useState<string | null>(null);

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['ops', 'command-center'],
    queryFn: () => api<CommandCenter>('/ops/command-center'),
    refetchInterval: 20_000,
  });

  const visible = useMemo(() => {
    if (!data) return [];
    if (filter === 'all') {
      return SECTIONS.flatMap((section) =>
        data.sections[section.key].map((item) => ({ ...item, section: section.key })),
      );
    }
    return data.sections[filter].map((item) => ({ ...item, section: filter }));
  }, [data, filter]);

  const toggle = (id?: string) => {
    if (!id) return;
    setSelected((prev) => (prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id]));
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Command Center"
        description="One live queue for everything that can break a trip today."
        actions={
          <>
            <span className="flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink-soft">
              <span className={`h-2 w-2 rounded-full ${isFetching ? 'bg-warn' : 'bg-ok'} animate-pulse`} />
              {isFetching ? 'Syncing' : 'Live'}
            </span>
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              Refresh
            </Button>
          </>
        }
      />

      {error && <ErrorState error={error} />}
      {isLoading && <Card><p className="text-sm text-ink-soft">Building today’s operational picture…</p></Card>}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {SECTIONS.map((section) => {
              const active = filter === section.key;
              return (
                <button
                  key={section.key}
                  type="button"
                  onClick={() => setFilter(active ? 'all' : section.key)}
                  className={`group rounded-2xl border p-3.5 text-left transition-all ${
                    active
                      ? 'border-brand-500 bg-brand-50/70 shadow-sm'
                      : 'border-line bg-surface hover:border-brand-300 hover:shadow-sm'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-ink-mute">
                      {section.label}
                    </span>
                    <Icon name={section.icon} className="h-4 w-4 text-brand-600" />
                  </div>
                  <p className="mt-2 text-2xl font-black text-ink">{data.counts[section.key] ?? 0}</p>
                  <p className="mt-0.5 text-[10px] leading-tight text-ink-mute">{section.hint}</p>
                </button>
              );
            })}
          </div>

          <div className="grid gap-3 lg:grid-cols-[1fr_20rem]">
            <Card className="p-0 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFilter('all')}
                    className={`rounded-full px-3 py-1 text-xs font-bold ${
                      filter === 'all' ? 'bg-brand-600 text-white' : 'bg-surface-soft text-ink-soft'
                    }`}
                  >
                    All ({Object.values(data.counts).reduce((n, v) => n + Number(v || 0), 0)})
                  </button>
                  {SECTIONS.map((section) => (
                    <button
                      key={section.key}
                      type="button"
                      onClick={() => setFilter(section.key)}
                      className={`rounded-full px-3 py-1 text-xs font-bold ${
                        filter === section.key ? 'bg-brand-600 text-white' : 'bg-surface-soft text-ink-soft'
                      }`}
                    >
                      {section.label} ({data.counts[section.key] ?? 0})
                    </button>
                  ))}
                </div>
                <span className="text-[11px] text-ink-mute">
                  Updated {new Date(data.generatedAt).toLocaleTimeString()}
                </span>
              </div>

              {selected.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-brand-100 bg-brand-50/60 px-4 py-2">
                  <span className="text-xs font-bold text-brand-800">{selected.length} selected</span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => navigate(`/admin/dispatch?ids=${selected.join(',')}`)}
                    >
                      Open in dispatch
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setSelected([])}>
                      Clear
                    </Button>
                  </div>
                </div>
              )}

              {!visible.length ? (
                <div className="p-6">
                  <EmptyState title="All clear" description="Nothing in this queue needs attention right now." />
                </div>
              ) : (
                <ul className="divide-y divide-line">
                  {visible.map((item) => {
                    const id = item.bookingId || item.id;
                    return (
                      <li key={`${item.section}-${id}`} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <input
                            type="checkbox"
                            aria-label="Select row"
                            checked={selected.includes(String(id))}
                            onChange={() => toggle(String(id))}
                            className="mt-1 h-4 w-4 rounded border-line text-brand-600"
                          />
                          <PriorityDot priority={item.priority} />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-ink">
                                {item.bookingNumber || item.name || item.id}
                              </span>
                              {item.status && <Badge tone="neutral">{item.status}</Badge>}
                              {item.customer?.name && (
                                <span className="text-xs text-ink-soft">{item.customer.name}</span>
                              )}
                              {item.scheduledAt && (
                                <span className="text-[11px] font-semibold text-ink-mute">
                                  {relativeTime(item.scheduledAt)}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 truncate text-xs text-ink-soft">
                              {item.reason}
                              {item.document ? ` · ${item.document}` : ''}
                            </p>
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-7 sm:pl-0">
                          {item.bookingId && (
                            <Button size="sm" variant="secondary" onClick={() => setTimelineId(item.bookingId!)}>
                              Timeline
                            </Button>
                          )}
                          {canAssign && item.secondary?.kind === 'impact' && item.bookingId && (
                            <Button size="sm" variant="secondary" onClick={() => setImpactId(item.bookingId!)}>
                              Impact
                            </Button>
                          )}
                          {item.action && (
                            <Link to={item.action.to}>
                              <Button size="sm">{item.action.label}</Button>
                            </Link>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>

            <div className="space-y-3">
              <Card className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-black text-ink">Since yesterday</h3>
                  <Badge tone="brand">24h</Badge>
                </div>
                <DigestRow label="New leads" value={String(data.digest.newLeads)} />
                <DigestRow label="New bookings" value={String(data.digest.newBookings)} />
                <DigestRow label="Completed" value={String(data.digest.completedBookings)} />
                <DigestRow label="Cancelled" value={String(data.digest.cancelledBookings)} />
                <DigestRow
                  label="Payments"
                  value={`${inr(data.digest.revenueReceived)} · ${data.digest.paymentsReceived}`}
                />
              </Card>
              <Card className="space-y-2 bg-gradient-to-br from-brand-50/80 to-surface">
                <h3 className="text-sm font-black text-ink">Next best actions</h3>
                <p className="text-xs text-ink-soft">
                  Work top to bottom. Critical rows first, then money, then paperwork.
                </p>
                <Link to="/admin/dispatch">
                  <Button variant="secondary" size="sm" className="w-full">
                    Open dispatch board
                  </Button>
                </Link>
                <Link to="/admin/handover">
                  <Button variant="secondary" size="sm" className="w-full">
                    Open handover queue
                  </Button>
                </Link>
                <Link to="/admin/compliance">
                  <Button variant="secondary" size="sm" className="w-full">
                    Open compliance
                  </Button>
                </Link>
              </Card>
            </div>
          </div>
        </>
      )}

      <BookingTimelineDrawer
        bookingId={timelineId}
        open={Boolean(timelineId)}
        onClose={() => setTimelineId(null)}
      />
      <AssignmentImpactModal
        bookingId={impactId}
        open={Boolean(impactId)}
        onClose={() => setImpactId(null)}
        onAssigned={() => void refetch()}
      />
    </div>
  );
}

function DigestRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between border-b border-line/60 pb-1.5 text-xs last:border-0 last:pb-0">
      <span className="text-ink-soft">{label}</span>
      <span className="font-black text-ink">{value}</span>
    </div>
  );
}

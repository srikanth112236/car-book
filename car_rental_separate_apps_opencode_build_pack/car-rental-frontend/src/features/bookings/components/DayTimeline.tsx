import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Modal } from '@/shared/components/ui/Modal';
import { Button } from '@/shared/components/ui/Button';
import { downloadElementAsPdf } from '@/lib/pdf-utils';

export interface TimelineBooking {
  bookingId: string;
  bookingNumber: string;
  status: string;
  scheduledAt: string;
  estimatedHours: number;
  route?: string;
  peer?: string | null;
}

export interface TimelineItem {
  _id: string;
  label: string;
  sub?: string;
  status: string;
  bookings: TimelineBooking[];
}

function blockTone(s: string): string {
  if (['Ride Started', 'Ride In Progress'].includes(s)) return 'bg-danger/80';
  if (['Driver Arrived', 'Driver Accepted', 'Driver Assigned', 'Confirmed'].includes(s)) return 'bg-info/70';
  if (s === 'Pending') return 'bg-warning/70';
  return 'bg-ink-mute/50';
}

export interface TripState {
  kind: 'busy' | 'free' | 'none';
  /** Busy until (ms) when kind === 'busy'. */
  until?: number;
  /** Next trip start (ms) when kind === 'free' and one exists. */
  next?: number;
  ref?: string;
}

/** What is this resource doing RIGHT NOW: on-trip till X, or free (next at Y). */
export function describeTripState(
  bookings: { scheduledAt: string; estimatedHours: number; bookingNumber: string }[],
  nowMs: number,
): TripState {
  const norm = (bookings ?? [])
    .map((b) => {
      const s = new Date(b.scheduledAt).getTime();
      return { s, e: s + (Number(b.estimatedHours) || 4) * 3600 * 1000, ref: b.bookingNumber };
    })
    .filter((b) => Number.isFinite(b.s))
    .sort((a, b) => a.s - b.s);
  if (norm.length === 0) return { kind: 'none' };
  const cur = norm.find((b) => nowMs >= b.s && nowMs < b.e);
  if (cur) return { kind: 'busy', until: cur.e, ref: cur.ref };
  const next = norm.find((b) => b.s > nowMs);
  if (next) return { kind: 'free', next: next.s, ref: next.ref };
  return { kind: 'free' };
}

export function tripStateLabel(st: TripState): string {
  const fmt = (ms: number) =>
    new Date(ms).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  if (st.kind === 'busy') return `On trip till ${fmt(st.until as number)}`;
  if (st.kind === 'free' && st.next) return `Free now · next ${fmt(st.next)}`;
  if (st.kind === 'free') return 'Free now · done for today';
  return 'No trips in period';
}

export function DayTimeline({ items, day, startHour = 0, endHour = 24, onSelect }: { items: TimelineItem[]; day: Date; startHour?: number; endHour?: number; onSelect?: (id: string) => void }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const dayStart = new Date(day);
  dayStart.setHours(0, 0, 0, 0);
  const winStart = dayStart.getTime() + startHour * 3600 * 1000;
  const winEnd = dayStart.getTime() + endHour * 3600 * 1000;
  const span = winEnd - winStart;
  const isToday = new Date().toDateString() === dayStart.toDateString();
  const nowMs = Date.now();
  const nowPct = isToday && nowMs >= winStart && nowMs <= winEnd ? ((nowMs - winStart) / span) * 100 : null;

  const ticks: number[] = [];
  for (let h = Math.ceil(startHour / 3) * 3; h <= endHour; h += 3) ticks.push(h);
  const pct = (h: number) => ((h - startHour) / (endHour - startHour)) * 100;

  // Auto-scroll so "now" (or 8 AM) is visible on mount / day / zoom change.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const targetPct = nowPct !== null ? nowPct : (((8 - startHour) / (endHour - startHour)) * 100);
    const x = (targetPct / 100) * el.scrollWidth - el.clientWidth / 2;
    el.scrollLeft = Math.max(0, x);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day.toDateString(), startHour, endHour]);

  const fmtTick = (h: number) => (h === 0 || h === 24 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`);

  return (
    <div ref={scrollRef} className="overflow-x-auto rounded-lg border border-line bg-surface">
      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line bg-[#f7f9f8] px-3 py-1.5 text-[11px] text-ink-soft">
        <span className="font-bold uppercase tracking-wide text-ink-mute">Legend</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded bg-warning/70" /> Pending</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded bg-info/70" /> Confirmed / assigned</span>
        <span className="flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded bg-danger/80" /> On ride now</span>
        <span className="ml-auto hidden sm:inline">Click a resource for its full dossier · click a block for the booking</span>
      </div>
      <div className="min-w-[760px]">
        {/* Hour header */}
        <div className="flex border-b border-line text-[10px] text-ink-mute">
          <div className="sticky left-0 z-10 w-44 shrink-0 bg-surface px-3 py-2 font-semibold uppercase tracking-wide">Resource</div>
          <div className="relative flex-1">
            {ticks.map((h) => (
              <span key={h} className="absolute top-2 -translate-x-1/2" style={{ left: `${pct(h)}%` }}>
                {fmtTick(h)}
              </span>
            ))}
            <div className="h-7" />
          </div>
        </div>
        {items.map((it) => {
          const blocks = (it.bookings ?? [])
            .map((b) => {
              const s = new Date(b.scheduledAt).getTime();
              const e = s + (Number(b.estimatedHours) || 4) * 3600 * 1000;
              if (!Number.isFinite(s) || e <= winStart || s >= winEnd) return null;
              return { b, left: Math.max(0, ((s - winStart) / span) * 100), width: Math.max(2, ((Math.min(e, winEnd) - Math.max(s, winStart)) / span) * 100) };
            })
            .filter(Boolean) as { b: TimelineBooking; left: number; width: number }[];
          const st = describeTripState(it.bookings, Date.now());
          const stateLabel = tripStateLabel(st);
          return (
            <div key={it._id} className="flex border-b border-line/50 last:border-b-0 hover:bg-tint/40">
              <div className="sticky left-0 z-10 w-44 shrink-0 bg-surface px-3 py-2">
                {onSelect ? (
                  <button type="button" onClick={() => onSelect(it._id)} className="block max-w-full text-left hover:underline" title="Open full dossier">
                    <span className="block truncate font-mono text-xs font-bold text-brand-700">{it.label}</span>
                  </button>
                ) : (
                  <p className="truncate font-mono text-xs font-bold text-ink" title={it.label}>{it.label}</p>
                )}
                {it.sub && <p className="truncate text-[10px] text-ink-mute" title={it.sub}>{it.sub}</p>}
                <p className={`truncate text-[10px] font-semibold ${st.kind === 'busy' ? 'text-danger' : st.kind === 'free' ? 'text-ok' : 'text-ink-mute'}`} title={stateLabel}>
                  {stateLabel}
                </p>
              </div>
              <div className="relative flex-1 py-1.5">
                {/* gridlines */}
                {ticks.map((h) => (
                  <span key={h} className="absolute inset-y-0 w-px bg-line/60" style={{ left: `${pct(h)}%` }} />
                ))}
                {nowPct !== null && (
                  <span className="absolute inset-y-0 w-0.5 bg-danger" style={{ left: `${nowPct}%` }} title="Now" />
                )}
                {blocks.length === 0 && <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 px-2 text-[10px] text-ok font-semibold">Free all day</span>}
                {blocks.map(({ b, left, width }) => (
                  <Link
                    key={b.bookingId}
                    to={`/admin/bookings/${b.bookingId}`}
                    title={`${b.bookingNumber} · ${b.route || ''} · ${new Date(b.scheduledAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} (${b.estimatedHours}h) · ${b.status}${b.peer ? ` · ${b.peer}` : ''}`}
                    className={`absolute top-1/2 h-5 -translate-y-1/2 truncate rounded px-1 text-[10px] font-bold text-white hover:opacity-90 ${blockTone(b.status)}`}
                    style={{ left: `${left}%`, width: `${width}%` }}
                  >
                    {b.bookingNumber}
                  </Link>
                ))}
              </div>
            </div>
          );
        })}
        {items.length === 0 && <p className="p-6 text-center text-xs text-ink-mute">No resources match the filter.</p>}
      </div>
    </div>
  );
}

export interface DaySheetRow {
  resource: string;
  start: string;
  end: string;
  ref: string;
  refId: string;
  route: string;
  status: string;
}

/** Printable day sheet (ops desk) with genuine PDF download. */
export function DaySheetModal({ open, onClose, dayLabel, rows }: { open: boolean; onClose: () => void; dayLabel: string; rows: DaySheetRow[] }) {
  const [downloading, setDownloading] = useState(false);
  return (
    <Modal open={open} onClose={onClose} title={`Day sheet — ${dayLabel}`} wide>
      <div className="mb-3 flex items-center justify-between print:hidden">
        <p className="text-xs text-ink-mute">{rows.length} assignment(s). Hand this to the ops desk.</p>
        <Button size="sm" loading={downloading} onClick={() => { setDownloading(true); void downloadElementAsPdf('day-sheet-pdf', `day-sheet-${dayLabel}.pdf`, `Day sheet ${dayLabel}`).finally(() => setDownloading(false)); }}>
          Download PDF
        </Button>
      </div>
      <div id="day-sheet-pdf" className="rounded-lg border border-line bg-white p-5 text-slate-900">
        <div className="flex items-start justify-between border-b-2 border-slate-900 pb-3">
          <div>
            <p className="text-lg font-black">WheelHouse Ops — Day Sheet</p>
            <p className="text-xs text-slate-500">{dayLabel} · {rows.length} assignment(s)</p>
          </div>
          <p className="text-xs text-slate-500">{new Date().toLocaleString('en-IN')}</p>
        </div>
        {rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">No assignments — full fleet free.</p>
        ) : (
          <table className="mt-3 w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-left uppercase text-[10px] tracking-wide text-slate-500">
                <th className="py-1.5 pr-2">Time</th>
                <th className="py-1.5 pr-2">Resource</th>
                <th className="py-1.5 pr-2">Booking</th>
                <th className="py-1.5 pr-2">Route</th>
                <th className="py-1.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-b border-slate-100">
                  <td className="py-1.5 pr-2 font-medium">{r.start} – {r.end}</td>
                  <td className="py-1.5 pr-2 font-mono font-bold">{r.resource}</td>
                  <td className="py-1.5 pr-2 font-mono">{r.ref}</td>
                  <td className="py-1.5 pr-2">{r.route}</td>
                  <td className="py-1.5 text-right">{r.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Modal>
  );
}

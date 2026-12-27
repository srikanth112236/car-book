import { useEffect, useState } from 'react';
import { CalendarClock, Send, X } from 'lucide-react';
import { Button } from '@/shared/components/ui/Button';
import type { InAppPromoTemplate } from '../api/inAppPromos.api';
import { StudioDateTimePicker, StudioTimePicker } from './PromoStudioControls';

const DAYS = [
  { v: 0, label: 'Sun' },
  { v: 1, label: 'Mon' },
  { v: 2, label: 'Tue' },
  { v: 3, label: 'Wed' },
  { v: 4, label: 'Thu' },
  { v: 5, label: 'Fri' },
  { v: 6, label: 'Sat' },
];

interface PromoScheduleModalProps {
  template: InAppPromoTemplate | null;
  busy: boolean;
  onClose: () => void;
  onSaveSchedule: (
    id: string,
    patch: Partial<InAppPromoTemplate>,
  ) => Promise<void>;
  onBroadcast: (
    id: string,
    opts: { dryRun: boolean; durationMinutes: number; delayMinutes: number },
  ) => Promise<void>;
}

export function PromoScheduleModal({
  template,
  busy,
  onClose,
  onSaveSchedule,
  onBroadcast,
}: PromoScheduleModalProps) {
  const [tab, setTab] = useState<'instant' | 'recurring'>('instant');
  const [timerMode, setTimerMode] = useState<'flash' | 'delay'>('flash');
  const [timerMinutes, setTimerMinutes] = useState(30);
  const [startsAt, setStartsAt] = useState<string | null>(null);
  const [endsAt, setEndsAt] = useState<string | null>(null);
  const [windowStart, setWindowStart] = useState('');
  const [windowEnd, setWindowEnd] = useState('');
  const [scheduleDays, setScheduleDays] = useState<number[]>([]);

  useEffect(() => {
    if (!template) return;
    setStartsAt(template.startsAt || null);
    setEndsAt(template.endsAt || null);
    setWindowStart(template.windowStart || '');
    setWindowEnd(template.windowEnd || '');
    setScheduleDays(template.scheduleDays || []);
  }, [template]);

  useEffect(() => {
    if (!template) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [template, onClose]);

  if (!template) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/50 p-4 backdrop-blur-[2px]">
      <div className="absolute inset-0" onClick={onClose} />
      <div className="relative z-10 w-full max-w-lg overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-neutral-100 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-lg text-white"
              style={{ backgroundColor: template.accentColor || '#0F766E' }}
            >
              <CalendarClock className="h-4 w-4" />
            </span>
            <div>
              <div className="text-sm font-semibold text-neutral-900">
                Schedule & Send
              </div>
              <div className="text-[11px] text-neutral-500">{template.name}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-neutral-400 transition hover:bg-neutral-100 hover:text-neutral-700"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-4">
          <div className="inline-flex rounded-lg bg-neutral-100 p-0.5">
            {([
              { id: 'instant', label: 'Instant timer (≤ 2h)' },
              { id: 'recurring', label: 'Recurring schedule' },
            ] as const).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  tab === item.id
                    ? 'bg-white text-neutral-900 shadow-sm'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="p-5">
          {tab === 'instant' ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-neutral-600">Delivery mode</span>
                <div className="inline-flex rounded-lg bg-neutral-100 p-0.5">
                  {([
                    { id: 'flash', label: 'Flash live' },
                    { id: 'delay', label: 'Delay send' },
                  ] as const).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setTimerMode(m.id)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                        timerMode === m.id ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-600'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {[
                  { m: 0, label: 'Now' },
                  { m: 15, label: '15m' },
                  { m: 30, label: '30m' },
                  { m: 60, label: '1h' },
                  { m: 90, label: '1.5h' },
                  { m: 120, label: '2h' },
                ].map((opt) => (
                  <button
                    key={opt.m}
                    type="button"
                    onClick={() => setTimerMinutes(opt.m)}
                    className={`rounded-lg py-2 text-xs font-medium tabular-nums transition ${
                      timerMinutes === opt.m
                        ? 'bg-neutral-900 text-white'
                        : 'border border-neutral-200 bg-neutral-50 text-neutral-700 hover:bg-neutral-100'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <p className="rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
                {timerMinutes === 0
                  ? 'Broadcasts immediately to all connected Customer apps with no auto-expiry.'
                  : timerMode === 'flash'
                    ? `Broadcasts immediately and auto-closes on mobile after ${timerMinutes} min.`
                    : `Automatically broadcasts in ${timerMinutes} min to all connected Customer apps.`}
              </p>

              <div className="flex justify-end gap-2 border-t border-neutral-100 pt-4">
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    onBroadcast(template._id, {
                      dryRun: true,
                      durationMinutes: timerMode === 'flash' ? timerMinutes : 0,
                      delayMinutes: timerMode === 'delay' ? timerMinutes : 0,
                    })
                  }
                >
                  Dry run
                </Button>
                <Button
                  disabled={busy}
                  onClick={async () => {
                    await onBroadcast(template._id, {
                      dryRun: false,
                      durationMinutes: timerMode === 'flash' ? timerMinutes : 0,
                      delayMinutes: timerMode === 'delay' ? timerMinutes : 0,
                    });
                    onClose();
                  }}
                >
                  <Send className="mr-1.5 h-3.5 w-3.5" />
                  {timerMinutes === 0
                    ? 'Send now'
                    : timerMode === 'flash'
                      ? `Send flash (${timerMinutes}m)`
                      : `Schedule in ${timerMinutes}m`}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-1.5">
                {[
                  { label: 'Always', fn: () => { setScheduleDays([]); setWindowStart(''); setWindowEnd(''); } },
                  { label: 'Weekends', fn: () => { setScheduleDays([5, 6, 0]); setWindowStart('17:00'); setWindowEnd('23:00'); } },
                  { label: 'Peak evening', fn: () => { setScheduleDays([1, 2, 3, 4, 5]); setWindowStart('17:00'); setWindowEnd('20:00'); } },
                  { label: 'Morning', fn: () => { setScheduleDays([1, 2, 3, 4, 5]); setWindowStart('07:00'); setWindowEnd('10:30'); } },
                ].map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={p.fn}
                    className="rounded-md border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100"
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="text-xs">
                  <span className="mb-1 block text-neutral-500">Starts at</span>
                  <StudioDateTimePicker value={startsAt} onChange={setStartsAt} />
                </div>
                <div className="text-xs">
                  <span className="mb-1 block text-neutral-500">Ends at</span>
                  <StudioDateTimePicker value={endsAt} onChange={setEndsAt} />
                </div>
                <div className="text-xs">
                  <span className="mb-1 block text-neutral-500">Daily start (IST)</span>
                  <StudioTimePicker value={windowStart} onChange={setWindowStart} />
                </div>
                <div className="text-xs">
                  <span className="mb-1 block text-neutral-500">Daily end (IST)</span>
                  <StudioTimePicker value={windowEnd} onChange={setWindowEnd} />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {DAYS.map((d) => {
                  const active = scheduleDays.includes(d.v);
                  return (
                    <button
                      key={d.v}
                      type="button"
                      onClick={() =>
                        setScheduleDays(
                          active ? scheduleDays.filter((x) => x !== d.v) : [...scheduleDays, d.v],
                        )
                      }
                      className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                        active
                          ? 'bg-neutral-900 text-white'
                          : 'border border-neutral-200 bg-neutral-50 text-neutral-700 hover:bg-neutral-100'
                      }`}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex justify-end gap-2 border-t border-neutral-100 pt-4">
                <Button variant="secondary" onClick={onClose} disabled={busy}>
                  Cancel
                </Button>
                <Button
                  disabled={busy}
                  onClick={async () => {
                    await onSaveSchedule(template._id, {
                      startsAt,
                      endsAt,
                      windowStart,
                      windowEnd,
                      scheduleDays,
                      timezone: 'Asia/Kolkata',
                    });
                    onClose();
                  }}
                >
                  Save schedule
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

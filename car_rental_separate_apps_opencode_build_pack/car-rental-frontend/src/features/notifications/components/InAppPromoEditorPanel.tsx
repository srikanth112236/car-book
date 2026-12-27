import { ArrowLeft, Copy, Send, Trash2 } from 'lucide-react';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import type {
  InAppPromoFormat,
  InAppPromoTemplate,
  InAppPromoTrigger,
} from '../api/inAppPromos.api';
import {
  StudioColorPicker,
  StudioDateTimePicker,
  StudioSelect,
  StudioTimePicker,
} from './PromoStudioControls';

const FORMAT_OPTIONS: Array<{ value: InAppPromoFormat; label: string }> = [
  { value: 'scratch_card', label: 'Scratch card' },
  { value: 'reward_wheel', label: 'Reward wheel' },
  { value: 'countdown_hero', label: 'Countdown hero' },
  { value: 'floating_pill', label: 'Floating pill' },
  { value: 'bottom_sheet', label: 'Bottom sheet' },
  { value: 'route_sheet', label: 'Route sheet' },
  { value: 'streak_bar', label: 'Streak bar' },
  { value: 'interactive_slider', label: 'Savings slider' },
  { value: 'story_strip', label: 'Story strip' },
  { value: 'share_sheet', label: 'Share sheet' },
  { value: 'confetti_modal', label: 'Confetti modal' },
];

const TRIGGER_OPTIONS: Array<{ value: InAppPromoTrigger; label: string }> = [
  { value: 'app_open', label: 'App open' },
  { value: 'app_resume', label: 'App resume' },
  { value: 'home_view', label: 'Home view' },
  { value: 'fare_check', label: 'Fare check' },
  { value: 'post_ride', label: 'Post ride' },
];

const SEGMENTS = ['new', 'habitual', 'vip', 'cooling', 'at_risk', 'dormant'];
const DAYS = [
  { v: 0, label: 'Sun' },
  { v: 1, label: 'Mon' },
  { v: 2, label: 'Tue' },
  { v: 3, label: 'Wed' },
  { v: 4, label: 'Thu' },
  { v: 5, label: 'Fri' },
  { v: 6, label: 'Sat' },
];

function CompactPhonePreview({ tpl }: { tpl: Partial<InAppPromoTemplate> }) {
  const accent = tpl.accentColor || '#0F766E';
  const format = tpl.format || 'bottom_sheet';
  const cfg = tpl.interactiveConfig || {};

  return (
    <div className="mx-auto w-[288px] overflow-hidden rounded-[30px] border-[6px] border-neutral-900 bg-neutral-900/5 shadow-md">
      <div className="flex items-center justify-between bg-neutral-900 px-4 py-1 text-[10px] font-medium text-white">
        <span>9:41</span>
        <span>Kwiqdo</span>
        <span>5G</span>
      </div>
      <div className="relative flex min-h-[430px] flex-col justify-center bg-neutral-900/45 p-3">
        {format === 'floating_pill' ? (
          <div
            className="mt-auto flex items-center justify-between rounded-2xl border-l-4 bg-white px-3 py-2.5 shadow-lg"
            style={{ borderLeftColor: accent }}
          >
            <div className="min-w-0 pr-2">
              <div className="truncate text-xs font-bold text-neutral-900">
                {tpl.title || 'Fare dropped 20%'}
              </div>
            </div>
            <span className="shrink-0 text-[11px] font-bold" style={{ color: accent }}>
              {tpl.ctaLabel || 'Book'}
            </span>
          </div>
        ) : (
          <div className="overflow-hidden rounded-[22px] bg-white shadow-xl">
            <div className="px-4 py-3.5 text-white" style={{ backgroundColor: accent }}>
              <div className="text-[10px] font-semibold uppercase tracking-wide opacity-80">
                {format.replace(/_/g, ' ')}
              </div>
              <div className="mt-1 text-base font-bold leading-snug">
                {tpl.title || 'Offer headline'}
              </div>
              <div className="mt-1 text-[11px] opacity-90">
                {tpl.body || 'Offer description shown inside Customer app.'}
              </div>
            </div>

            <div className="space-y-2.5 p-3.5">
              {format === 'scratch_card' && (
                <div
                  className="flex h-14 items-center justify-center rounded-xl text-xs font-bold text-white"
                  style={{ backgroundColor: accent }}
                >
                  Scratch ₹{cfg.minRewardRs ?? 20}–₹{cfg.maxRewardRs ?? 75}
                </div>
              )}
              {format === 'reward_wheel' && (
                <div className="flex justify-center py-1">
                  <div
                    className="flex h-16 w-16 items-center justify-center rounded-full border-4 text-[10px] font-bold"
                    style={{ borderColor: accent }}
                  >
                    SPIN
                  </div>
                </div>
              )}
              {format === 'countdown_hero' && (
                <div
                  className="inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold text-white tabular-nums"
                  style={{ backgroundColor: accent }}
                >
                  02:00:00 left
                </div>
              )}
              {format === 'streak_bar' && (
                <div>
                  <div className="mb-1 flex justify-between text-[10px] font-medium text-neutral-600">
                    <span>{cfg.currentTrips ?? 2}/{cfg.goalTrips ?? 3} rides</span>
                    <span>₹{cfg.rewardRs ?? 50} bonus</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-neutral-200">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, ((cfg.currentTrips ?? 2) / Math.max(1, cfg.goalTrips ?? 3)) * 100)}%`,
                        backgroundColor: accent,
                      }}
                    />
                  </div>
                </div>
              )}
              {tpl.couponCode && (
                <div className="inline-flex items-center rounded-lg border border-dashed border-neutral-300 bg-neutral-50 px-2.5 py-1 font-mono text-[11px] font-bold text-neutral-800">
                  {tpl.couponCode}
                </div>
              )}
              <div
                className="flex h-10 items-center justify-center rounded-xl text-xs font-bold text-white"
                style={{ backgroundColor: accent }}
              >
                {tpl.ctaLabel || 'Book now'}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface EditorProps {
  creating: boolean;
  draft: Partial<InAppPromoTemplate>;
  setDraft: React.Dispatch<React.SetStateAction<Partial<InAppPromoTemplate>>>;
  busy: boolean;
  timerMode: 'flash' | 'delay';
  setTimerMode: (m: 'flash' | 'delay') => void;
  timerMinutes: number;
  setTimerMinutes: (m: number) => void;
  onBack: () => void;
  onSave: () => void;
  onToggle: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onBroadcast: (dryRun: boolean) => void;
}

export function InAppPromoEditorPanel({
  creating,
  draft,
  setDraft,
  busy,
  timerMode,
  setTimerMode,
  timerMinutes,
  setTimerMinutes,
  onBack,
  onSave,
  onToggle,
  onDuplicate,
  onDelete,
  onBroadcast,
}: EditorProps) {
  const updateConfig = (patch: Record<string, any>) =>
    setDraft((prev) => ({
      ...prev,
      interactiveConfig: { ...(prev.interactiveConfig || {}), ...patch },
    }));

  const toggleSegment = (seg: string) => {
    const cur = draft.segmentFilter || [];
    setDraft({
      ...draft,
      segmentFilter: cur.includes(seg) ? cur.filter((s) => s !== seg) : [...cur, seg],
    });
  };

  return (
    <div className="space-y-4">
      {/* Sticky-feel editor action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 shadow-sm">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="flex h-8 items-center gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 text-xs font-medium text-neutral-700 transition hover:bg-neutral-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Templates
          </button>
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
              <span>{creating ? 'New promo template' : draft.name || 'Edit template'}</span>
              {!creating && (
                <Badge tone={draft.active ? 'ok' : 'neutral'}>
                  {draft.active ? 'Live' : 'Draft'}
                </Badge>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!creating && (
            <>
              <Button variant="secondary" onClick={onDuplicate} disabled={busy}>
                <Copy className="mr-1.5 h-3.5 w-3.5" />
                Duplicate
              </Button>
              <Button variant="secondary" onClick={onToggle} disabled={busy}>
                {draft.active ? 'Pause' : 'Publish'}
              </Button>
              <Button variant="secondary" onClick={onDelete} disabled={busy}>
                <Trash2 className="h-3.5 w-3.5 text-red-600" />
              </Button>
            </>
          )}
          <Button onClick={onSave} disabled={busy}>
            {creating ? 'Create template' : 'Save changes'}
          </Button>
        </div>
      </div>

      {/* Split form + live preview */}
      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          <Card>
            <CardTitle>Content & design</CardTitle>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {creating && (
                <label className="text-xs sm:col-span-2">
                  <span className="text-neutral-500">Unique key</span>
                  <input
                    value={draft.key || ''}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        key: e.target.value.toLowerCase().replace(/[^a-z0-9_]+/g, '_'),
                      })
                    }
                    placeholder="monsoon_bonus_2026"
                    className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 text-xs focus:border-neutral-900 focus:outline-none"
                  />
                </label>
              )}
              <label className="text-xs">
                <span className="text-neutral-500">Template name</span>
                <input
                  value={draft.name || ''}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 text-xs focus:border-neutral-900 focus:outline-none"
                />
              </label>
              <div className="text-xs">
                <span className="mb-1 block text-neutral-500">Format</span>
                <StudioSelect
                  value={(draft.format || 'bottom_sheet') as InAppPromoFormat}
                  options={FORMAT_OPTIONS}
                  onChange={(val) => setDraft({ ...draft, format: val })}
                />
              </div>
              <label className="text-xs sm:col-span-2">
                <span className="text-neutral-500">Headline</span>
                <input
                  value={draft.title || ''}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 text-xs focus:border-neutral-900 focus:outline-none"
                />
              </label>
              <label className="text-xs sm:col-span-2">
                <span className="text-neutral-500">Body copy</span>
                <textarea
                  rows={2}
                  value={draft.body || ''}
                  onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-neutral-200 px-2.5 py-2 text-xs focus:border-neutral-900 focus:outline-none"
                />
              </label>
              <label className="text-xs">
                <span className="text-neutral-500">CTA label</span>
                <input
                  value={draft.ctaLabel || ''}
                  onChange={(e) => setDraft({ ...draft, ctaLabel: e.target.value })}
                  className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 text-xs focus:border-neutral-900 focus:outline-none"
                />
              </label>
              <label className="text-xs">
                <span className="text-neutral-500">Coupon code</span>
                <input
                  value={draft.couponCode || ''}
                  onChange={(e) =>
                    setDraft({ ...draft, couponCode: e.target.value.toUpperCase() })
                  }
                  className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 font-mono text-xs uppercase focus:border-neutral-900 focus:outline-none"
                />
              </label>
              <div className="text-xs">
                <span className="mb-1 block text-neutral-500">Trigger</span>
                <StudioSelect
                  value={(draft.trigger || 'app_open') as InAppPromoTrigger}
                  options={TRIGGER_OPTIONS}
                  onChange={(val) => setDraft({ ...draft, trigger: val })}
                />
              </div>
              <label className="text-xs">
                <span className="text-neutral-500">Deep link</span>
                <input
                  value={draft.deepLink || ''}
                  onChange={(e) => setDraft({ ...draft, deepLink: e.target.value })}
                  className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 text-xs focus:border-neutral-900 focus:outline-none"
                />
              </label>
              <div className="text-xs sm:col-span-2">
                <span className="mb-1.5 block text-neutral-500">Accent color</span>
                <StudioColorPicker
                  value={draft.accentColor || '#0F766E'}
                  onChange={(hex) => setDraft({ ...draft, accentColor: hex })}
                />
              </div>
              <label className="text-xs sm:col-span-2">
                <span className="text-neutral-500">Hero image URL (optional)</span>
                <input
                  value={draft.imageUrl || ''}
                  onChange={(e) => setDraft({ ...draft, imageUrl: e.target.value })}
                  placeholder="https://..."
                  className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 text-xs focus:border-neutral-900 focus:outline-none"
                />
              </label>
            </div>
          </Card>

          {/* Targeting + Caps + Interactive params */}
          <Card>
            <CardTitle>Targeting, caps & rewards</CardTitle>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <label className="text-xs">
                <span className="text-neutral-500">Cooldown (hrs)</span>
                <input
                  type="number"
                  min={0}
                  value={draft.cooldownHours ?? 24}
                  onChange={(e) => setDraft({ ...draft, cooldownHours: Number(e.target.value) })}
                  className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 text-xs tabular-nums focus:border-neutral-900 focus:outline-none"
                />
              </label>
              <label className="text-xs">
                <span className="text-neutral-500">Max views / user</span>
                <input
                  type="number"
                  min={1}
                  value={draft.maxImpressionsPerUser ?? 3}
                  onChange={(e) =>
                    setDraft({ ...draft, maxImpressionsPerUser: Number(e.target.value) })
                  }
                  className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 text-xs tabular-nums focus:border-neutral-900 focus:outline-none"
                />
              </label>
              <label className="text-xs">
                <span className="text-neutral-500">Total claim cap</span>
                <input
                  type="number"
                  min={0}
                  value={draft.totalClaimsLimit ?? 0}
                  onChange={(e) => setDraft({ ...draft, totalClaimsLimit: Number(e.target.value) })}
                  className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 text-xs tabular-nums focus:border-neutral-900 focus:outline-none"
                />
              </label>
            </div>

            {draft.format === 'scratch_card' && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="text-xs">
                  <span className="text-neutral-500">Min reward (₹)</span>
                  <input
                    type="number"
                    value={draft.interactiveConfig?.minRewardRs ?? 20}
                    onChange={(e) => updateConfig({ minRewardRs: Number(e.target.value) })}
                    className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 text-xs tabular-nums"
                  />
                </label>
                <label className="text-xs">
                  <span className="text-neutral-500">Max reward (₹)</span>
                  <input
                    type="number"
                    value={draft.interactiveConfig?.maxRewardRs ?? 75}
                    onChange={(e) => updateConfig({ maxRewardRs: Number(e.target.value) })}
                    className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 text-xs tabular-nums"
                  />
                </label>
              </div>
            )}

            {draft.format === 'streak_bar' && (
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <label className="text-xs">
                  <span className="text-neutral-500">Current trips</span>
                  <input
                    type="number"
                    value={draft.interactiveConfig?.currentTrips ?? 2}
                    onChange={(e) => updateConfig({ currentTrips: Number(e.target.value) })}
                    className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 text-xs tabular-nums"
                  />
                </label>
                <label className="text-xs">
                  <span className="text-neutral-500">Goal trips</span>
                  <input
                    type="number"
                    value={draft.interactiveConfig?.goalTrips ?? 3}
                    onChange={(e) => updateConfig({ goalTrips: Number(e.target.value) })}
                    className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 text-xs tabular-nums"
                  />
                </label>
                <label className="text-xs">
                  <span className="text-neutral-500">Reward (₹)</span>
                  <input
                    type="number"
                    value={draft.interactiveConfig?.rewardRs ?? 50}
                    onChange={(e) => updateConfig({ rewardRs: Number(e.target.value) })}
                    className="mt-1 h-9 w-full rounded-lg border border-neutral-200 px-2.5 text-xs tabular-nums"
                  />
                </label>
              </div>
            )}

            <div className="mt-3">
              <div className="mb-1.5 text-xs text-neutral-500">R1 lifecycle segments</div>
              <div className="flex flex-wrap gap-1.5">
                {SEGMENTS.map((seg) => {
                  const active = (draft.segmentFilter || []).includes(seg);
                  return (
                    <button
                      key={seg}
                      type="button"
                      onClick={() => toggleSegment(seg)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                        active
                          ? 'bg-neutral-900 text-white'
                          : 'border border-neutral-200 bg-neutral-50 text-neutral-700 hover:bg-neutral-100'
                      }`}
                    >
                      {seg}
                    </button>
                  );
                })}
              </div>
            </div>
          </Card>

          {/* Custom Schedule Card (zero native date/time inputs) */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Schedule (IST)</CardTitle>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { label: 'Always', fn: () => setDraft({ ...draft, scheduleDays: [], windowStart: '', windowEnd: '' }) },
                  { label: 'Weekends', fn: () => setDraft({ ...draft, scheduleDays: [5, 6, 0], windowStart: '17:00', windowEnd: '23:00' }) },
                  { label: 'Peak', fn: () => setDraft({ ...draft, scheduleDays: [1, 2, 3, 4, 5], windowStart: '17:00', windowEnd: '20:00' }) },
                  { label: 'Morning', fn: () => setDraft({ ...draft, scheduleDays: [1, 2, 3, 4, 5], windowStart: '07:00', windowEnd: '10:30' }) },
                ].map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={p.fn}
                    className="rounded-md border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-[11px] font-medium text-neutral-700 hover:bg-neutral-100"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="text-xs">
                <span className="mb-1 block text-neutral-500">Starts at</span>
                <StudioDateTimePicker
                  value={draft.startsAt}
                  onChange={(iso) => setDraft({ ...draft, startsAt: iso })}
                />
              </div>
              <div className="text-xs">
                <span className="mb-1 block text-neutral-500">Ends at</span>
                <StudioDateTimePicker
                  value={draft.endsAt}
                  onChange={(iso) => setDraft({ ...draft, endsAt: iso })}
                />
              </div>
              <div className="text-xs">
                <span className="mb-1 block text-neutral-500">Daily start</span>
                <StudioTimePicker
                  value={draft.windowStart || ''}
                  onChange={(val) => setDraft({ ...draft, windowStart: val })}
                />
              </div>
              <div className="text-xs">
                <span className="mb-1 block text-neutral-500">Daily end</span>
                <StudioTimePicker
                  value={draft.windowEnd || ''}
                  onChange={(val) => setDraft({ ...draft, windowEnd: val })}
                />
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {DAYS.map((d) => {
                const selected = (draft.scheduleDays || []).includes(d.v);
                return (
                  <button
                    key={d.v}
                    type="button"
                    onClick={() => {
                      const cur = draft.scheduleDays || [];
                      setDraft({
                        ...draft,
                        scheduleDays: selected ? cur.filter((x) => x !== d.v) : [...cur, d.v],
                      });
                    }}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      selected
                        ? 'bg-neutral-900 text-white'
                        : 'border border-neutral-200 bg-neutral-50 text-neutral-700 hover:bg-neutral-100'
                    }`}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </Card>

          {/* Instant Send Timer (<= 2h) */}
          {!creating && (
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Instant broadcast (max 2h)</CardTitle>
                <div className="flex gap-1 rounded-lg bg-neutral-100 p-0.5">
                  {(['flash', 'delay'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setTimerMode(m)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                        timerMode === m ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-600'
                      }`}
                    >
                      {m === 'flash' ? 'Flash live' : 'Delay send'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5">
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
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium tabular-nums transition ${
                      timerMinutes === opt.m
                        ? 'bg-neutral-900 text-white'
                        : 'border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                <Button onClick={() => onBroadcast(false)} disabled={busy}>
                  <Send className="mr-1.5 h-3.5 w-3.5" />
                  {timerMinutes === 0
                    ? 'Broadcast now'
                    : timerMode === 'flash'
                      ? `Send flash (${timerMinutes}m)`
                      : `Schedule in ${timerMinutes}m`}
                </Button>
                <Button variant="secondary" onClick={() => onBroadcast(true)} disabled={busy}>
                  Dry run
                </Button>
              </div>
            </Card>
          )}
        </div>

        {/* Sticky Live Preview */}
        <div className="lg:sticky lg:top-4 lg:self-start">
          <Card>
            <CardTitle>Live mobile preview</CardTitle>
            <p className="mt-1 mb-3 text-[11px] text-neutral-500">
              Renders the exact floating format shown on Customer app.
            </p>
            <CompactPhonePreview tpl={draft} />
          </Card>
        </div>
      </div>
    </div>
  );
}

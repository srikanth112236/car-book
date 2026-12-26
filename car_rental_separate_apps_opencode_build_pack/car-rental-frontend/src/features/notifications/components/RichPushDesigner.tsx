import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';

export type RichPushStyle =
  | 'text'
  | 'big_text'
  | 'image'
  | 'actions'
  | 'progress'
  | 'inbox'
  | 'messaging'
  | 'fullscreen';

export type PushPlatform = 'android' | 'ios' | 'web';

export interface RichPushActionItem {
  id: string;
  title: string;
  intent: 'open_screen' | 'api_call' | 'dismiss';
  route?: string;
  apiPath?: string;
  destructive?: boolean;
}

export type ProgressVariant = 'determinate' | 'indeterminate' | 'countdown' | 'milestones';

export interface RichPushDraft {
  style: RichPushStyle;
  enabled: boolean;
  templateVersion: 1 | 2;
  color: string;
  channelId: 'ride_alerts' | 'chat_messages' | 'parcels' | 'promos' | 'system';
  priority: 'high' | 'default' | 'low';
  imageUrl?: string;
  htmlBody?: string;
  inboxLines?: string[];
  progress?: {
    max: number;
    current: number;
    indeterminate?: boolean;
    variant?: ProgressVariant;
    countdownSeconds?: number;
    steps?: string[];
  };
  actions?: RichPushActionItem[];
  platforms?: Partial<Record<PushPlatform, { enabled?: boolean; style?: RichPushStyle }>>;
}

const PRESETS: { label: string; config: Partial<RichPushDraft> }[] = [
  {
    label: 'Searching Pulse',
    config: {
      style: 'progress',
      channelId: 'ride_alerts',
      priority: 'high',
      color: '#04A353',
      progress: { max: 100, current: 0, indeterminate: true, variant: 'indeterminate' },
    },
  },
  {
    label: 'Live ETA Countdown',
    config: {
      style: 'progress',
      channelId: 'ride_alerts',
      priority: 'high',
      color: '#04A353',
      progress: { max: 100, current: 65, variant: 'countdown', countdownSeconds: 222 },
    },
  },
  {
    label: 'Milestone Tracker',
    config: {
      style: 'progress',
      channelId: 'parcels',
      priority: 'high',
      color: '#D97706',
      progress: {
        max: 100,
        current: 50,
        variant: 'milestones',
        steps: ['Booked', 'Picked', 'Transit', 'Arrived'],
      },
    },
  },
  {
    label: 'OTP Secure',
    config: {
      style: 'big_text',
      channelId: 'parcels',
      priority: 'high',
      color: '#D97706',
      htmlBody: 'Share code <b>{{otp}}</b> only with your captain.',
    },
  },
  {
    label: 'Pilot Ride Alert',
    config: {
      style: 'fullscreen',
      channelId: 'ride_alerts',
      priority: 'high',
      color: '#001311',
      actions: [
        { id: 'accept', title: 'Accept Ride', intent: 'api_call', apiPath: '/rides/accept' },
        { id: 'decline', title: 'Decline', intent: 'dismiss', destructive: true },
      ],
    },
  },
  {
    label: 'Offer Banner',
    config: {
      style: 'image',
      channelId: 'promos',
      priority: 'default',
      color: '#04A353',
    },
  },
];

export const DEFAULT_RICH_PUSH_DRAFT: RichPushDraft = {
  style: 'text',
  enabled: true,
  templateVersion: 2,
  color: '#04A353',
  channelId: 'system',
  priority: 'default',
  actions: [],
  platforms: {
    android: { enabled: true },
    ios: { enabled: true },
    web: { enabled: true },
  },
};

const STYLES: { value: RichPushStyle; label: string; hint: string }[] = [
  { value: 'text', label: 'Text', hint: 'Compact alert' },
  { value: 'big_text', label: 'Big Text', hint: 'Expandable rich copy' },
  { value: 'image', label: 'Image', hint: 'Hero banner photo' },
  { value: 'actions', label: 'Actions', hint: 'Up to 3 buttons' },
  { value: 'progress', label: 'Progress', hint: 'Live ETA bar' },
  { value: 'inbox', label: 'Inbox', hint: 'Stacked lines' },
  { value: 'messaging', label: 'Chat', hint: 'Sender bubble' },
  { value: 'fullscreen', label: 'Full Screen', hint: 'Pilot ride alert' },
];

const COLOR_PRESETS = [
  { hex: '#04A353', label: 'Kwiq Green' },
  { hex: '#001311', label: 'Night Green' },
  { hex: '#D97706', label: 'Parcel Amber' },
  { hex: '#DC2626', label: 'SOS Red' },
];

const PLATFORMS: { key: PushPlatform; label: string }[] = [
  { key: 'android', label: 'Android' },
  { key: 'ios', label: 'iOS' },
  { key: 'web', label: 'Web' },
];

interface Props {
  value: RichPushDraft;
  title: string;
  body: string;
  disabled?: boolean;
  onChange: (next: RichPushDraft) => void;
}

export function RichPushDesigner({ value, title, body, disabled, onChange }: Props) {
  const cfg = { ...DEFAULT_RICH_PUSH_DRAFT, ...value };
  const actions = cfg.actions ?? [];
  const update = (patch: Partial<RichPushDraft>) => onChange({ ...cfg, ...patch });

  const updatePlatform = (plat: PushPlatform, patch: { enabled?: boolean; style?: RichPushStyle }) => {
    const nextPlatforms = { ...(cfg.platforms ?? {}) };
    nextPlatforms[plat] = { ...(nextPlatforms[plat] ?? { enabled: true }), ...patch };
    update({ platforms: nextPlatforms });
  };

  const addAction = () => {
    if (actions.length >= 3) return;
    const idx = actions.length + 1;
    update({
      actions: [
        ...actions,
        { id: `action_${idx}`, title: `Button ${idx}`, intent: 'open_screen', route: '/' },
      ],
    });
  };

  const updateAction = (i: number, patch: Partial<RichPushActionItem>) => {
    const next = actions.map((item, idx) => (idx === i ? { ...item, ...patch } : item));
    update({ actions: next });
  };

  const removeAction = (i: number) => {
    update({ actions: actions.filter((_, idx) => idx !== i) });
  };

  return (
    <div className="space-y-4 rounded-xl border border-emerald-900/10 bg-[#F6FBF5] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-[#001311]">Rich Push Designer (Notifee v2)</p>
          <p className="text-xs text-[#3E4943]">
            Control notification layout per platform and action type. Older v1.0.0 apps automatically receive legacy fallback.
          </p>
        </div>
        <select
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#001311]"
          value={cfg.templateVersion}
          disabled={disabled}
          onChange={(e) => update({ templateVersion: Number(e.target.value) === 1 ? 1 : 2 })}
        >
          <option value={2}>Notifee v2 (Rich)</option>
          <option value={1}>Legacy v1 (Fallback)</option>
        </select>
      </div>

      {/* 1-click presets */}
      <div>
        <span className="field-label">1-Click Presets</span>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              disabled={disabled}
              onClick={() => update(p.config)}
              className="rounded-full border border-emerald-900/15 bg-white px-2.5 py-1 text-[11px] font-bold text-[#001311] transition hover:border-[#04A353] hover:bg-[#ECFDF5]"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Per-platform toggles */}
      <div className="grid gap-2 sm:grid-cols-3">
        {PLATFORMS.map(({ key, label }) => {
          const ov = cfg.platforms?.[key] ?? { enabled: true };
          const isOn = ov.enabled !== false;
          return (
            <div
              key={key}
              className="flex flex-col gap-1.5 rounded-lg border border-slate-200 bg-white p-2.5"
            >
              <label className="flex items-center justify-between text-xs font-bold text-[#001311]">
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={isOn}
                  disabled={disabled}
                  onChange={(e) => updatePlatform(key, { enabled: e.target.checked })}
                />
              </label>
              <select
                className="rounded border border-slate-200 px-2 py-1 text-[11px] text-[#3E4943]"
                value={ov.style ?? ''}
                disabled={disabled || !isOn}
                onChange={(e) =>
                  updatePlatform(key, {
                    style: (e.target.value || undefined) as RichPushStyle | undefined,
                  })
                }
              >
                <option value="">Use default ({cfg.style})</option>
                {STYLES.map((s) => (
                  <option key={s.value} value={s.value}>
                    Override: {s.label}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
      </div>

      {/* Style picker */}
      <div>
        <span className="field-label">Notification style</span>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {STYLES.map((s) => {
            const active = cfg.style === s.value;
            return (
              <button
                key={s.value}
                type="button"
                disabled={disabled}
                onClick={() => update({ style: s.value })}
                className={`rounded-lg border px-2.5 py-2 text-left transition ${
                  active
                    ? 'border-[#04A353] bg-[#ECFDF5] text-[#001311]'
                    : 'border-slate-200 bg-white text-[#3E4943] hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-bold">{s.label}</div>
                <div className="text-[10px] opacity-75">{s.hint}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Channel, Priority & Color */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="field-label">Android channel</label>
          <select
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
            value={cfg.channelId}
            disabled={disabled}
            onChange={(e) =>
              update({ channelId: e.target.value as RichPushDraft['channelId'] })
            }
          >
            <option value="ride_alerts">ride_alerts (Urgent)</option>
            <option value="chat_messages">chat_messages (High)</option>
            <option value="parcels">parcels (High)</option>
            <option value="promos">promos (Default)</option>
            <option value="system">system (Default)</option>
          </select>
        </div>
        <div>
          <label className="field-label">Priority</label>
          <select
            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
            value={cfg.priority}
            disabled={disabled}
            onChange={(e) =>
              update({ priority: e.target.value as RichPushDraft['priority'] })
            }
          >
            <option value="high">High (Heads-up)</option>
            <option value="default">Default</option>
            <option value="low">Low (Silent)</option>
          </select>
        </div>
        <div>
          <label className="field-label">Accent color</label>
          <div className="flex items-center gap-1.5 pt-1">
            {COLOR_PRESETS.map((c) => (
              <button
                key={c.hex}
                type="button"
                title={c.label}
                disabled={disabled}
                onClick={() => update({ color: c.hex })}
                className={`h-6 w-6 rounded-full border-2 ${
                  cfg.color === c.hex ? 'border-[#001311] scale-110' : 'border-white'
                }`}
                style={{ backgroundColor: c.hex }}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Conditional fields */}
      {(cfg.style === 'image' || cfg.style === 'messaging') && (
        <div>
          <label className="field-label">HTTPS Image URL (no SVG)</label>
          <Input
            value={cfg.imageUrl || ''}
            disabled={disabled}
            placeholder="https://cdn.kwiqdo.com/banners/promo.jpg"
            onChange={(e) => update({ imageUrl: e.target.value })}
          />
        </div>
      )}

      {cfg.style === 'progress' && (
        <div className="grid gap-3 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-2">
          <div>
            <label className="field-label">Progress type</label>
            <select
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs"
              value={cfg.progress?.variant || 'determinate'}
              disabled={disabled}
              onChange={(e) => {
                const variant = e.target.value as ProgressVariant;
                update({
                  progress: {
                    max: 100,
                    current: cfg.progress?.current ?? 50,
                    ...cfg.progress,
                    variant,
                    indeterminate: variant === 'indeterminate',
                  },
                });
              }}
            >
              <option value="determinate">Determinate % Bar</option>
              <option value="indeterminate">Indeterminate Pulse (Searching)</option>
              <option value="countdown">Live Native Countdown Timer</option>
              <option value="milestones">Multi-Step Milestone Rail</option>
            </select>
          </div>
          {cfg.progress?.variant === 'countdown' ? (
            <div>
              <label className="field-label">Countdown seconds</label>
              <Input
                type="number"
                min={10}
                max={7200}
                disabled={disabled}
                value={cfg.progress?.countdownSeconds ?? 222}
                onChange={(e) =>
                  update({
                    progress: {
                      max: 100,
                      current: 65,
                      ...cfg.progress,
                      countdownSeconds: Number(e.target.value) || 180,
                    },
                  })
                }
              />
            </div>
          ) : cfg.progress?.variant === 'milestones' ? (
            <div>
              <label className="field-label">Steps (comma separated)</label>
              <Input
                disabled={disabled}
                value={(cfg.progress?.steps ?? ['Booked', 'Picked', 'Transit', 'Arrived']).join(', ')}
                onChange={(e) =>
                  update({
                    progress: {
                      max: 100,
                      current: cfg.progress?.current ?? 50,
                      ...cfg.progress,
                      steps: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 5),
                    },
                  })
                }
              />
            </div>
          ) : (
            <div>
              <label className="field-label">Current % ({cfg.progress?.current ?? 50}%)</label>
              <input
                type="range"
                min={0}
                max={100}
                disabled={disabled || cfg.progress?.variant === 'indeterminate'}
                value={cfg.progress?.current ?? 50}
                onChange={(e) =>
                  update({
                    progress: {
                      max: 100,
                      ...cfg.progress,
                      current: Number(e.target.value),
                    },
                  })
                }
                className="w-full accent-[#04A353]"
              />
            </div>
          )}
        </div>
      )}

      {cfg.style === 'big_text' && (
        <div>
          <label className="field-label">Rich HTML Body (b, i, u, br, font only)</label>
          <Textarea
            rows={2}
            value={cfg.htmlBody || ''}
            disabled={disabled}
            placeholder="Your OTP is <b>4821</b>. Share only with captain."
            onChange={(e) => update({ htmlBody: e.target.value })}
          />
        </div>
      )}

      {(cfg.style === 'actions' || cfg.style === 'fullscreen' || actions.length > 0) && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="field-label !mb-0">Action Buttons (max 3)</span>
            {actions.length < 3 && !disabled && (
              <Button type="button" size="sm" variant="secondary" onClick={addAction}>
                + Add Button
              </Button>
            )}
          </div>
          {actions.map((act, i) => (
            <div key={i} className="grid gap-2 rounded-lg border border-slate-200 bg-white p-2 sm:grid-cols-12">
              <Input
                className="sm:col-span-3"
                value={act.id}
                disabled={disabled}
                placeholder="accept"
                onChange={(e) => updateAction(i, { id: e.target.value })}
              />
              <Input
                className="sm:col-span-3"
                value={act.title}
                disabled={disabled}
                placeholder="Accept"
                maxLength={20}
                onChange={(e) => updateAction(i, { title: e.target.value })}
              />
              <select
                className="rounded-lg border border-slate-200 px-2 text-xs sm:col-span-3"
                value={act.intent}
                disabled={disabled}
                onChange={(e) =>
                  updateAction(i, { intent: e.target.value as RichPushActionItem['intent'] })
                }
              >
                <option value="open_screen">Open Screen</option>
                <option value="api_call">API Call</option>
                <option value="dismiss">Dismiss</option>
              </select>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="sm:col-span-3"
                disabled={disabled}
                onClick={() => removeAction(i)}
              >
                Remove
              </Button>
            </div>
          ))}
        </div>
      )}

      {/* Live Android Shade Preview */}
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-slate-500">
          <div className="flex items-center gap-1.5">
            <span
              className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-black text-white"
              style={{ backgroundColor: cfg.color }}
            >
              Q
            </span>
            <span>Kwiqdo · {cfg.channelId} · now</span>
          </div>
          <span className="uppercase tracking-wider text-[10px]">{cfg.style}</span>
        </div>
        <div className="text-sm font-bold text-[#001311]">{title || 'Notification title'}</div>
        <div className="mt-0.5 text-xs text-[#3E4943]">{body || 'Notification message preview...'}</div>
        {cfg.style === 'image' && cfg.imageUrl && (
          <img
            src={cfg.imageUrl}
            alt="Push banner preview"
            className="mt-2 h-28 w-full rounded-lg object-cover border border-slate-100"
          />
        )}
        {cfg.style === 'progress' && (
          <div className="mt-2 space-y-1.5">
            {cfg.progress?.variant === 'countdown' && (
              <div className="flex items-center justify-between text-[11px] font-bold" style={{ color: cfg.color }}>
                <span>Live OS Countdown</span>
                <span className="tabular-nums">
                  {String(Math.floor((cfg.progress?.countdownSeconds ?? 222) / 60)).padStart(2, '0')}:
                  {String((cfg.progress?.countdownSeconds ?? 222) % 60).padStart(2, '0')}
                </span>
              </div>
            )}
            {cfg.progress?.variant === 'milestones' && (
              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-semibold text-[#3E4943]">
                {(cfg.progress?.steps ?? ['Booked', 'Picked', 'Transit', 'Arrived']).map((st, idx, arr) => {
                  const done = idx < Math.round(((cfg.progress?.current ?? 50) / 100) * arr.length);
                  return (
                    <span key={idx} style={{ color: done ? cfg.color : undefined }}>
                      {done ? '●' : '○'} {st}
                      {idx < arr.length - 1 ? '  →' : ''}
                    </span>
                  );
                })}
              </div>
            )}
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full ${cfg.progress?.variant === 'indeterminate' ? 'animate-pulse w-1/2' : ''}`}
                style={{
                  width: cfg.progress?.variant === 'indeterminate' ? '45%' : `${cfg.progress?.current ?? 65}%`,
                  backgroundColor: cfg.color,
                }}
              />
            </div>
          </div>
        )}
        {actions.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-2 border-t border-slate-100 pt-2">
            {actions.map((a, idx) => (
              <span
                key={idx}
                className="text-xs font-bold"
                style={{ color: a.destructive ? '#DC2626' : cfg.color }}
              >
                {a.title || a.id}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

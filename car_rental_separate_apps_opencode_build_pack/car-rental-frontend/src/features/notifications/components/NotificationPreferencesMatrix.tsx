import { Badge } from '@/shared/components/ui/Badge';
import type { NotificationPreferenceCatalog } from '../api/preferences.api';

interface Props {
  preferences: Record<string, any>;
  catalog: NotificationPreferenceCatalog | null;
  onChange: (next: Record<string, any>) => void;
  disabled?: boolean;
}

function boolValue(preferences: Record<string, any>, catalog: NotificationPreferenceCatalog | null, key: string): boolean {
  if (typeof preferences?.[key] === 'boolean') return preferences[key];
  const fallback = catalog?.defaults?.[key];
  return typeof fallback === 'boolean' ? fallback : true;
}

function categoryChannelValue(
  preferences: Record<string, any>,
  category: string,
  channel: string,
): boolean {
  const value = preferences?.categories?.[category];
  if (value === false) return false;
  if (value && typeof value === 'object' && typeof value[channel] === 'boolean') {
    return value[channel];
  }
  return true;
}

/**
 * Shared staff/customer notification preference matrix: channel toggles,
 * category x channel overrides, digest mode and quiet hours.
 */
export function NotificationPreferencesMatrix({ preferences, catalog, onChange, disabled }: Props) {
  if (!catalog) {
    return (
      <div className="rounded-lg border border-line bg-surface px-3 py-3 text-xs text-ink-soft" data-testid="pref-matrix-loading">
        Loading preference matrix...
      </div>
    );
  }

  const merged: Record<string, any> = { ...preferences };
  const set = (patch: Record<string, any>) => onChange({ ...merged, ...patch });
  const quiet = {
    enabled: false,
    start: '22:00',
    end: '07:00',
    timezone: 'Asia/Kolkata',
    ...(catalog.defaults?.quietHours || {}),
    ...(preferences?.quietHours || {}),
  };
  const setQuiet = (patch: Record<string, any>) => set({ quietHours: { ...quiet, ...patch } });
  const setCategory = (category: string, channel: string, checked: boolean) => {
    const current = preferences?.categories?.[category];
    const nextCategory =
      current && typeof current === 'object' ? { ...current, [channel]: checked } : { [channel]: checked };
    set({ categories: { ...(preferences?.categories || {}), [category]: nextCategory } });
  };

  return (
    <div className="space-y-4" data-testid="notification-preferences-matrix">
      <div className="space-y-2.5" data-testid="pref-channel-toggles">
        <p className="text-xs font-bold text-ink">Channels</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {catalog.channels.map((channel) => {
            const checked = boolValue(preferences, catalog, channel.preferenceKey);
            return (
              <label
                key={channel.key}
                className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs"
              >
                <input
                  type="checkbox"
                  data-testid={`pref-channel-${channel.key}`}
                  checked={checked}
                  disabled={disabled}
                  onChange={(e) => set({ [channel.preferenceKey]: e.target.checked })}
                  className="h-4 w-4 rounded text-brand-600 focus:ring-brand-500"
                />
                <span className="font-semibold text-ink">{channel.label} notifications</span>
              </label>
            );
          })}
        </div>
        <p className="text-[11px] text-ink-soft">
          Security, critical safety and account notices always bypass opt-outs.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2" data-testid="pref-consent-controls">
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs">
          <input
            type="checkbox"
            data-testid="pref-transactional"
            checked={boolValue(preferences, catalog, 'transactionalNotify')}
            disabled={disabled}
            onChange={(e) => set({ transactionalNotify: e.target.checked })}
            className="h-4 w-4 rounded text-brand-600 focus:ring-brand-500"
          />
          <span>
            <span className="block font-semibold text-ink">Transactional alerts</span>
            <span className="text-[11px] text-ink-soft">Booking, payment, contract and ride updates</span>
          </span>
        </label>
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs">
          <input
            type="checkbox"
            data-testid="pref-marketing"
            checked={boolValue(preferences, catalog, 'marketingNotify')}
            disabled={disabled}
            onChange={(e) => set({ marketingNotify: e.target.checked })}
            className="h-4 w-4 rounded text-brand-600 focus:ring-brand-500"
          />
          <span>
            <span className="block font-semibold text-ink">Marketing & offers</span>
            <span className="text-[11px] text-ink-soft">Optional promotions and seasonal offers</span>
          </span>
        </label>
        <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-line bg-surface px-3 py-2 text-xs">
          <input
            type="checkbox"
            data-testid="pref-daily-digest"
            checked={boolValue(preferences, catalog, 'dailyDigest')}
            disabled={disabled}
            onChange={(e) => set({ dailyDigest: e.target.checked })}
            className="h-4 w-4 rounded text-brand-600 focus:ring-brand-500"
          />
          <span>
            <span className="block font-semibold text-ink">Daily approvals digest</span>
            <span className="text-[11px] text-ink-soft">One summary email per day of pending approvals</span>
          </span>
        </label>
        <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs">
          <label htmlFor="pref-digest-mode" className="block font-semibold text-ink">
            Delivery mode
          </label>
          <select
            id="pref-digest-mode"
            data-testid="pref-digest-mode"
            value={preferences?.digestMode === 'daily' ? 'daily' : 'instant'}
            disabled={disabled}
            onChange={(e) => set({ digestMode: e.target.value })}
            className="mt-1 h-9 w-full rounded-md border border-line bg-surface px-2 text-xs"
          >
            <option value="instant">Instant delivery</option>
            <option value="daily">Daily digest for low/normal priority</option>
          </select>
        </div>
      </div>

      <div className="space-y-2 rounded-lg border border-line bg-surface p-3" data-testid="pref-quiet-hours">
        <label className="flex cursor-pointer items-center gap-2.5 text-xs">
          <input
            type="checkbox"
            data-testid="pref-quiet-enabled"
            checked={Boolean(quiet.enabled)}
            disabled={disabled}
            onChange={(e) => setQuiet({ enabled: e.target.checked })}
            className="h-4 w-4 rounded text-brand-600 focus:ring-brand-500"
          />
          <span className="font-semibold text-ink">Quiet hours for non-urgent outbound messages</span>
        </label>
        <div className="grid gap-2 sm:grid-cols-3">
          <div>
            <label htmlFor="pref-quiet-start" className="field-label">
              Start
            </label>
            <input
              id="pref-quiet-start"
              type="time"
              value={quiet.start || '22:00'}
              disabled={disabled || !quiet.enabled}
              onChange={(e) => setQuiet({ start: e.target.value })}
              className="mt-1 h-9 w-full rounded-md border border-line bg-surface px-2 text-xs"
            />
          </div>
          <div>
            <label htmlFor="pref-quiet-end" className="field-label">
              End
            </label>
            <input
              id="pref-quiet-end"
              type="time"
              value={quiet.end || '07:00'}
              disabled={disabled || !quiet.enabled}
              onChange={(e) => setQuiet({ end: e.target.value })}
              className="mt-1 h-9 w-full rounded-md border border-line bg-surface px-2 text-xs"
            />
          </div>
          <div>
            <label htmlFor="pref-quiet-timezone" className="field-label">
              Timezone
            </label>
            <input
              id="pref-quiet-timezone"
              value={quiet.timezone || 'Asia/Kolkata'}
              disabled={disabled || !quiet.enabled}
              onChange={(e) => setQuiet({ timezone: e.target.value })}
              className="mt-1 h-9 w-full rounded-md border border-line bg-surface px-2 text-xs"
            />
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold text-ink">Category & event-channel matrix</p>
          <span className="text-[11px] text-ink-soft">
            Toggle a channel off per category; critical events stay on.
          </span>
        </div>
        <div className="overflow-x-auto rounded-lg border border-line" data-testid="pref-category-matrix">
          <table className="min-w-full text-left text-xs">
            <thead className="bg-surface text-[11px] uppercase tracking-wide text-ink-soft">
              <tr>
                <th className="px-3 py-2 font-semibold">Category</th>
                {catalog.channels.map((channel) => (
                  <th key={channel.key} className="px-3 py-2 text-center font-semibold">
                    {channel.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {catalog.categories.map((category) => {
                const protectedCount = category.events.filter((event) => event.protected).length;
                return (
                  <tr key={category.key} className="border-t border-line">
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-ink">{category.label}</span>
                        {protectedCount > 0 && (
                          <Badge tone="warn">{protectedCount} protected</Badge>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-ink-soft">
                        {category.events.length} event{category.events.length === 1 ? '' : 's'}
                      </div>
                    </td>
                    {catalog.channels.map((channel) => (
                      <td key={channel.key} className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${category.label} ${channel.label}`}
                          data-testid={`pref-category-${category.key}-${channel.key}`}
                          checked={categoryChannelValue(preferences, category.key, channel.key)}
                          disabled={disabled}
                          onChange={(e) =>
                            setCategory(category.key, channel.key, e.target.checked)
                          }
                          className="h-4 w-4 rounded text-brand-600 focus:ring-brand-500"
                        />
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-ink-soft">
          Protected events ({catalog.protectedEvents.slice(0, 4).join(', ')}
          {catalog.protectedEvents.length > 4 ? ', ...' : ''}) always deliver for security and safety.
        </p>
      </div>
    </div>
  );
}

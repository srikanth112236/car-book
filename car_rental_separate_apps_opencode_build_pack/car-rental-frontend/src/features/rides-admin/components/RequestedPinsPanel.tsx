import { useCallback, useEffect, useState } from 'react';
import { BellRing, MapPin, Plus, RefreshCw } from 'lucide-react';
import { ApiError } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import {
  newRidesConfigIdempotencyKey,
  ridesConfigApi,
  type RideZoneView,
} from '../api/rides-config.api';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card } from '@/shared/components/ui/Card';

interface DemandItem {
  pincode: string;
  city?: string;
  requestCount: number;
  lastRequestedAt?: string;
  lat?: number;
  lng?: number;
}

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

function formatRelativeDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function RequestedPinsPanel({
  zones,
  companyId,
  onZonesChanged,
}: {
  zones: RideZoneView[];
  companyId?: string;
  onZonesChanged: () => Promise<void>;
}) {
  const [items, setItems] = useState<DemandItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [targetZoneId, setTargetZoneId] = useState('');
  const [busyPin, setBusyPin] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!targetZoneId && zones.length > 0) {
      const firstActive = zones.find((z) => z.active) ?? zones[0];
      setTargetZoneId(firstActive.zoneId);
    }
  }, [zones, targetZoneId]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await ridesConfigApi.listZoneDemandRequests(companyId);
      setItems(Array.isArray(res?.items) ? res.items : []);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  const enablePin = async (pin: string) => {
    if (!targetZoneId) {
      setError('Select a target ride zone first.');
      return;
    }
    const zone = zones.find((z) => z.zoneId === targetZoneId);
    setBusyPin(pin);
    setError(null);
    setNotice(null);
    try {
      const res = await ridesConfigApi.bulkUpdateZonePincodes(
        targetZoneId,
        { pincodes: [pin], mode: 'add', dryRun: false, onConflict: 'block' },
        newRidesConfigIdempotencyKey('demand-enable-pin'),
        companyId,
      );
      if (res.conflicts.length > 0) {
        setError(`PIN ${pin} is already active in "${res.conflicts[0].zoneName}".`);
      } else {
        setNotice(`Enabled ${pin} in "${zone?.name ?? targetZoneId}". Riders can now book immediately.`);
        await onZonesChanged();
        await load();
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusyPin(null);
    }
  };

  const targetZone = zones.find((z) => z.zoneId === targetZoneId) ?? null;

  return (
    <Card className="!p-0 overflow-hidden">
      <div className="space-y-3 border-b border-line bg-slate-50/60 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-ink">Rider-Requested Out-of-Zone PINs</h3>
            <p className="text-xs text-ink-soft">
              Real demand captured when customers tap &ldquo;Notify Me When Live&rdquo; outside active zones.
            </p>
          </div>
          <Button size="sm" variant="secondary" loading={loading} onClick={() => void load()}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-bold uppercase tracking-wide text-ink-mute">
            Add to zone:
          </span>
          {zones.length === 0 ? (
            <span className="text-xs text-amber-800">Create a ride zone first.</span>
          ) : (
            zones.map((z) => (
              <button
                key={z.zoneId}
                type="button"
                onClick={() => setTargetZoneId(z.zoneId)}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-[11px] font-bold transition-colors',
                  z.zoneId === targetZoneId
                    ? 'border-emerald-700 bg-emerald-700 text-white'
                    : 'border-line bg-white text-ink-soft hover:border-emerald-300 hover:text-ink',
                )}
              >
                {z.name}
                {!z.active ? ' (paused)' : ''}
              </button>
            ))
          )}
        </div>
      </div>

      {error ? (
        <div className="border-b border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-800">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-800">
          {notice}
        </div>
      ) : null}

      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-line bg-surface text-[11px] font-bold uppercase tracking-wider text-ink-mute">
              <th className="px-4 py-2.5">PIN Code</th>
              <th className="px-4 py-2.5">City</th>
              <th className="px-4 py-2.5">Unique Riders</th>
              <th className="px-4 py-2.5">Last Requested</th>
              <th className="px-4 py-2.5">Coverage</th>
              <th className="px-4 py-2.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/60 bg-surface">
            {loading ? (
              Array.from({ length: 4 }).map((_, idx) => (
                <tr key={idx}>
                  <td colSpan={6} className="px-4 py-2.5">
                    <div className="h-5 animate-pulse rounded bg-slate-100" />
                  </td>
                </tr>
              ))
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center text-ink-soft">
                  <BellRing className="mx-auto mb-2 h-5 w-5 text-ink-mute" />
                  <p className="text-sm font-bold text-ink">No requested PINs yet</p>
                  <p className="mt-0.5 text-xs">
                    When riders outside active zones tap &ldquo;Notify Me&rdquo;, they appear here sorted by demand.
                  </p>
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const liveZone = zones.find(
                  (z) => z.active && (z.pincodes ?? []).includes(item.pincode),
                );
                return (
                  <tr key={item.pincode} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono text-[13px] font-bold text-ink">
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-emerald-700" />
                        {item.pincode}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-medium text-ink">{item.city || '—'}</td>
                    <td className="px-4 py-2.5">
                      <Badge tone="warn">{item.requestCount} rider{item.requestCount === 1 ? '' : 's'}</Badge>
                    </td>
                    <td className="px-4 py-2.5 text-ink-soft tabular-nums">
                      {formatRelativeDate(item.lastRequestedAt)}
                    </td>
                    <td className="px-4 py-2.5">
                      {liveZone ? (
                        <Badge tone="ok">Live · {liveZone.name}</Badge>
                      ) : (
                        <Badge tone="neutral">Waiting</Badge>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {liveZone ? (
                        <span className="text-[11px] font-semibold text-emerald-700">Enabled</span>
                      ) : (
                        <Button
                          size="sm"
                          variant="primary"
                          loading={busyPin === item.pincode}
                          disabled={!targetZone || Boolean(busyPin)}
                          onClick={() => void enablePin(item.pincode)}
                        >
                          <Plus className="mr-1 h-3 w-3" />
                          Enable PIN
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

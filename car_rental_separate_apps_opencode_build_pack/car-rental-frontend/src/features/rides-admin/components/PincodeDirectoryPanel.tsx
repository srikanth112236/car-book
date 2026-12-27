import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, MapPin, Plus, Search, X } from 'lucide-react';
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
import { Input } from '@/shared/components/ui/Input';

interface DirectoryItem {
  pincode: string;
  city: string;
  district: string;
  state: string;
  lat: number;
  lng: number;
  precision: string;
  zones: Array<{ zoneId: string; name: string; active: boolean }>;
}

const PAGE_SIZE = 40;
const DEBOUNCE_MS = 280;

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

export function PincodeDirectoryPanel({
  zones,
  companyId,
  onZonesChanged,
}: {
  zones: RideZoneView[];
  companyId?: string;
  onZonesChanged: () => Promise<void>;
}) {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<DirectoryItem[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [targetZoneId, setTargetZoneId] = useState<string>('');
  const [busyPin, setBusyPin] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const reqSeqRef = useRef(0);

  // Pick first active zone by default for 1-click "+ Add"
  useEffect(() => {
    if (!targetZoneId && zones.length > 0) {
      const firstActive = zones.find((z) => z.active) ?? zones[0];
      setTargetZoneId(firstActive.zoneId);
    }
  }, [zones, targetZoneId]);

  // Debounce search input (280ms) & reset to page 1 on query change
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const fetchDirectory = useCallback(async (q: string, p: number) => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await ridesConfigApi.listPincodeDirectory({ q, page: p, limit: PAGE_SIZE, companyId });
      if (seq !== reqSeqRef.current) return;
      setItems(res.items ?? []);
      setSuggestions(res.suggestions ?? []);
      setTotal(res.total ?? 0);
      setTotalPages(res.totalPages ?? 1);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(errorText(err));
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    void fetchDirectory(debouncedQuery, page);
  }, [debouncedQuery, page, fetchDirectory]);

  const addPinToZone = async (pin: string) => {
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
        newRidesConfigIdempotencyKey('dir-add-pin'),
        companyId,
      );
      if (res.conflicts.length > 0) {
        setError(`PIN ${pin} is already active in "${res.conflicts[0].zoneName}".`);
      } else {
        setNotice(
          `Added ${pin} to "${zone?.name ?? targetZoneId}". Rides & pilot dispatch are now enabled for this PIN.`,
        );
        await onZonesChanged();
        await fetchDirectory(debouncedQuery, page);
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
      {/* Top Toolbar: Debounced Search + Target Zone Pills */}
      <div className="space-y-3 border-b border-line bg-slate-50/60 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-mute" />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search PIN, city, district or state…"
              aria-label="Search India pincode directory"
              className="!h-10 pl-9 pr-8 text-sm"
            />
            {searchInput ? (
              <button
                type="button"
                aria-label="Clear pincode search"
                onClick={() => setSearchInput('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-ink-mute hover:bg-slate-200 hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <div className="text-xs font-semibold text-ink-soft tabular-nums">
            {total.toLocaleString('en-IN')} PINs · Page {page} of {totalPages} ({PAGE_SIZE}/page)
          </div>
        </div>

        {/* Autocomplete Suggestions */}
        {suggestions.length > 0 && searchInput.trim().length >= 2 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">
              Suggestions:
            </span>
            {suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSearchInput(s)}
                className="rounded-full border border-emerald-200 bg-white px-2.5 py-0.5 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-50"
              >
                {s}
              </button>
            ))}
          </div>
        ) : null}

        {/* Target Zone Selector Pills (1-click Add destination) */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold uppercase tracking-wide text-ink-mute mr-1">
            Add to zone:
          </span>
          {zones.length === 0 ? (
            <span className="text-xs text-amber-800">Create a ride zone first.</span>
          ) : (
            zones.map((z) => {
              const active = z.zoneId === targetZoneId;
              return (
                <button
                  key={z.zoneId}
                  type="button"
                  onClick={() => setTargetZoneId(z.zoneId)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[11px] font-bold transition-colors',
                    active
                      ? 'border-emerald-700 bg-emerald-700 text-white'
                      : 'border-line bg-white text-ink-soft hover:border-emerald-300 hover:text-ink',
                  )}
                >
                  {z.name}
                  {!z.active ? ' (paused)' : ''}
                </button>
              );
            })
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

      {/* Paginated 40/page Table */}
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-line bg-surface text-[11px] font-bold uppercase tracking-wider text-ink-mute">
              <th className="px-4 py-2.5">PIN Code</th>
              <th className="px-4 py-2.5">City / Area</th>
              <th className="px-4 py-2.5">District</th>
              <th className="px-4 py-2.5">State</th>
              <th className="px-4 py-2.5">Coordinates</th>
              <th className="px-4 py-2.5">Ride Status</th>
              <th className="px-4 py-2.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/60 bg-surface">
            {loading ? (
              Array.from({ length: 8 }).map((_, idx) => (
                <tr key={idx}>
                  <td colSpan={7} className="px-4 py-2.5">
                    <div className="h-5 animate-pulse rounded bg-slate-100" />
                  </td>
                </tr>
              ))
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-ink-soft">
                  <MapPin className="mx-auto mb-1.5 h-5 w-5 text-ink-mute" />
                  No pincodes matched &ldquo;{debouncedQuery}&rdquo;.
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const activeZone = item.zones.find((z) => z.active);
                const inTarget = item.zones.some((z) => z.zoneId === targetZoneId);
                return (
                  <tr key={item.pincode} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2 font-mono text-[13px] font-bold text-ink">
                      {item.pincode}
                    </td>
                    <td className="px-4 py-2 font-medium text-ink">{item.city || '—'}</td>
                    <td className="px-4 py-2 text-ink-soft">{item.district || '—'}</td>
                    <td className="px-4 py-2 text-ink-soft">{item.state || '—'}</td>
                    <td className="px-4 py-2 font-mono text-[11px] text-ink-mute">
                      {item.lat && item.lng ? `${item.lat.toFixed(4)}, ${item.lng.toFixed(4)}` : '—'}
                    </td>
                    <td className="px-4 py-2">
                      {activeZone ? (
                        <Badge tone="ok">Live · {activeZone.name}</Badge>
                      ) : item.zones.length > 0 ? (
                        <Badge tone="warn">Paused · {item.zones[0].name}</Badge>
                      ) : (
                        <Badge tone="neutral">Not active</Badge>
                      )}
                    </td>
                    <td className="px-4 py-2 text-right">
                      {inTarget ? (
                        <span className="text-[11px] font-semibold text-emerald-700">Added</span>
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={busyPin === item.pincode}
                          disabled={!targetZone || Boolean(busyPin) || Boolean(activeZone)}
                          onClick={() => void addPinToZone(item.pincode)}
                        >
                          <Plus className="mr-1 h-3 w-3" />
                          Add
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

      {/* Pagination Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-slate-50/60 px-4 py-2.5">
        <span className="text-xs text-ink-soft tabular-nums">
          Showing {(page - 1) * PAGE_SIZE + (items.length ? 1 : 0)}–
          {(page - 1) * PAGE_SIZE + items.length} of {total.toLocaleString('en-IN')}
        </span>
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft className="h-4 w-4" />
            Prev
          </Button>
          <span className="px-2 text-xs font-bold text-ink tabular-nums">
            {page} / {totalPages}
          </span>
          <Button
            size="sm"
            variant="secondary"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            Next
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </Card>
  );
}

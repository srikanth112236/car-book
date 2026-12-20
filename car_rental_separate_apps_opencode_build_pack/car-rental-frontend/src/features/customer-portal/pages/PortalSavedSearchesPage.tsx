import { useCallback, useEffect, useState } from 'react';
import { mkMoney } from '@/lib/marketplace-money';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  BellOff,
  Bookmark,
  Check,
  Pencil,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { portalApi } from '../api/portal.api';
import '@/features/public/components/marketplace/marketplace.css';

interface SavedSearch {
  _id: string;
  name: string;
  filters: Record<string, any>;
  query: string;
  alertsEnabled: boolean;
  lastAlertedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  matchCount: number;
}

const ASSET_LABEL: Record<string, string> = {
  car: 'Car',
  bike: 'Bike / scooter',
  threeWheeler: 'Auto / 3W',
  tempo: 'Tempo traveller',
  bus: 'Bus / coach',
  truck: 'Truck / lorry',
  trailer: 'Trailer',
  jcb: 'JCB / backhoe',
  crane: 'Crane',
  equipment: 'Equipment',
};

const FILTER_KEYS = [
  'q',
  'assetClass',
  'city',
  'origin',
  'destination',
  'from',
  'to',
  'minPrice',
  'maxPrice',
  'passengers',
  'seats',
  'duration',
  'fuel',
  'transmission',
  'oneWay',
  'instantBook',
  'withDriver',
  'sellerType',
  'pickupPincode',
  'dropPincode',
  'radiusKm',
  'weightKg',
  'volumeCbm',
  'itemType',
  'sameDay',
  'loadingHelp',
  'declaredValue',
  'lat',
  'lng',
  'mode',
  'priceUnit',
  'allIn',
] as const;

const inr = (n: number) => mkMoney(n);

function fmtDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function summarizeFilters(filters: Record<string, any>): string[] {
  const chips: string[] = [];
  for (const key of FILTER_KEYS) {
    const value = filters?.[key];
    if (value === undefined || value === null || value === '') continue;
    if (key === 'assetClass') chips.push(ASSET_LABEL[String(value)] || String(value));
    else if (key === 'q') chips.push(`Search: “${String(value)}”`);
    else if (key === 'city') chips.push(String(value));
    else if (key === 'origin') chips.push(`From ${value}`);
    else if (key === 'destination') chips.push(`To ${value}`);
    else if (key === 'from') chips.push(`Pickup ${value}`);
    else if (key === 'to') chips.push(`Return ${value}`);
    else if (key === 'minPrice') chips.push(`Min ${inr(value)}/day`);
    else if (key === 'maxPrice') chips.push(`Max ${inr(value)}/day`);
    else if (key === 'passengers') chips.push(`${value} passenger${Number(value) === 1 ? '' : 's'}`);
    else if (key === 'seats') chips.push(`${value}+ seats`);
    else if (key === 'duration') chips.push(String(value));
    else if (key === 'fuel') chips.push(String(value));
    else if (key === 'transmission') chips.push(String(value));
    else if (key === 'oneWay') chips.push('One-way');
    else if (key === 'instantBook') chips.push('Instant book');
    else if (key === 'withDriver') chips.push(value === true || value === 'true' || value === '1' ? 'With driver' : 'Self-drive');
    else if (key === 'sellerType') chips.push(String(value).replace('_', ' '));
    else if (key === 'mode') chips.push(value === 'delivery' ? 'Local delivery' : String(value));
    else if (key === 'pickupPincode') chips.push(`Pickup ${value}`);
    else if (key === 'dropPincode') chips.push(`Drop ${value}`);
    else if (key === 'radiusKm') chips.push(`≤ ${value} km`);
    else if (key === 'weightKg') chips.push(`${value} kg`);
    else if (key === 'volumeCbm') chips.push(`${value} cbm`);
    else if (key === 'itemType') chips.push(String(value).replace(/_/g, ' '));
    else if (key === 'sameDay') chips.push('Same-day');
    else if (key === 'loadingHelp') chips.push('Loading help');
    else if (key === 'declaredValue') chips.push(`Declared ${inr(value)}`);
    else if (key === 'lat') chips.push(`Lat ${value}`);
    else if (key === 'lng') chips.push(`Lng ${value}`);
    else if (key === 'priceUnit') chips.push(`Price per /${value === 'hour' ? 'hr' : value === 'week' ? 'wk' : value === 'month' ? 'mo' : value}`);
    else if (key === 'allIn') chips.push('Incl. GST + fuel + bata');
  }
  return chips;
}

function resultsPath(search: SavedSearch): string {
  const raw = String(search.query || '').trim();
  if (raw) return `/marketplace${raw.startsWith('?') ? raw : `?${raw}`}`;
  const params = new URLSearchParams();
  for (const key of FILTER_KEYS) {
    const value = search.filters?.[key];
    if (value === undefined || value === null || value === '') continue;
    params.set(key, typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value));
  }
  const qs = params.toString();
  return qs ? `/marketplace?${qs}` : '/marketplace';
}

/** Customer portal saved searches + alert controls (Phase 7). */
export function PortalSavedSearchesPage() {
  const [rows, setRows] = useState<SavedSearch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [busyId, setBusyId] = useState('');
  const [editingId, setEditingId] = useState('');
  const [editName, setEditName] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await portalApi.savedSearches();
      setRows(Array.isArray(data) ? data : []);
    } catch (e: any) {
      setError(e?.message || 'Could not load your saved searches');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  const toggleAlerts = async (row: SavedSearch) => {
    setBusyId(row._id);
    setError('');
    setMessage('');
    try {
      const updated = await portalApi.updateSavedSearch(row._id, { alertsEnabled: !row.alertsEnabled });
      setRows((prev) => prev.map((item) => (item._id === row._id ? { ...item, ...updated } : item)));
      setMessage(`Alerts ${updated.alertsEnabled ? 'turned on' : 'turned off'} for “${row.name}”.`);
    } catch (e: any) {
      setError(e?.message || 'Could not update alerts');
    } finally {
      setBusyId('');
    }
  };

  const startRename = (row: SavedSearch) => {
    setEditingId(row._id);
    setEditName(row.name);
    setConfirmDeleteId('');
    setError('');
  };

  const saveRename = async (row: SavedSearch) => {
    const name = editName.trim();
    if (!name) {
      setError('Search name cannot be empty');
      return;
    }
    setBusyId(row._id);
    setError('');
    setMessage('');
    try {
      const updated = await portalApi.updateSavedSearch(row._id, { name });
      setRows((prev) => prev.map((item) => (item._id === row._id ? { ...item, ...updated } : item)));
      setEditingId('');
      setMessage(`Saved search renamed to “${updated.name}”.`);
    } catch (e: any) {
      setError(e?.message || 'Could not rename the search');
    } finally {
      setBusyId('');
    }
  };

  const remove = async (row: SavedSearch) => {
    setBusyId(row._id);
    setError('');
    setMessage('');
    try {
      await portalApi.deleteSavedSearch(row._id);
      setRows((prev) => prev.filter((item) => item._id !== row._id));
      setConfirmDeleteId('');
      setMessage(`Deleted “${row.name}”.`);
    } catch (e: any) {
      setError(e?.message || 'Could not delete the search');
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="mk-root min-h-screen bg-[#f7f4ee]">
      <div className="mx-auto max-w-4xl px-4 pb-16 pt-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/customer/marketplace"
            className="mk-tap inline-flex items-center gap-1.5 rounded-full border border-[#e2dcd0] bg-[#fffdf9] px-3.5 py-1.5 text-xs font-semibold text-[#0f5e4f] transition hover:border-[#0f5e4f]/40"
          >
            <ArrowLeft size={13} aria-hidden /> Marketplace trips
          </Link>
          <Link
            to="/marketplace"
            className="mk-tap inline-flex items-center gap-1.5 text-xs font-semibold text-[#0f5e4f] hover:underline"
          >
            Browse marketplace <ArrowRight size={13} aria-hidden />
          </Link>
        </div>

        <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-[#0f5e4f]">
              <Bookmark size={14} aria-hidden /> Saved-search alerts
            </div>
            <h1 className="mk-display mt-1 text-3xl font-bold tracking-[-0.03em] text-[#12201c]">Saved searches</h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#5d6a65]">
              Save the searches you care about and get an in-app alert the moment a new live listing matches your
              filters. Each listing alerts you once.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setReloadKey((k) => k + 1)}
            disabled={loading}
            aria-label="Refresh saved searches"
            className="mk-tap inline-flex items-center gap-1.5 rounded-full border border-[#e2dcd0] bg-[#fffdf9] px-3 py-1.5 text-[11px] font-semibold text-[#5d6a65] transition hover:border-[#0f5e4f]/40 hover:text-[#0f5e4f] disabled:opacity-50"
          >
            <RefreshCw size={12} aria-hidden className={loading ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>

        {error && (
          <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-red-700 ring-1 ring-red-200"
            >
              Try again
            </button>
          </div>
        )}
        {message && (
          <div role="status" className="mt-4 rounded-2xl border border-[#cfe0d9] bg-[#eef5f2] px-4 py-3 text-xs font-semibold text-[#0b4b40]">
            {message}
          </div>
        )}

        <div className="mt-4 flex items-start gap-2 rounded-2xl border border-[#ebe5da] bg-[#fffdf9] px-4 py-3 text-[11px] leading-relaxed text-[#5d6a65]">
          <ShieldCheck size={14} aria-hidden className="mt-0.5 shrink-0 text-[#0f5e4f]" />
          Alerts arrive in your notification bell and this portal whenever an operator publishes a matching listing.
          Toggle alerts off any time — your saved filters stay here.
        </div>

        {loading && rows.length === 0 ? (
          <div className="mt-5 space-y-3" role="status" aria-label="Loading saved searches">
            {Array.from({ length: 2 }).map((_, i) => (
              <div key={i} className="mk-shimmer h-36 rounded-[24px]" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="mt-5 rounded-[24px] border border-dashed border-[#d8d2c5] bg-[#fffdf9] p-8 text-center" data-testid="saved-searches-empty">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#eef5f2] text-[#0f5e4f]">
              <Search size={20} aria-hidden />
            </div>
            <div className="mk-display mt-3 text-lg font-bold text-[#12201c]">No saved searches yet</div>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[#77807b]">
              Run a search on the marketplace and choose <span className="font-semibold text-[#25332e]">Save search</span>{' '}
              to get alerted when new vehicles match it.
            </p>
            <Link
              to="/marketplace"
              className="mk-tap mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#0f5e4f] px-4 py-2.5 text-xs font-bold text-white"
            >
              Browse marketplace <ArrowRight size={13} aria-hidden />
            </Link>
          </div>
        ) : (
          <div className="mt-5 space-y-3" data-testid="saved-searches-list">
            {rows.map((row) => {
              const chips = summarizeFilters(row.filters || {});
              const editing = editingId === row._id;
              const busy = busyId === row._id;
              const confirming = confirmDeleteId === row._id;
              return (
                <article
                  key={row._id}
                  data-testid="saved-search-card"
                  data-search-id={row._id}
                  data-alerts={row.alertsEnabled ? 'on' : 'off'}
                  className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5 shadow-[0_20px_50px_-45px_rgba(18,32,28,0.55)]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      {editing ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <label htmlFor={`rename-${row._id}`} className="sr-only">
                            Search name
                          </label>
                          <input
                            id={`rename-${row._id}`}
                            aria-label="Search name"
                            value={editName}
                            maxLength={80}
                            onChange={(e) => setEditName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void saveRename(row);
                              }
                            }}
                            className="min-w-[200px] flex-1 rounded-xl border border-[#ddd6c8] bg-white px-3 py-2 text-sm font-semibold text-[#12201c] outline-none focus:border-[#0f5e4f] focus:ring-2 focus:ring-[#0f5e4f]/15"
                          />
                          <button
                            type="button"
                            onClick={() => void saveRename(row)}
                            disabled={busy}
                            className="mk-tap inline-flex items-center gap-1 rounded-full bg-[#0f5e4f] px-3 py-1.5 text-[11px] font-bold text-white disabled:opacity-50"
                          >
                            <Check size={12} aria-hidden /> Save name
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId('');
                              setError('');
                            }}
                            className="mk-tap inline-flex items-center gap-1 rounded-full border border-[#e2dcd0] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#5d6a65]"
                          >
                            <X size={12} aria-hidden /> Cancel
                          </button>
                        </div>
                      ) : (
                        <h2 className="mk-display break-words text-lg font-bold tracking-tight text-[#12201c]">{row.name}</h2>
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#77807b]">
                        <span
                          data-testid="saved-search-match-count"
                          className="rounded-full bg-[#eef5f2] px-2.5 py-0.5 font-bold text-[#0b4b40] ring-1 ring-[#cfe0d9]"
                        >
                          {row.matchCount} live match{row.matchCount === 1 ? '' : 'es'} now
                        </span>
                        {row.lastAlertedAt && (
                          <span className="rounded-full bg-[#fff3dc] px-2.5 py-0.5 font-semibold text-[#7a4c08] ring-1 ring-[#ecd2a5]">
                            Last alert {fmtDate(row.lastAlertedAt)}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={row.alertsEnabled}
                      aria-label={`Alerts for ${row.name}`}
                      disabled={busy}
                      onClick={() => void toggleAlerts(row)}
                      className={`mk-tap inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-bold transition disabled:opacity-50 ${
                        row.alertsEnabled
                          ? 'border-[#cfe0d9] bg-[#eef5f2] text-[#0b4b40]'
                          : 'border-[#e2dcd0] bg-[#f4f0e8] text-[#6c746f]'
                      }`}
                    >
                      {row.alertsEnabled ? <Bell size={12} aria-hidden /> : <BellOff size={12} aria-hidden />}
                      <span
                        aria-hidden
                        className={`relative inline-block h-3.5 w-6 rounded-full transition-colors ${row.alertsEnabled ? 'bg-[#0f5e4f]' : 'bg-[#c9c3b7]'}`}
                      >
                        <span
                          className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white shadow transition-all ${row.alertsEnabled ? 'left-3' : 'left-0.5'}`}
                        />
                      </span>
                      {row.alertsEnabled ? 'Alerts on' : 'Alerts off'}
                    </button>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Saved filters">
                    {chips.length > 0 ? (
                      chips.map((chip) => (
                        <span
                          key={chip}
                          className="rounded-full border border-[#ebe5da] bg-[#fbf9f4] px-2.5 py-1 text-[11px] font-medium text-[#4b5752]"
                        >
                          {chip}
                        </span>
                      ))
                    ) : (
                      <span className="rounded-full border border-[#ebe5da] bg-[#fbf9f4] px-2.5 py-1 text-[11px] font-medium text-[#4b5752]">
                        All live vehicles
                      </span>
                    )}
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <Link
                      to={resultsPath(row)}
                      data-testid="saved-search-results-link"
                      className="mk-tap inline-flex items-center gap-1.5 rounded-full bg-[#0f5e4f] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#0c4f43]"
                    >
                      View results <ArrowRight size={12} aria-hidden />
                    </Link>
                    {!editing && (
                      <button
                        type="button"
                        onClick={() => startRename(row)}
                        className="mk-tap inline-flex items-center gap-1.5 rounded-full border border-[#e2dcd0] bg-white px-3.5 py-2 text-xs font-semibold text-[#3d4944] transition hover:border-[#0f5e4f]/40"
                      >
                        <Pencil size={12} aria-hidden /> Rename
                      </button>
                    )}
                    {confirming ? (
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void remove(row)}
                          className="mk-tap rounded-full bg-[#9a3b3b] px-3.5 py-2 text-xs font-bold text-white disabled:opacity-50"
                        >
                          {busy ? 'Deleting...' : 'Confirm delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId('')}
                          className="mk-tap rounded-full border border-[#e2dcd0] bg-white px-3.5 py-2 text-xs font-semibold text-[#5d6a65]"
                        >
                          Keep
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(row._id);
                          setEditingId('');
                        }}
                        className="mk-tap inline-flex items-center gap-1.5 rounded-full border border-[#f0cfcf] bg-white px-3.5 py-2 text-xs font-semibold text-[#9a3b3b] transition hover:bg-[#fbe9e9]"
                      >
                        <Trash2 size={12} aria-hidden /> Delete
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

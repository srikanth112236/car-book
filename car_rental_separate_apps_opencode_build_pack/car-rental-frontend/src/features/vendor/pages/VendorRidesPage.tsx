import { useEffect, useMemo, useState } from 'react';
import { mkMoney } from '@/lib/marketplace-money';
import { api } from '@/lib/api-client';
import { ASSET_SPEC_CATALOG } from '@/features/public/lib/asset-specs';
import { MarketplaceMap } from '@/features/public/components/marketplace/MarketplaceMap';

type RideStopRow = { place: string; arriveAt: string; cost: string; breakMinutes: string; note: string };
type RideExtraRow = { name: string; price: string };

type FormState = {
  title: string;
  description: string;
  assetClass: string;
  start: string;
  end: string;
  departureAt: string;
  seats: string;
  basePrice: string;
  stops: RideStopRow[];
  luggageAllowance: string;
  carryOn: boolean;
  luggageNote: string;
  extras: RideExtraRow[];
  freeHours: string;
  partialHours: string;
  partialPct: string;
};

type RideRow = {
  _id: string;
  rideId: string;
  title: string;
  description?: string;
  assetClass: string;
  route?: { start?: string; end?: string };
  departureAt?: string;
  seats: number;
  seatsBooked?: number;
  basePrice: number;
  stopsTotal?: number;
  totalPerSeat?: number;
  stops?: Array<{ place: string; arriveAt?: string; cost?: number; breakMinutes?: number; note?: string }>;
  luggage?: { allowanceKg?: number; carryOn?: boolean; note?: string };
  extras?: Array<{ name: string; price: number }>;
  cancellationPolicy?: { freeHours?: number; partialHours?: number; partialPct?: number };
  status: string;
  onBehalfOf?: string;
};

export const RIDE_DRAFT_KEY = 'mk-ride-draft';

const emptyForm: FormState = {
  title: '',
  description: '',
  assetClass: 'car',
  start: '',
  end: '',
  departureAt: '',
  seats: '4',
  basePrice: '',
  stops: [],
  luggageAllowance: '',
  carryOn: true,
  luggageNote: '',
  extras: [],
  freeHours: '24',
  partialHours: '6',
  partialPct: '50',
};

const CLASS_OPTIONS = ASSET_SPEC_CATALOG.assetClasses as Array<{ assetClass: string; label: string }>;

const STATUS_BADGE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-700',
  published: 'bg-emerald-100 text-emerald-800',
  paused: 'bg-amber-100 text-amber-800',
  cancelled: 'bg-red-100 text-red-700',
};

const CLASS_LABEL: Record<string, string> = Object.fromEntries(CLASS_OPTIONS.map((c) => [c.assetClass, c.label]));

const inr = (n: number) => mkMoney(n);

/** Draft datetime-local value from an ISO timestamp (local time, no seconds). */
function toLocalInput(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDeparture(iso?: string): string {
  if (!iso) return 'No departure set';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'No departure set';
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function rideTotalPerSeat(base: string, stops: RideStopRow[]): { base: number; stopsTotal: number; total: number } {
  const baseNum = Math.max(0, Number(base) || 0);
  const stopsTotal = stops.reduce((sum, stop) => sum + Math.max(0, Number(stop.cost) || 0), 0);
  const round = (n: number) => Math.round(n * 100) / 100;
  return { base: round(baseNum), stopsTotal: round(stopsTotal), total: round(baseNum + stopsTotal) };
}

function toForm(ride: RideRow): FormState {
  return {
    title: ride.title || '',
    description: ride.description || '',
    assetClass: ride.assetClass || 'car',
    start: ride.route?.start || '',
    end: ride.route?.end || '',
    departureAt: toLocalInput(ride.departureAt),
    seats: String(ride.seats ?? 4),
    basePrice: ride.basePrice ? String(ride.basePrice) : '',
    stops: (ride.stops ?? []).map((stop) => ({
      place: stop.place || '',
      arriveAt: stop.arriveAt || '',
      cost: stop.cost ? String(stop.cost) : '',
      breakMinutes: stop.breakMinutes ? String(stop.breakMinutes) : '',
      note: stop.note || '',
    })),
    luggageAllowance: ride.luggage?.allowanceKg ? String(ride.luggage.allowanceKg) : '',
    carryOn: ride.luggage?.carryOn !== false,
    luggageNote: ride.luggage?.note || '',
    extras: (ride.extras ?? []).map((extra) => ({ name: extra.name || '', price: extra.price ? String(extra.price) : '' })),
    freeHours: String(ride.cancellationPolicy?.freeHours ?? 24),
    partialHours: String(ride.cancellationPolicy?.partialHours ?? 6),
    partialPct: String(ride.cancellationPolicy?.partialPct ?? 50),
  };
}

function payloadFrom(form: FormState, status: 'draft' | 'published') {
  const stops = form.stops
    .filter((stop) => stop.place.trim())
    .map((stop) => ({
      place: stop.place.trim(),
      arriveAt: stop.arriveAt.trim() || undefined,
      cost: stop.cost !== '' ? Number(stop.cost) : undefined,
      breakMinutes: stop.breakMinutes !== '' ? Number(stop.breakMinutes) : undefined,
      note: stop.note.trim() || undefined,
    }));
  const extras = form.extras
    .filter((extra) => extra.name.trim())
    .map((extra) => ({ name: extra.name.trim(), price: Number(extra.price) || 0 }));
  return {
    title: form.title.trim(),
    description: form.description.trim() || undefined,
    assetClass: form.assetClass,
    route: { start: form.start.trim(), end: form.end.trim() },
    departureAt: form.departureAt ? new Date(form.departureAt).toISOString() : '',
    seats: Number(form.seats) || 1,
    basePrice: Number(form.basePrice) || 0,
    stops,
    luggage: {
      allowanceKg: form.luggageAllowance !== '' ? Number(form.luggageAllowance) : undefined,
      carryOn: form.carryOn,
      note: form.luggageNote.trim() || undefined,
    },
    extras,
    cancellationPolicy: {
      freeHours: Number(form.freeHours) || 0,
      partialHours: Number(form.partialHours) || 0,
      partialPct: Number(form.partialPct) || 0,
    },
    status,
  };
}

/**
 * Seller workspace for one-way scheduled rides (Phase 4): 3-step create/edit
 * flow with local draft autosave, live stop-cost re-totalling, route map
 * preview and publish/pause/delete lifecycle.
 */
export function VendorRidesPage() {
  const [rows, setRows] = useState<RideRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [formError, setFormError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<RideRow | null>(null);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);

  const reload = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api<RideRow[]>('/marketplace/rides/mine')
      .then((data) => {
        if (!cancelled) setRows(Array.isArray(data) ? data : []);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load rides');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  // Autosave new-ride drafts locally (restored next time the form opens).
  useEffect(() => {
    if (!showForm || editing) return;
    try {
      localStorage.setItem(RIDE_DRAFT_KEY, JSON.stringify(form));
    } catch {
      /* storage unavailable */
    }
  }, [form, showForm, editing]);

  const openCreate = () => {
    let restored: FormState | null = null;
    try {
      const raw = localStorage.getItem(RIDE_DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          restored = { ...emptyForm, ...parsed, stops: Array.isArray(parsed.stops) ? parsed.stops : [], extras: Array.isArray(parsed.extras) ? parsed.extras : [] };
        }
      }
    } catch {
      restored = null;
    }
    setEditing(null);
    setForm(restored ?? emptyForm);
    setDraftRestored(Boolean(restored && (restored.title || restored.start || restored.end)));
    setStep(1);
    setFormError('');
    setShowForm(true);
  };

  const openEdit = (ride: RideRow) => {
    setEditing(ride);
    setForm(toForm(ride));
    setDraftRestored(false);
    setStep(1);
    setFormError('');
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditing(null);
    setFormError('');
  };

  const patch = (values: Partial<FormState>) => setForm((f) => ({ ...f, ...values }));

  const setStop = (index: number, values: Partial<RideStopRow>) =>
    setForm((f) => ({ ...f, stops: f.stops.map((stop, i) => (i === index ? { ...stop, ...values } : stop)) }));

  const addStop = () =>
    setForm((f) => ({ ...f, stops: [...f.stops, { place: '', arriveAt: '', cost: '', breakMinutes: '', note: '' }] }));

  const removeStop = (index: number) => setForm((f) => ({ ...f, stops: f.stops.filter((_, i) => i !== index) }));

  const setExtra = (index: number, values: Partial<RideExtraRow>) =>
    setForm((f) => ({ ...f, extras: f.extras.map((extra, i) => (i === index ? { ...extra, ...values } : extra)) }));

  const addExtra = () => setForm((f) => ({ ...f, extras: [...f.extras, { name: '', price: '' }] }));
  const removeExtra = (index: number) => setForm((f) => ({ ...f, extras: f.extras.filter((_, i) => i !== index) }));

  const totals = useMemo(() => rideTotalPerSeat(form.basePrice, form.stops), [form.basePrice, form.stops]);

  const validateStep = (target: 1 | 2 | 3): string => {
    if (target >= 1) {
      if (form.title.trim().length < 3) return 'Enter a ride title (at least 3 characters).';
      if (!form.start.trim() || !form.end.trim()) return 'Enter both the start and end places.';
      if (form.start.trim().toLowerCase() === form.end.trim().toLowerCase()) return 'Start and end places must be different.';
      if (!form.departureAt) return 'Choose the departure date and time.';
      if (!(Number(form.seats) >= 1)) return 'Seats must be at least 1.';
    }
    if (target >= 2) {
      if (!(Number(form.basePrice) > 0)) return 'Enter a base price per seat greater than 0.';
      if (form.stops.some((stop) => stop.cost !== '' && Number(stop.cost) < 0)) return 'Stop cost cannot be negative.';
    }
    return '';
  };

  const goNext = () => {
    const problem = validateStep(step);
    if (problem) {
      setFormError(problem);
      return;
    }
    setFormError('');
    setStep((s) => (s === 1 ? 2 : 3));
  };

  const goBack = () => {
    setFormError('');
    setStep((s) => (s === 3 ? 2 : 1));
  };

  const saveRide = async (mode: 'draft' | 'published' | 'changes') => {
    const checkTo = mode === 'changes' ? 3 : 1;
    const problem = validateStep(checkTo) || validateStep(2);
    if (problem) {
      setFormError(problem);
      return;
    }
    if (mode === 'published') {
      const step1 = validateStep(1);
      if (step1) {
        setStep(1);
        setFormError(step1);
        return;
      }
    }
    setSaving(true);
    setFormError('');
    try {
      if (editing) {
        const body = payloadFrom(form, 'draft');
        const { status: _status, ...updatePayload } = body;
        await api(`/marketplace/rides/${editing._id}`, { method: 'PATCH', body: updatePayload });
        if (mode === 'published' || editing.status === 'published') {
          await api(`/marketplace/rides/${editing._id}/publish`, { method: 'POST' });
        }
        setMessage('Ride updated');
      } else {
        const status = mode === 'draft' ? 'draft' : 'published';
        await api('/marketplace/rides', { method: 'POST', body: payloadFrom(form, status) });
        try {
          localStorage.removeItem(RIDE_DRAFT_KEY);
        } catch {
          /* ignore */
        }
        setMessage(status === 'published' ? 'Ride published' : 'Ride saved as a draft');
      }
      setShowForm(false);
      setEditing(null);
      reload();
    } catch (e: any) {
      setFormError(e?.message || 'Could not save the ride');
    } finally {
      setSaving(false);
    }
  };

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setError('');
    setMessage('');
    try {
      await fn();
      setMessage(label);
      reload();
    } catch (e: any) {
      setError(e?.message || `${label} failed`);
    }
  };

  const publishRow = (ride: RideRow) => act('Ride published', () => api(`/marketplace/rides/${ride._id}/publish`, { method: 'POST' }));
  const pauseRow = (ride: RideRow) => act('Ride paused', () => api(`/marketplace/rides/${ride._id}/pause`, { method: 'POST' }));
  const deleteRow = (ride: RideRow) => {
    if (!window.confirm(`Delete ride "${ride.title}"?`)) return;
    return act('Ride deleted', () => api(`/marketplace/rides/${ride._id}`, { method: 'DELETE' }));
  };

  const steps: Array<{ id: 1 | 2 | 3; label: string }> = [
    { id: 1, label: 'Route & schedule' },
    { id: 2, label: 'Stops & fare' },
    { id: 3, label: 'Luggage, extras & publish' },
  ];

  return (
    <div className="min-h-screen bg-slate-50 p-6">
      <div className="mx-auto max-w-5xl">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">One-way rides</h1>
            <p className="mt-1 text-sm text-slate-500">
              Publish scheduled one-way rides with stops, break times, per-stop costs, luggage allowance and extras. Published rides appear in the marketplace one-way trip search.
            </p>
          </div>
          <button type="button" onClick={openCreate} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white">
            + New ride
          </button>
        </div>

        {error && <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
        {message && <div role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">{message}</div>}

        <div className="space-y-3">
          {loading ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Loading rides...</div>
          ) : rows.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-6">
              <div className="text-sm font-semibold text-slate-900">No one-way rides yet</div>
              <div className="mt-1 text-xs text-slate-500">
                Create your first ride: set the route, departure time, seats and fare, add stops with break times and costs, then publish.
              </div>
            </div>
          ) : (
            rows.map((ride) => {
              const stops = ride.stops ?? [];
              const left = Math.max(0, Number(ride.seats || 0) - Number(ride.seatsBooked || 0));
              return (
                <div key={ride._id} data-testid="vendor-ride-row" data-ride-id={ride.rideId} className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">{ride.title}</span>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_BADGE[ride.status] || 'bg-slate-100 text-slate-700'}`}>
                          {ride.status}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{CLASS_LABEL[ride.assetClass] || ride.assetClass}</span>
                        {ride.onBehalfOf && (
                          <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-100">
                            Created on behalf of seller
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-sm font-medium text-slate-700">
                        {ride.route?.start} → {ride.route?.end}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {formatDeparture(ride.departureAt)} · {stops.length} stop{stops.length === 1 ? '' : 's'} · {left} of {ride.seats} seats left · {inr(ride.totalPerSeat ?? ride.basePrice)}/seat
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {['draft', 'paused'].includes(ride.status) && (
                        <button className="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700" onClick={() => openEdit(ride)}>
                          Edit
                        </button>
                      )}
                      {['draft', 'paused'].includes(ride.status) && (
                        <button className="rounded-md bg-teal-700 px-2 py-1 text-xs font-semibold text-white" onClick={() => publishRow(ride)}>
                          Publish
                        </button>
                      )}
                      {ride.status === 'published' && (
                        <button className="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700" onClick={() => pauseRow(ride)}>
                          Pause
                        </button>
                      )}
                      {['draft', 'paused', 'cancelled'].includes(ride.status) && (
                        <button className="rounded-md border border-red-300 px-2 py-1 text-xs font-medium text-red-700" onClick={() => deleteRow(ride)}>
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {showForm && (
          <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4">
            <div className="mt-6 w-full max-w-3xl rounded-2xl bg-white p-6 shadow-xl">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">{editing ? 'Edit ride' : 'New one-way ride'}</h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {draftRestored ? 'Draft restored from this device. ' : ''}
                    {!editing ? 'Your changes are saved locally until you publish.' : 'Pause a published ride before editing it.'}
                  </p>
                </div>
                <button type="button" className="text-sm text-slate-500" onClick={closeForm}>
                  Close
                </button>
              </div>

              <ol className="mb-4 flex flex-wrap items-center gap-2 text-xs" aria-label="Ride form steps">
                {steps.map((item) => (
                  <li key={item.id} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (item.id < step) setStep(item.id);
                        else if (item.id === step + 1) goNext();
                      }}
                      aria-current={step === item.id ? 'step' : undefined}
                      className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 font-semibold transition ${
                        step === item.id
                          ? 'bg-teal-700 text-white'
                          : item.id < step
                            ? 'bg-emerald-50 text-emerald-800'
                            : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-white/20 text-[10px]">{item.id}</span>
                      {item.label}
                    </button>
                    {item.id < 3 && <span aria-hidden className="text-slate-300">→</span>}
                  </li>
                ))}
              </ol>

              {formError && (
                <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {formError}
                </div>
              )}

              {step === 1 && (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <label className="block text-xs font-medium text-slate-600 md:col-span-2">
                    Ride title *
                    <input
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      value={form.title}
                      onChange={(e) => patch({ title: e.target.value })}
                      placeholder="e.g. Hyderabad → Vijayawada express"
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-600">
                    Asset class
                    <select
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      value={form.assetClass}
                      onChange={(e) => patch({ assetClass: e.target.value })}
                    >
                      {CLASS_OPTIONS.map((option) => (
                        <option key={option.assetClass} value={option.assetClass}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-slate-600">
                    Seats *
                    <input
                      type="number"
                      min={1}
                      max={60}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      value={form.seats}
                      onChange={(e) => patch({ seats: e.target.value })}
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-600">
                    From city *
                    <input
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      value={form.start}
                      onChange={(e) => patch({ start: e.target.value })}
                      placeholder="Hyderabad"
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-600">
                    To city *
                    <input
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      value={form.end}
                      onChange={(e) => patch({ end: e.target.value })}
                      placeholder="Vijayawada"
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-600">
                    Departure *
                    <input
                      type="datetime-local"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      value={form.departureAt}
                      onChange={(e) => patch({ departureAt: e.target.value })}
                    />
                  </label>
                  <label className="block text-xs font-medium text-slate-600 md:col-span-2">
                    Description
                    <textarea
                      rows={2}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      value={form.description}
                      onChange={(e) => patch({ description: e.target.value })}
                      placeholder="Vehicle, pickup point, handover notes"
                    />
                  </label>
                  <div className="md:col-span-2">
                    <div className="mb-1 text-xs font-semibold text-slate-600">Route preview</div>
                    <MarketplaceMap
                      groups={[]}
                      route={{ from: form.start, to: form.end }}
                      onPickCity={() => undefined}
                      heightClass="h-[210px]"
                    />
                    <p className="mt-1 text-[10px] text-slate-500">Approximate city centres — exact stops are added in the next step.</p>
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="space-y-4">
                  <label className="block text-xs font-medium text-slate-600 sm:max-w-xs">
                    Base price per seat (₹) *
                    <input
                      type="number"
                      min={0}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      value={form.basePrice}
                      onChange={(e) => patch({ basePrice: e.target.value })}
                      placeholder="800"
                    />
                  </label>

                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-slate-700">Stops (optional)</div>
                      <button type="button" onClick={addStop} className="rounded-md border border-teal-600 px-2.5 py-1 text-xs font-semibold text-teal-700">
                        + Add stop
                      </button>
                    </div>
                    {form.stops.length === 0 ? (
                      <p className="mt-2 text-xs text-slate-500">No stops yet. Add stops with an arrival time, stop cost and break length.</p>
                    ) : (
                      <div className="mt-2 space-y-2">
                        {form.stops.map((stop, index) => (
                          <div key={index} data-testid={`ride-stop-row-${index}`} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-white p-3 md:grid-cols-6">
                            <label className="block text-[11px] font-medium text-slate-600 md:col-span-2">
                              Stop {index + 1} place
                              <input
                                className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                                value={stop.place}
                                onChange={(e) => setStop(index, { place: e.target.value })}
                                placeholder="Suryapet"
                              />
                            </label>
                            <label className="block text-[11px] font-medium text-slate-600">
                              Arrival time
                              <input
                                className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                                value={stop.arriveAt}
                                onChange={(e) => setStop(index, { arriveAt: e.target.value })}
                                placeholder="11:00"
                              />
                            </label>
                            <label className="block text-[11px] font-medium text-slate-600">
                              Stop cost (₹)
                              <input
                                type="number"
                                min={0}
                                className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                                value={stop.cost}
                                onChange={(e) => setStop(index, { cost: e.target.value })}
                                placeholder="100"
                              />
                            </label>
                            <label className="block text-[11px] font-medium text-slate-600">
                              Stop break (min)
                              <input
                                type="number"
                                min={0}
                                className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                                value={stop.breakMinutes}
                                onChange={(e) => setStop(index, { breakMinutes: e.target.value })}
                                placeholder="15"
                              />
                            </label>
                            <div className="flex flex-col justify-end gap-1">
                              <label className="block text-[11px] font-medium text-slate-600">
                                Stop note
                                <input
                                  className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                                  value={stop.note}
                                  onChange={(e) => setStop(index, { note: e.target.value })}
                                  placeholder="Tea break"
                                />
                              </label>
                              <button type="button" onClick={() => removeStop(index)} className="self-start text-[11px] font-medium text-red-600">
                                Remove stop
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-100 bg-emerald-50/70 px-4 py-3 text-sm text-emerald-900">
                    <div>
                      Base {inr(totals.base)} + stops {inr(totals.stopsTotal)} ={' '}
                      <span className="font-bold" data-testid="ride-total-per-seat">
                        {inr(totals.total)}
                      </span>{' '}
                      per seat
                    </div>
                    <div className="text-xs text-emerald-800/80">Re-totals automatically when stop costs change.</div>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="text-xs font-semibold text-slate-700">Luggage allowance</div>
                    <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-3">
                      <label className="block text-[11px] font-medium text-slate-600">
                        Luggage allowance (kg)
                        <input
                          type="number"
                          min={0}
                          className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                          value={form.luggageAllowance}
                          onChange={(e) => patch({ luggageAllowance: e.target.value })}
                          placeholder="20"
                        />
                      </label>
                      <label className="flex items-center gap-2 pt-4 text-xs font-medium text-slate-600">
                        <input type="checkbox" checked={form.carryOn} onChange={(e) => patch({ carryOn: e.target.checked })} />
                        Carry-on bag included
                      </label>
                      <label className="block text-[11px] font-medium text-slate-600">
                        Luggage note
                        <input
                          className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                          value={form.luggageNote}
                          onChange={(e) => patch({ luggageNote: e.target.value })}
                          placeholder="1 bag per seat"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-slate-700">Optional extras (priced per seat)</div>
                      <button type="button" onClick={addExtra} className="rounded-md border border-teal-600 px-2.5 py-1 text-xs font-semibold text-teal-700">
                        + Add extra
                      </button>
                    </div>
                    {form.extras.length === 0 ? (
                      <p className="mt-2 text-xs text-slate-500">No extras. Add snacks, luggage or seat preference add-ons if needed.</p>
                    ) : (
                      <div className="mt-2 space-y-2">
                        {form.extras.map((extra, index) => (
                          <div key={index} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_140px_auto]">
                            <label className="block text-[11px] font-medium text-slate-600">
                              Extra name
                              <input
                                className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                                value={extra.name}
                                onChange={(e) => setExtra(index, { name: e.target.value })}
                                placeholder="Water bottle"
                              />
                            </label>
                            <label className="block text-[11px] font-medium text-slate-600">
                              Extra price (₹)
                              <input
                                type="number"
                                min={0}
                                className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                                value={extra.price}
                                onChange={(e) => setExtra(index, { price: e.target.value })}
                                placeholder="50"
                              />
                            </label>
                            <button type="button" onClick={() => removeExtra(index)} className="self-end pb-1 text-[11px] font-medium text-red-600">
                              Remove extra
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="text-xs font-semibold text-slate-700">Cancellation policy</div>
                    <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <label className="block text-[11px] font-medium text-slate-600">
                        Free cancellation (hours)
                        <input
                          type="number"
                          min={0}
                          className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                          value={form.freeHours}
                          onChange={(e) => patch({ freeHours: e.target.value })}
                        />
                      </label>
                      <label className="block text-[11px] font-medium text-slate-600">
                        Partial refund hours
                        <input
                          type="number"
                          min={0}
                          className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                          value={form.partialHours}
                          onChange={(e) => patch({ partialHours: e.target.value })}
                        />
                      </label>
                      <label className="block text-[11px] font-medium text-slate-600">
                        Partial refund %
                        <input
                          type="number"
                          min={0}
                          max={100}
                          className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                          value={form.partialPct}
                          onChange={(e) => patch({ partialPct: e.target.value })}
                        />
                      </label>
                    </div>
                  </div>

                  <div className="rounded-xl border border-teal-100 bg-teal-50/60 p-3 text-xs text-teal-900">
                    <div className="font-semibold">{form.title || 'Untitled ride'}</div>
                    <div className="mt-0.5">
                      {form.start || 'From'} → {form.end || 'To'} · {formatDeparture(form.departureAt)} · {form.seats} seats ·{' '}
                      {form.stops.filter((s) => s.place.trim()).length} stops · {inr(totals.total)}/seat
                    </div>
                  </div>
                </div>
              )}

              <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
                <div>
                  {step > 1 && (
                    <button type="button" onClick={goBack} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600">
                      Back
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={closeForm} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600">
                    Cancel
                  </button>
                  {step < 3 ? (
                    <button type="button" onClick={goNext} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white">
                      Next
                    </button>
                  ) : editing ? (
                    <>
                      {editing.status !== 'published' && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => saveRide('changes')}
                          className="rounded-lg border border-teal-700 px-4 py-2 text-sm font-semibold text-teal-700 disabled:opacity-50"
                        >
                          {saving ? 'Saving...' : 'Save changes'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => saveRide('published')}
                        className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                      >
                        {saving ? 'Saving...' : 'Save & publish'}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => saveRide('draft')}
                        className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 disabled:opacity-50"
                      >
                        {saving ? 'Saving...' : 'Save draft'}
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => saveRide('published')}
                        className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                      >
                        {saving ? 'Publishing...' : 'Publish ride'}
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

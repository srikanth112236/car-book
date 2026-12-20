import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api-client';
import { uploadFile } from '@/shared/lib/upload-file';
import {
  ASSET_SPEC_CATALOG,
  compactSpecLabel,
  type AssetSpecClassDefinition,
  type AssetSpecField,
} from '@/features/public/lib/asset-specs';

type ListingDocument = { type: string; fileId?: string; number?: string; expiry?: string };

type Listing = {
  _id: string;
  listingId: string;
  title: string;
  description?: string;
  assetClass: string;
  status: string;
  moderationReason?: string;
  location?: { city?: string; area?: string; address?: string };
  vehicleSnapshot?: Record<string, any>;
  specs?: Record<string, any>;
  ratePlan?: Record<string, number | boolean | any>;
  depositAmount?: number;
  minDuration?: number;
  maxDuration?: number;
  minHours?: number;
  effectiveDailyRate?: number;
  instantBook?: boolean;
  oneWay?: { enabled?: boolean; flatFee?: number };
  images?: string[];
  documents?: ListingDocument[];
  blockedDates?: string[];
  trustFlags?: string[];
};

// Fallback catalogue mirrors the backend asset-class taxonomy + spec schema;
// the live catalogue is fetched from /public/marketplace/asset-specs.
const FALLBACK_CLASSES: AssetSpecClassDefinition[] = ASSET_SPEC_CATALOG.assetClasses as AssetSpecClassDefinition[];
const DOC_TYPES = ['rc', 'insurance', 'permit', 'puc', 'fitness', 'road_tax'];
const UNIT_SUFFIXES = new Set(['seats', 'axles']);

const STATUS_BADGE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-700',
  pending_review: 'bg-amber-100 text-amber-800',
  live: 'bg-emerald-100 text-emerald-800',
  paused: 'bg-blue-100 text-blue-800',
  rejected: 'bg-red-100 text-red-700',
  suspended: 'bg-red-100 text-red-700',
};

type FormState = {
  title: string;
  description: string;
  assetClass: string;
  make: string;
  model: string;
  year: string;
  registrationNumber: string;
  specs: Record<string, any>;
  city: string;
  area: string;
  address: string;
  hourlyRate: string;
  dailyRate: string;
  weeklyRate: string;
  monthlyRate: string;
  tripRate: string;
  extraKmRate: string;
  depositAmount: string;
  minDuration: string;
  maxDuration: string;
  minHours: string;
  withDriver: boolean;
  selfDrive: boolean;
  instantBook: boolean;
  oneWayEnabled: boolean;
  oneWayFee: string;
  images: string;
  blockedDates: string;
  documents: ListingDocument[];
};

const emptyForm: FormState = {
  title: '',
  description: '',
  assetClass: 'car',
  make: '',
  model: '',
  year: '',
  registrationNumber: '',
  specs: {},
  city: '',
  area: '',
  address: '',
  hourlyRate: '',
  dailyRate: '',
  weeklyRate: '',
  monthlyRate: '',
  tripRate: '',
  extraKmRate: '',
  depositAmount: '',
  minDuration: '1',
  maxDuration: '',
  minHours: '1',
  withDriver: false,
  selfDrive: true,
  instantBook: false,
  oneWayEnabled: false,
  oneWayFee: '',
  images: '',
  blockedDates: '',
  documents: [{ type: 'rc', number: '', expiry: '' }],
};

function toForm(listing: Listing): FormState {
  const rp = listing.ratePlan || {};
  const num = (v: any) => (v === undefined || v === null || v === 0 ? '' : String(v));
  const snap = listing.vehicleSnapshot || {};
  return {
    title: listing.title || '',
    description: listing.description || '',
    assetClass: listing.assetClass || 'car',
    make: snap.make || '',
    model: snap.model || '',
    year: snap.year ? String(snap.year) : '',
    registrationNumber: snap.registrationNumber || '',
    specs: listing.specs && typeof listing.specs === 'object' ? { ...listing.specs } : {},
    city: listing.location?.city || '',
    area: listing.location?.area || '',
    address: listing.location?.address || '',
    hourlyRate: num(rp.hourlyRate),
    dailyRate: num(rp.dailyRate),
    weeklyRate: num(rp.weeklyRate),
    monthlyRate: num(rp.monthlyRate),
    tripRate: num(rp.tripRate),
    extraKmRate: num(rp.extraKmRate),
    depositAmount: num(listing.depositAmount),
    minDuration: String(listing.minDuration ?? 1),
    maxDuration: listing.maxDuration ? String(listing.maxDuration) : '',
    minHours: String(listing.minHours ?? 1),
    withDriver: Boolean(rp.withDriver),
    selfDrive: rp.selfDrive === undefined ? true : Boolean(rp.selfDrive),
    instantBook: Boolean(listing.instantBook),
    oneWayEnabled: Boolean(listing.oneWay?.enabled),
    oneWayFee: num(listing.oneWay?.flatFee),
    images: (listing.images || []).join(', '),
    blockedDates: (listing.blockedDates || []).join(', '),
    documents: listing.documents?.length ? listing.documents.map((d) => ({ ...d, expiry: d.expiry ? String(d.expiry).slice(0, 10) : '' })) : [{ type: 'rc', number: '', expiry: '' }],
  };
}

function payloadFrom(form: FormState) {
  const ratePlan: Record<string, any> = {};
  const setNum = (key: string, value: string) => {
    if (value.trim() !== '') ratePlan[key] = Number(value);
  };
  setNum('hourlyRate', form.hourlyRate);
  setNum('dailyRate', form.dailyRate);
  setNum('weeklyRate', form.weeklyRate);
  setNum('monthlyRate', form.monthlyRate);
  setNum('tripRate', form.tripRate);
  setNum('extraKmRate', form.extraKmRate);
  ratePlan.withDriver = form.withDriver;
  ratePlan.selfDrive = form.selfDrive;
  const specs: Record<string, any> = {};
  for (const [key, value] of Object.entries(form.specs || {})) {
    if (value !== undefined && value !== null && value !== '') specs[key] = value;
  }
  return {
    title: form.title.trim(),
    description: form.description.trim() || undefined,
    assetClass: form.assetClass,
    vehicleSnapshot: {
      make: form.make.trim() || undefined,
      model: form.model.trim() || undefined,
      year: form.year ? Number(form.year) : undefined,
      registrationNumber: form.registrationNumber.trim() || undefined,
    },
    specs,
    instantBook: form.instantBook,
    oneWay: { enabled: form.oneWayEnabled, flatFee: form.oneWayEnabled && form.oneWayFee ? Number(form.oneWayFee) : 0 },
    location: { city: form.city || undefined, area: form.area || undefined, address: form.address || undefined },
    ratePlan,
    depositAmount: form.depositAmount ? Number(form.depositAmount) : 0,
    minDuration: Number(form.minDuration) || 1,
    maxDuration: form.maxDuration ? Number(form.maxDuration) : undefined,
    minHours: Number(form.minHours) || 1,
    images: form.images.split(',').map((s) => s.trim()).filter(Boolean),
    blockedDates: form.blockedDates.split(',').map((s) => s.trim()).filter(Boolean),
    documents: form.documents
      .filter((d) => d.type && (d.fileId || d.number || d.expiry))
      .map((d) => ({ type: d.type, fileId: d.fileId || undefined, number: d.number || undefined, expiry: d.expiry || undefined })),
  };
}

export function VendorListingsPage() {
  const [rows, setRows] = useState<Listing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [message, setMessage] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [editing, setEditing] = useState<Listing | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [specCatalog, setSpecCatalog] = useState<AssetSpecClassDefinition[]>(FALLBACK_CLASSES);

  const reload = () => setReloadKey((k) => k + 1);

  // Live per-class spec schema from the backend (fields, options, rate modes).
  useEffect(() => {
    let cancelled = false;
    api<{ assetClasses?: AssetSpecClassDefinition[] }>('/public/marketplace/asset-specs')
      .then((data) => {
        if (!cancelled && Array.isArray(data?.assetClasses) && data.assetClasses.length > 0) {
          setSpecCatalog(data.assetClasses);
        }
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedClass = useMemo(
    () => specCatalog.find((c) => c.assetClass === form.assetClass) ?? FALLBACK_CLASSES.find((c) => c.assetClass === form.assetClass) ?? FALLBACK_CLASSES[0],
    [specCatalog, form.assetClass],
  );
  const requiredSpecKeys = useMemo(() => new Set(selectedClass?.requiredFields ?? []), [selectedClass]);

  const setSpec = (key: string, value: any) =>
    setForm((f) => ({ ...f, specs: { ...f.specs, [key]: value } }));

  const onClassChange = (code: string) => {
    const preset = ['car', 'bike', 'threeWheeler'].includes(code)
      ? { selfDrive: true, withDriver: false }
      : ['jcb', 'crane', 'trailer'].includes(code)
        ? { selfDrive: false, withDriver: true }
        : {};
    setForm((f) => ({ ...f, assetClass: code, specs: {}, ...preset }));
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const qs = statusFilter ? `?status=${statusFilter}` : '';
    api<Listing[]>(`/marketplace/listings/mine${qs}`)
      .then((data) => {
        if (!cancelled) setRows(Array.isArray(data) ? data : []);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load listings');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [statusFilter, reloadKey]);

  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const row of rows) map[row.status] = (map[row.status] || 0) + 1;
    return map;
  }, [rows]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setShowForm(true);
    setError('');
    setFormError('');
  };

  const openEdit = (listing: Listing) => {
    setEditing(listing);
    setForm(toForm(listing));
    setShowForm(true);
    setError('');
    setFormError('');
  };

  const save = async () => {
    setSaving(true);
    setError('');
    setFormError('');
    try {
      if (editing) {
        await api(`/marketplace/listings/${editing._id}`, { method: 'PATCH', body: payloadFrom(form) });
      } else {
        await api('/marketplace/listings', { method: 'POST', body: payloadFrom(form) });
      }
      setShowForm(false);
      setMessage(editing ? 'Listing updated' : 'Listing created as a draft');
      reload();
    } catch (e: any) {
      const text = e?.message || 'Could not save the listing';
      setFormError(text);
      setError(text);
    } finally {
      setSaving(false);
    }
  };

  const specSummary = (row: Listing) => {
    const def = specCatalog.find((c) => c.assetClass === row.assetClass);
    const parts = (def?.fields ?? [])
      .map((field) => compactSpecLabel(field, row.specs?.[field.key] ?? (field.key === 'seats' ? row.vehicleSnapshot?.seats : field.key === 'fuelType' ? row.vehicleSnapshot?.fuelType : field.key === 'transmission' ? row.vehicleSnapshot?.transmission : undefined)))
      .filter(Boolean) as string[];
    return parts.slice(0, 3).join(' · ');
  };

  const renderSpecField = (field: AssetSpecField) => {
    const required = requiredSpecKeys.has(field.key);
    const value = form.specs?.[field.key];
    const unitSuffix = field.unit && !UNIT_SUFFIXES.has(field.unit) ? ` (${field.unit})` : '';
    const label = `${field.label}${unitSuffix}${required ? ' *' : ''}`;
    if (field.type === 'boolean') {
      return (
        <label key={field.key} className="flex items-center gap-2 pt-1 text-xs font-medium text-slate-600">
          <input type="checkbox" checked={Boolean(value)} onChange={(e) => setSpec(field.key, e.target.checked)} />
          {field.label}
        </label>
      );
    }
    if (field.type === 'enum') {
      return (
        <label key={field.key} className="block text-xs font-medium text-slate-600">
          {label}
          <select
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            value={value ?? ''}
            onChange={(e) => setSpec(field.key, e.target.value || undefined)}
          >
            <option value="">Select {field.label.toLowerCase()}</option>
            {(field.options ?? []).map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
      );
    }
    if (field.type === 'number') {
      return (
        <label key={field.key} className="block text-xs font-medium text-slate-600">
          {label}
          <input
            type="number"
            step="any"
            min={field.min}
            max={field.max}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            value={value ?? ''}
            placeholder={field.hint || (field.unit && !UNIT_SUFFIXES.has(field.unit) ? field.unit : '')}
            onChange={(e) => setSpec(field.key, e.target.value === '' ? undefined : Number(e.target.value))}
          />
        </label>
      );
    }
    return (
      <label key={field.key} className="block text-xs font-medium text-slate-600">
        {label}
        <input
          maxLength={field.maxLength}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          value={value ?? ''}
          placeholder={field.hint || ''}
          onChange={(e) => setSpec(field.key, e.target.value)}
        />
      </label>
    );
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

  const submit = (l: Listing) => act('Submitted for review', () => api(`/marketplace/listings/${l._id}/submit`, { method: 'POST' }));
  const pause = (l: Listing) => act('Listing paused', () => api(`/marketplace/listings/${l._id}/pause`, { method: 'POST' }));
  const resume = (l: Listing) => act('Listing resumed', () => api(`/marketplace/listings/${l._id}/resume`, { method: 'POST' }));
  const remove = (l: Listing) => {
    if (!window.confirm(`Delete "${l.title}"?`)) return;
    return act('Listing deleted', () => api(`/marketplace/listings/${l._id}`, { method: 'DELETE' }));
  };

  const setDoc = (idx: number, patch: Partial<ListingDocument>) =>
    setForm((f) => ({ ...f, documents: f.documents.map((d, i) => (i === idx ? { ...d, ...patch } : d)) }));

  const uploadDoc = async (idx: number, file: File | undefined) => {
    if (!file) return;
    try {
      const uploaded = await uploadFile(file, 'listing_document');
      setDoc(idx, { fileId: uploaded.id });
    } catch (e: any) {
      setError(e?.message || 'Upload failed');
    }
  };

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Marketplace Listings</h1>
          <p className="text-sm text-slate-500 mt-1">Every asset category you offer: cars, bikes, buses, trucks, equipment and more.</p>
        </div>
        <button onClick={openCreate} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white">
          + New listing
        </button>
      </div>

      {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
      {message && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">{message}</div>}

      <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-slate-500">
        {['', 'draft', 'pending_review', 'live', 'paused', 'rejected', 'suspended'].map((s) => (
          <button
            key={s || 'all'}
            onClick={() => setStatusFilter(s)}
            className={`rounded-full px-3 py-1 font-medium ${statusFilter === s ? 'bg-teal-700 text-white' : 'bg-white border border-slate-200 text-slate-600'}`}
          >
            {s ? `${s.replace(/_/g, ' ')}${counts[s] ? ` (${counts[s]})` : ''}` : 'All'}
          </button>
        ))}
      </div>

      <div className="space-y-3">
        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Loading listings...</div>
        ) : rows.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="text-sm font-semibold text-slate-900">No listings yet</div>
            <div className="mt-1 text-xs text-slate-500">
              Create your first listing. It stays a draft until you add RC and insurance documents and submit it for review.
            </div>
          </div>
        ) : (
          rows.map((row) => (
            <div key={row._id} data-testid="vendor-listing-row" data-listing-id={row.listingId} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">{row.title}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_BADGE[row.status] || 'bg-slate-100 text-slate-700'}`}>
                      {row.status.replace(/_/g, ' ')}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                      {specCatalog.find((c) => c.assetClass === row.assetClass)?.label ?? row.assetClass}
                    </span>
                    {row.instantBook && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-200">
                        ⚡ Instant book
                      </span>
                    )}
                    {row.oneWay?.enabled && (
                      <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs font-semibold text-sky-800 ring-1 ring-sky-200">
                        One-way{row.oneWay.flatFee ? ` · ₹${Number(row.oneWay.flatFee).toLocaleString('en-IN')} fee` : ''}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {[row.location?.city, row.location?.area].filter(Boolean).join(' · ') || 'No location'}
                    {row.ratePlan?.dailyRate ? ` · ₹${row.ratePlan.dailyRate}/day` : ''}
                    {row.ratePlan?.weeklyRate ? ` · ₹${row.ratePlan.weeklyRate}/week` : ''}
                    {row.documents?.length ? ` · ${row.documents.length} document${row.documents.length === 1 ? '' : 's'}` : ''}
                  </div>
                  {specSummary(row) && <div className="mt-1 text-xs font-medium text-slate-600">{specSummary(row)}</div>}
                  {row.trustFlags?.length ? (
                    <div className="mt-1 flex gap-1">
                      {row.trustFlags.map((f) => (
                        <span key={f} className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                          {f.replace(/_/g, ' ')}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {row.moderationReason && <div className="mt-1 text-xs text-red-600">Review note: {row.moderationReason}</div>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {['draft', 'rejected', 'paused'].includes(row.status) && (
                    <button className="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700" onClick={() => openEdit(row)}>
                      Edit
                    </button>
                  )}
                  {['draft', 'rejected', 'paused'].includes(row.status) && (
                    <button className="rounded-md bg-teal-700 px-2 py-1 text-xs font-semibold text-white" onClick={() => submit(row)}>
                      Submit for review
                    </button>
                  )}
                  {row.status === 'live' && (
                    <button className="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700" onClick={() => pause(row)}>
                      Pause
                    </button>
                  )}
                  {row.status === 'paused' && (
                    <button className="rounded-md bg-teal-700 px-2 py-1 text-xs font-semibold text-white" onClick={() => resume(row)}>
                      Resume
                    </button>
                  )}
                  {['draft', 'rejected'].includes(row.status) && (
                    <button className="rounded-md border border-red-300 px-2 py-1 text-xs font-medium text-red-700" onClick={() => remove(row)}>
                      Delete
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4">
          <div className="mt-8 w-full max-w-3xl rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">{editing ? 'Edit listing' : 'New listing'}</h2>
              <button className="text-sm text-slate-500" onClick={() => setShowForm(false)}>
                Close
              </button>
            </div>

            {formError && (
              <div role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className="block text-xs font-medium text-slate-600 md:col-span-2">
                Title *
                <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
              </label>

              <label className="block text-xs font-medium text-slate-600">
                Asset category
                <select className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={form.assetClass} onChange={(e) => onClassChange(e.target.value)}>
                  {specCatalog.map((c) => (
                    <option key={c.assetClass} value={c.assetClass}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex flex-wrap items-end gap-4 text-xs text-slate-600">
                <label className="flex items-center gap-1">
                  <input type="checkbox" checked={form.selfDrive} onChange={(e) => setForm({ ...form, selfDrive: e.target.checked })} />
                  Self drive
                </label>
                <label className="flex items-center gap-1">
                  <input type="checkbox" checked={form.withDriver} onChange={(e) => setForm({ ...form, withDriver: e.target.checked })} />
                  With driver
                </label>
                <label className="flex items-center gap-1 font-semibold text-amber-800">
                  <input type="checkbox" checked={form.instantBook} onChange={(e) => setForm({ ...form, instantBook: e.target.checked })} />
                  ⚡ Instant book (auto-confirm bookings)
                </label>
              </div>
              <p className="text-[11px] text-slate-500 md:col-span-2">
                {form.instantBook
                  ? 'Instant book is on: customers with available dates get an immediately confirmed booking. You are notified to arrange payment and handover.'
                  : 'Instant book is off: each booking request stays pending until you confirm it in the booking inbox.'}
              </p>

              {/* Asset-class specific specs (fields driven by the backend schema) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 md:col-span-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-700">{selectedClass?.label} specs</div>
                    <div className="text-[11px] text-slate-500">
                      {selectedClass?.hint}. Fields change with the selected asset class; fields marked * are recommended before publishing.
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {(selectedClass?.rateModes ?? []).map((mode) => (
                      <span key={mode} className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-100">
                        {mode}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
                  {(selectedClass?.fields ?? []).map((field) => renderSpecField(field))}
                </div>
              </div>

              {/* Common vehicle identity shared by every asset class */}
              <label className="block text-xs font-medium text-slate-600">
                Make
                <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={form.make} onChange={(e) => setForm({ ...form, make: e.target.value })} />
              </label>
              <label className="block text-xs font-medium text-slate-600">
                Model
                <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
              </label>
              <label className="block text-xs font-medium text-slate-600">
                Year
                <input type="number" min={1980} max={2100} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={form.year} onChange={(e) => setForm({ ...form, year: e.target.value })} />
              </label>
              <label className="block text-xs font-medium text-slate-600">
                Registration number
                <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={form.registrationNumber} onChange={(e) => setForm({ ...form, registrationNumber: e.target.value })} />
              </label>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 md:col-span-2">
                <div className="flex flex-wrap items-end gap-4">
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={form.oneWayEnabled}
                      onChange={(e) => setForm({ ...form, oneWayEnabled: e.target.checked, ...(e.target.checked ? {} : { oneWayFee: '' }) })}
                    />
                    ➜ Allow one-way rentals (different drop-off city)
                  </label>
                  <label className="block text-xs font-medium text-slate-600">
                    One-way flat fee (₹)
                    <input
                      type="number"
                      min={0}
                      disabled={!form.oneWayEnabled}
                      className="ml-2 w-32 rounded-lg border border-slate-300 px-3 py-1.5 text-sm disabled:bg-slate-100 disabled:text-slate-400"
                      placeholder="0"
                      value={form.oneWayFee}
                      onChange={(e) => setForm({ ...form, oneWayFee: e.target.value })}
                    />
                  </label>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  When enabled, customers can pick a drop-off city and see the fee as a separate quote line. Leave the fee at 0 for free one-way.
                </p>
              </div>

              <label className="block text-xs font-medium text-slate-600">
                City
                <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
              </label>
              <label className="block text-xs font-medium text-slate-600">
                Area / pickup point
                <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })} />
              </label>

              {(
                [
                  ['hourlyRate', 'Hourly rate (₹)', 'hourly'],
                  ['dailyRate', 'Daily rate (₹)', 'daily'],
                  ['weeklyRate', 'Weekly rate (₹)', 'weekly'],
                  ['monthlyRate', 'Monthly rate (₹)', 'monthly'],
                  ['tripRate', 'Per-trip rate (₹)', 'trip'],
                  ['extraKmRate', 'Extra km (₹)', ''],
                  ['depositAmount', 'Security deposit (₹)', ''],
                  ['minHours', 'Min hours (hourly)', 'hourly'],
                  ['minDuration', 'Min duration', ''],
                  ['maxDuration', 'Max duration', ''],
                ] as [keyof FormState, string, string][]
              ).map(([key, label, mode]) => (
                <label key={key} className="block text-xs font-medium text-slate-600">
                  <span className="flex items-center justify-between gap-1">
                    <span>{label}</span>
                    {mode && selectedClass?.rateModes.includes(mode) && (
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-emerald-700">
                        recommended
                      </span>
                    )}
                  </span>
                  <input
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    value={form[key] as string}
                    onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                  />
                </label>
              ))}

              <label className="block text-xs font-medium text-slate-600 md:col-span-2">
                Description
                <textarea className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </label>

              <label className="block text-xs font-medium text-slate-600 md:col-span-2">
                Image URLs (comma separated)
                <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={form.images} onChange={(e) => setForm({ ...form, images: e.target.value })} />
              </label>

              <label className="block text-xs font-medium text-slate-600 md:col-span-2">
                Blocked dates (YYYY-MM-DD, comma separated)
                <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={form.blockedDates} onChange={(e) => setForm({ ...form, blockedDates: e.target.value })} />
              </label>
            </div>

            <div className="mt-4">
              <div className="text-xs font-semibold text-slate-700">Documents (RC and insurance required to publish)</div>
              <div className="mt-2 space-y-2">
                {form.documents.map((doc, idx) => (
                  <div key={idx} className="grid grid-cols-1 items-end gap-2 rounded-lg border border-slate-200 p-3 md:grid-cols-5">
                    <select className="rounded-lg border border-slate-300 px-2 py-2 text-sm" value={doc.type} onChange={(e) => setDoc(idx, { type: e.target.value })}>
                      {DOC_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t.replace(/_/g, ' ')}
                        </option>
                      ))}
                    </select>
                    <input className="rounded-lg border border-slate-300 px-2 py-2 text-sm" placeholder="Number" value={doc.number || ''} onChange={(e) => setDoc(idx, { number: e.target.value })} />
                    <input type="date" className="rounded-lg border border-slate-300 px-2 py-2 text-sm" value={doc.expiry || ''} onChange={(e) => setDoc(idx, { expiry: e.target.value })} />
                    <label className="cursor-pointer rounded-lg border border-slate-300 px-3 py-2 text-center text-xs font-medium text-slate-600">
                      {doc.fileId ? 'File attached ✓' : 'Attach file'}
                      <input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={(e) => uploadDoc(idx, e.target.files?.[0])} />
                    </label>
                    {form.documents.length > 1 && (
                      <button className="text-xs text-red-600" onClick={() => setForm({ ...form, documents: form.documents.filter((_, i) => i !== idx) })}>
                        Remove
                      </button>
                    )}
                  </div>
                ))}
                <button className="text-xs font-medium text-teal-700" onClick={() => setForm({ ...form, documents: [...form.documents, { type: 'rc', number: '', expiry: '' }] })}>
                  + Add document
                </button>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600" onClick={() => setShowForm(false)}>
                Cancel
              </button>
              <button disabled={saving || !form.title.trim()} onClick={save} className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {saving ? 'Saving...' : editing ? 'Save changes' : 'Create draft'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { api, apiUrl, readSession } from '@/lib/api-client';

type Seller = {
  _id: string;
  sellerId: string;
  displayName: string;
  legalName?: string;
  gstin?: string;
  pan?: string;
  contactName?: string;
  phone?: string;
  email?: string;
  status: string;
  statusReason?: string;
  payoutMethod: string;
  payoutDetails?: Record<string, any>;
  kycVerifiedAt?: string;
  agreementSignedAt?: string;
};

type KycState = {
  status: string;
  statusReason?: string;
  kycDocs: { type: string; fileId?: string; reference?: string; number?: string; submittedAt?: string }[];
  kycVerifiedAt?: string;
  agreementSignedAt?: string;
};

type DocRow = { type: string; number: string; reference: string; fileId: string; fileName: string };

const DOC_TYPES = ['gstin', 'pan', 'business_registration', 'bank_proof', 'owner_id'];

const STATUS_STEPS = ['draft', 'pending_kyc', 'under_review', 'approved'];

async function uploadKycFile(file: File): Promise<string> {
  const form = new FormData();
  form.append('file', file);
  form.append('purpose', 'seller_kyc');
  const session = readSession('staff');
  const res = await fetch(`${apiUrl}/uploads`, {
    method: 'POST',
    credentials: 'include',
    headers: session.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : undefined,
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any)?.message ?? 'Upload failed');
  return String((data as any)?.id ?? '');
}

export function VendorProfilePage() {
  const [seller, setSeller] = useState<Seller | null>(null);
  const [kyc, setKyc] = useState<KycState | null>(null);
  const [form, setForm] = useState({ displayName: '', contactName: '', phone: '' });
  const [docs, setDocs] = useState<DocRow[]>([{ type: 'gstin', number: '', reference: '', fileId: '', fileName: '' }]);
  const [gstin, setGstin] = useState('');
  const [pan, setPan] = useState('');
  const [agreement, setAgreement] = useState(false);
  const [payout, setPayout] = useState({ method: 'bank', accountNumber: '', ifsc: '', accountHolder: '', vpa: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [submittingKyc, setSubmittingKyc] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    const [me, kycState] = await Promise.all([
      api<Seller | null>('/marketplace/sellers/me'),
      api<KycState>('/marketplace/sellers/me/kyc').catch(() => null),
    ]);
    setSeller(me ?? null);
    setKyc(kycState);
    if (me) {
      setForm({ displayName: me.displayName || '', contactName: me.contactName || '', phone: me.phone || '' });
      setGstin(me.gstin || '');
      setPan(me.pan || '');
    }
  };

  useEffect(() => {
    load()
      .catch((e: any) => setError(e?.message || 'Could not load your seller profile'))
      .finally(() => setLoading(false));
  }, []);

  const saveProfile = async () => {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      await api('/marketplace/sellers/me', { method: 'PATCH', body: form });
      setMessage('Profile saved');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Could not save profile');
    } finally {
      setSaving(false);
    }
  };

  const setDoc = (idx: number, patch: Partial<DocRow>) =>
    setDocs((rows) => rows.map((row, i) => (i === idx ? { ...row, ...patch } : row)));

  const uploadDoc = async (idx: number, file: File | undefined) => {
    if (!file) return;
    setError('');
    try {
      const fileId = await uploadKycFile(file);
      setDoc(idx, { fileId, fileName: file.name });
    } catch (e: any) {
      setError(e?.message || 'Upload failed');
    }
  };

  const submitKyc = async () => {
    setSubmittingKyc(true);
    setError('');
    setMessage('');
    try {
      const payloadDocs = docs
        .filter((d) => d.type && (d.fileId || d.reference || d.number))
        .map((d) => ({ type: d.type, fileId: d.fileId || undefined, reference: d.reference || undefined, number: d.number || undefined }));
      await api('/marketplace/sellers/me/kyc', {
        method: 'POST',
        body: { docs: payloadDocs, gstin: gstin || undefined, pan: pan || undefined, agreementAccepted: agreement },
      });
      setMessage('KYC submitted for review');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Could not submit KYC');
    } finally {
      setSubmittingKyc(false);
    }
  };

  const requestPayout = async () => {
    setError('');
    setMessage('');
    try {
      await api('/marketplace/sellers/me/payout-method', { method: 'POST', body: payout });
      setMessage('Payout method change requested - pending platform approval');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Could not request payout method');
    }
  };

  if (loading) return <div className="p-6 text-sm text-slate-500">Loading profile...</div>;

  const status = kyc?.status || seller?.status || 'draft';
  const stepIndex = STATUS_STEPS.indexOf(status);

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Seller Profile & KYC</h1>
        <p className="text-sm text-slate-500 mt-1">Company identity, documents and payout method.</p>
      </div>

      {error && <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
      {message && <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700">{message}</div>}

      {!seller ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
          No seller profile is linked to this workspace yet.
        </div>
      ) : (
        <div className="space-y-6">
          {/* Status timeline */}
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-sm font-semibold text-slate-900">Verification status</h2>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {STATUS_STEPS.map((step, i) => (
                <span key={step} className="flex items-center gap-2">
                  {i > 0 && <span className="text-slate-300">→</span>}
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      status === step
                        ? 'bg-teal-700 text-white'
                        : stepIndex > i
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {step.replace(/_/g, ' ')}
                  </span>
                </span>
              ))}
              {status === 'rejected' && <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-700">rejected</span>}
              {status === 'suspended' && <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-700">suspended</span>}
            </div>
            {kyc?.statusReason && <p className="mt-3 text-sm text-red-600">Reason: {kyc.statusReason}</p>}
            {kyc?.kycVerifiedAt && (
              <p className="mt-2 text-xs text-slate-500">Verified {new Date(kyc.kycVerifiedAt).toLocaleDateString()}</p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Editable details */}
            <div className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-sm font-semibold text-slate-900">Editable details</h2>
              <div className="mt-4 space-y-3">
                {[
                  ['Display name', 'displayName'],
                  ['Contact name', 'contactName'],
                  ['Phone', 'phone'],
                ].map(([label, key]) => (
                  <label key={key} className="block text-xs font-medium text-slate-600">
                    {label}
                    <input
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      value={(form as any)[key]}
                      onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                    />
                  </label>
                ))}
                <button
                  onClick={saveProfile}
                  disabled={saving}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save profile'}
                </button>
              </div>
            </div>

            {/* Payout method request */}
            <div className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-sm font-semibold text-slate-900">Payout method</h2>
              <p className="mt-1 text-xs text-slate-500">
                Current: {seller.payoutMethod}
                {seller.payoutDetails?.approval === 'pending' ? ' (change pending approval)' : ''}
              </p>
              <div className="mt-4 space-y-3">
                <select
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  value={payout.method}
                  onChange={(e) => setPayout({ ...payout, method: e.target.value })}
                >
                  <option value="bank">Bank account</option>
                  <option value="upi">UPI</option>
                </select>
                {payout.method === 'bank' ? (
                  <>
                    <input className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Account holder name" value={payout.accountHolder} onChange={(e) => setPayout({ ...payout, accountHolder: e.target.value })} />
                    <input className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Account number" value={payout.accountNumber} onChange={(e) => setPayout({ ...payout, accountNumber: e.target.value })} />
                    <input className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="IFSC" value={payout.ifsc} onChange={(e) => setPayout({ ...payout, ifsc: e.target.value })} />
                  </>
                ) : (
                  <input className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="UPI VPA (name@bank)" value={payout.vpa} onChange={(e) => setPayout({ ...payout, vpa: e.target.value })} />
                )}
                <button onClick={requestPayout} className="rounded-lg border border-teal-700 px-4 py-2 text-sm font-semibold text-teal-700">
                  Request change
                </button>
              </div>
            </div>
          </div>

          {/* KYC submission */}
          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-sm font-semibold text-slate-900">KYC documents</h2>
            <p className="mt-1 text-xs text-slate-500">
              Upload at least one document with a file or reference. The platform team reviews before your seller account is approved.
            </p>

            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className="block text-xs font-medium text-slate-600">
                GSTIN
                <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={gstin} onChange={(e) => setGstin(e.target.value)} />
              </label>
              <label className="block text-xs font-medium text-slate-600">
                PAN
                <input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={pan} onChange={(e) => setPan(e.target.value)} />
              </label>
            </div>

            <div className="mt-4 space-y-3">
              {docs.map((row, idx) => (
                <div key={idx} className="grid grid-cols-1 items-end gap-2 rounded-lg border border-slate-200 p-3 md:grid-cols-5">
                  <select
                    className="rounded-lg border border-slate-300 px-2 py-2 text-sm"
                    value={row.type}
                    onChange={(e) => setDoc(idx, { type: e.target.value })}
                  >
                    {DOC_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                  <input
                    className="rounded-lg border border-slate-300 px-2 py-2 text-sm md:col-span-2"
                    placeholder="Document number"
                    value={row.number}
                    onChange={(e) => setDoc(idx, { number: e.target.value })}
                  />
                  <input
                    className="rounded-lg border border-slate-300 px-2 py-2 text-sm"
                    placeholder="Reference"
                    value={row.reference}
                    onChange={(e) => setDoc(idx, { reference: e.target.value })}
                  />
                  <div className="flex items-center gap-2">
                    <label className="cursor-pointer rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-600">
                      {row.fileName ? row.fileName.slice(0, 14) : 'Attach file'}
                      <input type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={(e) => uploadDoc(idx, e.target.files?.[0])} />
                    </label>
                    {docs.length > 1 && (
                      <button className="text-xs text-red-600" onClick={() => setDocs((rows) => rows.filter((_, i) => i !== idx))}>
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              ))}
              <button
                className="text-xs font-medium text-teal-700"
                onClick={() => setDocs((rows) => [...rows, { type: 'gstin', number: '', reference: '', fileId: '', fileName: '' }])}
              >
                + Add document
              </button>
            </div>

            <label className="mt-4 flex items-center gap-2 text-xs text-slate-600">
              <input type="checkbox" checked={agreement} onChange={(e) => setAgreement(e.target.checked)} />
              I accept the marketplace seller agreement and confirm the documents are genuine.
            </label>

            <button
              onClick={submitKyc}
              disabled={submittingKyc || (status === 'approved' || status === 'suspended')}
              className="mt-4 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {submittingKyc ? 'Submitting...' : 'Submit KYC for review'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

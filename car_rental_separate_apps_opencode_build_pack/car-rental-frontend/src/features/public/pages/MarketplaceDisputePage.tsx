import { useState } from 'react';
import { api } from '@/lib/api-client';
import { SegmentedControl } from '../components/marketplace/ui-kit';
import '../components/marketplace/marketplace.css';

const TYPES = ['damage', 'cleanliness', 'late_return', 'no_show', 'payment', 'other'];

/** Raise a marketplace dispute for an existing booking (verified by booking + phone). */
export function MarketplaceDisputePage() {
  const [form, setForm] = useState({ bookingNumber: '', phone: '', type: 'damage', description: '', claimedAmount: '' });
  const [caseId, setCaseId] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const result = await api<{ caseId: string }>('/public/marketplace/disputes', {
        method: 'POST',
        body: {
          bookingNumber: form.bookingNumber,
          phone: form.phone,
          type: form.type,
          description: form.description,
          claimedAmount: form.claimedAmount ? Number(form.claimedAmount) : undefined,
        },
      });
      setCaseId(result?.caseId || 'open');
    } catch (err: any) {
      setError(err?.message || 'Could not raise the case');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-lg px-4 py-12">
      <h1 className="text-2xl font-bold text-slate-900">Report a problem</h1>
      <p className="mt-1 text-sm text-slate-500">
        Damage, cleanliness, late return or payment issues. The seller and support share one timeline with you.
      </p>

      {caseId ? (
        <div className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-sm text-emerald-800">
          Case <span className="font-mono font-semibold">{caseId}</span> is open. The seller has 3 days to respond and you will be contacted for evidence.
        </div>
      ) : (
        <form onSubmit={submit} className="mt-6 space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
          {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</div>}
          <input required className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Booking number" value={form.bookingNumber} onChange={(e) => setForm({ ...form, bookingNumber: e.target.value })} />
          <input required className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Phone number used for the booking" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <div className="block text-xs font-medium text-slate-600">
            <span>Issue type</span>
            <SegmentedControl
              ariaLabel="Issue type"
              className="mt-1 flex w-full"
              value={form.type}
              onChange={(value) => setForm({ ...form, type: value })}
              options={TYPES.map((t) => ({ value: t, label: t.replace(/_/g, ' ') }))}
            />
          </div>
          <textarea required minLength={3} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" rows={4} placeholder="What happened?" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <input className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Claimed amount (optional)" value={form.claimedAmount} onChange={(e) => setForm({ ...form, claimedAmount: e.target.value })} />
          <button disabled={loading} className="w-full rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {loading ? 'Opening case...' : 'Open case'}
          </button>
        </form>
      )}
    </div>
  );
}

import { useState } from 'react';
import { api } from '@/lib/api-client';
import { SegmentedControl } from '../components/marketplace/ui-kit';
import '../components/marketplace/marketplace.css';

/** Verified-booking review form: booking number + phone must match the booking. */
export function MarketplaceReviewPage() {
  const [form, setForm] = useState({ bookingNumber: '', phone: '', rating: 5, comment: '' });
  const [state, setState] = useState<'idle' | 'done'>('idle');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      await api('/public/marketplace/reviews', {
        method: 'POST',
        body: { ...form, rating: Number(form.rating), comment: form.comment || undefined },
      });
      setState('done');
    } catch (err: any) {
      setError(err?.message || 'Could not submit the review');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-lg px-4 py-12">
      <h1 className="text-2xl font-bold text-slate-900">Review your rental</h1>
      <p className="mt-1 text-sm text-slate-500">
        Only completed marketplace bookings can be reviewed. Use the booking number from your confirmation and the phone number used to book.
      </p>

      {state === 'done' ? (
        <div className="mt-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-sm text-emerald-800">
          Thanks - your review is awaiting moderation and will appear on the listing once published.
        </div>
      ) : (
        <form onSubmit={submit} className="mt-6 space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
          {error && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</div>}
          <input required className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Booking number (e.g. BK-2026-123)" value={form.bookingNumber} onChange={(e) => setForm({ ...form, bookingNumber: e.target.value })} />
          <input required className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Phone number used for the booking" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <div className="block text-xs font-medium text-slate-600">
            <span>Rating</span>
            <SegmentedControl
              ariaLabel="Rating"
              className="mt-1 flex w-full"
              value={String(form.rating)}
              onChange={(value) => setForm({ ...form, rating: Number(value) })}
              options={[5, 4, 3, 2, 1].map((r) => ({ value: String(r), label: `${r} star${r === 1 ? '' : 's'}` }))}
            />
          </div>
          <textarea className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" rows={4} placeholder="What was good or not? (optional)" value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} />
          <button disabled={loading} className="w-full rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {loading ? 'Submitting...' : 'Submit review'}
          </button>
        </form>
      )}
    </div>
  );
}

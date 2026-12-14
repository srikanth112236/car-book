import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '@/lib/api-client';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Card, CardTitle } from '@/shared/components/ui/Card';

export function PublicGuestRecoveryPage() {
  const navigate = useNavigate();
  const [bookingNumber, setBookingNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const recover = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const result = await api<any>('/public/booking/recover', {
        method: 'POST',
        body: { bookingNumber: bookingNumber.trim(), phone: phone.trim() },
      });
      const id = result?.booking?.id;
      const token = result?.guestToken;
      if (!id || !token) throw new Error('Recovery link could not be created');
      navigate(`/book/track/${encodeURIComponent(id)}?token=${encodeURIComponent(token)}`);
    } catch (err: any) {
      setError(err?.message || 'Booking not found for those details');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <Card className="p-6 space-y-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-teal-700">Guest recovery</p>
          <CardTitle className="mt-1">Find my booking</CardTitle>
          <p className="mt-2 text-xs text-ink-soft">Use the booking number and the phone or email used at booking. No staff call required.</p>
        </div>
        {error && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">{error}</div>}
        <form onSubmit={recover} className="space-y-3">
          <Input value={bookingNumber} onChange={(e) => setBookingNumber(e.target.value)} placeholder="Booking number, e.g. BK-1234" required />
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone or email used at booking" required />
          <Button type="submit" loading={loading} className="w-full font-bold">Recover booking</Button>
        </form>
        <p className="text-[11px] text-ink-mute">This issues a fresh short-lived tracking link. The vehicle and payment status remain unchanged.</p>
      </Card>
    </div>
  );
}

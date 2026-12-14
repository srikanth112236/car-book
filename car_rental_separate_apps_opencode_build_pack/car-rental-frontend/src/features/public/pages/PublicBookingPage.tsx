import { formatMoney } from '@/lib/money';
import { useRef, useState } from 'react';
import { api } from '@/lib/api-client';
import { triggerRazorpayCheckout } from '@/lib/razorpay';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { TurnstileWidget, type TurnstileHandle } from '@/shared/components/security/TurnstileWidget';

type Availability = {
  company: { name: string };
  branch: { id: string; name: string; city?: string };
  vehicles: any[];
  packages: any[];
};

const COMPANY_ID = String(import.meta.env.VITE_LEAD_COMPANY_ID || import.meta.env.VITE_PUBLIC_COMPANY_ID || '').trim();
const TURNSTILE_SITE_KEY = String(import.meta.env.VITE_TURNSTILE_SITEKEY || '').trim();

export function PublicBookingPage() {
  const [assetClass, setAssetClass] = useState('car');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [hours, setHours] = useState(4);
  const [data, setData] = useState<Availability | null>(null);
  const [vehicleId, setVehicleId] = useState('');
  const [packageId, setPackageId] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [pickup, setPickup] = useState('');
  const [drop, setDrop] = useState('');
  const [doorstep, setDoorstep] = useState(false);
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [waiverTier, setWaiverTier] = useState<'' | 'basic' | 'plus' | 'premium'>('');
  const [waiverAccepted, setWaiverAccepted] = useState(false);
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<any>(null);
  const [paid, setPaid] = useState<any>(null);
  const [recoverNumber, setRecoverNumber] = useState('');
  const [recoverPhone, setRecoverPhone] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const turnstileRef = useRef<TurnstileHandle | null>(null);

  const search = async () => {
    setError(null);
    setLoading(true);
    try {
      const qs = new URLSearchParams({ assetClass });
      if (COMPANY_ID) qs.set('companyId', COMPANY_ID);
      const res = await api<Availability>(`/public/booking/availability?${qs.toString()}`);
      setData(res);
      setVehicleId(res.vehicles?.[0]?.id || '');
      setPackageId(res.packages?.[0]?._id || '');
    } catch (err: any) {
      setError(err?.message || 'Unable to load availability');
    } finally {
      setLoading(false);
    }
  };

  const createBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (doorstep && !deliveryAddress.trim()) {
      setError('Enter the doorstep delivery address');
      return;
    }
    if (waiverTier && !waiverAccepted) {
      setError('Accept the damage waiver terms');
      return;
    }
    if (TURNSTILE_SITE_KEY && !turnstileToken) {
      setError('Complete the human verification');
      return;
    }
    setLoading(true);
    try {
      const trip: any = { pickup, drop };
      const res = await api<any>('/public/booking', {
        method: 'POST',
        body: {
          companyId: COMPANY_ID || undefined,
          vehicleId,
          packageId: packageId || undefined,
          customer: { name, phone, email },
          trip,
          scheduledAt: new Date(`${date}T09:00:00`).toISOString(),
          estimatedHours: hours,
          withDriver: false,
          bookingType: 'self-drive',
          consent,
          marketingConsent: false,
          handoverMode: doorstep ? 'doorstep' : 'hub',
          deliveryAddress: doorstep ? deliveryAddress : undefined,
          damageWaiverTier: waiverTier || undefined,
          damageWaiverAccepted: waiverTier ? waiverAccepted : undefined,
          ...(turnstileToken ? { 'cf-turnstile-response': turnstileToken } : {}),
        },
      });
      setCreated(res);
    } catch (err: any) {
      setError(err?.message || 'Could not create booking');
    } finally {
      // Turnstile tokens are single-use.
      turnstileRef.current?.reset();
      setLoading(false);
    }
  };

  const pay = async () => {
    if (!created?.payment) return;
    setError(null);
    setLoading(true);
    try {
      const payment = created.payment;
      const result = await triggerRazorpayCheckout({
        key: payment.keyId,
        orderId: payment.orderId,
        amount: payment.amountINR,
        name: data?.company?.name || 'WheelHouse',
        description: `Booking ${created.booking?.bookingNumber || ''}`,
        prefillName: name,
        prefillEmail: email,
        prefillContact: phone,
      });
      const verified = await api<any>('/public/booking/payment/verify', {
        method: 'POST',
        body: {
          token: created.guestToken,
          razorpayOrderId: result.razorpay_order_id,
          razorpayPaymentId: result.razorpay_payment_id,
          razorpaySignature: result.razorpay_signature,
        },
      });
      setPaid(verified);
    } catch (err: any) {
      setError(err?.message || 'Payment failed. You can retry without recreating the booking.');
    } finally {
      setLoading(false);
    }
  };

  const retryPayment = async () => {
    if (!created?.guestToken) return;
    setError(null);
    setLoading(true);
    try {
      const res = await api<any>('/public/booking/payment/retry', {
        method: 'POST',
        body: { token: created.guestToken },
      });
      if (res?.alreadyProcessed) {
        setPaid({ booking: res.booking });
        return;
      }
      setCreated({ ...created, payment: res.payment, guestToken: res.guestToken, booking: res.booking });
    } catch (err: any) {
      setError(err?.message || 'Payment retry could not be created');
    } finally {
      setLoading(false);
    }
  };

  const recoverBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const recovered = await api<any>('/public/booking/recover', {
        method: 'POST',
        body: { bookingNumber: recoverNumber.trim(), phone: recoverPhone.trim() },
      });
      if (recovered?.canRetryPayment) {
        const retry = await api<any>('/public/booking/payment/retry', {
          method: 'POST',
          body: { token: recovered.guestToken },
        });
        setCreated({
          booking: retry?.booking || recovered.booking,
          payment: retry?.payment,
          guestToken: retry?.guestToken || recovered.guestToken,
        });
      } else {
        setPaid({ booking: recovered.booking });
        setCreated(recovered);
      }
    } catch (err: any) {
      setError(err?.message || 'Booking not found for those details');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-12 space-y-6">
      <div>
        <p className="text-xs uppercase tracking-widest font-bold text-teal-700">Self-service booking</p>
        <h1 className="text-3xl font-extrabold text-slate-900 mt-1">Book and pay in one flow</h1>
        <p className="text-sm text-slate-500 mt-2">Choose an available vehicle, confirm the price, and pay securely. No staff callback required.</p>
      </div>

      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-800">{error}</div>}

      {paid ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 space-y-2">
          <h2 className="text-xl font-extrabold text-emerald-900">Booking confirmed</h2>
          <p className="text-sm text-emerald-800">Booking <strong>{paid.booking?.bookingNumber}</strong> is paid and confirmed.</p>
          <p className="text-xs text-emerald-700">Keep this reference for pickup. A receipt will be available in your customer portal.</p>
          {created?.guestToken && (
            <a
              className="inline-block text-sm font-bold text-emerald-800 underline"
              href={`/book/track/${encodeURIComponent(created.booking?._id || created.booking?.id || '')}?token=${encodeURIComponent(created.guestToken)}`}
            >
              Open live trip tracking
            </a>
          )}
        </div>
      ) : created ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4">
          <h2 className="text-xl font-extrabold text-slate-900">Review and pay</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
            <div><span className="text-slate-500">Booking</span><div className="font-bold">{created.booking?.bookingNumber}</div></div>
            <div><span className="text-slate-500">Status</span><div className="font-bold">{created.booking?.status}</div></div>
            <div><span className="text-slate-500">Total</span><div className="font-bold">{formatMoney(Number(created.booking?.total || 0))}</div></div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={pay} loading={loading} className="w-full sm:w-auto">Pay {formatMoney(Number(created.payment?.amountINR || 0))} securely</Button>
            {error && (
              <Button onClick={() => void retryPayment()} loading={loading} variant="secondary">Retry payment without recreating booking</Button>
            )}
          </div>
          <p className="text-[11px] text-slate-500">Payment window: 30 minutes. The vehicle is held while you pay. If checkout fails, retry above or recover the booking later.</p>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div><label className="text-xs font-bold text-slate-700">Class</label>
              <select value={assetClass} onChange={(e) => setAssetClass(e.target.value)} className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm">
                <option value="car">Car</option><option value="bike">Bike</option><option value="tempo">Tempo</option><option value="bus">Bus</option><option value="truck">Truck</option><option value="jcb">JCB</option><option value="crane">Crane</option>
              </select>
            </div>
            <div><label className="text-xs font-bold text-slate-700">Date</label><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
            <div><label className="text-xs font-bold text-slate-700">Hours</label><Input type="number" min={1} value={hours} onChange={(e) => setHours(Number(e.target.value))} /></div>
            <Button onClick={search} loading={loading}>Check availability</Button>
          </div>

          {data && (
            <form onSubmit={createBooking} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div><label className="text-xs font-bold text-slate-700">Vehicle</label>
                  <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} required className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm">
                    {data.vehicles.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.seats || '-'} seats · {formatMoney(v.pricePerDay || 0)}/day</option>)}
                  </select>
                </div>
                <div><label className="text-xs font-bold text-slate-700">Package</label>
                  <select value={packageId} onChange={(e) => setPackageId(e.target.value)} className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm">
                    <option value="">Auto price</option>
                    {data.packages.map((p) => <option key={p._id} value={p._id}>{p.name} · {formatMoney(p.basePrice)}</option>)}
                  </select>
                </div>
                <div><label className="text-xs font-bold text-slate-700">Pickup</label><Input value={pickup} onChange={(e) => setPickup(e.target.value)} required /></div>
                <div><label className="text-xs font-bold text-slate-700">Drop</label><Input value={drop} onChange={(e) => setDrop(e.target.value)} /></div>
                <div><label className="text-xs font-bold text-slate-700">Full name</label><Input value={name} onChange={(e) => setName(e.target.value)} required /></div>
                <div><label className="text-xs font-bold text-slate-700">Mobile</label><Input value={phone} onChange={(e) => setPhone(e.target.value)} required /></div>
                <div><label className="text-xs font-bold text-slate-700">Email</label><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
                    <input type="checkbox" checked={doorstep} onChange={(e) => setDoorstep(e.target.checked)} className="h-4 w-4" />
                    Doorstep delivery &amp; collection
                  </label>
                  <span className="text-[11px] font-semibold text-slate-500">Server-priced · default {formatMoney(499)}, or {formatMoney(0)} when the package includes mobilisation</span>
                </div>
                {doorstep && (
                  <div className="sm:col-span-2">
                    <label className="text-xs font-bold text-slate-700">Delivery address</label>
                    <Input value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} required placeholder="Full address with landmark" />
                  </div>
                )}
                <div>
                  <label className="text-xs font-bold text-slate-700">Damage waiver</label>
                  <select
                    value={waiverTier}
                    onChange={(e) => {
                      setWaiverTier(e.target.value as any);
                      setWaiverAccepted(false);
                    }}
                    className="h-11 w-full rounded-xl border border-line bg-white px-3 text-sm"
                  >
                    <option value="">No waiver</option>
                    <option value="basic">Basic · 5% · covers {formatMoney(15000)}</option>
                    <option value="plus">Plus · 9% · covers {formatMoney(35000)}</option>
                    <option value="premium">Premium · 14% · covers {formatMoney(60000)}</option>
                  </select>
                </div>
                {waiverTier && (
                  <label className="flex items-start gap-2 text-[11px] text-slate-600">
                    <input type="checkbox" checked={waiverAccepted} onChange={(e) => setWaiverAccepted(e.target.checked)} className="mt-0.5" required />
                    <span>I accept the waiver terms. The fee is added to my total and approved damage is covered up to the limit.</span>
                  </label>
                )}
              </div>
              <label className="flex items-start gap-2 text-[11px] text-slate-600">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
                <span>I agree to the privacy notice and terms. I understand my data is used to create and manage this booking.</span>
              </label>
              <TurnstileWidget action="booking" onToken={setTurnstileToken} handleRef={turnstileRef} />
              <Button type="submit" loading={loading} disabled={!consent || !vehicleId || !data.vehicles.length || (Boolean(waiverTier) && !waiverAccepted) || (doorstep && !deliveryAddress.trim()) || (Boolean(TURNSTILE_SITE_KEY) && !turnstileToken)}>Create booking &amp; continue to payment</Button>
            </form>
          )}

          <form onSubmit={recoverBooking} className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">Already booked and lost the payment link?</h2>
              <p className="text-xs text-slate-500">Recover the booking with the booking number and the phone or email used at booking.</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <Input value={recoverNumber} onChange={(e) => setRecoverNumber(e.target.value)} placeholder="Booking number" required />
              <Input value={recoverPhone} onChange={(e) => setRecoverPhone(e.target.value)} placeholder="Phone or email" required />
              <Button type="submit" loading={loading} variant="secondary">Recover booking</Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

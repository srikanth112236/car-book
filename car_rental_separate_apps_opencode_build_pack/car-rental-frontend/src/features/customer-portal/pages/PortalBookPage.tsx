import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { triggerRazorpayCheckout } from '@/lib/razorpay';
import { usePortalStore } from '@/features/customer-portal/store';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr } from '@/lib/format';

interface Availability {
  company: { companyId: string; name: string; slug?: string };
  branch: { id: string; name: string; city?: string };
  vehicles: Array<{
    id: string;
    name: string;
    assetClass?: string;
    assetType?: string;
    seats?: number;
    fuelType?: string;
    transmission?: string;
    pricePerDay?: number;
    image?: string;
  }>;
  packages: Array<{
    _id: string;
    name: string;
    vehicleCategory?: string;
    basePrice?: number;
    hours?: number;
    km?: number;
    securityDeposit?: number;
  }>;
}

const today = () => new Date().toISOString().slice(0, 10);

function companyFromBrowser(customer?: any): string {
  if (customer?.companyId) return String(customer.companyId);
  try {
    const identity = JSON.parse(localStorage.getItem('wh-customer-identity') || '{}');
    return String(identity?.companyId || identity?.user?.companyId || '');
  } catch {
    return '';
  }
}

export function PortalBookPage() {
  const snapshot = usePortalStore((s) => s.snapshot);
  const refresh = usePortalStore((s) => s.refresh);
  const customer = snapshot?.customer;
  const toast = useToast();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Workspace comes from the signed-in customer's identity only — never a
  // build-time demo tenant fallback.
  const companyId = companyFromBrowser(customer);

  const [assetClass, setAssetClass] = useState('car');
  const [vehicleId, setVehicleId] = useState('');
  const [packageId, setPackageId] = useState('');
  const [pickup, setPickup] = useState(String((customer as any)?.savedAddresses?.[0]?.line1 || ''));
  const [drop, setDrop] = useState('');
  const [date, setDate] = useState(today());
  const [time, setTime] = useState('09:00');
  const [hours, setHours] = useState(4);
  const [withDriver, setWithDriver] = useState(true);
  const [doorstep, setDoorstep] = useState(false);
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [waiverTier, setWaiverTier] = useState<'' | 'basic' | 'plus' | 'premium'>('');
  const [waiverAccepted, setWaiverAccepted] = useState(false);
  const [coupon, setCoupon] = useState(params.get('coupon') || '');
  const [consent, setConsent] = useState(false);
  const [created, setCreated] = useState<any>(null);
  const [paid, setPaid] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const availability = useQuery({
    queryKey: ['portal-book-availability', companyId, assetClass],
    queryFn: () =>
      api<Availability>(
        `/public/booking/availability?assetClass=${encodeURIComponent(assetClass)}${companyId ? `&companyId=${encodeURIComponent(companyId)}` : ''}`,
      ),
    enabled: Boolean(companyId),
  });
  const { data: savedOptions } = useQuery({
    queryKey: ['portal', 'saved-options'],
    queryFn: portalApi.savedOptions,
    enabled: Boolean(companyId),
  });

  const data = availability.data;
  const selectedPackage = useMemo(
    () => data?.packages.find((p) => String(p._id) === packageId) || null,
    [data, packageId],
  );
  const selectedVehicle = useMemo(
    () => data?.vehicles.find((v) => String(v.id) === vehicleId) || null,
    [data, vehicleId],
  );

  useEffect(() => {
    if (!data) return;
    if (!vehicleId) {
      const preferred = data.vehicles.find((vehicle) =>
        (savedOptions?.preferredVehicleIds ?? []).includes(String(vehicle.id)),
      );
      setVehicleId(String(preferred?.id || data.vehicles[0]?.id || ''));
    }
    if (!packageId && data.packages[0]) setPackageId(String(data.packages[0]._id));
  }, [data, vehicleId, packageId, savedOptions]);

  const rebookId = params.get('rebook');
  const rebookBooking = rebookId
    ? snapshot?.bookings.find((row) => row._id === rebookId || row.bookingNumber === rebookId)
    : null;
  const rebookApplied = useRef(false);
  useEffect(() => {
    if (!rebookBooking || rebookApplied.current) return;
    rebookApplied.current = true;
    const trip = (rebookBooking as any).trip || {};
    setPickup(String(trip.pickupAddress || trip.pickup || pickup || ''));
    setDrop(String(trip.dropAddress || trip.drop || ''));
    setHours(Number((rebookBooking as any).estimatedHours || 4));
    setWithDriver(Boolean((rebookBooking as any).withDriver));
    const prior = new Date((rebookBooking as any).scheduledAt || Date.now());
    const next = new Date(prior.getTime() + 7 * 24 * 3600_000);
    if (next.getTime() > Date.now()) {
      setDate(next.toISOString().slice(0, 10));
      setTime(next.toISOString().slice(11, 16));
    }
    if ((rebookBooking as any).vehicleId) setVehicleId(String((rebookBooking as any).vehicleId));
    if ((rebookBooking as any).packageId) setPackageId(String((rebookBooking as any).packageId));
  }, [rebookBooking, pickup]);

  const estimated = Number(selectedPackage?.basePrice || selectedVehicle?.pricePerDay || 0);

  const createBooking = async () => {
    setError(null);
    if (!companyId) {
      setError('Your workspace could not be identified. Please sign in again.');
      return;
    }
    if (!customer?.name || !customer?.phone) {
      setError('Add your name and mobile number in Profile before booking.');
      return;
    }
    if (!vehicleId || !packageId) {
      setError('Choose an available vehicle and package.');
      return;
    }
    if (!pickup.trim()) {
      setError('Enter a pickup location.');
      return;
    }
    if (!consent) {
      setError('Please accept the privacy notice to continue.');
      return;
    }
    if (doorstep && !deliveryAddress.trim()) {
      setError('Enter the doorstep delivery address.');
      return;
    }
    if (waiverTier && !waiverAccepted) {
      setError('Accept the damage waiver terms.');
      return;
    }
    setBusy(true);
    try {
      const scheduled = new Date(`${date}T${time || '09:00'}:00`);
      if (Number.isNaN(scheduled.getTime())) throw new Error('Choose a valid pickup date and time');
      const booking = await api<any>('/public/booking', {
        method: 'POST',
        body: {
          companyId,
          branchId: data?.branch?.id,
          vehicleId,
          packageId,
          customer: { name: customer.name, phone: customer.phone, email: customer.email },
          trip: { pickup: pickup.trim(), drop: drop.trim() || undefined },
          scheduledAt: scheduled.toISOString(),
          estimatedHours: hours,
          withDriver,
          bookingType: withDriver ? 'chauffeur' : 'self-drive',
          consent: true,
          marketingConsent: false,
          handoverMode: doorstep ? 'doorstep' : 'hub',
          deliveryAddress: doorstep ? deliveryAddress.trim() : undefined,
          damageWaiverTier: waiverTier || undefined,
          damageWaiverAccepted: waiverTier ? waiverAccepted : undefined,
          discountCode: coupon.trim() || undefined,
        },
      });
      setCreated(booking);
    } catch (err: any) {
      setError(err?.message || 'Could not create the booking');
    } finally {
      setBusy(false);
    }
  };

  const pay = async () => {
    if (!created?.payment) return;
    setError(null);
    setBusy(true);
    try {
      const result = await triggerRazorpayCheckout({
        key: created.payment.keyId,
        orderId: created.payment.orderId,
        amount: Number(created.payment.amount || 0),
        name: data?.company?.name || 'Car rental booking',
        description: `Booking ${created.booking?.bookingNumber || ''}`,
        prefillName: customer?.name,
        prefillEmail: customer?.email,
        prefillContact: customer?.phone,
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
      await refresh();
      const confirmed = String(verified.booking?.status) === 'Confirmed';
      toast(
        confirmed
          ? 'Payment verified. Your trip is confirmed.'
          : 'Payment verified. The booking is awaiting operations confirmation.',
        confirmed ? 'ok' : 'info',
      );
    } catch (err: any) {
      setError(err?.message || 'Payment could not be verified');
    } finally {
      setBusy(false);
    }
  };

  if (!companyId) {
    return <EmptyState title="Workspace not available" description="Sign in again so we can load live availability for your operator." />;
  }

  if (paid) {
    const bookingId = paid.booking?.id || paid.booking?._id || created?.booking?.id;
    return (
      <div className="mx-auto max-w-2xl space-y-5 py-8">
        <Card className="space-y-4 border-emerald-200 bg-emerald-50/70 p-6 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-600 text-2xl text-white">✓</div>
          <div>
            <h1 className="text-2xl font-extrabold text-emerald-950">
              {String(paid.booking?.status) === 'Confirmed' ? 'Booking confirmed' : 'Payment received'}
            </h1>
            <p className="mt-1 text-sm text-emerald-800">
              {paid.booking?.bookingNumber || created?.booking?.bookingNumber} is paid
              {String(paid.booking?.status) === 'Confirmed'
                ? ' and confirmed.'
                : '. Operations will confirm the trip after checking the assignment.'}
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            {bookingId && (
              <Button onClick={() => navigate(`/customer/bookings/${bookingId}`)}>Open trip</Button>
            )}
            <Button variant="secondary" onClick={() => navigate('/customer/bookings')}>My trips</Button>
          </div>
        </Card>
      </div>
    );
  }

  if (created) {
    return (
      <div className="mx-auto max-w-3xl space-y-5 py-6">
        <Card className="space-y-4 p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-widest text-brand-700">Review and pay</p>
              <h1 className="text-2xl font-extrabold text-ink">Booking {created.booking?.bookingNumber}</h1>
            </div>
            <Badge tone="warn">{created.booking?.status || 'Pending'}</Badge>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <Info label="Vehicle" value={selectedVehicle?.name || 'Selected vehicle'} />
            <Info label="Package" value={selectedPackage?.name || 'Selected package'} />
            <Info label="Pickup" value={`${date} ${time}`} />
            <Info label="Total" value={inr(Number(created.booking?.total || 0))} />
          </div>
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            The vehicle is held for 30 minutes. If checkout is interrupted, use the retry action or open the trip later.
          </p>
          {error && <p className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs font-semibold text-rose-800">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void pay()} loading={busy} className="font-bold">
              Pay {inr(Number(created.payment?.amount || created.booking?.total || 0))} securely
            </Button>
            <Button variant="secondary" onClick={() => setCreated(null)} disabled={busy}>
              Change details
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      <div className="rounded-2xl border border-teal-900/10 bg-gradient-to-r from-slate-950 via-slate-900 to-teal-950 p-6 text-white shadow-lg">
        <p className="text-xs font-bold uppercase tracking-widest text-teal-300">Instant booking</p>
        <h1 className="mt-1 text-2xl font-extrabold md:text-3xl">Live availability. Server price. Secure checkout.</h1>
        <p className="mt-2 max-w-2xl text-sm text-slate-300">
          Choose a real available vehicle and package. Your price and GST are calculated by the server, then paid
          through the configured gateway.
        </p>
      </div>

      {availability.isLoading && <p className="text-sm text-ink-soft">Loading live availability…</p>}
      {availability.error && (
        <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-semibold text-rose-800">
          {(availability.error as any)?.message || 'Could not load availability'}
        </p>
      )}
      {rebookBooking && (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800">
          Rebooking {rebookBooking.bookingNumber}. We copied your previous trip, vehicle and package.
          Confirm the date, price and payment to create the new booking.
        </p>
      )}

      {data && (
        <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <Card className="space-y-4 p-5">
            <div>
              <CardTitle>Trip details</CardTitle>
              <CardDescription>Saved profile name and mobile are used for this booking.</CardDescription>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="field-label" htmlFor="book-class">Vehicle class</label>
                <select
                  id="book-class"
                  value={assetClass}
                  onChange={(e) => { setAssetClass(e.target.value); setVehicleId(''); setPackageId(''); }}
                  className="h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm"
                >
                  {['car', 'bike', 'tempo', 'bus', 'truck', 'jcb', 'crane'].map((value) => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="field-label" htmlFor="book-vehicle">Available vehicle</label>
                <select
                  id="book-vehicle"
                  value={vehicleId}
                  onChange={(e) => setVehicleId(e.target.value)}
                  className="h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm"
                >
                  {data.vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} · {v.seats || '—'} seats · {inr(Number(v.pricePerDay || 0))}/day
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="field-label" htmlFor="book-package">Rate package</label>
                <select
                  id="book-package"
                  value={packageId}
                  onChange={(e) => setPackageId(e.target.value)}
                  className="h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm"
                >
                  {data.packages.map((p) => (
                    <option key={p._id} value={p._id}>
                      {p.name} · {inr(Number(p.basePrice || 0))} · {p.hours || '—'}h/{p.km || '—'}km
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="field-label" htmlFor="book-hours">Estimated hours</label>
                <Input id="book-hours" type="number" min={1} max={720} value={hours} onChange={(e) => setHours(Number(e.target.value))} />
              </div>
              <div>
                <label className="field-label" htmlFor="book-date">Pickup date</label>
                <Input id="book-date" type="date" min={today()} value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div>
                <label className="field-label" htmlFor="book-time">Pickup time</label>
                <Input id="book-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
              </div>
              <div className="sm:col-span-2">
                <label className="field-label" htmlFor="book-pickup">Pickup location</label>
                <Input id="book-pickup" value={pickup} onChange={(e) => setPickup(e.target.value)} placeholder="Address or landmark" />
              </div>
              <div className="sm:col-span-2">
                <label className="field-label" htmlFor="book-drop">Drop location (optional)</label>
                <Input id="book-drop" value={drop} onChange={(e) => setDrop(e.target.value)} placeholder="Destination" />
              </div>
            </div>

            <div className="grid gap-2 rounded-xl border border-line bg-surface-soft/50 p-3 text-xs sm:grid-cols-2">
              <label className="flex min-h-11 items-center gap-2 font-semibold text-ink">
                <input type="checkbox" checked={withDriver} onChange={(e) => setWithDriver(e.target.checked)} className="h-4 w-4" />
                Chauffeur included
              </label>
              <label className="flex min-h-11 items-center gap-2 font-semibold text-ink">
                <input type="checkbox" checked={doorstep} onChange={(e) => setDoorstep(e.target.checked)} className="h-4 w-4" />
                Doorstep delivery
              </label>
              {doorstep && (
                <div className="sm:col-span-2">
                  <label className="field-label" htmlFor="book-doorstep">Delivery address</label>
                  <Input id="book-doorstep" value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} />
                </div>
              )}
              <div>
                <label className="field-label" htmlFor="book-waiver">Damage waiver</label>
                <select
                  id="book-waiver"
                  value={waiverTier}
                  onChange={(e) => setWaiverTier(e.target.value as any)}
                  className="h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm"
                >
                  <option value="">No waiver</option>
                  <option value="basic">Basic</option>
                  <option value="plus">Plus</option>
                  <option value="premium">Premium</option>
                </select>
              </div>
              <div>
                <label className="field-label" htmlFor="book-coupon">Offer code</label>
                <Input id="book-coupon" value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} placeholder="Optional" />
              </div>
              {waiverTier && (
                <label className="flex min-h-11 items-center gap-2 font-semibold text-ink sm:col-span-2">
                  <input type="checkbox" checked={waiverAccepted} onChange={(e) => setWaiverAccepted(e.target.checked)} className="h-4 w-4" />
                  I accept the selected damage waiver terms.
                </label>
              )}
              <label className="flex min-h-11 items-center gap-2 font-semibold text-ink sm:col-span-2">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="h-4 w-4" />
                I accept the privacy notice and booking terms.
              </label>
            </div>
          </Card>

          <div className="space-y-4">
            <Card className="space-y-3 p-5">
              <CardTitle>Price</CardTitle>
              <div className="space-y-2 text-xs">
                <Row label="Package" value={selectedPackage?.name || '—'} />
                <Row label="Vehicle" value={selectedVehicle?.name || '—'} />
                <Row label="Estimated base" value={inr(estimated)} />
                <p className="rounded-lg bg-surface-soft p-2 text-[11px] text-ink-soft">
                  The final package, extras, coupon, tax and total are computed by the server when you continue.
                  No client-side price is sent.
                </p>
              </div>
              {error && <p className="rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs font-semibold text-rose-800">{error}</p>}
              <Button onClick={() => void createBooking()} loading={busy} className="w-full font-bold">
                Continue to secure checkout
              </Button>
            </Card>

            <Card className="space-y-2 p-5">
              <CardTitle>Pickup desk</CardTitle>
              <p className="text-xs text-ink-soft">{data.branch?.name}{data.branch?.city ? ` · ${data.branch.city}` : ''}</p>
              <p className="text-[11px] text-ink-mute">
                Availability is live for this branch. If a vehicle disappears before payment, the server rejects
                the booking instead of taking money for an unavailable asset.
              </p>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-ink-soft">{label}</span>
      <span className="text-right font-semibold text-ink">{value}</span>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-2">
      <span className="block text-[10px] font-bold uppercase tracking-wide text-ink-mute">{label}</span>
      <span className="mt-0.5 block font-semibold text-ink">{value}</span>
    </div>
  );
}

import { Link, useParams } from 'react-router-dom';
import { useState } from 'react';
import { usePortalStore } from '@/features/customer-portal/store';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { useQuery } from '@tanstack/react-query';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { StatusBadge, Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { useToast } from '@/shared/components/feedback/Toast';
import { Icon } from '@/shared/components/ui/Icon';
import { inr, fmtDateTime } from '@/lib/format';
import { CustomerTripPremium } from '@/features/customer-portal/components/CustomerTripPremium';
import { DamageDisputePanel } from '@/features/customer-portal/components/DamageDisputePanel';
import { TripChatPanel, TripEvidenceTimeline } from '@/features/customer-portal/components/CustomerP2Panels';
import { CustomerRelayPanel } from '@/features/customer-portal/components/CustomerRelayPanel';

const TRIP_STEPS = [
  { key: 'DRAFT', label: 'Booking Placed' },
  { key: 'CONFIRMED', label: 'Confirmed' },
  { key: 'DISPATCHED', label: 'Driver Assigned' },
  { key: 'RIDE_STARTED', label: 'Ride Started' },
  { key: 'COMPLETED', label: 'Completed' },
];

function getStepIndex(status: string): number {
  const s = status.toLowerCase();
  if (s.includes('completed')) return 4;
  if (s.includes('started') || s.includes('progress')) return 3;
  if (s.includes('assigned') || s.includes('accepted') || s.includes('arrived') || s.includes('dispatched')) return 2;
  if (s.includes('confirmed') || s.includes('paid')) return 1;
  return 0;
}

export function PortalBookingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const bookings = usePortalStore((s) => s.snapshot?.bookings ?? []);
  const invoices = usePortalStore((s) => s.snapshot?.invoices ?? []);
  const refresh = usePortalStore((s) => s.refresh);
  const toast = useToast();
  const [showSosModal, setShowSosModal] = useState(false);

  const booking = bookings.find((b) => b._id === id || b.bookingNumber === id);
  const invoice = invoices.find((i) => i.bookingId === booking?._id);
  const { data: company } = useQuery({ queryKey: ['portal', 'company'], queryFn: portalApi.company });
  const { data: tracking } = useQuery({
    queryKey: ['portal', 'tracking', booking?._id],
    queryFn: () => portalApi.bookingTracking(String(booking?._id)),
    enabled: Boolean(booking?._id),
    refetchInterval: 60_000,
  });

  if (!booking) {
    return (
      <div className="space-y-4">
        <Link to="/customer/bookings" className="text-xs font-bold text-teal-700 hover:underline inline-flex items-center gap-1">
          ← Back to All Trips
        </Link>
        <ErrorState error="Booking record not found in your account." />
      </div>
    );
  }

  const currentStep = getStepIndex(booking.status);
  const isCompleted = booking.status.toLowerCase().includes('completed');
  const isCancelled = booking.status.toLowerCase().includes('cancelled');
  const paid = booking.paymentSummary?.paid ?? 0;
  const balance = booking.paymentSummary?.balance ?? 0;

  const copyBookingReference = () => {
    navigator.clipboard.writeText(booking.bookingNumber);
    toast('Booking reference copied.', 'ok');
  };

  const shareLiveTrip = async () => {
    try {
      const share = await portalApi.shareBooking(booking._id);
      const url = `${window.location.origin}${share.path}`;
      if (navigator.share) {
        await navigator.share({
          title: `Live trip ${booking.bookingNumber}`,
          text: 'Follow this trip live. The link is read-only and expires automatically.',
          url,
        });
      } else {
        await navigator.clipboard.writeText(url);
        toast('Read-only live trip link copied. It expires in 7 days.', 'ok');
      }
    } catch (err: any) {
      if (String(err?.name || '') !== 'AbortError') {
        toast(err?.message || 'Could not create a share link.', 'danger');
      }
    }
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Top Breadcrumb & Action Bar */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <Link to="/customer/bookings" className="text-xs font-bold text-teal-700 hover:underline inline-flex items-center gap-1">
          ← Back to All Trips
        </Link>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={copyBookingReference} className="text-xs font-semibold">
            Copy booking reference
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void shareLiveTrip()} className="text-xs font-semibold">
            Share live trip
          </Button>
          {isCompleted && (
            <Link to={`/customer/book?rebook=${encodeURIComponent(booking._id)}`}>
              <Button size="sm" className="text-xs font-bold">One-tap rebook</Button>
            </Link>
          )}
          {!isCompleted && !isCancelled && (
            <Button size="sm" onClick={() => setShowSosModal(true)} className="bg-red-600 hover:bg-red-700 text-white font-bold text-xs">
              🚨 Safety SOS
            </Button>
          )}
        </div>
      </div>

      <CustomerTripPremium
        booking={booking}
        invoice={invoice}
        tracking={tracking}
        onChanged={() => void refresh()}
      />

      {(booking as any).isRelay && <CustomerRelayPanel bookingId={booking._id} />}

      <DamageDisputePanel bookingId={booking._id} />
      <div className="grid gap-4 lg:grid-cols-2">
        <TripChatPanel bookingId={booking._id} />
        <TripEvidenceTimeline booking={booking} />
      </div>

      {!isCompleted && !isCancelled && (booking as any).digitalContract?.customerSigned !== true && (booking as any).digitalContract?.status !== 'Signed' && (
        <div className="rounded-2xl border border-sky-200 bg-gradient-to-r from-slate-900 via-sky-950 to-slate-900 p-5 text-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-md">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="inline-block rounded-full bg-sky-500/20 px-2.5 py-0.5 text-[10px] font-bold text-sky-300 uppercase tracking-wider">
                Paperless Digital Contract
              </span>
              <span className="inline-block rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[10px] font-bold text-amber-300 uppercase tracking-wider">
                Customer E-Sign Action
              </span>
            </div>
            <h2 className="text-lg font-bold text-white">Digital Rental Agreement & Condition Sign-off</h2>
            <p className="text-xs text-slate-300">
              Inspect pre-trip fuel & mileage details, accept terms, and sign your digital contract paperlessly.
            </p>
          </div>
          <Link to={`/customer/esign/${booking._id || booking.bookingNumber}`}>
            <Button className="bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs shadow-md whitespace-nowrap">
              Open & Sign Agreement →
            </Button>
          </Link>
        </div>
      )}

      {/* Handover & Video Inspection Banner */}
      {!isCompleted && !isCancelled && (
        <div className="rounded-2xl border border-teal-200 bg-gradient-to-r from-teal-900 via-slate-900 to-emerald-950 p-5 text-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-md">
          <div className="space-y-1">
            <span className="inline-block rounded-full bg-teal-400/20 px-2.5 py-0.5 text-[10px] font-bold text-teal-300 uppercase tracking-wider">
              Vehicle Handover & Inspection Center
            </span>
            <h2 className="text-lg font-bold text-white">KYC Documents, QR Pass & Direct Video Recording</h2>
            <p className="text-xs text-slate-300">
              Upload PAN/Aadhaar, scan QR pass, and record 360° vehicle inspection videos for pickup and dropoff.
            </p>
          </div>
          <Link to={`/customer/bookings/${booking._id}/handover`}>
            <Button className="bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-extrabold text-xs shadow-md whitespace-nowrap">
              Open Handover Center →
            </Button>
          </Link>
        </div>
      )}

      {/* Header Banner */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6 shadow-sm space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-extrabold font-mono text-slate-900">{booking.bookingNumber}</h1>
              <StatusBadge status={booking.status} />
            </div>
            <p className="text-xs text-slate-500 font-medium">
              Booked Type: <span className="text-slate-800 font-bold">{booking.bookingType ?? 'Chauffeured Ride'}</span>
            </p>
          </div>

          <div className="text-left sm:text-right">
            <span className="text-xs text-slate-500 block">Total Fare</span>
            <span className="text-2xl font-extrabold text-teal-700">{inr(booking.pricingSnapshot?.total ?? 0)}</span>
          </div>
        </div>

        {/* Live Trip Status Progress Stepper */}
        {!isCancelled && (
          <div className="border-t border-slate-100 pt-5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-3">
              Live Trip Status Tracking
            </span>
            <div className="grid grid-cols-5 gap-1 text-center">
              {TRIP_STEPS.map((step, idx) => {
                const active = idx <= currentStep;
                const current = idx === currentStep;
                return (
                  <div key={step.key} className="flex flex-col items-center gap-1.5">
                    <div
                      className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold transition-all ${
                        current
                          ? 'bg-teal-700 text-white ring-4 ring-teal-100 shadow-sm'
                          : active
                            ? 'bg-emerald-500 text-white'
                            : 'bg-slate-100 text-slate-500 border border-slate-200'
                      }`}
                    >
                      {active ? '✓' : idx + 1}
                    </div>
                    <span
                      className={`text-[11px] leading-tight ${
                        current ? 'font-bold text-teal-800' : active ? 'font-semibold text-slate-800' : 'text-slate-500'
                      }`}
                    >
                      {step.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Live tracking and deposit status */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Live trip tracking</CardTitle>
            <span className={`rounded-full border px-2 py-1 text-[10px] font-bold ${tracking?.live ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
              {tracking?.live ? 'LIVE' : 'STATUS ONLY'}
            </span>
          </div>
          {tracking?.position ? (
            <div className="space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-line p-2"><span className="text-ink-mute">Latitude</span><div className="font-mono font-bold">{tracking.position.lat != null ? Number(tracking.position.lat).toFixed(5) : '—'}</div></div>
                <div className="rounded-lg border border-line p-2"><span className="text-ink-mute">Longitude</span><div className="font-mono font-bold">{tracking.position.lng != null ? Number(tracking.position.lng).toFixed(5) : '—'}</div></div>
                <div className="rounded-lg border border-line p-2"><span className="text-ink-mute">Speed</span><div className="font-bold">{tracking.position.speedKph || 0} km/h</div></div>
                <div className="rounded-lg border border-line p-2"><span className="text-ink-mute">Ignition</span><div className="font-bold">{tracking.position.ignition ? 'On' : 'Off'}</div></div>
              </div>
              <div className="text-[11px] text-ink-mute">Last update {tracking.position.at ? new Date(tracking.position.at).toLocaleString() : '-'}</div>
              {tracking.position.lat != null && tracking.position.lng != null && (
                <iframe
                  title="Live vehicle map"
                  className="h-56 w-full rounded-lg border border-line"
                  loading="lazy"
                  src={`https://www.openstreetmap.org/export/embed.html?bbox=${Number(tracking.position.lng) - 0.01}%2C${Number(tracking.position.lat) - 0.01}%2C${Number(tracking.position.lng) + 0.01}%2C${Number(tracking.position.lat) + 0.01}&layer=mapnik&marker=${Number(tracking.position.lat)}%2C${Number(tracking.position.lng)}`}
                />
              )}
              {tracking.position.lat && tracking.position.lng && (
                <a className="inline-block font-bold text-brand-700" target="_blank" rel="noreferrer" href={`https://maps.google.com/?q=${tracking.position.lat},${tracking.position.lng}`}>
                  Open live location →
                </a>
              )}
            </div>
          ) : (
            <p className="text-xs text-ink-soft">{tracking?.message || 'Waiting for the first live position from the assigned vehicle.'}</p>
          )}
          <div className="border-t border-line pt-2 text-xs text-ink-soft">
            Driver: <strong>{tracking?.driver?.name || 'Not assigned yet'}</strong>
            {tracking?.vehicle?.registrationNumber && <> · Vehicle: <strong>{tracking.vehicle.registrationNumber}</strong></>}
          </div>
        </Card>

        <Card className="p-5 space-y-3">
          <CardTitle>Deposit & trip actions</CardTitle>
          <div className="text-xs">
            <div className="flex justify-between rounded-lg border border-line p-2"><span>Deposit</span><span className="font-bold">{inr(Number(booking.depositAmount || 0))}</span></div>
            <div className="mt-2 flex justify-between rounded-lg border border-line p-2"><span>Status</span><span className="font-bold capitalize">{(booking as any).depositStatus || 'none'}</span></div>
          </div>
          {['Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted'].includes(booking.status) && (
            <p className="pt-2 text-[11px] text-ink-mute">
              Reschedule or cancel from the trip summary at the top of this page. The policy preview shows the exact refund before you confirm.
            </p>
          )}
          {booking.status === 'Cancelled' && (
            <p className="text-xs text-danger">{(booking as any).cancellation?.reason || 'This booking was cancelled.'}</p>
          )}
        </Card>
      </div>

      {/* Assigned driver & vehicle — server data only */}
      {(() => {
        const driver = tracking?.driver || null;
        const vehicle = tracking?.vehicle || null;
        const driverName = driver?.name || null;
        const driverPhone = driver?.phone || null;
        const pickupPassCode = (booking as any).qrPickupToken || '';
        if (!driverName && !vehicle?.registrationNumber) return null;

        return (
          <Card className="p-6 border-teal-200 bg-gradient-to-br from-teal-50/90 via-white to-sky-50/60 shadow-sm space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-teal-100 pb-4">
              <div className="flex items-center gap-4">
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-tr from-amber-500 via-amber-600 to-slate-900 text-white text-2xl font-black shadow-md shrink-0">
                  👨‍✈️
                </div>
                <div className="space-y-1">
                  <span className="text-xs font-bold uppercase tracking-wider text-teal-800 bg-teal-100 px-2 py-0.5 rounded-full">
                    Assigned driver & vehicle
                  </span>
                  <h3 className="text-lg font-extrabold text-slate-900">{driverName || 'Driver assigned'}</h3>
                  {driverPhone && <p className="text-xs font-mono font-bold text-teal-700">Mobile: {driverPhone}</p>}
                </div>
              </div>

              {driverPhone && (
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`tel:${driverPhone.replace(/\s+/g, '')}`}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-extrabold rounded-xl bg-teal-700 text-white hover:bg-teal-800 shadow-xs"
                  >
                    📞 Call driver
                  </a>
                  <a
                    href={`https://wa.me/${driverPhone.replace(/\D/g, '')}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-extrabold rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs"
                  >
                    💬 WhatsApp
                  </a>
                </div>
              )}
            </div>

            {vehicle?.registrationNumber && (
              <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Assigned vehicle</span>
                <span className="font-bold text-slate-900 block">
                  {[vehicle.make, vehicle.model].filter(Boolean).join(' ') || vehicle.registrationNumber}
                </span>
                <span className="font-mono font-extrabold text-amber-700 block">{vehicle.registrationNumber}</span>
              </div>
            )}

            {pickupPassCode && !['Completed', 'Cancelled', 'No Show', 'Refunded'].includes(String(booking.status)) && (
              <div className="bg-slate-900 text-white p-4 rounded-xl flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="text-2xl">🔐</span>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-amber-400 block">Pickup pass code for handshake</span>
                    <p className="text-xs text-slate-300">Give this code to your driver at vehicle pickup</p>
                  </div>
                </div>
                <div className="px-4 py-2 bg-amber-400 text-slate-950 font-mono font-black text-lg rounded-xl shadow-md">
                  {pickupPassCode}
                </div>
              </div>
            )}
          </Card>
        );
      })()}

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {/* Trip Details Card */}
        <Card className="p-5 space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b">
            <Icon name="crm" className="h-4 w-4 text-teal-700" />
            <CardTitle>Trip & Route Details</CardTitle>
          </div>

          <div className="space-y-3 text-xs">
            <div className="rounded-xl bg-slate-50 p-3 border border-slate-200">
              <span className="text-[10px] font-bold uppercase text-slate-500 block mb-1">Route Timeline</span>
              <div className="space-y-2 font-medium">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 shrink-0" />
                  <span className="text-slate-500">Pickup:</span>
                  <span className="font-bold text-slate-900">{booking.trip.pickup ?? 'Specified Pickup'}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-red-500 shrink-0" />
                  <span className="text-slate-500">Dropoff:</span>
                  <span className="font-bold text-slate-900">{booking.trip.drop ?? 'Specified Dropoff'}</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-slate-50 p-3 border border-slate-200">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Scheduled Pickup</span>
                <span className="font-bold text-slate-800 mt-0.5 block">{fmtDateTime(booking.scheduledAt)}</span>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 border border-slate-200">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Rental Mode</span>
                <span className="font-bold text-slate-800 mt-0.5 block">
                  {booking.withDriver === false ? 'Self-Drive Vehicle' : 'Chauffeured Drive'}
                </span>
              </div>
            </div>

            {booking.trip.returnAt && (
              <div className="rounded-xl bg-slate-50 p-3 border border-slate-200">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Scheduled Return</span>
                <span className="font-bold text-slate-800 mt-0.5 block">{fmtDateTime(booking.trip.returnAt)}</span>
              </div>
            )}
          </div>
        </Card>

        {/* Payment & Invoice Breakdown Card */}
        <Card className="p-5 space-y-4">
          <div className="flex items-center gap-2 pb-2 border-b">
            <Icon name="finance" className="h-4 w-4 text-teal-700" />
            <CardTitle>Payment & Invoice Summary</CardTitle>
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="flex justify-between items-center py-1 border-b">
              <span className="text-slate-600">Total Rental Package</span>
              <span className="text-sm font-extrabold text-slate-900">{inr(booking.pricingSnapshot?.total ?? 0)}</span>
            </div>
            <div className="flex justify-between items-center py-1 border-b">
              <span className="text-slate-600">Amount Paid / Deposit</span>
              <span className="font-bold text-emerald-700">{inr(paid)}</span>
            </div>
            <div className="flex justify-between items-center py-1 border-b">
              <span className="text-slate-600">Remaining Balance Due</span>
              <span className="text-sm font-extrabold text-amber-700">{inr(balance)}</span>
            </div>
          </div>

          {balance > 0 ? (
            <div className="rounded-xl bg-amber-50 p-3.5 border border-amber-200 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-amber-900">Outstanding Balance: {inr(balance)}</span>
                <Link to="/customer/payments" className="inline-flex min-h-11 min-w-[100px] items-center justify-center">
                  <Button size="sm" className="font-bold bg-teal-700 text-white">
                    Pay Now →
                  </Button>
                </Link>
              </div>
            </div>
          ) : (
            <div className="rounded-xl bg-emerald-50 p-3 border border-emerald-200 text-xs text-emerald-800 font-bold flex items-center gap-2">
              <span>✓ Fully settled! Zero balance remaining.</span>
            </div>
          )}

          {invoice && (
            <div className="rounded-xl bg-slate-50 p-3 text-xs border border-slate-200 space-y-1">
              <div className="flex justify-between items-center">
                <span className="font-mono font-bold text-slate-900">Tax Invoice #{invoice.invoiceNumber}</span>
                <Badge tone={invoice.status === 'Paid' ? 'ok' : 'warn'}>{invoice.status}</Badge>
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* Safety SOS Modal */}
      {showSosModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4 border border-red-200 animate-in fade-in">
            <div className="flex items-center justify-between border-b pb-3">
              <div className="flex items-center gap-2 text-red-600">
                <span className="text-xl">🚨</span>
                <h3 className="font-extrabold text-slate-900">Emergency Safety Center</h3>
              </div>
              <button onClick={() => setShowSosModal(false)} className="text-slate-500 hover:text-slate-600 text-lg font-bold">
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-700">
              <p className="font-semibold text-slate-900">
                If you feel unsafe or experience an emergency during your ride:
              </p>
              
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 space-y-2 text-red-900">
                <div className="font-bold flex justify-between items-center">
                  <span>24x7 Safety Emergency Hotline:</span>
                  <a href="tel:112" className="px-2 py-1 bg-red-600 text-white rounded font-mono font-bold">
                    Call 112 (Police)
                  </a>
                </div>
                <div className="font-bold flex justify-between items-center">
                  <span>Dispatch Control Helpline:</span>
                  {company?.phone ? (
                    <a href={`tel:${company.phone}`} className="px-2 py-1 bg-slate-900 text-white rounded font-mono">
                      Call Control
                    </a>
                  ) : (
                    <span className="text-[11px] text-slate-500">Use the support page</span>
                  )}
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 p-3 space-y-1">
                <span className="font-bold text-slate-900 block">Live Ride Emergency Data</span>
                <div>Booking Ref: <strong className="font-mono">{booking.bookingNumber}</strong></div>
                <div>Pickup: {booking.trip.pickup}</div>
                <div>Drop: {booking.trip.drop}</div>
              </div>
            </div>

            <Button onClick={() => setShowSosModal(false)} className="w-full bg-slate-900 text-white font-bold">
              Close Safety Window
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

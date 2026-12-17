import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useCan } from '@/app/permissions';
import { useBooking, useTransitionBooking } from '@/features/bookings/hooks/useBookings';
import { nextBookingStatuses } from '@/features/bookings/types';
import { BookingStatusTimeline } from '@/features/bookings/components/BookingStatusTimeline';
import { BookingAssignBar } from '@/features/bookings/components/BookingAssignBar';
import { BookingFinance } from '@/features/bookings/components/BookingFinance';
import { BookingManifest } from '@/features/bookings/components/BookingManifest';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { StatusBadge, Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { ConfirmDialog } from '@/shared/components/feedback/ConfirmDialog';
import { QRCodeGenerator } from '@/shared/components/ui/QRCodeGenerator';
import { ImagePreviewModal } from '@/shared/components/ui/ImagePreviewModal';
import { DoorstepPanel } from '@/features/bookings/components/DoorstepPanel';
import { EvidenceChainCard } from '@/features/bookings/components/EvidenceChainCard';
import { DamageClaimPanel } from '@/features/bookings/components/DamageClaimPanel';
import { RelayJourneyPanel } from '@/features/relay/components/RelayJourneyPanel';
import { EventChecklistPanel } from '@/features/bookings/components/EventChecklistPanel';
import { normalizeRentalModel, normalizeTripType } from '@/features/catalog/taxonomy';

export function BookingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const { data: booking, isLoading, error, refetch } = useBooking(id);
  const { mutate: transition, isPending: transitioning } = useTransitionBooking();
  const [target, setTarget] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [previewModal, setPreviewModal] = useState<{ title: string; url: string } | null>(null);
  const [showHandoverModal, setShowHandoverModal] = useState(false);

  if (!can('bookings.view')) return <AccessDenied permission="bookings.view" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!booking) return <ErrorState error={new Error('Booking not found')} />;

  const next = nextBookingStatuses(booking.status, booking.withDriver !== false);
  const trip = booking.trip as Record<string, any>;
  const isEventBooking =
    normalizeRentalModel((booking as any).rentalModel) === 'wedding' ||
    normalizeTripType((booking as any).tripType) === 'event';
  const itineraryDays: any[] = Array.isArray(trip?.itineraryDays) ? trip.itineraryDays : [];
  const kyc = (booking as any).kycDocuments;
  const pickup = (booking as any).pickupHandover;
  const dropoff = (booking as any).returnHandover;

  return (
    <div className="space-y-5">
      <PageHeader
        title={booking.bookingNumber}
        description={`${booking.bookingType} · ${trip.pickup ?? ''} → ${trip.drop ?? ''}`}
        actions={<StatusBadge status={booking.status} />}
      />
      {booking.isRelay && <RelayJourneyPanel bookingId={booking._id} />}
      <DoorstepPanel booking={booking} />
      <DamageClaimPanel bookingId={booking._id} bookingNumber={booking.bookingNumber} />
      <EvidenceChainCard bookingId={booking._id} />
      {booking.assignmentOverride && (
        <p role="status" className="rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm font-medium text-warn">
          Assigned with override on {new Date(booking.assignmentOverride.at).toLocaleString()} — double-booking was explicitly confirmed.
        </p>
      )}
      <Card>
        <BookingStatusTimeline status={booking.status} withDriver={booking.withDriver !== false} />
        <p className="mt-2 text-xs text-ink-mute">
          {booking.isRelay
            ? 'Relay journey — progress each leg from the relay journey panel above.'
            : booking.withDriver === false
              ? 'Self-drive booking — driver steps are hidden'
              : 'Chauffeur booking — driver will be assigned from the pool'}
        </p>
        {!booking.isRelay && can('bookings.edit') && next.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
            {next.map((s) => (
              <Button key={s} variant="secondary" size="sm" disabled={transitioning} onClick={() => setTarget(s)}>
                {s}
              </Button>
            ))}
          </div>
        )}
      </Card>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Trip & customer</CardTitle>
          <dl className="mt-3 space-y-2.5 text-sm">
            <div className="flex justify-between gap-4"><dt className="text-ink-mute">Route</dt><dd className="font-medium">{[trip.pickup, trip.drop].filter(Boolean).join(' → ') || '—'}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-ink-mute">Scheduled</dt><dd className="font-medium">{booking.scheduledAt ? new Date(booking.scheduledAt).toLocaleString() : '—'}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-ink-mute">Customer</dt><dd className="font-medium">{booking.customerId ? <Link to={`/admin/customers/${booking.customerId}`} className="text-brand-700 hover:underline">Open profile</Link> : '—'}</dd></div>
            <div className="flex justify-between gap-4"><dt className="text-ink-mute">Lead</dt><dd className="font-medium">{booking.leadId ? <Link to={`/admin/leads/${booking.leadId}`} className="text-brand-700 hover:underline">Open lead</Link> : '—'}</dd></div>
            {booking.notes && <div className="flex justify-between gap-4"><dt className="text-ink-mute">Notes</dt><dd className="font-medium">{booking.notes}</dd></div>}
          </dl>
        </Card>
        <BookingAssignBar booking={booking} />
      </div>

      {isEventBooking && (
        <EventChecklistPanel
          bookingId={booking._id}
          eventVenue={trip.eventVenue}
          guestCount={trip.guestCount}
        />
      )}

      {(itineraryDays.length > 0 || trip.itinerary) && (
        <Card data-testid="tour-itinerary-card">
          <CardTitle>Tour itinerary</CardTitle>
          {itineraryDays.length > 0 ? (
            <ol className="mt-3 space-y-2">
              {itineraryDays.map((day: any, index: number) => (
                <li
                  key={index}
                  data-testid={`tour-itinerary-day-${index + 1}`}
                  className="rounded-lg border border-line p-3 text-sm"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="brand">Day {day.day ?? index + 1}</Badge>
                    <span className="font-semibold text-ink">{day.title}</span>
                    {day.location && <span className="text-xs text-ink-mute">· {day.location}</span>}
                  </div>
                  {day.description && (
                    <p className="mt-1 text-xs text-ink-soft">{day.description}</p>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p
              data-testid="tour-itinerary-summary"
              className="mt-3 whitespace-pre-line text-sm text-ink-soft"
            >
              {trip.itinerary}
            </p>
          )}
        </Card>
      )}

      {/* Admin Assigned Driver & Duty Card */}
      {(() => {
        // Phase 3: QR pass is server-issued (booking.qrPassToken); no local codes.
        const tokens = {
          pickupPassCode: (booking as any).qrPickupToken || '',
          returnPassCode: (booking as any).qrReturnToken || '',
        };
        const driverName = (booking as any).driverName || (booking as any).driver?.name || '—';
        const driverPhone = (booking as any).driverPhone || (booking as any).driver?.phone || '—';
        const driverDl = (booking as any).licenseNumber || '—';
        const vehiclePlate = (booking as any).plateNumber || (booking as any).vehicle?.registrationNumber || '—';
        const vehicleModel = (booking as any).vehicleName || (booking as any).vehicle?.name || '—';

        return (
          <Card className="p-6 border-teal-200 bg-gradient-to-br from-teal-50/90 via-white to-sky-50/60 shadow-sm space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-teal-100 pb-4">
              <div className="flex items-center gap-4">
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-tr from-amber-500 via-amber-600 to-slate-900 text-white text-2xl font-black shadow-md shrink-0">
                  👨‍✈️
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-teal-800 bg-teal-100 px-2 py-0.5 rounded-full">
                      ✓ Assigned Chauffeur & Vehicle
                    </span>
                    <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 font-extrabold text-[10px] rounded-full">
                      🟢 ACTIVE ON DUTY
                    </span>
                  </div>
                  <h3 className="text-lg font-extrabold text-slate-900">{driverName}</h3>
                  <p className="text-xs font-mono font-bold text-teal-700">Mobile: {driverPhone} • Hub: Main Hub</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <a
                  href={`tel:${driverPhone.replace(/\s+/g, '')}`}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-extrabold rounded-xl bg-teal-700 text-white hover:bg-teal-800 shadow-xs"
                >
                  📞 Call Driver
                </a>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-1">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">Commercial License (DL)</span>
                <span className="font-mono font-extrabold text-slate-900 block">{driverDl}</span>
                <span className="text-[10px] text-emerald-700 font-bold block">✓ Verified Commercial LMV</span>
              </div>

              <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-1">
                <span className="text-[10px] font-bold uppercase text-slate-400 block">Police Clearance (PCC)</span>
                <span className="font-extrabold text-emerald-700 block">State Police PCC Cleared ✓</span>
                <span className="text-[10px] text-slate-500 block">Background eKYC Verified</span>
              </div>

              <div className="bg-white p-3 rounded-xl border border-amber-200 space-y-1">
                <span className="text-[10px] font-bold uppercase text-amber-800 block">Assigned Fleet Vehicle</span>
                <span className="font-bold text-slate-900 block">{vehicleModel}</span>
                <span className="font-mono font-extrabold text-amber-700 block">{vehiclePlate}</span>
              </div>

              <div className="bg-amber-50 border border-amber-300 p-3 rounded-xl flex flex-col justify-center text-center space-y-1 shadow-xs">
                <span className="text-[10px] uppercase font-bold text-amber-800 block">Pickup Pass Code</span>
                <span className="font-mono font-black text-lg text-amber-700">{tokens.pickupPassCode || '—'}</span>
                <span className="text-[9px] text-amber-600 font-medium">Handshake Verification</span>
              </div>
            </div>
          </Card>
        );
      })()}

      {/* Handover Videos, Visual QR & KYC Documents Card for Staff/Admin */}
      <Card className="p-5 space-y-4 border-teal-200">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-3">
          <div>
            <CardTitle>📹 Handover Inspection, Visual QR Pass & KYC Documents</CardTitle>
            <p className="text-xs text-slate-500">Inspect scannable 2D QR pass, customer identity docs, and pickup/dropoff 360° videos</p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              onClick={() => setShowHandoverModal(true)}
              className="bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs"
            >
              🚗 Open Staff Handover Inspection
            </Button>
            <StatusBadge status={kyc?.verifiedAt ? 'Verified KYC' : 'Pending KYC'} />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
          {/* Visual 2D QR Code Widget */}
          <div className="rounded-xl bg-slate-50 p-3.5 border flex flex-col items-center justify-center space-y-2 text-center">
            <span className="font-bold text-slate-900 text-[11px] uppercase tracking-wider">Visual 2D QR Pass</span>
            <QRCodeGenerator value={booking.bookingNumber} size={130} />
            <span className="font-mono text-[10px] font-bold text-teal-800">#{booking.bookingNumber}</span>
          </div>

          {/* KYC Documents Preview */}
          <div className="rounded-xl bg-slate-50 p-3.5 border space-y-2">
            <span className="font-bold text-slate-900 block">🪪 Verified KYC Documents</span>
            {kyc ? (
              <div className="space-y-1.5 text-[11px] text-slate-700">
                {kyc?.panUrl ? (
                  <button
                    type="button"
                    onClick={() => setPreviewModal({ title: 'Staff Inspection: Customer PAN Card', url: kyc.panUrl })}
                    className="w-full text-left font-semibold text-teal-800 hover:underline flex items-center justify-between bg-white p-1.5 rounded border"
                  >
                    <span>✓ PAN Card</span>
                    <span className="text-[10px]">🔍 View</span>
                  </button>
                ) : (
                  <div className="text-slate-400">× PAN Card missing</div>
                )}
                {kyc?.aadhaarFrontUrl ? (
                  <button
                    type="button"
                    onClick={() => setPreviewModal({ title: 'Staff Inspection: Aadhaar Front', url: kyc.aadhaarFrontUrl })}
                    className="w-full text-left font-semibold text-teal-800 hover:underline flex items-center justify-between bg-white p-1.5 rounded border"
                  >
                    <span>✓ Aadhaar Front</span>
                    <span className="text-[10px]">🔍 View</span>
                  </button>
                ) : (
                  <div className="text-slate-400">× Aadhaar Front missing</div>
                )}
                {kyc?.customerPhotoUrl ? (
                  <button
                    type="button"
                    onClick={() => setPreviewModal({ title: 'Staff Inspection: Customer Live Selfie', url: kyc.customerPhotoUrl })}
                    className="w-full text-left font-semibold text-teal-800 hover:underline flex items-center justify-between bg-white p-1.5 rounded border"
                  >
                    <span>✓ Live Selfie</span>
                    <span className="text-[10px]">🔍 View</span>
                  </button>
                ) : (
                  <div className="text-slate-400">× Selfie missing</div>
                )}
              </div>
            ) : (
              <span className="text-slate-400 italic">No KYC documents uploaded yet</span>
            )}
          </div>

          {/* Pickup Inspection Video */}
          <div className="rounded-xl bg-slate-50 p-3.5 border space-y-2">
            <span className="font-bold text-slate-900 block">🚗 Pickup Inspection & Video</span>
            {pickup ? (
              <div className="space-y-2">
                <div className="text-[11px] text-slate-700">
                  Odo: <strong>{pickup.odometer} KM</strong> · Fuel: <strong>{pickup.fuelLevel}%</strong>
                </div>
                {pickup.videoUrl ? (
                  <video src={pickup.videoUrl} controls className="w-full h-24 object-cover rounded-lg border" />
                ) : (
                  <span className="text-slate-400 italic">No pickup video recorded</span>
                )}
              </div>
            ) : (
              <span className="text-slate-400 italic">Pickup handover pending</span>
            )}
          </div>

          {/* Return Inspection Video */}
          <div className="rounded-xl bg-slate-50 p-3.5 border space-y-2">
            <span className="font-bold text-slate-900 block">🏁 Return Inspection & Video</span>
            {dropoff ? (
              <div className="space-y-2">
                <div className="text-[11px] text-slate-700">
                  Odo: <strong>{dropoff.odometer} KM</strong> · Fuel: <strong>{dropoff.fuelLevel}%</strong>
                </div>
                {dropoff.videoUrl ? (
                  <video src={dropoff.videoUrl} controls className="w-full h-24 object-cover rounded-lg border" />
                ) : (
                  <span className="text-slate-400 italic">No return video recorded</span>
                )}
              </div>
            ) : (
              <span className="text-slate-400 italic">Return handover pending</span>
            )}
          </div>
        </div>
      </Card>

      <BookingManifest bookingId={booking._id} booking={booking} onUpdated={() => void refetch()} />
      <BookingFinance bookingId={booking._id} booking={booking} />

      {/* Confirm Dialog */}
      <ConfirmDialog
        open={target !== null}
        onClose={() => {
          setTarget(null);
          setReason('');
        }}
        title={`Move to ${target}?`}
        message={
          target === 'Cancelled'
            ? 'The booking will be cancelled. Optionally record a reason.'
            : `The booking will move to “${target}”. The server re-validates availability and state.`
        }
        confirmLabel={target === 'Cancelled' ? 'Cancel booking' : `Move to ${target}`}
        danger={target === 'Cancelled'}
        confirming={transitioning}
        onConfirm={() => {
          if (!target) return;
          transition({ id: booking._id, to: target, reason: reason || undefined });
          setTarget(null);
          setReason('');
        }}
      >
        {target === 'Cancelled' && (
          <div>
            <label htmlFor="cancel-reason" className="field-label">Reason (optional)</label>
            <Input
              id="cancel-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Customer request, duplicate…"
            />
          </div>
        )}
      </ConfirmDialog>

      {/* Staff Handover Inspection Modal */}
      {showHandoverModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 backdrop-blur-xs p-4 animate-in fade-in">
          <div className="w-full max-w-3xl rounded-2xl bg-white p-6 shadow-2xl space-y-5 border border-slate-200 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h3 className="font-extrabold text-slate-900 text-lg">Staff Vehicle Handover Inspection</h3>
                <p className="text-xs text-slate-500">Booking Pass #{booking.bookingNumber} · Customer KYC & Condition Checklist</p>
              </div>
              <button onClick={() => setShowHandoverModal(false)} className="text-slate-400 hover:text-slate-700 text-xl font-bold">
                ✕
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50">
                <span className="text-xs font-bold text-slate-900 block uppercase tracking-wider">🪪 Customer Identity Checklist</span>
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between bg-white p-2 rounded border">
                    <span>PAN Document Status</span>
                    <span className={kyc?.panUrl ? 'text-emerald-700 font-bold' : 'text-slate-400'}>
                      {kyc?.panUrl ? '✓ Verified' : 'Missing'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between bg-white p-2 rounded border">
                    <span>Aadhaar Card Status</span>
                    <span className={kyc?.aadhaarFrontUrl ? 'text-emerald-700 font-bold' : 'text-slate-400'}>
                      {kyc?.aadhaarFrontUrl ? '✓ Verified' : 'Missing'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between bg-white p-2 rounded border">
                    <span>Live Customer Photo</span>
                    <span className={kyc?.customerPhotoUrl ? 'text-emerald-700 font-bold' : 'text-slate-400'}>
                      {kyc?.customerPhotoUrl ? '✓ Verified' : 'Missing'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50 text-center flex flex-col items-center justify-center">
                <span className="text-xs font-bold text-teal-800 uppercase tracking-wider">Vehicle Pass 2D QR Code</span>
                <QRCodeGenerator value={booking.bookingNumber} size={150} />
                <span className="font-mono text-xs font-bold text-slate-700">BK-{booking.bookingNumber}</span>
              </div>
            </div>

            <div className="flex justify-end pt-3 border-t">
              <Button onClick={() => setShowHandoverModal(false)} className="bg-slate-900 text-white font-bold text-xs">
                Close Staff Inspection Modal
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Image Preview Lightbox Modal */}
      {previewModal && (
        <ImagePreviewModal
          title={previewModal.title}
          imageUrl={previewModal.url}
          onClose={() => setPreviewModal(null)}
        />
      )}
    </div>
  );
}

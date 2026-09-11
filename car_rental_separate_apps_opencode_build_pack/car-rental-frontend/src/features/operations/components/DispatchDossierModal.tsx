import React from 'react';
import { Link } from 'react-router-dom';
import { Modal } from '@/shared/components/ui/Modal';
import { StatusBadge, Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr, fmtDateTime } from '@/lib/format';
import type { DispatchItem } from '@/features/operations/types';

interface DispatchDossierModalProps {
  item: DispatchItem | null;
  onClose: () => void;
  onAssign: (item: DispatchItem) => void;
  onRideOps: (item: DispatchItem) => void;
}

export const DispatchDossierModal: React.FC<DispatchDossierModalProps> = ({
  item,
  onClose,
  onAssign,
  onRideOps,
}) => {
  const toast = useToast();

  if (!item) return null;

  const customerName = item.customer?.name || item.customerName || 'Direct Customer';
  const customerPhone = item.customer?.phone || item.customerPhone || '—';
  const driverName = item.driver?.name || item.driverName || null;
  const driverPhone = item.driver?.phone || item.driverPhone || null;
  const driverRating = item.driver?.rating != null ? Number(item.driver.rating).toFixed(1) : '5.0';
  const vehiclePlate = item.vehicle?.registrationNumber || item.vehicleReg || null;
  const vehicleName = item.vehicle ? `${item.vehicle.make || ''} ${item.vehicle.model || ''}`.trim() : null;

  const pickup = item.trip?.pickup || item.pickupLocation || 'Pickup location not specified';
  const dropoff = item.trip?.drop || item.dropoffLocation || 'Dropoff location not specified';

  const copyText = (txt: string, label: string) => {
    if (!txt || txt === '—') return;
    navigator.clipboard.writeText(txt);
    toast(`${label} copied to clipboard!`, 'ok');
  };

  return (
    <Modal
      open={item !== null}
      onClose={onClose}
      title={`Dispatch Dossier — #${item.bookingNumber}`}
      wide
    >
      <div className="space-y-5 text-ink">
        {/* Header Ribbon */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-4 border border-line">
          <div className="flex items-center gap-3">
            <span className="font-mono text-xl font-black text-brand-800">{item.bookingNumber}</span>
            <StatusBadge status={item.status} />
            {item.bookingType && (
              <Badge tone="neutral">{item.bookingType}</Badge>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Link
              to={`/admin/bookings/${item._id}`}
              className="px-3 py-1.5 bg-white border border-line rounded-lg text-xs font-bold text-brand-700 hover:bg-surface-soft transition-colors"
            >
              Open Full Booking ↗
            </Link>
          </div>
        </div>

        {/* Live Ride Telemetry & OTP Callout */}
        {item.ride && (
          <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-2xl">⚡</span>
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-amber-900">
                  Active Ride Telemetry — {item.ride.rideNumber}
                </div>
                <div className="text-xs text-amber-800">
                  Status: <strong className="capitalize">{item.ride.status}</strong>
                  {item.ride.startKm ? ` · Start Odo: ${item.ride.startKm} KM` : ''}
                  {item.ride.endKm ? ` · End Odo: ${item.ride.endKm} KM` : ''}
                </div>
              </div>
            </div>

            {item.ride.otp && (
              <div className="flex items-center gap-2 bg-amber-200/80 px-3 py-1.5 rounded-lg border border-amber-300">
                <span className="text-[11px] font-bold uppercase text-amber-900">Boarding OTP:</span>
                <span className="font-mono font-black text-base text-slate-950 tracking-wider">
                  {item.ride.otp}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Route Details */}
        <div className="rounded-xl border border-line p-4 space-y-3 bg-white">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-ink-mute">
              Route & Schedule
            </h3>
            <span className="text-xs font-semibold text-ink-soft">
              🕒 {item.scheduledAt ? fmtDateTime(item.scheduledAt) : 'Immediate / Flexible'}
            </span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-start gap-2.5">
              <span className="mt-1 h-3 w-3 rounded-full bg-emerald-500 shrink-0" />
              <div className="flex-1">
                <span className="font-bold text-ink-soft block text-[10px] uppercase">Pickup Location</span>
                <span className="font-semibold text-slate-900 text-sm">{pickup}</span>
              </div>
            </div>

            <div className="flex items-start gap-2.5">
              <span className="mt-1 h-3 w-3 rounded-full bg-red-500 shrink-0" />
              <div className="flex-1">
                <span className="font-bold text-ink-soft block text-[10px] uppercase">Dropoff Location</span>
                <span className="font-semibold text-slate-900 text-sm">{dropoff}</span>
              </div>
            </div>
          </div>

          {item.trip?.flightNumber && (
            <div className="mt-2 text-xs bg-sky-50 text-sky-800 px-3 py-1.5 rounded-lg border border-sky-200 inline-block font-semibold">
              ✈️ Flight Tracking: {item.trip.flightNumber}
            </div>
          )}
        </div>

        {/* 2-Column Info: Customer & Driver/Vehicle */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* Customer Card */}
          <div className="rounded-xl border border-line p-4 space-y-3 bg-white">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-ink-mute">
              Passenger Information
            </h3>
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-full bg-teal-100 text-teal-800 flex items-center justify-center font-bold text-sm shrink-0">
                👤
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-bold text-sm text-slate-900 truncate">{customerName}</div>
                <div className="text-ink-soft flex items-center gap-2 mt-0.5">
                  <span className="font-mono">{customerPhone}</span>
                  {customerPhone !== '—' && (
                    <button
                      type="button"
                      onClick={() => copyText(customerPhone, 'Customer Phone')}
                      className="text-brand-700 hover:underline text-[11px] font-bold"
                    >
                      Copy
                    </button>
                  )}
                </div>
              </div>
            </div>

            {item.customer?.email && (
              <div className="text-ink-soft pt-1 border-t border-line">
                <span className="text-ink-mute">Email:</span> {item.customer.email}
              </div>
            )}
          </div>

          {/* Assigned Driver & Vehicle Card */}
          <div className="rounded-xl border border-line p-4 space-y-3 bg-white">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-ink-mute">
                Assigned Fleet & Driver
              </h3>
              <Button
                variant="ghost"
                size="sm"
                className="text-[11px] h-7 px-2 font-bold text-brand-700"
                onClick={() => {
                  onClose();
                  onAssign(item);
                }}
              >
                {driverName ? 'Change' : '+ Assign'}
              </Button>
            </div>

            {/* Vehicle Details */}
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-lg bg-indigo-100 text-indigo-800 flex items-center justify-center font-bold text-sm shrink-0">
                🚗
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-mono font-black text-slate-900 text-sm">
                  {vehiclePlate || <span className="text-amber-600 font-sans font-normal">Vehicle Not Assigned</span>}
                </div>
                <div className="text-ink-soft text-[11px]">
                  {vehicleName || item.vehicle?.category || 'Fleet Category'}
                </div>
              </div>
            </div>

            {/* Driver Details */}
            <div className="flex items-center gap-3 pt-2 border-t border-line">
              <div className="h-9 w-9 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold text-sm shrink-0">
                👨‍✈️
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-bold text-slate-900">
                  {driverName || <span className="text-amber-600 font-normal">Driver Not Assigned</span>}
                </div>
                {driverPhone ? (
                  <div className="text-ink-soft text-[11px] flex items-center gap-2">
                    <span className="font-mono">{driverPhone}</span>
                    <span>★ {driverRating}</span>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        {/* Pricing Summary */}
        {item.pricingSnapshot && (
          <div className="rounded-xl bg-slate-50 p-3 border border-line flex items-center justify-between text-xs">
            <span className="text-ink-soft font-semibold">Total Trip Fare</span>
            <div className="flex items-center gap-3 font-mono">
              <span className="font-extrabold text-brand-800 text-base">
                {inr(item.pricingSnapshot.total ?? 0)}
              </span>
              {item.paymentSummary && (
                <span className="text-ink-mute text-[11px]">
                  (Paid: {inr(item.paymentSummary.paid)} · Balance: {inr(item.paymentSummary.balance)})
                </span>
              )}
            </div>
          </div>
        )}

        {/* Modal Action Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-line">
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                onClose();
                onAssign(item);
              }}
            >
              Assign Driver / Vehicle
            </Button>
            <Button
              onClick={() => {
                onClose();
                onRideOps(item);
              }}
            >
              Open Ride Ops Controls
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

import { Link } from 'react-router-dom';
import { StatusBadge, Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { useCan } from '@/app/permissions';
import { fmtDateTime } from '@/lib/format';
import type { DispatchItem } from '@/features/operations/types';

export function DispatchCard({
  item,
  onAssign,
  onRideOps,
  onSelectDossier,
}: {
  item: DispatchItem;
  onAssign: (item: DispatchItem) => void;
  onRideOps: (item: DispatchItem) => void;
  onSelectDossier?: (item: DispatchItem) => void;
}) {
  const can = useCan();

  const customerName = item.customer?.name || item.customerName || 'Direct Passenger';
  const customerPhone = item.customer?.phone || item.customerPhone || null;
  const vehiclePlate = item.vehicle?.registrationNumber || item.vehicleReg || null;
  const vehicleName = item.vehicle ? `${item.vehicle.make || ''} ${item.vehicle.model || ''}`.trim() : null;
  const driverName = item.driver?.name || item.driverName || null;
  const driverRating = item.driver?.rating != null ? Number(item.driver.rating).toFixed(1) : null;

  const pickup = item.trip?.pickup || item.pickupLocation || null;
  const dropoff = item.trip?.drop || item.dropoffLocation || null;

  return (
    <article className="rounded-xl border border-line bg-white p-3.5 shadow-xs hover:shadow-md transition-shadow space-y-2.5">
      {/* Top row: Booking number & Status Badge */}
      <div className="flex items-center justify-between gap-2">
        <Link
          to={`/admin/bookings/${item._id}`}
          className="font-mono text-sm font-extrabold text-brand-700 hover:underline flex items-center gap-1"
        >
          {item.bookingNumber}
        </Link>
        <StatusBadge status={item.status} />
      </div>

      {/* Passenger Info */}
      <div className="flex items-center justify-between gap-1 text-xs">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-slate-400">👤</span>
          <span className="font-bold text-slate-900 truncate">{customerName}</span>
        </div>
        {customerPhone && (
          <span className="font-mono text-[11px] text-ink-soft shrink-0">{customerPhone}</span>
        )}
      </div>

      {/* Route: Pickup & Dropoff */}
      {(pickup || dropoff) && (
        <div className="rounded-lg bg-slate-50 p-2 text-[11px] border border-slate-200/80 space-y-1">
          {pickup && (
            <div className="flex items-center gap-1.5 truncate">
              <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
              <span className="text-slate-700 truncate font-medium">{pickup}</span>
            </div>
          )}
          {dropoff && (
            <div className="flex items-center gap-1.5 truncate">
              <span className="h-2 w-2 rounded-full bg-red-500 shrink-0" />
              <span className="text-slate-700 truncate font-medium">{dropoff}</span>
            </div>
          )}
        </div>
      )}

      {/* Vehicle & Driver Assignments Badges */}
      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
        {/* Vehicle plate */}
        <div className="rounded-md bg-slate-100 p-1.5 border border-slate-200 flex flex-col justify-center">
          <span className="text-[9px] uppercase font-bold text-slate-400">Vehicle</span>
          {vehiclePlate ? (
            <span className="font-mono font-bold text-slate-900 truncate" title={vehicleName || vehiclePlate}>
              {vehiclePlate}
            </span>
          ) : (
            <span className="text-amber-700 italic text-[10px]">Unassigned</span>
          )}
        </div>

        {/* Chauffeur */}
        <div className="rounded-md bg-slate-100 p-1.5 border border-slate-200 flex flex-col justify-center">
          <span className="text-[9px] uppercase font-bold text-slate-400">Chauffeur</span>
          {driverName ? (
            <span className="font-bold text-slate-900 truncate" title={driverName}>
              {driverName} {driverRating ? `★${driverRating}` : ''}
            </span>
          ) : (
            <span className="text-amber-700 italic text-[10px]">Unassigned</span>
          )}
        </div>
      </div>

      {/* Ride OTP Callout if active */}
      {item.ride?.otp && (
        <div className="flex items-center justify-between px-2 py-1 bg-amber-100/80 text-amber-950 rounded-lg text-xs font-bold border border-amber-300">
          <span className="text-[10px] uppercase">Boarding OTP</span>
          <span className="font-mono text-sm tracking-wider">{item.ride.otp}</span>
        </div>
      )}

      {/* Schedule Time & Action Buttons */}
      <div className="flex items-center justify-between text-[11px] text-ink-mute pt-1 border-t border-line">
        <span className="truncate">
          🕒 {item.scheduledAt ? fmtDateTime(item.scheduledAt) : 'Unscheduled'}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        {can('drivers.assign') && (
          <Button variant="secondary" size="sm" className="h-7 text-xs px-2.5" onClick={() => onAssign(item)}>
            Assign
          </Button>
        )}
        {can('rides.manage') && (
          <Button variant="ghost" size="sm" className="h-7 text-xs px-2.5 font-bold text-brand-700 hover:bg-brand-50" onClick={() => onRideOps(item)}>
            ⚡ Ride ops
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="h-7 text-xs px-2 text-ink-soft ml-auto"
          onClick={() => onSelectDossier ? onSelectDossier(item) : undefined}
        >
          Dossier ↗
        </Button>
      </div>
    </article>
  );
}

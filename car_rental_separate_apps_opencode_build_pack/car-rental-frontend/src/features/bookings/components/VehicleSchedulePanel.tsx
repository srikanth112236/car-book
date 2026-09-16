import { useState } from 'react';
import { Modal } from '@/shared/components/ui/Modal';
import { Badge } from '@/shared/components/ui/Badge';
import { Icon } from '@/shared/components/ui/Icon';

interface VehicleBooking {
  bookingId: string;
  bookingNumber: string;
  status: string;
  scheduledAt: string;
  estimatedHours: number;
  driverId: string | null;
  driverName: string | null;
  trip: { pickup?: string; drop?: string; dropoff?: string };
}

interface VehicleDriver {
  driverId: string;
  name: string;
  count: number;
}

interface VehicleData {
  _id: string;
  registrationNumber: string;
  make?: string;
  model?: string;
  status: string;
  bookingCount: number;
  totalBookedHours: number;
  drivers: VehicleDriver[];
  bookings: VehicleBooking[];
}

interface Props {
  vehicle: VehicleData;
  onClose: () => void;
}

function statusTone(s: string): 'ok' | 'danger' | 'warning' | 'info' | 'neutral' {
  if (['Confirmed', 'Driver Assigned', 'Driver Accepted'].includes(s)) return 'info';
  if (['Ride Started', 'Ride In Progress', 'Driver Arrived'].includes(s)) return 'warning';
  if (s === 'Pending') return 'neutral';
  return 'ok';
}

function fmtDate(iso: string) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString('en-IN', { weekday: 'short', month: 'short', day: 'numeric' });
}

function fmtTime(iso: string, hours: number) {
  if (!iso) return '';
  const start = new Date(iso);
  const end = new Date(start.getTime() + hours * 3600 * 1000);
  const fmt = (d: Date) => d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  return `${fmt(start)} – ${fmt(end)}`;
}

function vehicleStatusTone(s: string): 'ok' | 'danger' | 'warning' | 'info' | 'neutral' {
  if (s === 'Available') return 'ok';
  if (['On Trip', 'Reserved', 'Assigned'].includes(s)) return 'info';
  if (s === 'Maintenance') return 'warning';
  if (['Inactive', 'Retired'].includes(s)) return 'danger';
  return 'neutral';
}

export function VehicleSchedulePanel({ vehicle, onClose }: Props) {
  const [activeTab, setActiveTab] = useState<'bookings' | 'drivers'>('bookings');

  return (
    <Modal
      open={true}
      onClose={onClose}
      title={`Vehicle Schedule Dossier: ${vehicle.registrationNumber}`}
      wide
    >
      <div className="space-y-4 max-h-[80vh] overflow-y-auto pr-1">
        {/* Vehicle Header Summary */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-slate-50 border border-line rounded-lg">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-ink font-mono">{vehicle.registrationNumber}</h3>
              <Badge tone={vehicleStatusTone(vehicle.status)}>{vehicle.status}</Badge>
            </div>
            <p className="text-xs text-ink-mute mt-1">
              {[vehicle.make, vehicle.model].filter(Boolean).join(' ') || 'Fleet Vehicle Asset'}
            </p>
          </div>

          {/* Quick Metrics */}
          <div className="flex items-center gap-2 text-xs">
            <div className="bg-white border border-line rounded-lg px-3 py-1.5 text-center shadow-2xs">
              <div className="text-base font-black text-brand-700">{vehicle.bookingCount}</div>
              <div className="text-[10px] text-ink-mute uppercase font-semibold">Bookings</div>
            </div>
            <div className="bg-white border border-line rounded-lg px-3 py-1.5 text-center shadow-2xs">
              <div className="text-base font-black text-indigo-700">{vehicle.totalBookedHours}h</div>
              <div className="text-[10px] text-ink-mute uppercase font-semibold">Booked</div>
            </div>
            <div className="bg-white border border-line rounded-lg px-3 py-1.5 text-center shadow-2xs">
              <div className="text-base font-black text-emerald-700">{vehicle.drivers.length}</div>
              <div className="text-[10px] text-ink-mute uppercase font-semibold">Chauffeurs</div>
            </div>
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="flex items-center gap-1 border-b border-line">
          <button
            type="button"
            onClick={() => setActiveTab('bookings')}
            className={`px-4 py-2 text-xs font-bold border-b-2 transition -mb-px flex items-center gap-1.5 ${
              activeTab === 'bookings'
                ? 'border-brand text-brand'
                : 'border-transparent text-ink-mute hover:text-ink'
            }`}
          >
            <Icon name="booking" className="h-3.5 w-3.5" />
            Duty Schedule & Bookings ({vehicle.bookings.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('drivers')}
            className={`px-4 py-2 text-xs font-bold border-b-2 transition -mb-px flex items-center gap-1.5 ${
              activeTab === 'drivers'
                ? 'border-brand text-brand'
                : 'border-transparent text-ink-mute hover:text-ink'
            }`}
          >
            <Icon name="crm" className="h-3.5 w-3.5" />
            Assigned Chauffeurs ({vehicle.drivers.length})
          </button>
        </div>

        {/* Tab 1: Bookings */}
        {activeTab === 'bookings' && (
          <div>
            {vehicle.bookings.length > 0 ? (
              <div className="border border-line rounded-lg overflow-hidden">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-line text-ink-mute font-semibold uppercase tracking-wider text-[11px]">
                    <tr>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Booking #</th>
                      <th className="py-2.5 px-3">Chauffeur</th>
                      <th className="py-2.5 px-3">Trip Route</th>
                      <th className="py-2.5 px-3">Time Window</th>
                      <th className="py-2.5 px-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/60">
                    {vehicle.bookings.map((b) => (
                      <tr key={b.bookingId} className="hover:bg-slate-50/70 transition">
                        <td className="py-2.5 px-3 font-medium text-ink whitespace-nowrap">{fmtDate(b.scheduledAt)}</td>
                        <td className="py-2.5 px-3">
                          <a
                            href={`/admin/bookings/${b.bookingId}`}
                            className="text-brand-700 font-bold hover:underline font-mono"
                          >
                            {b.bookingNumber}
                          </a>
                        </td>
                        <td className="py-2.5 px-3 text-ink font-medium">
                          {b.driverName ? `🧑✈️ ${b.driverName}` : <span className="text-ink-mute">Unassigned</span>}
                        </td>
                        <td className="py-2.5 px-3 text-ink-soft max-w-[220px] truncate" title={`${b.trip?.pickup || '—'} → ${b.trip?.drop || b.trip?.dropoff || '—'}`}>
                          {b.trip?.pickup || '—'} → {b.trip?.drop || b.trip?.dropoff || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-ink-mute whitespace-nowrap">{fmtTime(b.scheduledAt, b.estimatedHours)}</td>
                        <td className="py-2.5 px-3 text-right">
                          <Badge tone={statusTone(b.status)}>{b.status}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="py-12 border border-dashed border-line rounded-lg text-center text-ink-mute text-xs">
                <p className="font-semibold text-ink">No bookings scheduled in this period.</p>
                <p className="mt-1">
                  {['On Trip', 'Reserved', 'Assigned'].includes(vehicle.status)
                    ? `This vehicle reads ${vehicle.status} but has no trips in the loaded period — the flag may be stale or the trip lies outside it. Verify in Fleet before allocating.`
                    : 'This vehicle is 100% available for immediate allocation.'}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Drivers */}
        {activeTab === 'drivers' && (
          <div className="space-y-3">
            {vehicle.drivers.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {vehicle.drivers.map((d) => (
                  <div
                    key={d.driverId}
                    className="p-3 bg-white border border-line rounded-lg flex items-center justify-between shadow-2xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="text-2xl">🧑✈️</span>
                      <div>
                        <span className="font-bold text-sm text-ink block">
                          {d.name}
                        </span>
                        <span className="text-xs text-ink-mute">
                          Assigned fleet chauffeur
                        </span>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-brand-50 border border-brand-200 text-brand-800 text-xs font-bold">
                      {d.count} {d.count === 1 ? 'trip' : 'trips'}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-12 border border-dashed border-line rounded-lg text-center text-ink-mute text-xs">
                No chauffeurs previously assigned to this vehicle.
              </div>
            )}
          </div>
        )}

        {/* Modal Footer */}
        <div className="pt-3 border-t border-line flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-slate-100 text-ink hover:bg-slate-200 transition"
          >
            Close Dossier
          </button>
        </div>
      </div>
    </Modal>
  );
}

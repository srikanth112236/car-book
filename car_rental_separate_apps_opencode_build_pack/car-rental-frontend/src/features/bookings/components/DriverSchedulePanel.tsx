import { useState } from 'react';
import { Modal } from '@/shared/components/ui/Modal';
import { Badge } from '@/shared/components/ui/Badge';
import { Icon } from '@/shared/components/ui/Icon';

interface DriverBooking {
  bookingId: string;
  bookingNumber: string;
  status: string;
  scheduledAt: string;
  estimatedHours: number;
  vehicleId: string | null;
  vehicleReg: string | null;
  trip: { pickup?: string; drop?: string; dropoff?: string };
}

interface DriverVehicle {
  vehicleId: string;
  registrationNumber: string;
  count: number;
}

interface DriverData {
  _id: string;
  name: string;
  phone: string;
  status: string;
  preferredShift?: string;
  licenseExpiry?: string;
  bookingCount: number;
  totalBookedHours: number;
  vehicles: DriverVehicle[];
  bookings: DriverBooking[];
}

interface Props {
  driver: DriverData;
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

export function DriverSchedulePanel({ driver, onClose }: Props) {
  const [activeTab, setActiveTab] = useState<'bookings' | 'vehicles'>('bookings');
  const licenseWarning = driver.licenseExpiry && new Date(driver.licenseExpiry).getTime() < Date.now() + 30 * 86400000;

  return (
    <Modal
      open={true}
      onClose={onClose}
      title={`Driver Schedule Dossier: ${driver.name}`}
      wide
    >
      <div className="space-y-4 max-h-[80vh] overflow-y-auto pr-1">
        {/* Driver Header Summary */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-slate-50 border border-line rounded-lg">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-ink">{driver.name}</h3>
              <Badge tone={driver.status === 'Available' ? 'ok' : 'warn'}>
                {driver.status}
              </Badge>
            </div>
            <p className="text-xs text-ink-mute mt-1 flex flex-wrap items-center gap-2">
              <span>📞 {driver.phone}</span>
              <span>· 🕒 {driver.preferredShift || 'Standard Shift (Flexible)'}</span>
            </p>
            {licenseWarning && (
              <p className="text-xs text-danger font-semibold mt-1">
                ⚠ Commercial license expires {driver.licenseExpiry ? new Date(driver.licenseExpiry).toLocaleDateString() : 'soon'}
              </p>
            )}
          </div>

          {/* Quick Metrics */}
          <div className="flex items-center gap-2 text-xs">
            <div className="bg-white border border-line rounded-lg px-3 py-1.5 text-center shadow-2xs">
              <div className="text-base font-black text-brand-700">{driver.bookingCount}</div>
              <div className="text-[10px] text-ink-mute uppercase font-semibold">Bookings</div>
            </div>
            <div className="bg-white border border-line rounded-lg px-3 py-1.5 text-center shadow-2xs">
              <div className="text-base font-black text-indigo-700">{driver.totalBookedHours}h</div>
              <div className="text-[10px] text-ink-mute uppercase font-semibold">Booked</div>
            </div>
            <div className="bg-white border border-line rounded-lg px-3 py-1.5 text-center shadow-2xs">
              <div className="text-base font-black text-emerald-700">{driver.vehicles.length}</div>
              <div className="text-[10px] text-ink-mute uppercase font-semibold">Vehicles</div>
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
            Duty Schedule & Bookings ({driver.bookings.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('vehicles')}
            className={`px-4 py-2 text-xs font-bold border-b-2 transition -mb-px flex items-center gap-1.5 ${
              activeTab === 'vehicles'
                ? 'border-brand text-brand'
                : 'border-transparent text-ink-mute hover:text-ink'
            }`}
          >
            <Icon name="fleet" className="h-3.5 w-3.5" />
            Assigned Fleet Assets ({driver.vehicles.length})
          </button>
        </div>

        {/* Tab 1: Bookings */}
        {activeTab === 'bookings' && (
          <div>
            {driver.bookings.length > 0 ? (
              <div className="border border-line rounded-lg overflow-hidden">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-line text-ink-mute font-semibold uppercase tracking-wider text-[11px]">
                    <tr>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">Booking #</th>
                      <th className="py-2.5 px-3">Assigned Vehicle</th>
                      <th className="py-2.5 px-3">Trip Route</th>
                      <th className="py-2.5 px-3">Time Window</th>
                      <th className="py-2.5 px-3 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/60">
                    {driver.bookings.map((b) => (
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
                        <td className="py-2.5 px-3 font-mono font-semibold text-ink">
                          {b.vehicleReg ? (
                            <span className="bg-slate-100 px-1.5 py-0.5 rounded text-[11px]">
                              🚗 {b.vehicleReg}
                            </span>
                          ) : (
                            <span className="text-ink-mute">—</span>
                          )}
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
                  {['Assigned', 'On Duty'].includes(driver.status)
                    ? `This chauffeur reads ${driver.status} but has no trips in the loaded period — the flag may be stale or the trip lies outside it. Verify before dispatch.`
                    : 'This chauffeur is completely available for immediate dispatch or duty assignment.'}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Vehicles */}
        {activeTab === 'vehicles' && (
          <div className="space-y-3">
            {driver.vehicles.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {driver.vehicles.map((v) => (
                  <div
                    key={v.vehicleId}
                    className="p-3 bg-white border border-line rounded-lg flex items-center justify-between shadow-2xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="text-2xl">🚗</span>
                      <div>
                        <span className="font-mono font-bold text-sm text-ink block">
                          {v.registrationNumber}
                        </span>
                        <span className="text-xs text-ink-mute">
                          Operated in active fleet assignments
                        </span>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-brand-50 border border-brand-200 text-brand-800 text-xs font-bold">
                      {v.count} {v.count === 1 ? 'ride' : 'rides'}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-12 border border-dashed border-line rounded-lg text-center text-ink-mute text-xs">
                No vehicles previously allocated to this chauffeur.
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

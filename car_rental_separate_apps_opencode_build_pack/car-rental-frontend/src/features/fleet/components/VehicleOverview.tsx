import { useState } from 'react';
import { useCan } from '@/app/permissions';
import { useVehicleCatalogues, useVehicleMutation } from '@/features/fleet/hooks/useFleet';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Select } from '@/shared/components/ui/Select';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { VEHICLE_STATUSES, type Vehicle } from '@/features/fleet/types';
import { vehicleStatusInfo } from '@/features/fleet/fleet-copy';

const DEFAULT_CAR_PLACEHOLDER = 'https://images.unsplash.com/photo-1549399542-7e3f8b79c341?auto=format&fit=crop&w=800&q=80';

export function VehicleOverview({ vehicle }: { vehicle: Vehicle }) {
  const can = useCan();
  const { mutateStatus } = useVehicleMutation();
  const { categories } = useVehicleCatalogues();
  const [status, setStatus] = useState(vehicle.status);

  // Gather all available vehicle images (main, gallery sub-images, photo documents)
  const docPhotos = vehicle.documents
    ?.filter((d) => d.type === 'Photo' && d.fileRef)
    .map((d) => (d.fileRef?.startsWith('/') ? `${(import.meta.env.VITE_API_URL ?? '').replace('/api/v1', '')}${d.fileRef}` : d.fileRef!)) || [];

  const allImages = Array.from(
    new Set(
      [vehicle.mainImage, ...(vehicle.images || []), ...docPhotos].filter((img): img is string => Boolean(img && img.trim()))
    )
  );

  const [activePhoto, setActivePhoto] = useState<string>(allImages[0] || DEFAULT_CAR_PLACEHOLDER);

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left Column: Vehicle Image Showcase Gallery */}
      <div className="lg:col-span-6 space-y-3">
        <Card className="p-3 bg-slate-900 border-slate-800 overflow-hidden shadow-md">
          <div className="relative rounded-xl overflow-hidden h-72 sm:h-80 bg-slate-950 flex items-center justify-center">
            <img
              src={activePhoto}
              alt={`${vehicle.registrationNumber} view`}
              className="max-h-full w-full object-contain"
            />
            {vehicle.pricePerDay && (
              <div className="absolute top-3 right-3 bg-emerald-600 text-white font-black text-sm px-3 py-1 rounded-xl shadow-lg">
                ₹{vehicle.pricePerDay.toLocaleString()}/day
              </div>
            )}
            <div className="absolute bottom-3 left-3 bg-black/70 backdrop-blur-xs text-white text-xs font-bold px-3 py-1 rounded-lg">
              {vehicle.registrationNumber}
            </div>
          </div>

          {/* Gallery Thumbnails List */}
          {allImages.length > 1 && (
            <div className="flex items-center gap-2 pt-3 px-1 overflow-x-auto">
              {allImages.map((img, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setActivePhoto(img)}
                  className={`h-14 w-20 shrink-0 rounded-lg overflow-hidden border-2 transition-all ${
                    activePhoto === img ? 'border-brand-500 ring-2 ring-brand-500/50 scale-105' : 'border-slate-700 opacity-60 hover:opacity-100'
                  }`}
                >
                  <img src={img} alt={`Thumbnail ${idx + 1}`} className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Right Column: Vehicle Specs & Details */}
      <div className="lg:col-span-6 space-y-4">
        <Card>
          <div className="flex items-center justify-between border-b border-line pb-3">
            <div>
              <h2 className="text-xl font-extrabold text-slate-900 tracking-tight">{vehicle.registrationNumber}</h2>
              <p className="text-xs font-medium text-slate-500">
                {[vehicle.make, vehicle.model, vehicle.variant].filter(Boolean).join(' ') || 'Vehicle Details'}
              </p>
            </div>
            <span title={vehicleStatusInfo(vehicle.status).meaning}>
              <Badge tone={vehicleStatusInfo(vehicle.status).tone === 'brand' ? 'info' : vehicleStatusInfo(vehicle.status).tone}>
                {vehicleStatusInfo(vehicle.status).label}
              </Badge>
            </span>
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100">
              <dt className="text-[11px] font-bold text-slate-500 uppercase">Category</dt>
              <dd className="mt-0.5 font-bold text-slate-900">{vehicle.categoryId ? categories[vehicle.categoryId] || 'Category not set' : 'Category not set'}</dd>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100">
              <dt className="text-[11px] font-bold text-slate-500 uppercase">Model Year</dt>
              <dd className="font-extrabold text-slate-900 mt-0.5">{vehicle.year || '—'}</dd>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100">
              <dt className="text-[11px] font-bold text-slate-500 uppercase">Fuel & Trans</dt>
              <dd className="font-extrabold text-slate-900 mt-0.5">
                {[vehicle.fuelType, vehicle.transmission].filter(Boolean).join(' • ') || '—'}
              </dd>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100">
              <dt className="text-[11px] font-bold text-slate-500 uppercase">Seating Capacity</dt>
              <dd className="font-extrabold text-slate-900 mt-0.5">{vehicle.seats ? `${vehicle.seats} Seats` : '—'}</dd>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100">
              <dt className="text-[11px] font-bold text-slate-500 uppercase">Odometer Reading</dt>
              <dd className="font-extrabold text-indigo-700 mt-0.5">{Number(vehicle.currentKm ?? 0).toLocaleString()} km</dd>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-xl border border-slate-100">
              <dt className="text-[11px] font-bold text-slate-500 uppercase">Color</dt>
              <dd className="font-extrabold text-slate-900 mt-0.5">{vehicle.color || '—'}</dd>
            </div>
          </dl>

          {vehicle.notes && (
            <div className="mt-4 p-3 bg-amber-50/70 border border-amber-200/80 rounded-xl text-xs text-amber-950">
              <span className="font-bold block mb-0.5">📝 Vehicle Notes:</span>
              {vehicle.notes}
            </div>
          )}
        </Card>

        {can('vehicles.manage') && (
          <Card>
            <CardTitle>Fleet Management & Dispatch Control</CardTitle>
            <div className="mt-3 space-y-3">
              <div>
                <label className="text-xs font-bold text-slate-600 block mb-1">Vehicle Status Control</label>
                <div className="flex gap-2">
                  <Select
                    id="vh-change-status"
                    value={status}
                    onChange={setStatus}
                    options={VEHICLE_STATUSES.map((s) => ({ value: s, label: s }))}
                  />
                  <Button
                    variant="secondary"
                    disabled={status === vehicle.status || mutateStatus.isPending}
                    onClick={() => mutateStatus.mutate({ id: vehicle._id, status })}
                    className="font-bold text-xs shrink-0"
                  >
                    Update Status
                  </Button>
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Setting status to Maintenance or Retired automatically excludes this vehicle from booking dispatch.
              </p>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

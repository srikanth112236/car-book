import { Link } from 'react-router-dom';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import type { Vehicle } from '@/features/fleet/types';
import { useCan } from '@/app/permissions';
import { vehicleStatusInfo } from '@/features/fleet/fleet-copy';

interface VehicleGridProps {
  vehicles: Vehicle[];
  loading: boolean;
  onEdit: (vehicle: Vehicle) => void;
  onDelete: (vehicle: Vehicle) => void;
  categoryNames?: Record<string, string>;
  featureNames?: Record<string, string>;
}

const DEFAULT_CAR_PLACEHOLDER = 'https://images.unsplash.com/photo-1549399542-7e3f8b79c341?auto=format&fit=crop&w=800&q=80';

export function VehicleGrid({ vehicles, loading, onEdit, onDelete, categoryNames = {}, featureNames = {} }: VehicleGridProps) {
  const can = useCan();

  if (loading) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="animate-pulse rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="h-40 bg-slate-200 rounded-xl w-full" />
            <div className="h-4 bg-slate-200 rounded w-3/4" />
            <div className="h-3 bg-slate-200 rounded w-1/2" />
            <div className="h-8 bg-slate-200 rounded-lg w-full mt-4" />
          </div>
        ))}
      </div>
    );
  }

  if (vehicles.length === 0) {
    return (
      <div className="space-y-3 rounded-xl border border-line bg-surface p-12 text-center">
        <h3 className="text-base font-bold text-ink">No vehicles to show</h3>
        <p className="mx-auto max-w-sm text-sm text-ink-soft">
          Nothing matches the filters you picked. Clear the filters or add a vehicle to get started.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {vehicles.map((v) => {
        // Resolve best image to show: mainImage, first image in gallery, photo doc, or placeholder
        const photoDoc = v.documents?.find((d) => d.type === 'Photo' && d.fileRef)?.fileRef;
        const mainPhoto = v.mainImage || (v.images && v.images.length > 0 ? v.images[0] : photoDoc) || DEFAULT_CAR_PLACEHOLDER;
        const galleryCount = (v.mainImage ? 1 : 0) + (v.images?.length || 0);

        return (
          <div
            key={v._id}
            className="group flex flex-col justify-between rounded-2xl border border-slate-200/80 bg-white shadow-xs hover:shadow-md transition-all duration-200 overflow-hidden"
          >
            <div>
              {/* Image & Badge Header */}
              <div className="relative h-44 w-full bg-slate-900 overflow-hidden">
                <img
                  src={mainPhoto}
                  alt={`${v.registrationNumber} preview`}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />

                {/* Status Badge Top Left */}
                <div className="absolute left-2.5 top-2.5">
                  <span title={vehicleStatusInfo(v.status).meaning}>
                    <Badge tone={vehicleStatusInfo(v.status).tone === 'brand' ? 'info' : vehicleStatusInfo(v.status).tone}>
                      {vehicleStatusInfo(v.status).label}
                    </Badge>
                  </span>
                </div>

                {/* Gallery Count Top Right */}
                <div className="absolute top-2.5 right-2.5 bg-black/60 backdrop-blur-xs text-white text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 border border-white/20">
                  <span>📷</span>
                  <span>{galleryCount || 1}</span>
                </div>

                {/* Price tag overlay bottom right if set */}
                {v.pricePerDay && (
                  <div className="absolute bottom-2 right-2 bg-emerald-600 text-white text-xs font-black px-2.5 py-0.5 rounded-lg shadow-md">
                    ₹{v.pricePerDay.toLocaleString()}/day
                  </div>
                )}
              </div>

              {/* Card Body */}
              <div className="p-4 space-y-2.5">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <Link
                      to={`/admin/vehicles/${v._id}`}
                      className="text-base font-extrabold text-slate-900 hover:text-indigo-600 transition-colors tracking-tight block truncate"
                    >
                      {v.registrationNumber}
                    </Link>
                    {v.categoryId && categoryNames[v.categoryId] && (
                      <span className="shrink-0 rounded-md border border-line bg-brand-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand-700">
                        {categoryNames[v.categoryId]}
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-medium text-slate-500 truncate">
                    {[v.make, v.model, v.variant].filter(Boolean).join(' ') || 'Vehicle Details'}
                  </p>
                </div>

                {/* Quick Attributes Badges */}
                <div className="grid grid-cols-2 gap-1.5 text-[11px] font-semibold text-ink-soft">
                  <div className="flex items-center gap-1 rounded-lg border border-line bg-brand-50/30 p-1.5">
                    <span aria-hidden="true">⛽</span>
                    <span className="truncate">{v.fuelType || 'Fuel not set'}</span>
                  </div>
                  <div className="flex items-center gap-1 rounded-lg border border-line bg-brand-50/30 p-1.5">
                    <span aria-hidden="true">⚙️</span>
                    <span className="truncate">{v.transmission || 'Gear not set'}</span>
                  </div>
                  <div className="flex items-center gap-1 rounded-lg border border-line bg-brand-50/30 p-1.5">
                    <span aria-hidden="true">💺</span>
                    <span>{v.seats ? `${v.seats} seats` : 'Seats not set'}</span>
                  </div>
                  <div className="flex items-center gap-1 rounded-lg border border-line bg-brand-50/30 p-1.5">
                    <span aria-hidden="true">📍</span>
                    <span className="truncate">
                      {v.currentKm != null ? `${Number(v.currentKm).toLocaleString('en-IN')} km` : 'Distance not set'}
                    </span>
                  </div>
                </div>

                {/* Features, only when we know their names */}
                {v.featureIds?.some((id) => featureNames[id]) && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {v.featureIds
                      .filter((id) => featureNames[id])
                      .slice(0, 3)
                      .map((id) => (
                        <span
                          key={id}
                          className="rounded border border-brand-100 bg-brand-50 px-1.5 py-0.5 text-[9px] font-bold text-brand-700"
                        >
                          {featureNames[id]}
                        </span>
                      ))}
                    {v.featureIds.filter((id) => featureNames[id]).length > 3 && (
                      <span className="rounded bg-brand-50 px-1.5 py-0.5 text-[9px] font-bold text-ink-soft">
                        +{v.featureIds.filter((id) => featureNames[id]).length - 3} more
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Card Footer Actions */}
            <div className="p-3 bg-slate-50/80 border-t border-slate-100 flex items-center gap-2">
              <Link to={`/admin/vehicles/${v._id}`} className="flex-1">
                <Button variant="secondary" className="w-full py-1.5 text-xs font-bold">
                  Open vehicle
                </Button>
              </Link>
              {can('vehicles.manage') && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onEdit(v)}
                    title="Edit vehicle details"
                    aria-label={`Edit ${v.registrationNumber}`}
                    className="rounded-lg border border-transparent p-2 text-xs font-bold text-ink-soft transition hover:border-line hover:bg-surface hover:text-brand-700"
                  >
                    ✏️
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(v)}
                    title="Retire this vehicle"
                    aria-label={`Retire ${v.registrationNumber}`}
                    className="rounded-lg border border-transparent p-2 text-xs font-bold text-ink-mute transition hover:border-line hover:bg-surface hover:text-danger"
                  >
                    🗑️
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

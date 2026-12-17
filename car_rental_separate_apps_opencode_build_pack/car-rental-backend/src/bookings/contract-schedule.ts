/**
 * Shared projections for rental contracts / agreements so the staff vault,
 * the customer portal vault, the e-sign page and the PDF all show the same
 * real booking data (never demo placeholders).
 */

/** Derive the scheduled return time from real booking fields only. */
export function deriveContractReturnAt(booking: any): string | null {
  const explicit = booking?.trip?.returnAt ?? booking?.returnAt;
  if (explicit) {
    const parsed = new Date(explicit).getTime();
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  const start = booking?.scheduledAt ? new Date(booking.scheduledAt).getTime() : NaN;
  const hours = Number(booking?.estimatedHours);
  if (!Number.isFinite(start) || !Number.isFinite(hours) || hours <= 0) return null;
  return new Date(start + hours * 3600_000).toISOString();
}

export type ContractVehicleSummary = {
  _id: string;
  registrationNumber: string;
  make: string;
  model: string;
  variant: string;
  assetClass: string;
  fuelType?: string;
  transmission?: string;
};

/** Compact, customer-safe identity for the vehicle on a contract. */
export function contractVehicleSummary(vehicle: any): ContractVehicleSummary | null {
  if (!vehicle) return null;
  const id = vehicle._id ? String(vehicle._id) : '';
  if (!id && !vehicle.registrationNumber && !vehicle.make && !vehicle.model) return null;
  return {
    _id: id,
    registrationNumber: String(vehicle.registrationNumber || ''),
    make: String(vehicle.make || ''),
    model: String(vehicle.model || ''),
    variant: String(vehicle.variant || ''),
    assetClass: String(vehicle.assetClass || 'car'),
    ...(vehicle.fuelType ? { fuelType: String(vehicle.fuelType) } : {}),
    ...(vehicle.transmission ? { transmission: String(vehicle.transmission) } : {}),
  };
}

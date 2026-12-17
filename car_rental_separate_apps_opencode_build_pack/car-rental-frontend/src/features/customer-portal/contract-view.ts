/**
 * Pure view helpers for the customer contract vault / e-sign / PDF.
 * Every value is derived from real booking data — when something is genuinely
 * missing the caller renders an explicit "not recorded / not assigned" label
 * (or omits it from the PDF), never a demo placeholder.
 */

/** Explicit return time first, else scheduledAt + estimatedHours. Null when unknown. */
export function resolveContractReturnAt(booking: any): string | null {
  const explicit = booking?.returnAt ?? booking?.trip?.returnAt;
  if (explicit) {
    const parsed = new Date(explicit).getTime();
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  const start = booking?.scheduledAt ? new Date(booking.scheduledAt).getTime() : NaN;
  const hours = Number(booking?.estimatedHours);
  if (!Number.isFinite(start) || !Number.isFinite(hours) || hours <= 0) return null;
  return new Date(start + hours * 3600_000).toISOString();
}

/** Start time of the agreement as an ISO string, or null when unknown. */
export function resolveContractStartAt(booking: any): string | null {
  if (!booking?.scheduledAt) return null;
  const parsed = new Date(booking.scheduledAt).getTime();
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

/** Model label of the assigned vehicle, falling back to the package category. */
export function contractVehicleName(booking: any): string {
  const vehicle = booking?.vehicle;
  if (vehicle) {
    const model = [vehicle.make, vehicle.model, vehicle.variant]
      .map((part) => String(part ?? '').trim())
      .filter(Boolean)
      .join(' ');
    if (model) return model;
  }
  return String(booking?.pricingSnapshot?.categoryName ?? '').trim();
}

/** Registration plate of the assigned vehicle ('' when not assigned). */
export function contractVehiclePlate(booking: any): string {
  return String(booking?.vehicle?.registrationNumber ?? '').trim();
}

/** Contract total in rupees, or null when the booking was not priced. */
export function contractTotal(booking: any): number | null {
  const raw = booking?.pricingSnapshot?.total;
  if (raw === undefined || raw === null || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

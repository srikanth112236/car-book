import { useQueries } from '@tanstack/react-query';
import { bookingsApi } from '@/features/bookings/api/bookings.api';

/** Local "yyyy-MM-ddTHH:mm" (or any date string) → ISO for server calls. */
export function toIsoForServer(localOrIso?: string): string | undefined {
  if (!localOrIso) return undefined;
  const d = new Date(localOrIso);
  return Number.isFinite(d.getTime()) ? d.toISOString() : undefined;
}

/**
 * Which vehicles are actually FREE for the selected trip window — not just
 * `status === 'Available'` (a vehicle can read Available while already booked
 * in that window, or read Assigned yet be free then).
 *
 * Runs one cached `/availability/check` per vehicle (stale 15s). Returns the
 * set of free ids plus whether checks are still in flight.
 */
export function useVehicleAvailability(
  vehicleIds: string[],
  scheduledAtLocal: string,
  estimatedHours?: number,
  enabled = true,
) {
  const atIso = toIsoForServer(scheduledAtLocal);
  const estHrs = estimatedHours && estimatedHours > 0 ? estimatedHours : undefined;
  const ids = enabled && atIso ? vehicleIds : [];

  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: ['vehicle-avail', id, atIso, estHrs ?? 4],
      queryFn: () =>
        bookingsApi.checkAvailability({ vehicleId: id, scheduledAt: atIso, estimatedHours: estHrs }),
      staleTime: 15_000,
      gcTime: 60_000,
    })),
  });

  const availableIds = new Set<string>();
  let pending = false;
  results.forEach((r, i) => {
    if (r.isPending || r.isFetching) pending = true;
    else if (r.data?.available) availableIds.add(ids[i]);
  });

  return { availableIds, pending, atIso };
}

/**
 * Same as above for drivers — free drivers for the selected trip window.
 */
export function useDriverAvailability(
  driverIds: string[],
  scheduledAtLocal: string,
  estimatedHours?: number,
  enabled = true,
) {
  const atIso = toIsoForServer(scheduledAtLocal);
  const estHrs = estimatedHours && estimatedHours > 0 ? estimatedHours : undefined;
  const ids = enabled && atIso ? driverIds : [];

  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: ['driver-avail', id, atIso, estHrs ?? 4],
      queryFn: () =>
        bookingsApi.checkAvailability({ driverId: id, scheduledAt: atIso, estimatedHours: estHrs }),
      staleTime: 15_000,
      gcTime: 60_000,
    })),
  });

  const availableIds = new Set<string>();
  let pending = false;
  results.forEach((r, i) => {
    if (r.isPending || r.isFetching) pending = true;
    else if (r.data?.available) availableIds.add(ids[i]);
  });

  return { availableIds, pending, atIso };
}

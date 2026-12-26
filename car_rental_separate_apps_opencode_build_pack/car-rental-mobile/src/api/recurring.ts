import { api } from './client';

export type RecurringRidePlan = {
  id: string;
  pickup: { address: string; lat?: number; lng?: number };
  drop: { address: string; lat?: number; lng?: number };
  vehicleClass: string;
  daysOfWeek: number[];
  timeLocal: string;
  timezone: string;
  preferredRiderId: string | null;
  paymentMode: string;
  status: 'active' | 'paused' | 'cancelled';
  skipDateLocal: string | null;
  lastRideId: string | null;
};

export async function listRecurringRides(): Promise<{ items: RecurringRidePlan[] }> {
  return api('/rides/recurring');
}

export async function createRecurringRide(input: {
  pickup: { address: string; lat?: number; lng?: number };
  drop: { address: string; lat?: number; lng?: number };
  vehicleClass: string;
  daysOfWeek: number[];
  timeLocal: string;
  preferredRiderId?: string;
  paymentMode?: string;
}): Promise<{ plan: RecurringRidePlan }> {
  return api('/rides/recurring', { method: 'POST', body: input });
}

export async function updateRecurringRide(
  planId: string,
  patch: Partial<{
    status: 'active' | 'paused' | 'cancelled';
    timeLocal: string;
    daysOfWeek: number[];
    preferredRiderId: string;
    skipDateLocal: string;
  }>,
): Promise<{ plan: RecurringRidePlan }> {
  return api(`/rides/recurring/${encodeURIComponent(planId)}`, {
    method: 'PATCH',
    body: patch,
  });
}

export async function cancelRecurringRide(planId: string): Promise<{ plan: RecurringRidePlan }> {
  return api(`/rides/recurring/${encodeURIComponent(planId)}`, { method: 'DELETE' });
}

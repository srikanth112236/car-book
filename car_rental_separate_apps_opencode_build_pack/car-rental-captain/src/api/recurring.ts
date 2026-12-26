import { api } from './client';

export type CaptainUpcomingRecurring = {
  id: string;
  pickupArea: string;
  dropArea: string;
  vehicleClass: string;
  daysOfWeek: number[];
  timeLocal: string;
};

export async function getCaptainUpcomingRecurring(): Promise<{
  items: CaptainUpcomingRecurring[];
}> {
  return api('/rides/recurring/captain/upcoming');
}

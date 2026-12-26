import { api } from './client';

export type FavouriteCaptainItem = {
  riderId: string;
  riderName: string;
  vehicleClass: string;
  totalTripsWith: number;
  lastRideAt: string | null;
};

export async function listFavouriteCaptains(): Promise<{
  items: FavouriteCaptainItem[];
  limit: number;
}> {
  return api('/rides/favourites');
}

export async function saveFavouriteCaptain(
  riderId: string,
  meta?: { riderName?: string; vehicleClass?: string },
): Promise<{
  isFavourite: boolean;
  activeCount: number;
  favourite: FavouriteCaptainItem;
}> {
  return api(`/rides/favourites/${encodeURIComponent(riderId)}`, {
    method: 'POST',
    body: meta ?? {},
  });
}

export async function removeFavouriteCaptain(
  riderId: string,
): Promise<{ isFavourite: boolean; activeCount: number }> {
  return api(`/rides/favourites/${encodeURIComponent(riderId)}`, {
    method: 'DELETE',
  });
}

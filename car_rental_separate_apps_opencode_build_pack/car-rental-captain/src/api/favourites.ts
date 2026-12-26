import { api } from './client';

export async function getCaptainFavouriteStats(): Promise<{ savedByCount: number }> {
  return api('/rides/favourites/captain/stats');
}

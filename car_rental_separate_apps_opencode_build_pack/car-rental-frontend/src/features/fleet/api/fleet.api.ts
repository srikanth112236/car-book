import { api } from '@/lib/api-client';
import type { MaintenanceEntry, Paged, Vehicle, VehicleDoc } from '@/features/fleet/types';

export interface CreateVehicleInput {
  registrationNumber: string;
  branchId?: string;
  make?: string;
  model?: string;
  variant?: string;
  year?: number;
  color?: string;
  fuelType?: string;
  transmission?: string;
  seats?: number;
  luggageCapacity?: number;
  categoryId?: string;
  featureIds?: string[];
  currentKm?: number;
  notes?: string;
  mainImage?: string;
  images?: string[];
  pricePerDay?: number;
}

export interface UpdateVehicleInput extends Partial<CreateVehicleInput> {
  status?: string;
}

export interface VehicleFilters {
  status?: string;
  search?: string;
  page: number;
  branchId?: string;
}

export const vehiclesApi = {
  list: (f: VehicleFilters) => {
    const p = new URLSearchParams({ page: String(f.page), limit: '20' });
    if (f.status) p.set('status', f.status);
    if (f.search) p.set('search', f.search);
    if (f.branchId && f.branchId !== 'all') p.set('branchId', f.branchId);
    return api<Paged<Vehicle>>(`/vehicles?${p.toString()}`);
  },
  all: async (branchId?: string) => {
    const rows: Vehicle[] = [];
    let page = 1;
    let meta: Paged<Vehicle>['meta'] | undefined;
    for (let guard = 0; guard < 20; guard += 1) {
      const p = new URLSearchParams({ page: String(page), limit: '100' });
      if (branchId && branchId !== 'all') p.set('branchId', branchId);
      const result = await api<Paged<Vehicle>>(`/vehicles?${p.toString()}`);
      rows.push(...result.data);
      meta = result.meta;
      if (!result.meta || rows.length >= result.meta.total || result.data.length === 0) break;
      page += 1;
    }
    return {
      success: true,
      data: rows,
      meta: {
        total: rows.length,
        page: 1,
        limit: rows.length || 100,
        pages: meta?.pages ?? 1,
      },
    } as Paged<Vehicle>;
  },
  get: (id: string) => api<Vehicle>(`/vehicles/${id}`),
  create: (input: CreateVehicleInput) => api<Vehicle>('/vehicles', { method: 'POST', body: input }),
  update: (id: string, input: UpdateVehicleInput) => api<Vehicle>(`/vehicles/${id}`, { method: 'PATCH', body: input }),
  delete: (id: string) => api<{ success: boolean; message: string }>(`/vehicles/${id}`, { method: 'DELETE' }),
  setStatus: (id: string, status: string) =>
    api<Vehicle>(`/vehicles/${id}/status`, { method: 'PATCH', body: { status } }),
  addMaintenance: (id: string, entry: MaintenanceEntry & { setMaintenanceStatus?: boolean }) =>
    api<Vehicle>(`/vehicles/${id}/maintenance`, { method: 'POST', body: entry }),
  addDocument: (id: string, doc: VehicleDoc) =>
    api<Vehicle>(`/vehicles/${id}/documents`, { method: 'POST', body: doc }),
};

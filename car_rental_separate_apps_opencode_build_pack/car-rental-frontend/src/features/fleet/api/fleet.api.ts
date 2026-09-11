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
  all: (branchId?: string) => {
    const p = new URLSearchParams({ page: '1', limit: '200' });
    if (branchId && branchId !== 'all') p.set('branchId', branchId);
    return api<Paged<Vehicle>>(`/vehicles?${p.toString()}`);
  },
  create: (input: CreateVehicleInput) => api<Vehicle>('/vehicles', { method: 'POST', body: input }),
  setStatus: (id: string, status: string) =>
    api<Vehicle>(`/vehicles/${id}/status`, { method: 'PATCH', body: { status } }),
  addMaintenance: (id: string, entry: MaintenanceEntry & { setMaintenanceStatus?: boolean }) =>
    api<Vehicle>(`/vehicles/${id}/maintenance`, { method: 'POST', body: entry }),
  addDocument: (id: string, doc: VehicleDoc) =>
    api<Vehicle>(`/vehicles/${id}/documents`, { method: 'POST', body: doc }),
};

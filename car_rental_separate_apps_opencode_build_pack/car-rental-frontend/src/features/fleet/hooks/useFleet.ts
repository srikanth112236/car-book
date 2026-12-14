import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { vehiclesApi, type CreateVehicleInput, type UpdateVehicleInput, type VehicleFilters } from '@/features/fleet/api/fleet.api';
import type { MaintenanceEntry, VehicleDoc } from '@/features/fleet/types';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError, api } from '@/lib/api-client';

function errMsg(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

export function useVehicles(filters: VehicleFilters) {
  return useQuery({ queryKey: ['vehicles', filters], queryFn: () => vehiclesApi.list(filters) });
}

export function useAllVehicles(branchId?: string) {
  return useQuery({ queryKey: ['vehicles', 'all', branchId ?? 'all'], queryFn: () => vehiclesApi.all(branchId) });
}

/**
 * Names for category and feature ids so the UI never shows database keys.
 * Both catalogues are owner-editable from Categories and Features.
 */
export function useVehicleCatalogues() {
  const categoriesQuery = useQuery({
    queryKey: ['vehicle-categories', 'names'],
    queryFn: () => api<any[]>('/vehicle-categories').catch(() => []),
  });
  const featuresQuery = useQuery({
    queryKey: ['vehicle-features', 'names'],
    queryFn: () => api<any[]>('/vehicle-features').catch(() => []),
  });
  const categories: Record<string, string> = {};
  for (const row of categoriesQuery.data ?? []) {
    if (row?._id) categories[String(row._id)] = row.name || 'Category';
  }
  const features: Record<string, string> = {};
  for (const row of featuresQuery.data ?? []) {
    if (row?._id) features[String(row._id)] = row.name || 'Feature';
  }
  return { categories, features };
}

export function useVehicle(id?: string) {
  return useQuery({
    queryKey: ['vehicles', id],
    queryFn: () => (id ? vehiclesApi.get(id) : Promise.reject(new Error('No ID'))),
    enabled: Boolean(id),
  });
}

function useInvalidateFleet() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['vehicles'] });
}

export function useCreateVehicle(onDone: () => void) {
  const toast = useToast();
  const invalidate = useInvalidateFleet();
  return useMutation({
    mutationFn: (input: CreateVehicleInput) => vehiclesApi.create(input),
    onSuccess: async () => {
      toast('Vehicle added successfully', 'ok');
      await invalidate();
      onDone();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Create failed'), 'danger'),
  });
}

export function useUpdateVehicle(onDone?: () => void) {
  const toast = useToast();
  const invalidate = useInvalidateFleet();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateVehicleInput }) => vehiclesApi.update(id, input),
    onSuccess: async () => {
      toast('Vehicle updated successfully', 'ok');
      await invalidate();
      if (onDone) onDone();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Update failed'), 'danger'),
  });
}

export function useDeleteVehicle(onDone?: () => void) {
  const toast = useToast();
  const invalidate = useInvalidateFleet();
  return useMutation({
    mutationFn: (id: string) => vehiclesApi.delete(id),
    onSuccess: async () => {
      toast('Vehicle deleted / retired', 'ok');
      await invalidate();
      if (onDone) onDone();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Delete failed'), 'danger'),
  });
}

export function useVehicleMutation() {
  const toast = useToast();
  const invalidate = useInvalidateFleet();
  const mutateStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => vehiclesApi.setStatus(id, status),
    onSuccess: async () => {
      toast('Status updated', 'ok');
      await invalidate();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Update failed'), 'danger'),
  });
  const mutateMaintenance = useMutation({
    mutationFn: ({ id, entry }: { id: string; entry: MaintenanceEntry & { setMaintenanceStatus?: boolean } }) =>
      vehiclesApi.addMaintenance(id, entry),
    onSuccess: async () => {
      toast('Maintenance recorded', 'ok');
      await invalidate();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Save failed'), 'danger'),
  });
  const mutateDocument = useMutation({
    mutationFn: ({ id, doc }: { id: string; doc: VehicleDoc }) => vehiclesApi.addDocument(id, doc),
    onSuccess: async () => {
      toast('Document saved', 'ok');
      await invalidate();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Save failed'), 'danger'),
  });
  return { mutateStatus, mutateMaintenance, mutateDocument };
}

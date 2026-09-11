import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { vehiclesApi, type CreateVehicleInput, type VehicleFilters } from '@/features/fleet/api/fleet.api';
import type { MaintenanceEntry, VehicleDoc } from '@/features/fleet/types';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';

function errMsg(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

export function useVehicles(filters: VehicleFilters) {
  return useQuery({ queryKey: ['vehicles', filters], queryFn: () => vehiclesApi.list(filters) });
}

export function useAllVehicles(branchId?: string) {
  return useQuery({ queryKey: ['vehicles', 'all', branchId ?? 'all'], queryFn: () => vehiclesApi.all(branchId) });
}

/** No single-vehicle endpoint — select from the fleet snapshot. */
export function useVehicle(id?: string) {
  const all = useAllVehicles();
  return {
    ...all,
    data: all.data?.data.find((v) => v._id === id),
  };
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
      toast('Vehicle added', 'ok');
      await invalidate();
      onDone();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Create failed'), 'danger'),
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

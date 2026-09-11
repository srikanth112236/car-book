import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { dispatchApi, driversApi, ridesApi, type CreateDriverInput } from '@/features/drivers/api/drivers.api';
import { useRealtime } from '@/lib/socket';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';

function errMsg(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

export function useDrivers(status?: string, branchId?: string) {
  return useQuery({
    queryKey: ['drivers', status ?? 'all', branchId ?? 'all'],
    queryFn: () => driversApi.list(status, branchId),
  });
}

export function useDriver(id?: string) {
  const all = useDrivers();
  return { ...all, data: all.data?.find((d) => d._id === id) };
}

export function useEligibleDrivers(branchId?: string) {
  return useQuery({
    queryKey: ['drivers', 'eligible', branchId ?? ''],
    queryFn: () => driversApi.eligible(branchId),
  });
}

function useInvalidateDrivers() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['drivers'] });
}

export function useCreateDriver(onDone: (resData?: any) => void) {
  const toast = useToast();
  const invalidate = useInvalidateDrivers();
  return useMutation({
    mutationFn: (input: CreateDriverInput) => driversApi.create(input),
    onSuccess: async (res) => {
      toast('Driver added successfully', 'ok');
      await invalidate();
      onDone(res);
    },
    onError: (err: unknown) => toast(errMsg(err, 'Create failed'), 'danger'),
  });
}

export function useUpdateDriver(onDone?: () => void) {
  const toast = useToast();
  const invalidate = useInvalidateDrivers();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<CreateDriverInput> }) => driversApi.update(id, input),
    onSuccess: async () => {
      toast('Driver details updated', 'ok');
      await invalidate();
      if (onDone) onDone();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Update failed'), 'danger'),
  });
}

export function useDeleteDriver() {
  const toast = useToast();
  const invalidate = useInvalidateDrivers();
  return useMutation({
    mutationFn: (id: string) => driversApi.delete(id),
    onSuccess: async () => {
      toast('Driver removed', 'ok');
      await invalidate();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Deletion failed'), 'danger'),
  });
}

export function useDriverStatus() {
  const toast = useToast();
  const invalidate = useInvalidateDrivers();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => driversApi.setStatus(id, status),
    onSuccess: async () => {
      toast('Driver status updated', 'ok');
      await invalidate();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Update failed'), 'danger'),
  });
}

export function useDispatchBoard() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['dispatch'], queryFn: dispatchApi.board, refetchInterval: 30_000 });
  useRealtime('notification', () => {
    void qc.invalidateQueries({ queryKey: ['dispatch'] });
  });
  return query;
}

export function useRideByBooking(bookingId?: string) {
  return useQuery({
    queryKey: ['ride', 'booking', bookingId ?? ''],
    queryFn: () => (bookingId ? ridesApi.getByBooking(bookingId) : null),
    enabled: Boolean(bookingId),
  });
}

export function useRideOps() {
  const toast = useToast();
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: ridesApi.create,
    onSuccess: async () => {
      toast('Ride created', 'ok');
      await qc.invalidateQueries({ queryKey: ['dispatch'] });
      await qc.invalidateQueries({ queryKey: ['ride'] });
      await qc.invalidateQueries({ queryKey: ['bookings'] });
    },
    onError: (err: unknown) => toast(errMsg(err, 'Ride creation failed'), 'danger'),
  });
  const act = useMutation({
    mutationFn: ({ id, input }: { id: string; input: Record<string, unknown> }) => ridesApi.action(id, input),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['dispatch'] });
      await qc.invalidateQueries({ queryKey: ['ride'] });
      await qc.invalidateQueries({ queryKey: ['bookings'] });
      await qc.invalidateQueries({ queryKey: ['booking'] });
    },
    onError: (err: unknown) => toast(errMsg(err, 'Ride action failed'), 'danger'),
  });
  return { create, act };
}

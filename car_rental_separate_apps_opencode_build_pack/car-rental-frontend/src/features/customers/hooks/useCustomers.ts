import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { customersApi, type CreateCustomerInput } from '@/features/customers/api/customers.api';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';

export function useCustomers(page: number, search: string, branchId = '') {
  return useQuery({
    queryKey: ['customers', page, search, branchId],
    queryFn: () => customersApi.list(page, search, branchId),
  });
}

export function useCustomer(id?: string) {
  return useQuery({
    queryKey: ['customer', id],
    queryFn: () => customersApi.get(id as string),
    enabled: Boolean(id),
  });
}

export function useCreateCustomer(onDone: () => void) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCustomerInput) => customersApi.create(input),
    onSuccess: async () => {
      toast('Customer created', 'ok');
      await qc.invalidateQueries({ queryKey: ['customers'] });
      onDone();
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Create failed', 'danger'),
  });
}

export function useUpdateCustomer(id: string, onDone: () => void) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Partial<CreateCustomerInput>) => customersApi.update(id, input),
    onSuccess: async () => {
      toast('Customer profile updated', 'ok');
      await qc.invalidateQueries({ queryKey: ['customers'] });
      await qc.invalidateQueries({ queryKey: ['customer', id] });
      onDone();
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Update failed', 'danger'),
  });
}

export function useDeleteCustomer() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => customersApi.remove(id),
    onSuccess: async () => {
      toast('Customer deleted', 'ok');
      await qc.invalidateQueries({ queryKey: ['customers'] });
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Delete failed', 'danger'),
  });
}

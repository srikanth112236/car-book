import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { staffApi, type CreateStaffInput } from '@/features/rbac/api/rbac.api';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';

export function useStaffList(page: number) {
  return useQuery({
    queryKey: ['staff', page],
    queryFn: () => staffApi.list(page),
  });
}

export function useSaveStaff(onDone: (data?: any) => void) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: CreateStaffInput & { status?: string } }) =>
      id ? staffApi.update(id, input) : staffApi.create(input),
    onSuccess: (data, { id }) => {
      toast(id ? 'Staff member updated' : 'Staff member created', 'ok');
      void qc.invalidateQueries({ queryKey: ['staff'] });
      onDone(data);
    },
    onError: (err: unknown) =>
      toast(err instanceof ApiError ? err.message : 'Save failed', 'danger'),
  });
}

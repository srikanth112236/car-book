import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { rolesApi } from '@/features/rbac/api/rbac.api';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';

/** Central permission catalog for the matrix (backend is authoritative). */
export function useAllPermissions() {
  return useQuery({
    queryKey: ['permissions', 'all'],
    queryFn: () => rolesApi.allPermissions(),
    staleTime: 5 * 60_000,
  });
}

export function useRoles() {
  return useQuery({ queryKey: ['roles'], queryFn: () => rolesApi.list() });
}

export function useSaveRole(onDone: () => void) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id?: string;
      input: { name: string; description?: string; permissions: string[] };
    }) => (id ? rolesApi.update(id, input) : rolesApi.create(input)),
    onSuccess: async (_, { id }) => {
      toast(id ? 'Role updated' : 'Role created', 'ok');
      await qc.invalidateQueries({ queryKey: ['roles'] });
      onDone();
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Save failed', 'danger'),
  });
}

export function useDeleteRole() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => rolesApi.remove(id),
    onSuccess: async () => {
      toast('Role deleted', 'ok');
      await qc.invalidateQueries({ queryKey: ['roles'] });
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Delete failed', 'danger'),
  });
}

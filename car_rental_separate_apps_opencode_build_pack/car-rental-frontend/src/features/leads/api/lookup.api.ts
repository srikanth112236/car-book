import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';

export const salesExecutiveOptionsApi = {
  list: () =>
    api<{ success: boolean; data: { _id: string; name: string; email?: string; role?: string }[] }>('/users/sales-executives').then((r) =>
      (r.data || []).map((u) => ({ _id: u._id, name: u.name, email: u.email, role: u.role })),
    ),
};

export function useSalesExecutiveOptions() {
  const can = useCan();
  return useQuery({
    queryKey: ['lookup', 'sales-executives'],
    queryFn: salesExecutiveOptionsApi.list,
    enabled: can('leads.assign') || can('leads.view') || can('users.view'),
  });
}

/** Lightweight lookups for filters/assignment (permission-gated callers). */
export const staffOptionsApi = {
  list: () =>
    api<{ success: boolean; data: { _id: string; name: string }[] }>('/users?page=1&limit=100').then((r) =>
      r.data.map((u) => ({ _id: u._id, name: u.name })),
    ),
};

export const branchOptionsApi = {
  list: () => api<{ _id: string; name: string }[]>('/branches'),
};

export function useStaffOptions() {
  const can = useCan();
  return useQuery({
    queryKey: ['lookup', 'staff'],
    queryFn: staffOptionsApi.list,
    enabled: can('users.view'),
  });
}

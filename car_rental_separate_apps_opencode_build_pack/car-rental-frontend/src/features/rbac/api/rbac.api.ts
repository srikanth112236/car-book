import { api } from '@/lib/api-client';
import type { Paged, Role, StaffMember } from '@/features/rbac/types';

export interface CreateStaffInput {
  name: string;
  email: string;
  phone: string;
  password?: string;
  roleIds: string[];
  branchIds?: string[];
  branchId?: string;
  allBranches?: boolean;
}

export const staffApi = {
  list: (page: number, limit = 20) => api<Paged<StaffMember>>(`/users?page=${page}&limit=${limit}`),
  get: (id: string) => api<StaffMember>(`/users/${id}`),
  create: (input: CreateStaffInput) => api<StaffMember>('/users', { method: 'POST', body: input }),
  update: (id: string, patch: Partial<CreateStaffInput & { status: string }>) =>
    api<StaffMember>(`/users/${id}`, { method: 'PATCH', body: patch }),
};

export const rolesApi = {
  list: () => api<Role[]>('/roles'),
  allPermissions: () => api<{ success: boolean; data: string[] }>('/roles/permissions/all'),
  create: (input: { name: string; description?: string; permissions: string[] }) =>
    api<Role>('/roles', { method: 'POST', body: input }),
  update: (id: string, patch: { name?: string; description?: string; permissions?: string[] }) =>
    api<Role>(`/roles/${id}`, { method: 'PATCH', body: patch }),
  remove: (id: string) => api<{ success: boolean }>(`/roles/${id}`, { method: 'DELETE' }),
};

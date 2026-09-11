import { api } from '@/lib/api-client';

export interface Branch {
  _id: string;
  name: string;
  code?: string;
  address?: string;
  phone?: string;
  email?: string;
  active: boolean;
  isDefault?: boolean;
  assignedStaffIds?: string[];
  allowSettingsAccess?: boolean;
}

export const settingsApi = {
  get: () => api<Record<string, unknown>>('/settings'),
  update: (patch: Record<string, unknown>) => api<Record<string, unknown>>('/settings', { method: 'PATCH', body: patch }),
  branches: () => api<Branch[]>('/branches'),
  createBranch: (input: Partial<Branch>) => api<Branch>('/branches', { method: 'POST', body: input }),
  updateBranch: (id: string, patch: Partial<Branch>) => api<Branch>(`/branches/${id}`, { method: 'PATCH', body: patch }),
  flags: () => api<Record<string, boolean>>('/feature-flags'),
  setFlag: (key: string, enabled: boolean) =>
    api<unknown>(`/feature-flags/${key}`, { method: 'POST', body: { enabled } }),
};

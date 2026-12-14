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
  timezone?: string;
  parentBranchId?: string;
  invoicePrefix?: string;
}

export const settingsApi = {
  get: () => api<Record<string, unknown>>('/settings'),
  update: (patch: Record<string, unknown>) => api<Record<string, unknown>>('/settings', { method: 'PATCH', body: patch }),
  branches: () => api<Branch[]>('/branches'),
  createBranch: (input: Partial<Branch>) => api<Branch>('/branches', { method: 'POST', body: input }),
  updateBranch: (id: string, patch: Partial<Branch>) => api<Branch>(`/branches/${id}`, { method: 'PATCH', body: patch }),
  getBranchConfig: (id: string) => api<BranchConfigResponse>(`/branches/${id}/config`),
  updateBranchConfig: (id: string, patch: Partial<BranchConfigPayload>) =>
    api<BranchConfigResponse>(`/branches/${id}/config`, { method: 'PATCH', body: patch }),
  copyBranchConfig: (id: string, sourceBranchId: string) =>
    api<BranchConfigResponse>(`/branches/${id}/config/copy`, { method: 'POST', body: { sourceBranchId } }),
  flags: () => api<Record<string, boolean>>('/feature-flags'),
  setFlag: (key: string, enabled: boolean) =>
    api<unknown>(`/feature-flags/${key}`, { method: 'POST', body: { enabled } }),
};

export interface BranchConfigPayload {
  legalName?: string | null;
  gstin?: string | null;
  stateCode?: string | null;
  taxRate?: number | null;
  gstEnabled?: boolean | null;
  taxInclusive?: boolean | null;
  timezone?: string | null;
  openTime?: string | null;
  closeTime?: string | null;
  weeklyOff?: number[] | null;
  turnaroundMinutes?: number | null;
  allowedAssetClasses?: string[] | null;
  enforceCarCompliance?: boolean | null;
  enforceNonCarCompliance?: boolean | null;
  invoicePrefix?: string | null;
  currency?: string | null;
  defaultRateCardIds?: Record<string, string> | null;
}

export interface BranchConfigResponse {
  companyId: string;
  branchId: string;
  branch: { _id: string; name: string; code?: string; parentBranchId?: string; timezone?: string };
  config: Partial<BranchConfigPayload>;
  effective: Record<string, any>;
  sources: Record<string, string>;
  inheritedFrom: { branchId: string; branchName: string; hasOverrides: boolean }[];
}

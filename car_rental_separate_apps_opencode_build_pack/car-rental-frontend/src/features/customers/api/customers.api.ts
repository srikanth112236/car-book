import { api } from '@/lib/api-client';
import type { Customer, Paged } from '@/features/customers/types';

export interface CreateCustomerInput {
  name: string;
  phone: string;
  email?: string;
  address?: string;
  notes?: string;
  tags?: string[];
  branchId?: string;
  city?: string;
}

export type PortalAccessStatus =
  | 'not_provisioned'
  | 'invite_sent'
  | 'temporary_password'
  | 'active'
  | 'inactive';

export interface PortalAccess {
  customerId: string;
  customerName: string;
  email: string;
  userId: string | null;
  hasLogin: boolean;
  status: PortalAccessStatus;
  statusLabel: string;
  mustChangePassword: boolean;
  invitePending: boolean;
  inviteExpiresAt: string | null;
  lastLoginAt: string | null;
  loginPath: string;
}

export interface PortalInviteResult {
  success: boolean;
  inviteUrl: string;
  expiresAt: string;
  portalAccess: PortalAccess;
}

export interface PortalPasswordResetResult {
  success: boolean;
  tempPassword: string;
  email: string;
  loginPath: string;
  portalAccess: PortalAccess;
}

export const customersApi = {
  list: (page: number, search = '', branchId = '') => {
    const p = new URLSearchParams({ page: String(page), limit: '20' });
    if (search) p.set('search', search);
    if (branchId && branchId !== 'all') p.set('branchId', branchId);
    return api<Paged<Customer>>(`/customers?${p.toString()}`);
  },
  get: (id: string) => api<Customer & { leads: { _id: string; leadNumber: string; status: string }[] }>(`/customers/${id}`),
  create: (input: CreateCustomerInput) => api<Customer>('/customers', { method: 'POST', body: input }),
  update: (id: string, input: Partial<CreateCustomerInput>) => api<Customer>(`/customers/${id}`, { method: 'PATCH', body: input }),
  remove: (id: string) => api<{ success: boolean }>(`/customers/${id}`, { method: 'DELETE' }),
  portalAccess: (id: string) => api<PortalAccess>(`/customers/${id}/portal-access`),
  resendPortalInvite: (id: string) =>
    api<PortalInviteResult>(`/customers/${id}/portal-access/resend-invite`, { method: 'POST' }),
  resetPortalPassword: (id: string) =>
    api<PortalPasswordResetResult>(`/customers/${id}/portal-access/reset-password`, { method: 'POST' }),
};

import { api } from '@/lib/api-client';
import type { CompleteFollowUpInput, FollowUp, FollowUpBoard, Lead, LeadDetail, LeadFilters, Paged } from '@/features/leads/types';

export interface CreateLeadInput {
  name: string;
  phone: string;
  email?: string;
  source?: string;
  branchId?: string;
  pickup?: string;
  drop?: string;
  travelDate?: string;
  pickupTime?: string;
  passengers?: number;
  vehicleCategory?: string;
  tripType?: string;
  estimatedValue?: number;
  priority?: string;
  tags?: string[];
  notes?: string;
}

function toQuery(f: LeadFilters & { unassigned?: boolean | string }, limit = 20): string {
  const p = new URLSearchParams({ page: String(f.page ?? 1), limit: String(limit) });
  for (const k of ['search', 'status', 'source', 'assignedUserId', 'branchId', 'priority', 'unassigned'] as const) {
    if (f[k as keyof typeof f] !== undefined && f[k as keyof typeof f] !== '') {
      p.set(k, String(f[k as keyof typeof f]));
    }
  }
  return p.toString();
}

export const leadsApi = {
  list: (f: LeadFilters & { unassigned?: boolean | string }, limit = 20) => api<Paged<Lead>>(`/leads?${toQuery(f, limit)}`),
  allForPipeline: (extra: Partial<LeadFilters> = {}) =>
    api<Paged<Lead>>(`/leads?${toQuery({ ...extra, page: 1 } as LeadFilters, 200)}`),
  get: (id: string) => api<LeadDetail>(`/leads/${id}`),
  create: (input: CreateLeadInput) => api<Lead>('/leads', { method: 'POST', body: input }),
  update: (id: string, patch: Partial<CreateLeadInput> & { status?: string; assignedUserId?: string; lostReason?: string; nextFollowUpAt?: string }) =>
    api<Lead>(`/leads/${id}`, { method: 'PATCH', body: patch }),
  assign: (id: string, assignedUserId: string) =>
    api<Lead>(`/leads/${id}/assign`, { method: 'POST', body: { assignedUserId } }),
  batchAssign: (body: {
    leadIds?: string[];
    assignedUserId?: string;
    mode?: 'specific' | 'round-robin' | 'random';
    unassignedOnly?: boolean;
    status?: string;
  }) =>
    api<{
      success: boolean;
      mode: string;
      assignedCount: number;
      assignments: { leadId: string; leadNumber: string; assignedUserId: string; assignedUserName: string }[];
    }>('/leads/batch-assign', { method: 'POST', body }),
  addNote: (id: string, note: string) =>
    api<{ success: boolean }>(`/leads/${id}/notes`, { method: 'POST', body: { note } }),
  convert: (id: string) => api<{ _id: string }>(`/leads/${id}/convert`, { method: 'POST' }),
};

export const followUpsApi = {
  list: (params: { status?: string; leadId?: string; assignedUserId?: string } = {}) => {
    const p = new URLSearchParams();
    if (params.status) p.set('status', params.status);
    if (params.leadId) p.set('leadId', params.leadId);
    if (params.assignedUserId) p.set('assignedUserId', params.assignedUserId);
    const q = p.toString();
    return api<FollowUp[]>(`/followups${q ? `?${q}` : ''}`);
  },
  create: (input: { leadId: string; dueAt: string; assignedUserId?: string; note?: string; reminderAt?: string }) =>
    api<FollowUp>('/followups', { method: 'POST', body: input }),
  complete: (id: string, input: CompleteFollowUpInput = {}) =>
    api<FollowUp>(`/followups/${id}/complete`, { method: 'POST', body: input }),
  reschedule: (id: string, input: { dueAt: string; note?: string }) =>
    api<FollowUp>(`/followups/${id}/reschedule`, { method: 'POST', body: input }),
  cancel: (id: string) => api<FollowUp>(`/followups/${id}/cancel`, { method: 'POST' }),
  board: () => api<FollowUpBoard>('/followups/board'),
};

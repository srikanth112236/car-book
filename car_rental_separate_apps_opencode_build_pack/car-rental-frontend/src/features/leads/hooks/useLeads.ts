import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { followUpsApi, leadsApi, type CreateLeadInput } from '@/features/leads/api/leads.api';
import { staffOptionsApi } from '@/features/leads/api/lookup.api';
import { useCan } from '@/app/permissions';
import type { CompleteFollowUpInput, LeadFilters } from '@/features/leads/types';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';

/** id -> name map for displaying assignees (UX only). */
export function useStaffMap() {
  const can = useCan();
  const { data } = useQuery({
    queryKey: ['lookup', 'staff'],
    queryFn: staffOptionsApi.list,
    enabled: can('users.view') || can('leads.assign'),
  });
  return new Map((data ?? []).map((s) => [s._id, s.name] as const));
}

export function useLeads(filters: LeadFilters) {
  return useQuery({
    queryKey: ['leads', filters],
    queryFn: () => leadsApi.list(filters),
  });
}

export function usePipelineLeads(branchId?: string) {
  return useQuery({
    queryKey: ['leads', 'pipeline', branchId],
    queryFn: () => leadsApi.allForPipeline(branchId && branchId !== 'all' ? { branchId } : {}),
  });
}

export function useLead(id?: string) {
  return useQuery({
    queryKey: ['lead', id],
    queryFn: () => leadsApi.get(id as string),
    enabled: Boolean(id),
  });
}

function useInvalidateLeads() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['leads'] }),
      qc.invalidateQueries({ queryKey: ['lead'] }),
      qc.invalidateQueries({ queryKey: ['customers'] }),
      qc.invalidateQueries({ queryKey: ['sales'] }),
      qc.invalidateQueries({ queryKey: ['lookup'] }),
    ]);
}

export function useSaveLead(onDone: () => void) {
  const toast = useToast();
  const invalidate = useInvalidateLeads();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: CreateLeadInput & { status?: string } }) =>
      id ? leadsApi.update(id, input) : leadsApi.create(input),
    onSuccess: async (_, { id }) => {
      toast(id ? 'Lead updated' : 'Lead created', 'ok');
      await invalidate();
      onDone();
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Save failed', 'danger'),
  });
}

export function useMoveLead() {
  const toast = useToast();
  const invalidate = useInvalidateLeads();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => leadsApi.update(id, { status }),
    onSuccess: async () => {
      await invalidate();
    },
    onError: (err: unknown) => {
      toast(err instanceof ApiError ? err.message : 'Status change failed', 'danger');
    },
  });
}

export function useAssignLead() {
  const toast = useToast();
  const invalidate = useInvalidateLeads();
  return useMutation({
    mutationFn: ({ id, userId }: { id: string; userId: string }) => leadsApi.assign(id, userId),
    onSuccess: async () => {
      toast('Lead assigned', 'ok');
      await invalidate();
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Assign failed', 'danger'),
  });
}

export function useBatchAssignLeads() {
  const toast = useToast();
  const invalidate = useInvalidateLeads();
  return useMutation({
    mutationFn: leadsApi.batchAssign,
    onSuccess: async (res) => {
      toast(`Successfully assigned ${res.assignedCount} leads (${res.mode})`, 'ok');
      await invalidate();
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Batch assignment failed', 'danger'),
  });
}

export function useAddNote() {
  const toast = useToast();
  const invalidate = useInvalidateLeads();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) => leadsApi.addNote(id, note),
    onSuccess: async () => {
      await invalidate();
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Note failed', 'danger'),
  });
}

export function useConvertLead() {
  const toast = useToast();
  const invalidate = useInvalidateLeads();
  return useMutation({
    mutationFn: (id: string) => leadsApi.convert(id),
    onSuccess: async () => {
      toast('Lead converted to customer', 'ok');
      await invalidate();
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Convert failed', 'danger'),
  });
}

export function useFollowUps(leadId?: string) {
  return useQuery({
    queryKey: ['followups', leadId ?? 'all'],
    queryFn: () => followUpsApi.list(leadId ? { leadId } : { status: 'pending' }),
  });
}

export function useSaveFollowUp(onDone?: () => void) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: followUpsApi.create,
    onSuccess: async () => {
      toast('Follow-up scheduled', 'ok');
      await qc.invalidateQueries({ queryKey: ['followups'] });
      await qc.invalidateQueries({ queryKey: ['leads'] });
      await qc.invalidateQueries({ queryKey: ['lead'] });
      await qc.invalidateQueries({ queryKey: ['sales'] });
      onDone?.();
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Save failed', 'danger'),
  });
}

export function useFollowUpBoard() {
  return useQuery({
    queryKey: ['followups', 'board'],
    queryFn: followUpsApi.board,
  });
}

export function useCompleteFollowUp() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input?: CompleteFollowUpInput }) =>
      followUpsApi.complete(id, input ?? {}),
    onSuccess: async () => {
      toast('Follow-up recorded and lead status synchronized', 'ok');
      await qc.invalidateQueries({ queryKey: ['followups'] });
      await qc.invalidateQueries({ queryKey: ['leads'] });
      await qc.invalidateQueries({ queryKey: ['lead'] });
      await qc.invalidateQueries({ queryKey: ['sales'] });
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Update failed', 'danger'),
  });
}

export function useRescheduleFollowUp() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, dueAt, note }: { id: string; dueAt: string; note?: string }) =>
      followUpsApi.reschedule(id, { dueAt, note }),
    onSuccess: async () => {
      toast('Follow-up rescheduled', 'ok');
      await qc.invalidateQueries({ queryKey: ['followups'] });
      await qc.invalidateQueries({ queryKey: ['leads'] });
      await qc.invalidateQueries({ queryKey: ['lead'] });
      await qc.invalidateQueries({ queryKey: ['sales'] });
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Reschedule failed', 'danger'),
  });
}

export function useCancelFollowUp() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => followUpsApi.cancel(id),
    onSuccess: async () => {
      toast('Follow-up cancelled', 'ok');
      await qc.invalidateQueries({ queryKey: ['followups'] });
      await qc.invalidateQueries({ queryKey: ['lead'] });
      await qc.invalidateQueries({ queryKey: ['sales'] });
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Cancel failed', 'danger'),
  });
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';

export interface RewardBalance {
  customerId: string;
  currentBalance: number;
  lifetimeEarned: number;
  lifetimeRedeemed: number;
  recent: { _id: string; type: string; points: number; balanceAfter: number; description?: string; createdAt: string }[];
}

export const rewardsApi = {
  balance: (customerId: string) => api<RewardBalance>(`/rewards/balance/${customerId}`),
  earn: (input: { customerId: string; amount: number; bookingId?: string }) =>
    api<unknown>('/rewards/earn', { method: 'POST', body: input }),
  adjust: (input: { customerId: string; points: number; description?: string }) =>
    api<unknown>('/rewards/adjust', { method: 'POST', body: input }),
  ledger: (page = 1) => api<{ success: boolean; data: unknown[] }>(`/reports/rewards?page=${page}&limit=20`),
  updateConfig: (patch: Record<string, unknown>) =>
    api<unknown>('/rewards/config', { method: 'PATCH', body: patch }),
};

export const referralsApi = {
  list: (status = '', branchId?: string) =>
    api<{ _id: string; code: string; status: string; referredCustomerId?: string; createdAt: string }[]>(
      `/referrals${(status || branchId) ? `?${new URLSearchParams({ ...(status ? { status } : {}), ...(branchId && branchId !== 'all' ? { branchId } : {}) }).toString()}` : ''}`,
    ),
  advance: (id: string, to: string, bookingId?: string) =>
    api<unknown>(`/referrals/${id}/advance`, { method: 'POST', body: { to, bookingId } }),
  updateConfig: (patch: Record<string, unknown>) =>
    api<unknown>('/referrals/config', { method: 'PATCH', body: patch }),
};

function errMsg(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

export function useRewardBalance(customerId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['rewards', 'balance', customerId],
    queryFn: () => rewardsApi.balance(customerId),
    enabled,
  });
}

export function useEarnPoints() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: rewardsApi.earn,
    onSuccess: async () => {
      toast('Points issued', 'ok');
      await qc.invalidateQueries({ queryKey: ['rewards'] });
    },
    onError: (err: unknown) => toast(errMsg(err, 'Issue failed'), 'danger'),
  });
}

export function useAdjustPoints() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: rewardsApi.adjust,
    onSuccess: async () => {
      toast('Balance adjusted', 'ok');
      await qc.invalidateQueries({ queryKey: ['rewards'] });
    },
    onError: (err: unknown) => toast(errMsg(err, 'Adjust failed'), 'danger'),
  });
}

export function useSaveRewardConfig() {
  const toast = useToast();
  return useMutation({
    mutationFn: rewardsApi.updateConfig,
    onSuccess: () => toast('Reward rules saved', 'ok'),
    onError: (err: unknown) => toast(errMsg(err, 'Save failed'), 'danger'),
  });
}

export function useReferrals(status = '', branchId?: string) {
  return useQuery({ queryKey: ['referrals', status, branchId ?? 'all'], queryFn: () => referralsApi.list(status, branchId) });
}

export function useAdvanceReferral() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, to }: { id: string; to: string }) => referralsApi.advance(id, to),
    onSuccess: async () => {
      toast('Referral advanced', 'ok');
      await qc.invalidateQueries({ queryKey: ['referrals'] });
    },
    onError: (err: unknown) => toast(errMsg(err, 'Advance failed'), 'danger'),
  });
}

export function useSaveReferralConfig() {
  const toast = useToast();
  return useMutation({
    mutationFn: referralsApi.updateConfig,
    onSuccess: () => toast('Referral rules saved', 'ok'),
    onError: (err: unknown) => toast(errMsg(err, 'Save failed'), 'danger'),
  });
}

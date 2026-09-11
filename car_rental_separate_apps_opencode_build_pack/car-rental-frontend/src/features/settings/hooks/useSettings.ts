import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { settingsApi } from '@/features/settings/api/settings.api';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';

function errMsg(err: unknown, fallback: string) {
  return err instanceof ApiError ? err.message : fallback;
}

export function useCompanySettings() {
  return useQuery({ queryKey: ['settings'], queryFn: settingsApi.get });
}

export function useSaveSettings() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: settingsApi.update,
    onSuccess: async () => {
      toast('Settings saved', 'ok');
      await qc.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: (err: unknown) => toast(errMsg(err, 'Save failed'), 'danger'),
  });
}

export function useBranches() {
  return useQuery({ queryKey: ['branches'], queryFn: settingsApi.branches });
}

import type { Branch } from '@/features/settings/api/settings.api';
import { useBranchStore } from '@/app/branch-store';

export function useSaveBranch(onDone?: () => void) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id?: string; input: Partial<Branch> }) =>
      id ? settingsApi.updateBranch(id, input) : settingsApi.createBranch(input),
    onSuccess: async () => {
      toast('Branch saved', 'ok');
      await qc.invalidateQueries({ queryKey: ['branches'] });
      useBranchStore.getState().fetchBranches();
      onDone?.();
    },
    onError: (err: unknown) => toast(errMsg(err, 'Save failed'), 'danger'),
  });
}

export function useFeatureFlags(enabled: boolean) {
  return useQuery({ queryKey: ['feature-flags'], queryFn: settingsApi.flags, enabled });
}

export function useSetFlag() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, on }: { key: string; on: boolean }) => settingsApi.setFlag(key, on),
    onSuccess: async () => {
      toast('Flag updated', 'ok');
      await qc.invalidateQueries({ queryKey: ['feature-flags'] });
    },
    onError: (err: unknown) => toast(errMsg(err, 'Update failed'), 'danger'),
  });
}

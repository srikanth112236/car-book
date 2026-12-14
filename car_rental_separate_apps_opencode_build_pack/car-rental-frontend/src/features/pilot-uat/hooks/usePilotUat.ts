import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { pilotUatApi, type PilotSignoffInput } from '@/features/pilot-uat/api/pilotUat.api';
import { useToast } from '@/shared/components/feedback/Toast';
import { ApiError } from '@/lib/api-client';

function errMsg(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

export function usePilotUatStatus(pilotId?: string) {
  return useQuery({
    queryKey: ['pilot-uat', pilotId ?? 'default'],
    queryFn: () => pilotUatApi.status(pilotId),
  });
}

export function useSignPilotUat(pilotId?: string) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: PilotSignoffInput) => pilotUatApi.sign(input),
    onSuccess: async () => {
      toast('Pilot UAT sign-off recorded', 'ok');
      await qc.invalidateQueries({ queryKey: ['pilot-uat', pilotId ?? 'default'] });
    },
    onError: (error: unknown) => toast(errMsg(error, 'Could not record sign-off'), 'danger'),
  });
}

export function useRevokePilotUat(pilotId?: string) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      pilotUatApi.revoke(id, reason, pilotId),
    onSuccess: async () => {
      toast('Pilot UAT signature revoked', 'ok');
      await qc.invalidateQueries({ queryKey: ['pilot-uat', pilotId ?? 'default'] });
    },
    onError: (error: unknown) => toast(errMsg(error, 'Could not revoke signature'), 'danger'),
  });
}

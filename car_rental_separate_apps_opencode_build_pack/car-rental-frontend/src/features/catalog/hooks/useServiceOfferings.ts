import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api-client';
import { useToast } from '@/shared/components/feedback/Toast';
import {
  serviceOfferingsApi,
  type ServiceOfferingInput,
  type ServiceOfferingsResponse,
} from '../api/service-offerings.api';

export const SERVICE_OFFERINGS_QUERY_KEY = ['service-offerings'] as const;

export function useServiceOfferings() {
  return useQuery({
    queryKey: SERVICE_OFFERINGS_QUERY_KEY,
    queryFn: serviceOfferingsApi.list,
    staleTime: 30_000,
  });
}

export function useSaveServiceOfferings() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (offerings: ServiceOfferingInput[]) => serviceOfferingsApi.saveAll(offerings),
    onSuccess: async (data: ServiceOfferingsResponse) => {
      qc.setQueryData(SERVICE_OFFERINGS_QUERY_KEY, data);
      toast('Services & pricing saved', 'ok');
      await qc.invalidateQueries({ queryKey: SERVICE_OFFERINGS_QUERY_KEY });
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Save failed', 'danger'),
  });
}

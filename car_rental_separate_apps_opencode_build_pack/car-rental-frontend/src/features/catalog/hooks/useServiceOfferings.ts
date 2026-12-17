import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/lib/api-client';
import { useToast } from '@/shared/components/feedback/Toast';
import {
  serviceOfferingsApi,
  type CustomOfferingInput,
  type ServiceOfferingInput,
  type ServiceOfferingPatch,
  type ServiceOfferingsResponse,
  type TripTypeInput,
} from '../api/service-offerings.api';

export const SERVICE_OFFERINGS_QUERY_KEY = ['service-offerings'] as const;

export function useServiceOfferings() {
  return useQuery({
    queryKey: SERVICE_OFFERINGS_QUERY_KEY,
    queryFn: serviceOfferingsApi.list,
    staleTime: 30_000,
  });
}

function useCatalogueMutation<TVars>(
  mutationFn: (vars: TVars) => Promise<ServiceOfferingsResponse>,
  successMessage: string,
) {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async (data: ServiceOfferingsResponse) => {
      qc.setQueryData(SERVICE_OFFERINGS_QUERY_KEY, data);
      toast(successMessage, 'ok');
      await qc.invalidateQueries({ queryKey: SERVICE_OFFERINGS_QUERY_KEY });
    },
    onError: (err: unknown) => toast(err instanceof ApiError ? err.message : 'Save failed', 'danger'),
  });
}

export function useSaveServiceOfferings() {
  return useCatalogueMutation<ServiceOfferingInput[]>(
    (offerings) => serviceOfferingsApi.saveAll(offerings),
    'Services & pricing saved',
  );
}

export function useUpdateServiceOffering() {
  return useCatalogueMutation<{ rentalModel: string; patch: ServiceOfferingPatch }>(
    ({ rentalModel, patch }) => serviceOfferingsApi.update(rentalModel, patch),
    'Service updated',
  );
}

export function useCreateCustomOffering() {
  return useCatalogueMutation<CustomOfferingInput>(
    (input) => serviceOfferingsApi.createCustom(input),
    'Custom service added',
  );
}

export function useDeleteCustomOffering() {
  return useCatalogueMutation<string>(
    (rentalModel) => serviceOfferingsApi.removeCustom(rentalModel),
    'Custom service removed',
  );
}

export function useCreateTripType() {
  return useCatalogueMutation<TripTypeInput>(
    (input) => serviceOfferingsApi.createTripType(input),
    'Trip type added',
  );
}

export function useUpdateTripType() {
  return useCatalogueMutation<{ code: string; input: Partial<TripTypeInput> }>(
    ({ code, input }) => serviceOfferingsApi.updateTripType(code, input),
    'Trip type updated',
  );
}

export function useDeleteTripType() {
  return useCatalogueMutation<string>(
    (code) => serviceOfferingsApi.removeTripType(code),
    'Trip type removed',
  );
}

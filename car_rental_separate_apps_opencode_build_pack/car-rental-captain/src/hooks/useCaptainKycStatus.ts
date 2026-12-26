import { useQuery } from '@tanstack/react-query';
import { getCaptainKycStatus } from '../lib/kyc-api';

export const CAPTAIN_KYC_STATUS_QUERY_KEY = ['captain-kyc-status'] as const;

export function useCaptainKycStatus() {
  return useQuery({
    queryKey: [...CAPTAIN_KYC_STATUS_QUERY_KEY],
    queryFn: getCaptainKycStatus,
    staleTime: 0,
    refetchOnMount: 'always',
  });
}

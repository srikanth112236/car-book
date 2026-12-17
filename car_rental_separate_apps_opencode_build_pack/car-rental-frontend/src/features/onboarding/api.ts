import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import {
  ASSET_CLASS_OPTIONS,
  RENTAL_MODEL_OPTIONS,
  assetClassOnboardingLabel,
} from '@/features/catalog/taxonomy';

export { ASSET_CLASS_OPTIONS, RENTAL_MODEL_OPTIONS };

export const ONBOARDING_QUERY_KEY = ['onboarding', 'state'] as const;

export type OnboardingTeamInvite = {
  name: string;
  email: string;
  role: string;
  tempPassword?: string;
  inviteUrl?: string;
};

export type OnboardingState = {
  completed: boolean;
  completedAt?: string | null;
  skipped: boolean;
  step: number;
  draft: Record<string, any>;
  checklist: Record<string, any>;
  splashSeen: boolean;
  tenantStatus: string;
  nextRoute: string;
  business?: Record<string, any>;
  branch?: Record<string, any> | null;
  counts?: { vehicles: number; packages: number; teamMembers: number; vehiclesMissingPapers?: number };
};

export type OnboardingCompleteResponse = {
  success: boolean;
  alreadyCompleted?: boolean;
  state: OnboardingState;
  summary: {
    branchId?: string;
    vehiclesCreated: number;
    vehiclesExisting?: number;
    vehiclesMissingPapers?: number;
    packagesCreated: number;
    packagesExisting?: number;
    teamInvites: OnboardingTeamInvite[];
    enabledAssetClasses?: string[];
    rentalModels?: string[];
    offerings?: { total: number; enabled: number; enabledModels: string[] };
  };
};

export const onboardingApi = {
  state: () => api<OnboardingState>('/onboarding/state'),
  saveDraft: (body: { step?: number; data?: Record<string, any>; skipped?: boolean }) =>
    api<OnboardingState>('/onboarding/draft', { method: 'PATCH', body }),
  skip: () => api<OnboardingState>('/onboarding/skip', { method: 'POST' }),
  complete: (payload: Record<string, any>) =>
    api<OnboardingCompleteResponse>('/onboarding/complete', { method: 'POST', body: payload }),
  splashSeen: () => api<{ success: boolean; state: OnboardingState }>('/onboarding/splash-seen', { method: 'POST' }),
};

export function useOnboardingState(enabled = true) {
  return useQuery({
    queryKey: ONBOARDING_QUERY_KEY,
    queryFn: onboardingApi.state,
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}

export const TEAM_ROLE_OPTIONS = [
  { value: 'branchManager', label: 'Branch Manager' },
  { value: 'fleetManager', label: 'Fleet Manager' },
  { value: 'bookingAgent', label: 'Booking Agent' },
  { value: 'dispatcher', label: 'Dispatcher' },
  { value: 'accountant', label: 'Accountant' },
  { value: 'financeManager', label: 'Finance Manager' },
  { value: 'salesExecutive', label: 'Sales Executive' },
] as const;

export const PACKAGE_CATEGORY_OPTIONS = ['Hatchback', 'Sedan', 'SUV', 'Luxury', 'Tempo', 'Bus', 'Bike', 'Truck', 'Other'];
export const FUEL_POLICY_OPTIONS = ['Same to Same', 'Full to Full', 'Half to Half', 'Electric charge'];
export const PAYMENT_METHOD_OPTIONS = ['Cash', 'UPI', 'Card', 'Bank Transfer', 'Online Payment'];

export function assetClassLabel(code: string): string {
  return assetClassOnboardingLabel(code);
}

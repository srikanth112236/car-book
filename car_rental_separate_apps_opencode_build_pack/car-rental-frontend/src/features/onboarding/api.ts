import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';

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
  counts?: { vehicles: number; packages: number; teamMembers: number };
};

export type OnboardingCompleteResponse = {
  success: boolean;
  alreadyCompleted?: boolean;
  state: OnboardingState;
  summary: {
    branchId?: string;
    vehiclesCreated: number;
    vehiclesExisting?: number;
    packagesCreated: number;
    packagesExisting?: number;
    teamInvites: OnboardingTeamInvite[];
    enabledAssetClasses?: string[];
    rentalModels?: string[];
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

export const ASSET_CLASS_OPTIONS = [
  { code: 'car', label: 'Cars & SUVs', hint: 'Hatchbacks, sedans, SUVs, luxury cars' },
  { code: 'bike', label: 'Bikes & Scooters', hint: 'Motorcycles and scooters' },
  { code: 'threeWheeler', label: 'Autos', hint: 'Auto rickshaws and three-wheelers' },
  { code: 'tempo', label: 'Tempo & Traveller', hint: 'Passenger vans' },
  { code: 'bus', label: 'Buses & Coaches', hint: 'Staff and tourist buses' },
  { code: 'truck', label: 'Trucks', hint: 'Light and heavy commercial vehicles' },
  { code: 'trailer', label: 'Trailers', hint: 'Trailer units' },
  { code: 'jcb', label: 'JCB & Excavators', hint: 'Construction equipment' },
  { code: 'crane', label: 'Cranes', hint: 'Lifting equipment' },
  { code: 'equipment', label: 'Other Equipment', hint: 'Specialised machinery' },
] as const;

export const RENTAL_MODEL_OPTIONS = [
  { code: 'selfDrive', label: 'Self-drive rentals', hint: 'Customers drive themselves' },
  { code: 'chauffeur', label: 'Chauffeur-driven', hint: 'Rentals with a professional driver' },
  { code: 'outstation', label: 'Outstation trips', hint: 'One-way and round trips outside the city' },
  { code: 'airportTransfer', label: 'Airport transfers', hint: 'Pickups and drops with meet & greet' },
  { code: 'monthlySubscription', label: 'Monthly subscription', hint: 'Car-as-a-Service monthly plans' },
  { code: 'corporate', label: 'Corporate & employee transport', hint: 'Monthly billing for companies' },
  { code: 'wedding', label: 'Wedding & events', hint: 'Decorated cars and guest transport' },
  { code: 'tourPackage', label: 'Tour packages', hint: 'Multi-day travel itineraries' },
  { code: 'busStaff', label: 'Bus & staff transport', hint: 'Daily staff routes and shuttle services' },
  { code: 'other', label: 'Other services', hint: 'Anything else you offer' },
] as const;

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
  return ASSET_CLASS_OPTIONS.find((option) => option.code === code)?.label || code;
}

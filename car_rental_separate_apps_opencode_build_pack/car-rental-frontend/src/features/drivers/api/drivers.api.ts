import { api } from '@/lib/api-client';
import type { Driver } from '@/features/drivers/types';

export interface CreateDriverInput {
  name: string;
  phone: string;
  email?: string;
  dob?: string;
  gender?: string;
  address?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  branchId?: string;
  branchIds?: string[];
  city?: string;
  licenseNumber?: string;
  licenseType?: string;
  licenseExpiry?: string;
  drivingExperienceYears?: number;
  preferredShift?: string;
  aadhaarNumber?: string;
  policeVerificationStatus?: string;
  policeVerificationRef?: string;
  backgroundCheckStatus?: string;
  status?: string;
  payStructure?: string;
  baseSalary?: number;
  hourlyRate?: number;
  bankAccountNumber?: string;
  ifscCode?: string;
  notes?: string;
}

export const driversApi = {
  list: (status?: string, branchId?: string) => {
    const p = new URLSearchParams();
    if (status) p.set('status', status);
    if (branchId && branchId !== 'all') p.set('branchId', branchId);
    const q = p.toString();
    return api<Driver[]>(`/drivers${q ? `?${q}` : ''}`);
  },
  getById: (id: string) => api<Driver>(`/drivers/${id}`),
  eligible: (branchId?: string) =>
    api<Driver[]>(`/drivers/eligible${branchId ? `?branchId=${branchId}` : ''}`),
  create: (input: CreateDriverInput) =>
    api<{
      success?: boolean;
      driver?: Driver;
      credentials?: { username: string; temporaryPassword: string; phone: string; loginUrl: string };
    } & Driver>('/drivers', { method: 'POST', body: input }),
  update: (id: string, input: Partial<CreateDriverInput>) => api<Driver>(`/drivers/${id}`, { method: 'PATCH', body: input }),
  setStatus: (id: string, status: string) =>
    api<Driver>(`/drivers/${id}/status`, { method: 'PATCH', body: { status } }),
  delete: (id: string) => api<{ success: boolean }>(`/drivers/${id}/delete`, { method: 'POST' }),
};

export interface Ride {
  _id: string;
  rideNumber: string;
  bookingId: string;
  driverId?: string;
  vehicleId?: string;
  status: string;
  otp?: string;
  scheduledPickup?: string;
}

export const ridesApi = {
  create: (input: { bookingId: string; driverId?: string; vehicleId?: string }) =>
    api<Ride>('/rides', { method: 'POST', body: input }),
  getByBooking: (bookingId: string) =>
    api<Ride | null>(`/rides/by-booking/${bookingId}`),
  action: (id: string, input: Record<string, unknown>) =>
    api<Ride>(`/rides/${id}/action`, { method: 'POST', body: input }),
};

export const dispatchApi = {
  board: () =>
    api<{ success: boolean; data: Record<string, import('@/features/operations/types').DispatchItem[]> }>(
      '/dispatch/board',
    ),
};

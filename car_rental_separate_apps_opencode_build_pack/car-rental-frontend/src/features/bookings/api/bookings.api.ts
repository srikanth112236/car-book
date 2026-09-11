import { api } from '@/lib/api-client';
import type { Booking, Paged, Quote, RentalPackage } from '@/features/bookings/types';

export interface QuoteInput {
  customerId?: string;
  leadId?: string;
  branchId?: string;
  trip: Record<string, unknown>;
  vehicleCategory: string;
  packageId?: string;
  estimatedKm?: number;
  estimatedHours?: number;
  driverCharge?: number;
  withDriver?: boolean;
  driverDays?: number;
  toll?: number;
  parking?: number;
  airportFee?: number;
  nightCharge?: number;
  discount?: number;
  taxRate?: number;
  validityUntil?: string;
}

export interface BookingInput {
  bookingType: string;
  trip: Record<string, unknown>;
  customerId?: string;
  leadId?: string;
  quoteId?: string;
  branchId?: string;
  packageId?: string;
  vehicleId?: string;
  driverId?: string;
  withDriver: boolean;
  force?: boolean;
  estimatedKm?: number;
  estimatedHours?: number;
  discount?: number;
  taxRate?: number;
  scheduledAt?: string;
  notes?: string;
}

export const packagesApi = {
  list: (branchId?: string) =>
    api<RentalPackage[]>(`/packages${branchId && branchId !== 'all' ? `?branchId=${branchId}` : ''}`),
  listAll: (branchId?: string) =>
    api<RentalPackage[]>(`/packages/all${branchId && branchId !== 'all' ? `?branchId=${branchId}` : ''}`),
  create: (input: {
    name: string;
    vehicleCategory: string;
    tripType?: string;
    hours: number;
    km: number;
    basePrice: number;
    extraKmRate: number;
    extraHourRate: number;
    driverAllowance?: number;
    driverPerDay?: number;
  }) => api<RentalPackage>('/packages', { method: 'POST', body: input }),
  update: (id: string, patch: Partial<RentalPackage> & { active?: boolean }) =>
    api<RentalPackage>(`/packages/${id}`, { method: 'PATCH', body: patch }),
  remove: (id: string) => api<{ success: boolean }>(`/packages/${id}`, { method: 'DELETE' }),
};

export const quotesApi = {
  list: (branchId?: string) =>
    api<Quote[]>(`/quotes${branchId && branchId !== 'all' ? `?branchId=${branchId}` : ''}`),
  get: (id: string) => api<Quote>(`/quotes/${id}`),
  create: (input: QuoteInput) => api<Quote>('/quotes', { method: 'POST', body: input }),
  setStatus: (id: string, status: string) =>
    api<Quote>(`/quotes/${id}`, { method: 'PATCH', body: { status } }),
  sendEmail: (id: string, email?: string) =>
    api<{ success: boolean; message: string; sentTo: string }>(`/quotes/${id}/email`, { method: 'POST', body: { email } }),
  getPublic: (id: string) => api<Quote>(`/quotes/public/${id}`),
  customerRespond: (id: string, action: 'accept' | 'reject', feedback?: string) =>
    api<{ success: boolean; message: string; status: string }>(`/quotes/public/${id}/respond`, { method: 'POST', body: { action, feedback } }),
};

export const QUOTE_TRANSITIONS: Record<string, string[]> = {
  Draft: ['Sent', 'Expired'],
  Sent: ['Accepted', 'Rejected', 'Expired'],
  Accepted: ['Expired'],
  Rejected: [],
  Expired: [],
  Converted: [],
};

export interface BookingFilters {
  status?: string;
  customerId?: string;
  branchId?: string;
  leadId?: string;
  leadIds?: string[];
  page: number;
}

export const bookingsApi = {
  list: (f: BookingFilters) => {
    const p = new URLSearchParams({ page: String(f.page), limit: '20' });
    if (f.status) p.set('status', f.status);
    if (f.customerId) p.set('customerId', f.customerId);
    if (f.branchId) p.set('branchId', f.branchId);
    if (f.leadId) p.set('leadId', f.leadId);
    if (f.leadIds && f.leadIds.length > 0) p.set('leadIds', f.leadIds.join(','));
    return api<Paged<Booking>>(`/bookings?${p.toString()}`);
  },
  all: (status?: string, branchId?: string, leadId?: string, leadIds?: string[]) => {
    const p = new URLSearchParams({ page: '1', limit: '200' });
    if (status) p.set('status', status);
    if (branchId && branchId !== 'all') p.set('branchId', branchId);
    if (leadId) p.set('leadId', leadId);
    if (leadIds && leadIds.length > 0) p.set('leadIds', leadIds.join(','));
    return api<Paged<Booking>>(`/bookings?${p.toString()}`);
  },
  get: (id: string) => api<Booking>(`/bookings/${id}`),
  create: (input: BookingInput) => api<Booking>('/bookings', { method: 'POST', body: input }),
  transition: (id: string, to: string, reason?: string) =>
    api<Booking>(`/bookings/${id}/transition`, { method: 'POST', body: { to, reason } }),
  assign: (id: string, patch: { vehicleId?: string; driverId?: string; force?: boolean }) =>
    api<Booking>(`/bookings/${id}/assign`, { method: 'PATCH', body: patch }),
  checkAvailability: (params: { vehicleId?: string; driverId?: string; scheduledAt?: string; estimatedHours?: number }) => {
    const p = new URLSearchParams();
    if (params.vehicleId) p.set('vehicleId', params.vehicleId);
    if (params.driverId) p.set('driverId', params.driverId);
    if (params.scheduledAt) p.set('scheduledAt', params.scheduledAt);
    if (params.estimatedHours) p.set('estimatedHours', String(params.estimatedHours));
    return api<{ available: boolean; conflicts: { resource: string; message: string; bookingNumber?: string; bookingId?: string }[]; window?: { start: string; end: string } }>(
      `/availability/check?${p.toString()}`,
    );
  },
  getAvailabilityDashboard: (params: { from: string; to: string; branchId?: string }) => {
    const p = new URLSearchParams();
    p.set('from', params.from);
    p.set('to', params.to);
    if (params.branchId) p.set('branchId', params.branchId);
    return api<any>(`/availability/dashboard?${p.toString()}`);
  },
};

export const pricingApi = {
  validateCoupon: (input: { code: string; amount: number; customerId?: string; vehicleCategory?: string; packageId?: string }) =>
    api<{ eligible: boolean; reason: string; discount: number; total: number }>('/discounts/validate', {
      method: 'POST',
      body: input,
    }),
  redeem: (input: { customerId: string; points: number; bookingTotal: number; bookingId?: string }) =>
    api<{ value: number; finalTotal: number }>('/rewards/redeem', { method: 'POST', body: input }),
  recordPayment: (input: { bookingId: string; amount: number; method: string; idempotencyKey?: string }) =>
    api<{ _id: string; paymentNumber: string }>(`/payments`, { method: 'POST', body: input }),
};

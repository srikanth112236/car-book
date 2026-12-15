import { api } from '@/lib/api-client';

export interface RelayHub {
  _id: string;
  companyId: string;
  name: string;
  code: string;
  branchId?: string;
  city?: string;
  state?: string;
  address: string;
  contactName?: string;
  contactPhone?: string;
  bufferMinutes: number;
  active: boolean;
  notes?: string;
}

export interface RelayLeg {
  _id: string;
  companyId: string;
  bookingId: string;
  bookingNumber: string;
  branchId?: string;
  sequence: number;
  legNumber: number;
  fromHubId?: string;
  fromHub?: Record<string, any>;
  toHubId?: string;
  toHub?: Record<string, any>;
  pickupAddress: string;
  dropoffAddress: string;
  scheduledAt: string;
  estimatedHours: number;
  estimatedKm: number;
  vehicleId?: string;
  driverId?: string;
  vehicle?: {
    id?: string;
    registrationNumber?: string;
    name?: string;
    assetClass?: string;
    status?: string;
  } | null;
  driver?: { id?: string; name?: string; phone?: string; rating?: number; status?: string } | null;
  status: string;
  fareShare: number;
  currency?: string;
  pickupQrToken?: string;
  dropoffQrToken?: string;
  pickupVerifiedAt?: string | null;
  dropoffVerifiedAt?: string | null;
  handover?: Record<string, any>;
  trackingTokenExpiresAt?: string;
  trackingToken?: string;
  trackingPath?: string;
  trackingExpiresAt?: string;
  settlement?: {
    customerFareShare?: number;
    driverPayable?: number;
    status?: string;
    settledAt?: string;
  };
  escalation?: {
    status?: string;
    reason?: string;
    category?: string;
    openedAt?: string;
    resolvedAt?: string;
    resolution?: string;
    replacementLegId?: string;
  };
  replacedLegId?: string;
  replacedByLegId?: string;
  replacesLegNumber?: number;
  replacementReason?: string;
  notes?: string;
  startedAt?: string;
  completedAt?: string;
}

export interface RelayJourneyResponse {
  success: boolean;
  booking: any;
  relay?: any;
  legs: RelayLeg[];
}

export interface CreateRelayJourneyInput {
  branchId?: string;
  customerId?: string;
  packageId?: string;
  rateCardId?: string;
  assetClass?: string;
  notes?: string;
  handoffBufferMinutes?: number;
  estimatedKm?: number;
  estimatedHours?: number;
  legs: Array<{
    fromHubId?: string;
    toHubId?: string;
    pickupAddress?: string;
    dropoffAddress?: string;
    scheduledAt: string;
    estimatedHours: number;
    estimatedKm?: number;
    notes?: string;
  }>;
}

export const relayApi = {
  listHubs: (params: { active?: boolean; search?: string } = {}) => {
    const p = new URLSearchParams();
    if (params.active !== undefined) p.set('active', String(params.active));
    if (params.search) p.set('search', params.search);
    const qs = p.toString();
    return api<{ success: boolean; data: RelayHub[] }>(`/relay-hubs${qs ? `?${qs}` : ''}`);
  },
  createHub: (input: {
    name: string;
    code: string;
    city?: string;
    state?: string;
    address: string;
    bufferMinutes?: number;
    contactName?: string;
    contactPhone?: string;
    notes?: string;
  }) => api<{ success: boolean; data: RelayHub }>('/relay-hubs', { method: 'POST', body: input }),
  updateHub: (id: string, patch: Partial<RelayHub>) =>
    api<{ success: boolean; data: RelayHub }>(`/relay-hubs/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: patch,
    }),
  disableHub: (id: string) =>
    api<{ success: boolean }>(`/relay-hubs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listJourneys: (params: { page?: number; limit?: number; status?: string; branchId?: string; search?: string } = {}) => {
    const p = new URLSearchParams();
    if (params.page) p.set('page', String(params.page));
    if (params.limit) p.set('limit', String(params.limit));
    if (params.status) p.set('status', params.status);
    if (params.branchId) p.set('branchId', params.branchId);
    if (params.search) p.set('search', params.search);
    const qs = p.toString();
    return api<{ success: boolean; data: any[]; meta: { total: number; page: number; limit: number; pages: number } }>(
      `/relay-bookings${qs ? `?${qs}` : ''}`,
    );
  },
  getJourney: (bookingId: string) =>
    api<RelayJourneyResponse>(`/relay-bookings/${encodeURIComponent(bookingId)}`),
  createJourney: (input: CreateRelayJourneyInput) =>
    api<RelayJourneyResponse>('/relay-bookings', { method: 'POST', body: input }),
  cancelJourney: (bookingId: string, reason?: string) =>
    api<RelayJourneyResponse>(`/relay-bookings/${encodeURIComponent(bookingId)}/cancel`, {
      method: 'POST',
      body: { reason },
    }),
  assignmentOptions: (bookingId: string) =>
    api<{
      vehicles: any[];
      drivers: any[];
    }>(`/bookings/${encodeURIComponent(bookingId)}/assignment-options`),
  assignLeg: (legId: string, input: { vehicleId?: string; driverId?: string; force?: boolean }) =>
    api<{ success: boolean; leg: RelayLeg; booking: any }>(
      `/relay-legs/${encodeURIComponent(legId)}/assign`,
      { method: 'POST', body: input },
    ),
  transitionLeg: (legId: string, to: string, reason?: string, note?: string) =>
    api<{ success: boolean; leg: RelayLeg; booking: any }>(
      `/relay-legs/${encodeURIComponent(legId)}/transition`,
      { method: 'POST', body: { to, reason, note } },
    ),
  escalateLeg: (legId: string, input: { reason: string; category?: string; note?: string }) =>
    api<{ success: boolean; leg: RelayLeg; booking: any }>(
      `/relay-legs/${encodeURIComponent(legId)}/escalate`,
      { method: 'POST', body: input },
    ),
  verifyQr: (legId: string, type: 'pickup' | 'dropoff', token: string, note?: string) =>
    api<{ success: boolean; alreadyVerified?: boolean; leg: RelayLeg }>(
      `/relay-legs/${encodeURIComponent(legId)}/qr-verify`,
      { method: 'POST', body: { type, token, note } },
    ),
  replaceLeg: (
    legId: string,
    input: {
      reason: string;
      scheduledAt?: string;
      estimatedHours?: number;
      estimatedKm?: number;
      pickupAddress?: string;
      dropoffAddress?: string;
      notes?: string;
    },
  ) =>
    api<{ success: boolean; leg: RelayLeg; replacedLeg: RelayLeg; booking: any }>(
      `/relay-legs/${encodeURIComponent(legId)}/replace`,
      { method: 'POST', body: input },
    ),
  issueTrackingToken: (legId: string) =>
    api<{ success: boolean; legId: string; token: string; path: string; expiresAt: string }>(
      `/relay-legs/${encodeURIComponent(legId)}/tracking-token`,
      { method: 'POST', body: {} },
    ),
  settleLeg: (legId: string, input: { driverPayable?: number; note?: string } = {}) =>
    api<{ success: boolean; alreadySettled?: boolean; leg: RelayLeg }>(
      `/relay-legs/${encodeURIComponent(legId)}/settle`,
      { method: 'POST', body: input },
    ),
};

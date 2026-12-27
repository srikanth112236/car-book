import { api } from '@/lib/api-client';

export interface RideZoneView {
  zoneId: string;
  name: string;
  city: string;
  tier: string;
  pincodes: string[];
  polygonGeoJson?: Record<string, any>;
  bbox?: Record<string, any>;
  maxRoadKm?: number;
  enabledVehicleClasses: string[];
  paymentMethods: string[];
  serviceHours?: Record<string, any>;
  supportCoverageWindow?: Record<string, any>;
  fallbackDistanceAllowed?: boolean;
  permitFlags?: Record<string, any>;
  launchConfig?: Record<string, any>;
  cancellationPolicy?: Record<string, any>;
  commissionRuleRef?: string;
  minimumSupply?: Record<string, any>;
  active: boolean;
  rateCardCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface RideZoneTenantSummary {
  companyId: string;
  zoneCount: number;
  activeCount: number;
}

export interface RideZoneUpsertPayload {
  name?: string;
  city?: string;
  tier?: string;
  pincodes?: string[];
  polygonGeoJson?: Record<string, any>;
  maxRoadKm?: number;
  enabledVehicleClasses?: string[];
  paymentMethods?: string[];
  serviceHours?: Record<string, any>;
  supportCoverageWindow?: Record<string, any>;
  fallbackDistanceAllowed?: boolean;
  permitFlags?: Record<string, any>;
  launchConfig?: Record<string, any>;
  cancellationPolicy?: Record<string, any>;
  commissionRuleRef?: string;
  minimumSupply?: Record<string, any>;
  active?: boolean;
}

export interface RideZoneBulkPincodesPayload {
  pincodes: string[];
  mode?: 'add' | 'remove';
  dryRun?: boolean;
  onConflict?: 'skip' | 'block';
  allowEmpty?: boolean;
}

export interface RideZoneBulkPincodesResult {
  zoneId: string;
  zoneName: string;
  mode: 'add' | 'remove';
  dryRun: boolean;
  onConflict: 'skip' | 'block';
  added: string[];
  removed: string[];
  alreadyPresent: string[];
  notPresent: string[];
  invalid: string[];
  conflicts: Array<{ pincode: string; zoneId: string; zoneName: string }>;
  missingCentroid: string[];
  warning: string | null;
  totalPincodes: number;
}

export interface RideRateCardView {
  rateCardId: string;
  version: number;
  zoneId?: string;
  cityTier?: string;
  vehicleClass: string;
  currency?: string;
  effectiveFrom?: string;
  effectiveTo?: string;
  baseFarePaise: number;
  includedKm?: number;
  perKmPaise: number;
  perMinPaise?: number;
  minFarePaise: number;
  nightWindow?: Record<string, any>;
  nightMultiplierBps?: number;
  waitingFreeMinutes?: number;
  waitingPerMinPaise?: number;
  freePickupKm?: number;
  pickupPerKmPaise?: number;
  platformFeePaise?: number;
  taxPct?: number;
  active: boolean;
}

export interface RideRateCardUpsertPayload {
  rateCardId?: string;
  zoneId?: string;
  cityTier?: string;
  vehicleClass?: string;
  effectiveFrom?: string;
  effectiveTo?: string;
  baseFarePaise?: number;
  includedKm?: number;
  perKmPaise?: number;
  perMinPaise?: number;
  minFarePaise?: number;
  nightWindow?: Record<string, any>;
  nightMultiplierBps?: number;
  waitingFreeMinutes?: number;
  waitingPerMinPaise?: number;
  freePickupKm?: number;
  pickupPerKmPaise?: number;
  platformFeePaise?: number;
  taxPct?: number;
  active?: boolean;
}

export interface RidePassAdminConfigView {
  source: 'environment';
  editable: boolean;
  featureFlag: string;
  passEnabled: boolean;
  ridesEnabled: boolean;
  plan: Record<string, any>;
  defaults: Record<string, any>;
  envKeys: Record<string, any>;
  bounds: Record<string, any>;
  disclosure: string;
}

export function newRidesConfigIdempotencyKey(prefix = 'rides-config'): string {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`.slice(0, 128);
}

function withQuery(path: string, params: Record<string, string | undefined>): string {
  const query = Object.entries(params)
    .filter(([, value]) => value !== undefined && String(value).trim() !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&');
  return query ? `${path}?${query}` : path;
}

export function validateRideZoneCreatePayload(
  payload: RideZoneUpsertPayload,
): { ok: boolean; error?: string } {
  const name = String(payload?.name ?? '').trim();
  const city = String(payload?.city ?? '').trim();
  const tier = String(payload?.tier ?? '').trim();
  const pincodes = Array.isArray(payload?.pincodes) ? payload.pincodes : [];
  if (name.length < 2 || name.length > 120) return { ok: false, error: 'Zone name is required (2-120 characters)' };
  if (city.length < 2 || city.length > 80) return { ok: false, error: 'City is required (2-80 characters)' };
  if (!['tier_1', 'tier_2', 'tier_3'].includes(tier)) {
    return { ok: false, error: 'Choose tier_1, tier_2 or tier_3' };
  }
  if (pincodes.length === 0) return { ok: false, error: 'Enter at least one 6-digit pincode' };
  if (pincodes.some((pin) => !/^[1-9][0-9]{5}$/.test(String(pin)))) {
    return { ok: false, error: 'Pincodes must be valid 6-digit Indian PINs' };
  }
  const classes = Array.isArray(payload?.enabledVehicleClasses) ? payload.enabledVehicleClasses : [];
  if (classes.length === 0) return { ok: false, error: 'Enable at least one vehicle class' };
  const payments = Array.isArray(payload?.paymentMethods) ? payload.paymentMethods : [];
  if (payments.length === 0) return { ok: false, error: 'Enable at least one payment method' };
  if (payload.maxRoadKm !== undefined && (!Number.isFinite(Number(payload.maxRoadKm)) || Number(payload.maxRoadKm) < 1)) {
    return { ok: false, error: 'Max road km must be a number >= 1' };
  }
  return { ok: true };
}

function tenantHeaders(companyId?: string): Record<string, string> {
  return companyId ? { 'x-company-id': companyId } : {};
}

export const ridesConfigApi = {
  listZoneTenants: () =>
    api<{ tenants: RideZoneTenantSummary[] }>('/admin/rides/zones/tenants'),

  listZones: (
    query: { active?: string; tier?: string; city?: string; pincode?: string; companyId?: string } = {},
  ) => {
    const url = withQuery('/admin/rides/zones', {
      active: query.active,
      tier: query.tier,
      city: query.city,
      pincode: query.pincode,
      companyId: query.companyId,
    });
    return query.companyId
      ? api<RideZoneView[]>(url, { headers: tenantHeaders(query.companyId) })
      : api<RideZoneView[]>(url);
  },

  getZone: (zoneId: string, companyId?: string) => {
    const url = withQuery(`/admin/rides/zones/${encodeURIComponent(zoneId)}`, { companyId });
    return companyId
      ? api<RideZoneView>(url, { headers: tenantHeaders(companyId) })
      : api<RideZoneView>(url);
  },

  createZone: (payload: RideZoneUpsertPayload, idempotencyKey: string, companyId?: string) =>
    api<RideZoneView>(withQuery('/admin/rides/zones', { companyId }), {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey, ...tenantHeaders(companyId) },
      body: payload,
    }),

  updateZone: (
    zoneId: string,
    payload: RideZoneUpsertPayload,
    idempotencyKey: string,
    companyId?: string,
  ) =>
    api<RideZoneView>(
      withQuery(`/admin/rides/zones/${encodeURIComponent(zoneId)}`, { companyId }),
      {
        method: 'PATCH',
        headers: { 'Idempotency-Key': idempotencyKey, ...tenantHeaders(companyId) },
        body: payload,
      },
    ),

  bulkUpdateZonePincodes: (
    zoneId: string,
    payload: RideZoneBulkPincodesPayload,
    idempotencyKey: string,
    companyId?: string,
  ) =>
    api<RideZoneBulkPincodesResult>(
      withQuery(`/admin/rides/zones/${encodeURIComponent(zoneId)}/pincodes/bulk`, { companyId }),
      {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey, ...tenantHeaders(companyId) },
        body: payload,
      },
    ),

  lookupPincodes: (q: string) =>
    api<{
      query: string;
      total: number;
      source: 'mongodb' | 'postalpincode' | 'none';
      pincodes: Array<{ pincode: string; city?: string; district?: string; state?: string }>;
    }>(withQuery('/admin/rides/zones/pincodes/lookup', { q })),

  listPincodeDirectory: (query: { q?: string; page?: number; limit?: number; companyId?: string } = {}) =>
    api<{
      page: number;
      limit: number;
      total: number;
      totalPages: number;
      query: string;
      suggestions: string[];
      items: Array<{
        pincode: string;
        city: string;
        district: string;
        state: string;
        lat: number;
        lng: number;
        precision: string;
        zones: Array<{ zoneId: string; name: string; active: boolean }>;
      }>;
    }>(
      withQuery('/admin/rides/zones/pincodes/directory', {
        q: query.q || undefined,
        page: String(query.page ?? 1),
        limit: String(query.limit ?? 40),
        companyId: query.companyId,
      }),
      { headers: tenantHeaders(query.companyId) },
    ),

  listZoneDemandRequests: (companyId?: string) =>
    api<{
      companyId: string;
      total: number;
      items: Array<{
        pincode: string;
        city?: string;
        requestCount: number;
        lastRequestedAt?: string;
        lat?: number;
        lng?: number;
      }>;
    }>(withQuery('/admin/rides/zones/demand-requests', { companyId }), {
      headers: tenantHeaders(companyId),
    }),

  listRateCards: (
    query: { zoneId?: string; cityTier?: string; vehicleClass?: string; active?: string; rateCardId?: string } = {},
  ) =>
    api<RideRateCardView[]>(
      withQuery('/admin/rides/rate-cards', {
        zoneId: query.zoneId,
        cityTier: query.cityTier,
        vehicleClass: query.vehicleClass,
        active: query.active,
        rateCardId: query.rateCardId,
      }),
    ),

  getRateCard: (rateCardId: string, version?: number) =>
    api<RideRateCardView>(
      withQuery(`/admin/rides/rate-cards/${encodeURIComponent(rateCardId)}`, {
        version: version !== undefined ? String(version) : undefined,
      }),
    ),

  createRateCard: (payload: RideRateCardUpsertPayload, idempotencyKey: string) =>
    api<RideRateCardView>('/admin/rides/rate-cards', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: payload,
    }),

  updateRateCard: (
    rateCardId: string,
    payload: RideRateCardUpsertPayload,
    idempotencyKey: string,
    version?: number,
  ) =>
    api<RideRateCardView>(
      withQuery(`/admin/rides/rate-cards/${encodeURIComponent(rateCardId)}`, {
        version: version !== undefined ? String(version) : undefined,
      }),
      {
        method: 'PATCH',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: payload,
      },
    ),

  getPassConfig: () => api<RidePassAdminConfigView>('/admin/rides/pass/config'),
};

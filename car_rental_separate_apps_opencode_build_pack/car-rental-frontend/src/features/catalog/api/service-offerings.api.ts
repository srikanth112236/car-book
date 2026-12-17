import { api } from '@/lib/api-client';
import type { AssetClassCode, BookingModeCode, RateUnit } from '../taxonomy';
import type { TripTypeDefinition } from '../tenant-catalog';

export interface ServiceOfferingDefaults {
  rateUnit: RateUnit;
  minUnits: number;
  includedKm: number;
  deposit: number;
  driverIncluded: boolean;
  driverPerDay: number;
  nightCharge: number;
  gstRate: number;
}

export interface ServiceOffering {
  /** Built-in code or tenant-defined code (e.g. `custom_drone-shows`). */
  rentalModel: string;
  label: string;
  hint: string;
  mode: BookingModeCode;
  /** True once the tenant has persisted a row; false when derived from settings. */
  configured: boolean;
  /** True for tenant-defined services. */
  custom?: boolean;
  enabled: boolean;
  assetClasses: AssetClassCode[];
  tripTypes: string[];
  tripTypeDetails?: TripTypeDefinition[];
  defaults: ServiceOfferingDefaults;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ServiceOfferingsResponse {
  offerings: ServiceOffering[];
  /** Built-in + tenant-defined trip types for the workspace. */
  tripTypes?: TripTypeDefinition[];
  summary: { total: number; enabled: number };
}

export interface ServiceOfferingPatch {
  enabled?: boolean;
  assetClasses?: AssetClassCode[];
  tripTypes?: string[];
  defaults?: Partial<ServiceOfferingDefaults>;
  /** Custom services only. */
  label?: string;
  hint?: string;
  mode?: BookingModeCode;
}

export type ServiceOfferingInput = { rentalModel: string } & ServiceOfferingPatch;

export interface CustomOfferingInput {
  label: string;
  hint?: string;
  mode?: BookingModeCode;
  enabled?: boolean;
  assetClasses: AssetClassCode[];
  tripTypes: string[];
  defaults?: Partial<ServiceOfferingDefaults>;
}

export interface CustomOfferingResponse extends ServiceOfferingsResponse {
  offering: ServiceOffering;
}

export interface TripTypeInput {
  label: string;
  shortLabel?: string;
}

export interface CustomTripTypeResponse extends ServiceOfferingsResponse {
  tripType: TripTypeDefinition;
}

export const serviceOfferingsApi = {
  list: () => api<ServiceOfferingsResponse>('/service-offerings'),
  saveAll: (offerings: ServiceOfferingInput[]) =>
    api<ServiceOfferingsResponse>('/service-offerings', { method: 'PUT', body: { offerings } }),
  update: (rentalModel: string, patch: ServiceOfferingPatch) =>
    api<ServiceOfferingsResponse>(`/service-offerings/${encodeURIComponent(rentalModel)}`, {
      method: 'PATCH',
      body: patch,
    }),
  createCustom: (input: CustomOfferingInput) =>
    api<CustomOfferingResponse>('/service-offerings/custom', { method: 'POST', body: input }),
  removeCustom: (rentalModel: string) =>
    api<ServiceOfferingsResponse>(`/service-offerings/custom/${encodeURIComponent(rentalModel)}`, {
      method: 'DELETE',
    }),
  createTripType: (input: TripTypeInput) =>
    api<CustomTripTypeResponse>('/service-offerings/trip-types', { method: 'POST', body: input }),
  updateTripType: (code: string, input: Partial<TripTypeInput>) =>
    api<ServiceOfferingsResponse>(`/service-offerings/trip-types/${encodeURIComponent(code)}`, {
      method: 'PATCH',
      body: input,
    }),
  removeTripType: (code: string) =>
    api<ServiceOfferingsResponse>(`/service-offerings/trip-types/${encodeURIComponent(code)}`, {
      method: 'DELETE',
    }),
};

import { api } from '@/lib/api-client';
import type { AssetClassCode, BookingModeCode, RateUnit, RentalModelCode, TripTypeCode } from '../taxonomy';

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
  rentalModel: RentalModelCode;
  label: string;
  hint: string;
  mode: BookingModeCode;
  /** True once the tenant has persisted a row; false when derived from settings. */
  configured: boolean;
  enabled: boolean;
  assetClasses: AssetClassCode[];
  tripTypes: TripTypeCode[];
  defaults: ServiceOfferingDefaults;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ServiceOfferingsResponse {
  offerings: ServiceOffering[];
  summary: { total: number; enabled: number };
}

export interface ServiceOfferingPatch {
  enabled?: boolean;
  assetClasses?: AssetClassCode[];
  tripTypes?: TripTypeCode[];
  defaults?: Partial<ServiceOfferingDefaults>;
}

export type ServiceOfferingInput = { rentalModel: RentalModelCode } & ServiceOfferingPatch;

export const serviceOfferingsApi = {
  list: () => api<ServiceOfferingsResponse>('/service-offerings'),
  saveAll: (offerings: ServiceOfferingInput[]) =>
    api<ServiceOfferingsResponse>('/service-offerings', { method: 'PUT', body: { offerings } }),
  update: (rentalModel: RentalModelCode, patch: ServiceOfferingPatch) =>
    api<ServiceOfferingsResponse>(`/service-offerings/${encodeURIComponent(rentalModel)}`, { method: 'PATCH', body: patch }),
};

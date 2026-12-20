export type DeliveryVehicleClass = '2W' | '3W' | 'TEMPO' | 'MINI_TRUCK' | 'TRUCK';

export type DeliveryParcelCategory =
  | 'documents'
  | 'small_parcel'
  | 'medium_parcel'
  | 'large_parcel'
  | 'food_safe'
  | 'fragile'
  | 'cold_chain'
  | 'other';

export interface DeliveryAddressInput {
  pincode: string;
  line1?: string;
  locality?: string;
  city?: string;
  state?: string;
  contactName?: string;
  contactPhone?: string;
}

export interface DeliveryParcelInput {
  category: DeliveryParcelCategory;
  description?: string;
  weightKg: number;
  dimensionsCm: { lengthCm: number; widthCm: number; heightCm: number };
  declaredValue?: number;
  fragile?: boolean;
  coldChain?: boolean;
  loadingHelp?: boolean;
  prohibitedAttestation: boolean;
}

export interface DeliveryContactInput {
  name: string;
  phone: string;
  email?: string;
}

export interface DeliveryServiceabilityRequest {
  pickup: DeliveryAddressInput;
  drop: DeliveryAddressInput;
  parcel: DeliveryParcelInput;
  pickupSlotAt?: string;
}

export interface DeliveryProhibitedCheck {
  allowed: boolean;
  flags: string[];
}

export interface DeliveryServiceabilityResult {
  serviceable: boolean;
  reasonCode?: string;
  distanceKm?: number;
  durationMin?: number;
  approximate: boolean;
  distanceSource: string;
  eligibleVehicleClasses: DeliveryVehicleClass[];
  prohibitedCheck: DeliveryProhibitedCheck;
  pickupZoneId?: string;
  dropZoneId?: string;
  addressConfidence?: number;
  etaMinMinutes?: number;
  etaMaxMinutes?: number;
}

export interface DeliveryQuoteRequest extends DeliveryServiceabilityRequest {
  vehicleClass: DeliveryVehicleClass;
}

export interface DeliveryQuoteLineItem {
  code: string;
  label: string;
  amount: number;
}

export interface DeliveryCancellationRule {
  stage: 'before_assign' | 'after_assign_before_pickup' | 'after_pickup';
  feeType: 'none' | 'flat' | 'percent_base' | 'not_allowed';
  feeValue?: number;
}

export interface DeliveryQuoteResult {
  quoteId: string;
  quoteToken: string;
  expiresAt: string;
  vehicleClass: DeliveryVehicleClass;
  distanceKm: number;
  durationMin: number;
  approximate: boolean;
  distanceSource: string;
  lineItems: DeliveryQuoteLineItem[];
  subtotal: number;
  taxPct: number;
  tax: number;
  total: number;
  cancellationSchedule: DeliveryCancellationRule[];
  insurance: { active: boolean; disclosure: string; declaredValue?: number };
  capacityFitConfirmed: boolean;
  riderPayoutPreview?: number;
}

export interface DeliveryBookRequest {
  quoteToken: string;
  contact: DeliveryContactInput;
  termsAccepted: true;
  paymentMode: 'prepaid';
  notes?: string;
}

export interface DeliveryPaymentSummary {
  intentId?: string;
  provider?: string;
  providerOrderId?: string;
  amount?: number;
  amountPaise?: number;
  currency?: string;
  mode?: string;
  status?: string;
  devMode?: boolean;
  live?: boolean;
  disclosure?: string;
}

export interface DeliveryBookingResult {
  jobId: string;
  jobNumber: string;
  status: string;
  quoteId: string;
  total: number;
  paymentStatus: string;
  pickupOtpRequired: boolean;
  dropOtpRequired: boolean;
  trackingToken: string;
  trackingUrl: string;
  createdAt: string;
  /** Additive honest payment disclosure returned by the booking API. */
  paymentDisclosure?: string;
  payment?: DeliveryPaymentSummary;
}

export interface DeliveryLookupRequest {
  reference: string;
  phone: string;
}

export interface DeliveryTrackingTimelineEntry {
  status: string;
  at: string;
  note?: string;
}

export interface DeliveryTrackingRider {
  name: string;
  rating?: number;
  vehicleClass: string;
  vehicleNumberMasked?: string;
  phoneMasked?: string;
}

export interface DeliveryTrackingLocation {
  lat: number;
  lng: number;
  heading?: number;
  accuracyM?: number;
  updatedAt: string;
  stale: boolean;
}

export interface DeliveryTrackingRoutePolyline {
  source: string;
  provider?: string;
  approximate: boolean;
  points: Array<{ lat: number; lng: number }>;
}

export interface DeliveryTrackingProofStage {
  stage: 'pickup' | 'drop';
  status: 'verified' | 'pending';
  otpVerified: boolean;
  photoCount?: number;
  hasSignature?: boolean;
  capturedAt?: string;
  arrivalVerified?: boolean;
  arrivalDistanceM?: number;
}

export interface DeliveryTrackingReceipt {
  jobNumber: string;
  total: number;
  currency: string;
  paymentMode: string;
  paymentStatus: string;
  deliveredAt?: string;
  paymentDisclosure?: string;
}

export interface DeliveryTrackingResult {
  jobId: string;
  jobNumber: string;
  status: string;
  rider?: DeliveryTrackingRider;
  riderLocation?: DeliveryTrackingLocation;
  pickupArea: string;
  dropArea: string;
  etaSec?: number;
  timeline: DeliveryTrackingTimelineEntry[];
  otpRequired: boolean;
  total?: number;
  pickupGeo?: { lat: number; lng: number };
  dropGeo?: { lat: number; lng: number };
  routePolyline?: DeliveryTrackingRoutePolyline;
  proofOfPickup?: DeliveryTrackingProofStage;
  proofOfDrop?: DeliveryTrackingProofStage;
  receipt?: DeliveryTrackingReceipt;
}

export interface DeliveryRealtimeEnvelope<T = Record<string, any>> {
  v: 1;
  id: string;
  type: string;
  room: string;
  stream: { type: 'job' | 'rider' | 'zone'; id: string };
  seq: number;
  ts: string;
  data: T;
}

export interface DeliveryTrackEventsResult {
  jobId: string;
  room: string;
  stream: { type: 'job'; id: string };
  fromSeq: number;
  latestSeq: number;
  earliestSeq?: number;
  truncated: boolean;
  events: DeliveryRealtimeEnvelope[];
  heartbeatIntervalMs: number;
  serverTime: string;
}

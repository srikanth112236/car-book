export interface RiderOfferView {
  offerId: string;
  jobId: string;
  pickupArea: string;
  dropArea: string;
  distanceKm: number;
  fare: number;
  earnings: number;
  weightKg: number;
  itemType: string;
  paymentMode: string;
  expiresAt: string;
  vehicleClass?: string;
  durationMin?: number;
  roadDistanceApproximate?: boolean;
  pickupZoneId?: string;
  dropZoneId?: string;
}

export interface RiderOfferAcceptView {
  assignmentId: string;
  jobId: string;
  leaseToken: string;
  leaseExpiresAt: string;
  status: string;
  pickupOtpHint: string;
}

export interface RiderJobActionAckView {
  ok: boolean;
  jobId: string;
  status: string;
  otpRequired?: boolean;
  etaSec?: number;
  message?: string;
}

export interface RiderJobDetailView {
  jobId: string;
  jobNumber: string;
  status: string;
  assignmentId?: string;
  leaseToken?: string;
  vehicleClass: string;
  distanceKm: number;
  pickupAddress?: string;
  dropAddress?: string;
  pickupOtpHint?: string;
  earnings?: number;
  scheduledAt?: string;
  itemCategory?: string;
  weightKg?: number;
  paymentMode?: string;
  pickupLat?: number;
  pickupLng?: number;
  dropLat?: number;
  dropLng?: number;
  pickupContactName?: string;
  pickupContactPhone?: string;
  dropContactName?: string;
  dropContactPhone?: string;
  itemDescription?: string;
  fragile?: boolean;
  coldChain?: boolean;
  loadingHelp?: boolean;
  declaredValue?: number;
  insuranceActive?: boolean;
  insuranceDisclosure?: string;
  total?: number;
  paymentDisclosure?: string;
  leaseExpiresAt?: string;
  assignmentStatus?: string;
  pickupOtpRequired?: boolean;
  dropOtpRequired?: boolean;
  pickupVerifiedAt?: string;
  dropVerifiedAt?: string;
  pickupPhotos?: string[];
  dropPhotos?: string[];
}

export interface RiderChatMessageView {
  messageId?: string;
  jobId?: string;
  senderRole?: 'rider' | 'customer' | 'support' | 'system' | string;
  text: string;
  quickReply?: string;
  createdAt?: string;
}

export interface RiderChatThreadView {
  messages: RiderChatMessageView[];
  nextCursor?: string;
}

export interface RiderCallSessionView {
  callSessionId: string;
  maskedNumber: string;
  expiresAt: string;
  purpose?: 'pickup' | 'drop' | 'support' | string;
  provider?: string;
  devMode?: boolean;
}

export const RIDER_MASKED_CONTACT_DISCLOSURE =
  'Chat and call sessions use masked relay identities. Raw personal numbers are never returned by these endpoints.';

export const RIDER_CHAT_OPEN_STATUSES = [
  'rider_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'picked_up',
  'in_transit',
  'arrived_drop',
  'rto_in_progress',
] as const;

export function isRiderChatStatusOpen(status: unknown): boolean {
  return (RIDER_CHAT_OPEN_STATUSES as readonly string[]).includes(
    String(status ?? '').trim().toLowerCase(),
  );
}

export function maskedCallPurposeForStatus(status: unknown): 'pickup' | 'drop' | 'support' {
  const value = String(status ?? '').trim().toLowerCase();
  if (
    ['rider_assigned', 'en_route_pickup', 'arrived_pickup'].includes(value)
  ) {
    return 'pickup';
  }
  if (['picked_up', 'in_transit', 'arrived_drop'].includes(value)) return 'drop';
  return 'support';
}

export function riderChatSenderLabel(role: unknown): string {
  const value = String(role ?? '').trim().toLowerCase();
  if (value === 'rider') return 'You';
  if (value === 'customer') return 'Customer';
  if (value === 'support') return 'Support';
  return 'System';
}

export interface RiderAvailabilityStateView {
  status: string;
}

export const DECLINE_REASON_LABELS: Record<string, string> = {
  too_far: 'Too far',
  vehicle_issue: 'Vehicle issue',
  personal: 'Personal reason',
  fare_too_low: 'Fare too low',
  unsafe_item: 'Unsafe item',
  other: 'Other',
};

export const FAIL_REASON_LABELS: Record<string, string> = {
  customer_unreachable: 'Customer unreachable',
  wrong_address: 'Wrong address',
  prohibited_item: 'Prohibited item',
  oversized_item: 'Oversized item',
  unsafe_condition: 'Unsafe condition',
  accident: 'Accident',
  vehicle_breakdown: 'Vehicle breakdown',
  other: 'Other',
};

export const RTO_REASON_LABELS: Record<string, string> = {
  customer_unreachable: 'Customer unreachable',
  customer_refused: 'Customer refused',
  wrong_address: 'Wrong address',
  payment_failed: 'Payment failed',
  other: 'Other',
};

const STATUS_LABELS: Record<string, string> = {
  rider_assigned: 'Assigned - head to pickup',
  en_route_pickup: 'Heading to pickup',
  arrived_pickup: 'At pickup - verify OTP & photos',
  picked_up: 'Parcel picked up',
  in_transit: 'In transit to drop',
  arrived_drop: 'At drop - verify OTP & complete',
  delivered: 'Delivered',
  rto_in_progress: 'Returning parcel to origin',
  rto_completed: 'Return-to-origin completed',
  failed: 'Failed - support review',
  cancelled_by_rider: 'Cancelled by rider',
  cancelled_by_customer: 'Cancelled by customer',
};

export function jobStatusLabel(status: unknown): string {
  const key = String(status ?? '').trim().toLowerCase();
  if (!key) return 'Status unavailable';
  return STATUS_LABELS[key] ?? key.replace(/_/g, ' ');
}

export interface ActiveJobStepView {
  code: 'to_pickup' | 'verify_pickup' | 'to_drop' | 'verify_drop' | 'completed' | 'rto' | 'failed' | 'other';
  label: string;
}

export function activeJobStep(status: unknown): ActiveJobStepView {
  const value = String(status ?? '').trim().toLowerCase();
  if (value === 'rider_assigned' || value === 'en_route_pickup') {
    return { code: 'to_pickup', label: 'Navigate to pickup' };
  }
  if (value === 'arrived_pickup') {
    return { code: 'verify_pickup', label: 'Verify pickup OTP and capture photos' };
  }
  if (value === 'picked_up' || value === 'in_transit') {
    return { code: 'to_drop', label: 'Navigate to drop' };
  }
  if (value === 'arrived_drop') {
    return { code: 'verify_drop', label: 'Verify drop OTP and complete delivery' };
  }
  if (value === 'delivered') return { code: 'completed', label: 'Delivery completed' };
  if (value === 'rto_in_progress' || value === 'rto_completed') {
    return { code: 'rto', label: value === 'rto_in_progress' ? 'Return parcel to origin' : 'Return completed' };
  }
  if (value === 'failed' || value === 'cancelled_by_rider') {
    return { code: 'failed', label: jobStatusLabel(value) };
  }
  return { code: 'other', label: jobStatusLabel(value) };
}

export function offerRemainingSeconds(expiresAt: string | null | undefined, nowMs: number = Date.now()): number {
  if (!expiresAt) return 0;
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.ceil((parsed - nowMs) / 1000));
}

export function isOfferExpired(expiresAt: string | null | undefined, nowMs: number = Date.now()): boolean {
  return offerRemainingSeconds(expiresAt, nowMs) <= 0;
}

export function offerExpiryLabel(expiresAt: string | null | undefined, nowMs: number = Date.now()): string {
  const remaining = offerRemainingSeconds(expiresAt, nowMs);
  if (remaining <= 0) return 'Offer expired';
  return `Expires in ${remaining}s`;
}

export function formatInr(value: number | null | undefined): string {
  if (value === undefined || value === null || !Number.isFinite(Number(value))) return '—';
  return `₹${Number(value).toFixed(2)}`;
}

export function formatKm(value: number | null | undefined, approximate = false): string {
  if (value === undefined || value === null || !Number.isFinite(Number(value))) return '—';
  return `${Number(value).toFixed(1)} km${approximate ? ' (approx.)' : ''}`;
}

export function parsePhotoRefs(raw: string | null | undefined): string[] {
  const out: string[] = [];
  for (const part of String(raw ?? '').split(/[\n,]+/)) {
    const value = part.trim();
    if (!value) continue;
    if (value.length > 300) continue;
    if (!out.includes(value)) out.push(value);
    if (out.length >= 8) break;
  }
  return out;
}

export const RIDER_JOB_OTP_PATTERN = /^[0-9]{4,6}$/;

export function validateOtpInput(raw: string | null | undefined): boolean {
  return RIDER_JOB_OTP_PATTERN.test(String(raw ?? '').trim());
}

export function validateProofForm(input: {
  otp?: string | null;
  photoRefs?: string | null;
  requireOtp?: boolean;
  requirePhotos?: boolean;
}): string | null {
  if (input.requireOtp !== false && !validateOtpInput(input.otp)) {
    return 'Enter the 4-6 digit OTP shared by the customer.';
  }
  if (input.requirePhotos !== false && parsePhotoRefs(input.photoRefs).length === 0) {
    return 'Add at least one photo reference before submitting.';
  }
  return null;
}

export function riderNavigationUrl(job: RiderJobDetailView, stage: 'pickup' | 'drop'): string | undefined {
  const lat = stage === 'pickup' ? job.pickupLat : job.dropLat;
  const lng = stage === 'pickup' ? job.pickupLng : job.dropLng;
  if (
    lat === undefined || lat === null || lng === undefined || lng === null ||
    !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))
  ) {
    return undefined;
  }
  const label = encodeURIComponent(stage === 'pickup' ? job.pickupAddress ?? 'Pickup' : job.dropAddress ?? 'Drop');
  return `geo:${Number(lat)},${Number(lng)}?q=${Number(lat)},${Number(lng)}(${label})`;
}

export function canMarkArrived(job: RiderJobDetailView | null | undefined, stage: 'pickup' | 'drop'): boolean {
  if (!job) return false;
  return stage === 'pickup' ? job.status === 'en_route_pickup' : job.status === 'in_transit';
}

export function canPickupVerify(job: RiderJobDetailView | null | undefined): boolean {
  return job?.status === 'arrived_pickup';
}

export function canDeliverVerify(job: RiderJobDetailView | null | undefined): boolean {
  return job?.status === 'arrived_drop';
}

export function canStartRto(job: RiderJobDetailView | null | undefined): boolean {
  return Boolean(job && ['picked_up', 'in_transit', 'arrived_drop'].includes(job.status));
}

export function canCompleteRto(job: RiderJobDetailView | null | undefined): boolean {
  return job?.status === 'rto_in_progress';
}

export function canReportFail(job: RiderJobDetailView | null | undefined): boolean {
  if (!job) return false;
  return [
    'rider_assigned',
    'en_route_pickup',
    'arrived_pickup',
    'picked_up',
    'in_transit',
    'arrived_drop',
  ].includes(job.status);
}

export function activeTargetStage(job: RiderJobDetailView | null | undefined): 'pickup' | 'drop' | null {
  if (!job) return null;
  if (['rider_assigned', 'en_route_pickup', 'arrived_pickup'].includes(job.status)) return 'pickup';
  if (['picked_up', 'in_transit', 'arrived_drop'].includes(job.status)) return 'drop';
  return null;
}

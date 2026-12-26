import type {
  DeliveryAddressInput,
  DeliveryBookRequest,
  DeliveryBookingResult,
  DeliveryCancellationRule,
  DeliveryContactInput,
  DeliveryParcelCategory,
  DeliveryParcelInput,
  DeliveryQuoteLineItem,
  DeliveryQuoteRequest,
  DeliveryServiceabilityRequest,
  DeliveryVehicleClass,
} from '../types/delivery';

export const DELIVERY_PINCODE_RE = /^[1-9][0-9]{5}$/;
export const DELIVERY_PHONE_RE = /^[6-9][0-9]{9}$/;
export const DELIVERY_TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export interface DeliveryCategoryMeta {
  value: DeliveryParcelCategory;
  label: string;
}

export const DELIVERY_CATEGORY_OPTIONS: DeliveryCategoryMeta[] = [
  { value: 'documents', label: 'Documents' },
  { value: 'small_parcel', label: 'Small parcel' },
  { value: 'medium_parcel', label: 'Medium parcel' },
  { value: 'large_parcel', label: 'Large parcel' },
  { value: 'food_safe', label: 'Food-safe' },
  { value: 'fragile', label: 'Fragile' },
  { value: 'cold_chain', label: 'Cold-chain' },
  { value: 'other', label: 'Other' },
];

export const DELIVERY_WEIGHT_PRESETS = [0.5, 1, 2, 5, 10];

export interface DeliveryVehicleClassMeta {
  value: DeliveryVehicleClass;
  label: string;
  blurb: string;
}

export const DELIVERY_VEHICLE_CLASS_META: Record<DeliveryVehicleClass, DeliveryVehicleClassMeta> = {
  '2W': { value: '2W', label: '2-Wheeler', blurb: 'Fastest for documents and small parcels' },
  '3W': { value: '3W', label: '3-Wheeler', blurb: 'More room for medium parcels' },
  TEMPO: { value: 'TEMPO', label: 'Tempo', blurb: 'Larger loads' },
  MINI_TRUCK: { value: 'MINI_TRUCK', label: 'Mini truck', blurb: 'Bulkier loads' },
  TRUCK: { value: 'TRUCK', label: 'Truck', blurb: 'Heavy loads' },
};

export function vehicleClassLabel(value: string): string {
  return DELIVERY_VEHICLE_CLASS_META[value as DeliveryVehicleClass]?.label ?? value;
}

export interface DeliveryFormState {
  pickupPincode: string;
  pickupLocality: string;
  pickupLine1: string;
  dropPincode: string;
  dropLocality: string;
  dropLine1: string;
  category: DeliveryParcelCategory;
  description: string;
  weightKg: string;
  lengthCm: string;
  widthCm: string;
  heightCm: string;
  declaredValue: string;
  fragile: boolean;
  coldChain: boolean;
  loadingHelp: boolean;
  prohibitedAttestation: boolean;
  scheduleMode: 'now' | 'schedule';
  pickupTime: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  termsAccepted: boolean;
  notes: string;
}

export const EMPTY_DELIVERY_FORM: DeliveryFormState = {
  pickupPincode: '',
  pickupLocality: '',
  pickupLine1: '',
  dropPincode: '',
  dropLocality: '',
  dropLine1: '',
  category: 'small_parcel',
  description: '',
  weightKg: '',
  lengthCm: '',
  widthCm: '',
  heightCm: '',
  declaredValue: '',
  fragile: false,
  coldChain: false,
  loadingHelp: false,
  prohibitedAttestation: false,
  scheduleMode: 'now',
  pickupTime: '',
  contactName: '',
  contactPhone: '',
  contactEmail: '',
  termsAccepted: false,
  notes: '',
};

export function createInitialDeliveryForm(overrides: Partial<DeliveryFormState> = {}): DeliveryFormState {
  return { ...EMPTY_DELIVERY_FORM, ...overrides };
}

export interface DeliveryFormValidation {
  ok: boolean;
  errors: Record<string, string>;
}

function parseNumber(raw: string): number {
  if (String(raw ?? '').trim() === '') return Number.NaN;
  const n = Number(raw);
  return Number.isFinite(n) ? n : Number.NaN;
}

/**
 * Client-side validation mirroring backend DTO rules. Server-side validation
 * remains authoritative; this gives fast field-level feedback before calling
 * serviceability/quote/booking.
 */
export function validateDeliveryForm(
  form: DeliveryFormState,
  options: { stage?: 'quote' | 'book'; now?: Date } = {},
): DeliveryFormValidation {
  const stage = options.stage ?? 'quote';
  const errors: Record<string, string> = {};

  const pickupPin = String(form.pickupPincode ?? '').trim();
  if (!pickupPin) errors.pickupPincode = 'Enter the pickup pincode.';
  else if (!DELIVERY_PINCODE_RE.test(pickupPin)) {
    errors.pickupPincode = 'Enter a valid 6-digit pickup PIN (starts 1-9).';
  }
  const dropPin = String(form.dropPincode ?? '').trim();
  if (!dropPin) errors.dropPincode = 'Enter the drop pincode.';
  else if (!DELIVERY_PINCODE_RE.test(dropPin)) {
    errors.dropPincode = 'Enter a valid 6-digit drop PIN (starts 1-9).';
  }

  if (!DELIVERY_CATEGORY_OPTIONS.some((option) => option.value === form.category)) {
    errors.category = 'Choose a parcel type.';
  }
  if (String(form.description ?? '').length > 300) {
    errors.description = 'Description must be 300 characters or fewer.';
  }

  const weight = parseNumber(form.weightKg);
  if (!Number.isFinite(weight)) errors.weightKg = 'Enter the parcel weight in kg.';
  else if (weight < 0.01 || weight > 2000) errors.weightKg = 'Enter parcel weight between 0.01 and 2000 kg.';

  const length = parseNumber(form.lengthCm);
  if (!Number.isFinite(length)) errors.lengthCm = 'Enter length in cm.';
  else if (length < 1 || length > 500) errors.lengthCm = 'Enter dimensions between 1 and 500 cm.';
  const width = parseNumber(form.widthCm);
  if (!Number.isFinite(width)) errors.widthCm = 'Enter width in cm.';
  else if (width < 1 || width > 500) errors.widthCm = 'Enter dimensions between 1 and 500 cm.';
  const height = parseNumber(form.heightCm);
  if (!Number.isFinite(height)) errors.heightCm = 'Enter height in cm.';
  else if (height < 1 || height > 500) errors.heightCm = 'Enter dimensions between 1 and 500 cm.';

  if (String(form.declaredValue ?? '').trim() !== '') {
    const declared = parseNumber(form.declaredValue);
    if (!Number.isFinite(declared) || declared < 0 || declared > 1_000_000) {
      errors.declaredValue = 'Declared value must be between ₹0 and ₹10,00,000.';
    }
  }

  if (!form.prohibitedAttestation) {
    errors.prohibitedAttestation = 'Confirm the parcel is not prohibited.';
  }

  if (form.scheduleMode === 'schedule') {
    if (!DELIVERY_TIME_RE.test(String(form.pickupTime ?? '').trim())) {
      errors.pickupTime = 'Choose a pickup time for the scheduled slot.';
    } else if (!buildPickupSlotAt(form.pickupTime, options.now)) {
      errors.pickupTime = 'Choose a valid pickup time for the scheduled slot.';
    }
  }

  if (stage === 'book') {
    const name = String(form.contactName ?? '').trim();
    if (name.length < 2 || name.length > 120) errors.contactName = 'Enter a contact name (2-120 characters).';
    const phone = String(form.contactPhone ?? '').trim();
    if (!DELIVERY_PHONE_RE.test(phone)) errors.contactPhone = 'Enter a 10-digit Indian mobile number.';
    const email = String(form.contactEmail ?? '').trim();
    if (email && (!email.includes('@') || email.length > 160)) {
      errors.contactEmail = 'Enter a valid email address or leave it blank.';
    }
    if (!form.termsAccepted) errors.termsAccepted = 'Accept the terms to confirm the booking.';
    if (String(form.notes ?? '').trim().length > 120) errors.notes = 'Notes must be 120 characters or fewer.';
  }

  return { ok: Object.keys(errors).length === 0, errors };
}

/**
 * Build an IST ISO timestamp for the next occurrence of HH:mm. Returns
 * undefined for invalid times. Keeps the UI free of native date inputs.
 */
export function buildPickupSlotAt(time: string, now: Date = new Date()): string | undefined {
  const value = String(time ?? '').trim();
  if (!DELIVERY_TIME_RE.test(value)) return undefined;
  const [hours, minutes] = value.split(':').map(Number);
  const IST_OFFSET_MS = 330 * 60_000;
  const istNow = new Date(now.getTime() + IST_OFFSET_MS);
  let year = istNow.getUTCFullYear();
  let month = istNow.getUTCMonth();
  let day = istNow.getUTCDate();
  const candidateMs = Date.UTC(year, month, day, hours, minutes, 0, 0) - IST_OFFSET_MS;
  if (candidateMs <= now.getTime()) {
    const next = new Date(Date.UTC(year, month, day + 1));
    year = next.getUTCFullYear();
    month = next.getUTCMonth();
    day = next.getUTCDate();
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month + 1)}-${pad(day)}T${pad(hours)}:${pad(minutes)}:00+05:30`;
}

function trimmedOrUndefined(value: string): string | undefined {
  const text = String(value ?? '').trim();
  return text ? text : undefined;
}

export function buildDeliveryAddress(form: DeliveryFormState, kind: 'pickup' | 'drop'): DeliveryAddressInput {
  const pincode = String(kind === 'pickup' ? form.pickupPincode : form.dropPincode).trim();
  const locality = trimmedOrUndefined(kind === 'pickup' ? form.pickupLocality : form.dropLocality);
  const line1 = trimmedOrUndefined(kind === 'pickup' ? form.pickupLine1 : form.dropLine1);
  return {
    pincode,
    ...(locality ? { locality } : {}),
    ...(line1 ? { line1 } : {}),
  };
}

export function buildDeliveryParcel(form: DeliveryFormState): DeliveryParcelInput {
  const description = trimmedOrUndefined(form.description);
  const declaredRaw = String(form.declaredValue ?? '').trim();
  const declaredValue = declaredRaw === '' ? undefined : Number(declaredRaw);
  return {
    category: form.category,
    ...(description ? { description } : {}),
    weightKg: Number(form.weightKg),
    dimensionsCm: {
      lengthCm: Number(form.lengthCm),
      widthCm: Number(form.widthCm),
      heightCm: Number(form.heightCm),
    },
    ...(declaredValue !== undefined && Number.isFinite(declaredValue) ? { declaredValue } : {}),
    fragile: form.fragile === true,
    coldChain: form.coldChain === true,
    loadingHelp: form.loadingHelp === true,
    prohibitedAttestation: true,
  };
}

export function buildServiceabilityRequest(
  form: DeliveryFormState,
  now: Date = new Date(),
): DeliveryServiceabilityRequest {
  const pickupSlotAt =
    form.scheduleMode === 'schedule' ? buildPickupSlotAt(form.pickupTime, now) : undefined;
  return {
    pickup: buildDeliveryAddress(form, 'pickup'),
    drop: buildDeliveryAddress(form, 'drop'),
    parcel: buildDeliveryParcel(form),
    ...(pickupSlotAt ? { pickupSlotAt } : {}),
  };
}

export function buildQuoteRequest(
  form: DeliveryFormState,
  vehicleClass: DeliveryVehicleClass,
  now: Date = new Date(),
): DeliveryQuoteRequest {
  return { ...buildServiceabilityRequest(form, now), vehicleClass };
}

export function buildDeliveryContact(form: DeliveryFormState): DeliveryContactInput {
  const name = String(form.contactName ?? '').trim();
  const phone = String(form.contactPhone ?? '').trim();
  const email = trimmedOrUndefined(form.contactEmail);
  return { name, phone, ...(email ? { email } : {}) };
}

export function buildBookRequest(form: DeliveryFormState, quoteToken: string): DeliveryBookRequest {
  const notes = trimmedOrUndefined(form.notes);
  return {
    quoteToken,
    contact: buildDeliveryContact(form),
    termsAccepted: true,
    paymentMode: 'prepaid',
    ...(notes ? { notes } : {}),
  };
}

export function generateDeliveryIdempotencyKey(): string {
  const randomPart =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;
  return `delivery-${Date.now().toString(36)}-${randomPart}`.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 120);
}

export function formatDeliveryMoney(amount: number | undefined | null): string {
  const value = Number(amount ?? 0);
  if (!Number.isFinite(value)) return '₹0.00';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatQuoteValidUntil(iso: string | undefined | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateTimeIst(iso: string | undefined | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function describeCancellationRule(rule: DeliveryCancellationRule): { label: string; detail: string } {
  const stageLabel: Record<string, string> = {
    before_assign: 'Before rider assigned',
    after_assign_before_pickup: 'After rider assigned, before pickup',
    after_pickup: 'After pickup',
  };
  let detail = 'No fee';
  if (rule.feeType === 'flat') detail = `${formatDeliveryMoney(Number(rule.feeValue ?? 0))} fee`;
  else if (rule.feeType === 'percent_base') {
    detail = `${Number(rule.feeValue ?? 0)}% of base fare`;
  } else if (rule.feeType === 'not_allowed') detail = 'Not cancellable — return-to-origin flow applies';
  return { label: stageLabel[rule.stage] ?? rule.stage, detail };
}

export function describeLineItem(item: DeliveryQuoteLineItem): string {
  return item.label || item.code;
}

const SERVICE_REASON_MESSAGES: Record<string, string> = {
  OUTSIDE_SERVICE_RADIUS:
    'This route is beyond the 40 km road-distance cap for local delivery. Try a nearer pickup or drop pincode.',
  PICKUP_OUTSIDE_SERVICE_ZONE: 'Pickup pincode is outside the active local-delivery service zone.',
  DROP_OUTSIDE_SERVICE_ZONE: 'Drop pincode is outside the active local-delivery service zone.',
  ROUTING_UNAVAILABLE:
    'Road routing is temporarily unavailable, so we cannot confirm the 40 km limit right now. Please retry shortly.',
  PROHIBITED_ITEM: 'This parcel was flagged as a prohibited item. Remove prohibited items before booking.',
  NO_ELIGIBLE_VEHICLE_CLASS: 'No available vehicle class fits this parcel’s weight and dimensions.',
  VEHICLE_CLASS_NOT_ELIGIBLE: 'This vehicle class cannot carry the selected parcel. Pick another eligible class.',
  PRICING_RULE_UNAVAILABLE: 'No active pricing rule covers this route right now. Please retry shortly.',
  ZONE_UNRESOLVED: 'We could not resolve the service zone for this pickup pincode.',
  QUOTE_COMPANY_MISMATCH: 'This quote belongs to another storefront. Refresh the quote and retry.',
  IDEMPOTENCY_IN_PROGRESS:
    'Your previous booking request is still processing. It is safe to retry with the same details in a moment.',
  IDEMPOTENCY_KEY_REUSED:
    'This booking request key was already used with different details. Refresh your quote to continue.',
  PROVIDER_NOT_CONFIGURED:
    'Payments are not configured for this environment, so no booking was created and no money was charged.',
  DELIVERY_DISABLED: 'Local delivery is currently disabled for this environment.',
  TRACKING_TOKEN_REQUIRED: 'This tracking link is missing its secure token. Open the full tracking link again.',
  TRACKING_TOKEN_INVALID: 'This tracking link is invalid or expired. Open the latest tracking link again.',
  JOB_ALREADY_CANCELLED: 'This delivery was already cancelled.',
  CANCELLATION_NOT_ALLOWED: 'Cancellation is not available after pickup. You can report an issue instead.',
  JOB_NOT_RATEABLE: 'Rating is available only after the delivery is completed.',
  JOB_ALREADY_RATED: 'This delivery has already been rated.',
  DISPUTE_NOT_ALLOWED_FOR_STATUS: 'A dispute can be opened only after pickup or delivery.',
  DISPUTE_ALREADY_OPEN: 'A dispute is already open for this delivery.',
};

export function reasonCodeMessage(reasonCode: string | undefined | null): string {
  const code = String(reasonCode ?? '').trim();
  if (!code) return '';
  return SERVICE_REASON_MESSAGES[code] ?? `Delivery could not be completed (${code}).`;
}

export function deliveryErrorMessage(err: any): string {
  const reasonCode = err?.reasonCode ?? err?.payload?.reasonCode;
  const code = err?.code ?? err?.payload?.code;
  if (reasonCode && SERVICE_REASON_MESSAGES[reasonCode]) return SERVICE_REASON_MESSAGES[reasonCode];
  if (code && SERVICE_REASON_MESSAGES[code]) return SERVICE_REASON_MESSAGES[code];
  const status = Number(err?.status ?? 0);
  const rawMessage = String(err?.message ?? '').trim();
  if (/expired/i.test(rawMessage)) {
    return 'This quote has expired. Refresh your quote to continue.';
  }
  if (/already been used/i.test(rawMessage)) {
    return 'This quote was already used for a booking. Refresh your quote or track the existing booking.';
  }
  if (/Invalid quote token/i.test(rawMessage)) {
    return 'This quote token is invalid. Refresh your quote to continue.';
  }
  if (status === 422 && rawMessage) return rawMessage;
  if (status === 409 && rawMessage) return rawMessage;
  if (status === 503) {
    return 'The delivery service is temporarily unavailable. No booking was created; please retry.';
  }
  if (status === 429) return 'Too many requests. Please wait a moment and try again.';
  if (status === 0 && rawMessage) return rawMessage;
  if (rawMessage) return rawMessage;
  return 'Something went wrong while contacting the delivery service. Please retry.';
}

export function summarizeTrackingToken(token: string | undefined): string {
  const value = String(token ?? '');
  if (value.length <= 12) return value;
  return `${value.slice(0, 6)}…${value.slice(-6)}`;
}

const CANCELLATION_LABELS: Record<string, string> = {
  before_assign: 'Before rider assigned',
  after_assign_before_pickup: 'After rider assigned, before pickup',
  after_pickup: 'After pickup',
};
export { CANCELLATION_LABELS };

export function isDeliveryBookingResponse(value: unknown): value is DeliveryBookingResult {
  const row = value as any;
  return Boolean(row && typeof row.jobId === 'string' && typeof row.jobNumber === 'string');
}

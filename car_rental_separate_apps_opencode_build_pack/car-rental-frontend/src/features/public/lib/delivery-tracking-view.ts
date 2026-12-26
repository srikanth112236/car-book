import type {
  DeliveryCancelReason,
  DeliveryDisputeReason,
  DeliveryDisputeSummary,
  DeliveryTrackingTimelineEntry,
} from '../types/delivery';

export const DELIVERY_CANCEL_REASONS: Array<{ value: DeliveryCancelReason; label: string }> = [
  { value: 'changed_plan', label: 'Changed my plan' },
  { value: 'wrong_address', label: 'Wrong address' },
  { value: 'no_longer_needed', label: 'No longer needed' },
  { value: 'found_other', label: 'Found another option' },
  { value: 'other', label: 'Other' },
];

export const DELIVERY_DISPUTE_REASONS: Array<{ value: DeliveryDisputeReason; label: string }> = [
  { value: 'damaged', label: 'Damaged parcel' },
  { value: 'missing_item', label: 'Missing item' },
  { value: 'late_delivery', label: 'Late delivery' },
  { value: 'wrong_delivery', label: 'Wrong delivery' },
  { value: 'rider_behaviour', label: 'Rider behaviour' },
  { value: 'fare_issue', label: 'Fare issue' },
  { value: 'other', label: 'Other' },
];

export const DELIVERY_RATE_TAGS = ['On time', 'Careful', 'Polite', 'Great communication'] as const;

export const DELIVERY_CANCELABLE_STATUSES = [
  'booked',
  'searching_rider',
  'no_rider_found',
  'rider_assigned',
  'en_route_pickup',
  'arrived_pickup',
] as const;

export const DELIVERY_DISPUTE_OPENABLE_STATUSES = [
  'picked_up',
  'in_transit',
  'arrived_drop',
  'delivered',
  'rto_in_progress',
  'rto_completed',
] as const;

export const DELIVERY_RATEABLE_STATUSES = ['delivered', 'closed'] as const;

export function canCancelDelivery(status: string | null | undefined): boolean {
  return (DELIVERY_CANCELABLE_STATUSES as readonly string[]).includes(String(status ?? '').trim());
}

export function canOpenDeliveryDispute(
  status: string | null | undefined,
  dispute?: DeliveryDisputeSummary | null,
): boolean {
  const active = String(dispute?.status ?? '').trim().toLowerCase();
  if (active === 'open' || active === 'under_review') return false;
  const normalized = String(status ?? '').trim();
  if (normalized === 'disputed') return false;
  return (DELIVERY_DISPUTE_OPENABLE_STATUSES as readonly string[]).includes(normalized);
}

export function canRateDelivery(
  status: string | null | undefined,
  rating?: number | null,
): boolean {
  if (rating !== undefined && rating !== null && Number(rating) >= 1) return false;
  return (DELIVERY_RATEABLE_STATUSES as readonly string[]).includes(String(status ?? '').trim());
}

export function parseDeliveryEvidenceRefs(raw: string): string[] {
  const seen = new Set<string>();
  const refs: string[] = [];
  for (const part of String(raw ?? '').split(/[,\n]/)) {
    const value = part.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    refs.push(value);
  }
  return refs;
}

export function validateDeliveryCancelForm(input: { reason: string; note?: string }): string | null {
  if (!DELIVERY_CANCEL_REASONS.some((item) => item.value === input.reason)) {
    return 'Choose a cancellation reason.';
  }
  if (String(input.note ?? '').trim().length > 500) return 'Cancellation note must be at most 500 characters.';
  return null;
}

export function validateDeliveryDisputeForm(input: {
  reason: string;
  description: string;
  evidenceIds?: string[];
}): string | null {
  if (!DELIVERY_DISPUTE_REASONS.some((item) => item.value === input.reason)) {
    return 'Choose a dispute reason.';
  }
  const description = String(input.description ?? '').trim();
  if (description.length < 5) return 'Describe the issue in at least 5 characters.';
  if (description.length > 2000) return 'Dispute description must be at most 2000 characters.';
  const refs = Array.isArray(input.evidenceIds) ? input.evidenceIds : [];
  if (refs.length > 10) return 'Add at most 10 evidence references.';
  if (refs.some((ref) => !String(ref).trim() || String(ref).trim().length > 300)) {
    return 'Each evidence reference must be 1-300 characters.';
  }
  return null;
}

export function validateDeliveryRateForm(input: {
  rating: number | null;
  comment?: string;
  tags?: string[];
}): string | null {
  const rating = Number(input.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return 'Choose a rating from 1 to 5 stars.';
  if (String(input.comment ?? '').trim().length > 1000) return 'Rating comment must be at most 1000 characters.';
  const tags = Array.isArray(input.tags) ? input.tags : [];
  if (tags.length > 10) return 'Select at most 10 rating tags.';
  if (tags.some((tag) => !String(tag).trim() || String(tag).trim().length > 40)) {
    return 'Each rating tag must be 1-40 characters.';
  }
  return null;
}

export type DeliveryProgressState = 'done' | 'current' | 'upcoming';

export interface DeliveryStatusStepDefinition {
  key: string;
  label: string;
  hint: string;
}

export interface DeliveryStatusStepView extends DeliveryStatusStepDefinition {
  state: DeliveryProgressState;
}

export interface DeliveryStatusStepperView {
  steps: DeliveryStatusStepView[];
  currentKey: string | null;
  exception: boolean;
  completed: boolean;
}

/**
 * Canonical customer-facing delivery journey (Plan Section 3.2 / Chunk 4.6).
 * `searching_rider`/`booked`/`quoted` all map to the first "Booked" stage so
 * the customer sees progress without an empty pre-assignment step.
 */
export const DELIVERY_STATUS_STEPS: DeliveryStatusStepDefinition[] = [
  { key: 'booked', label: 'Booked', hint: 'Finding a rider' },
  { key: 'rider_assigned', label: 'Rider assigned', hint: 'Rider accepted your delivery' },
  { key: 'en_route_pickup', label: 'En route pickup', hint: 'Rider is heading to pickup' },
  { key: 'arrived_pickup', label: 'At pickup', hint: 'Rider reached pickup' },
  { key: 'picked_up', label: 'Picked up', hint: 'Parcel collected' },
  { key: 'in_transit', label: 'In transit', hint: 'Parcel on the way' },
  { key: 'arrived_drop', label: 'At drop', hint: 'Rider reached drop' },
  { key: 'delivered', label: 'Delivered', hint: 'Handed over' },
];

const STATUS_TO_STEP_KEY: Record<string, string> = {
  quoted: 'booked',
  booked: 'booked',
  searching_rider: 'booked',
  rider_assigned: 'rider_assigned',
  en_route_pickup: 'en_route_pickup',
  arrived_pickup: 'arrived_pickup',
  picked_up: 'picked_up',
  in_transit: 'in_transit',
  arrived_drop: 'arrived_drop',
  delivered: 'delivered',
  closed: 'delivered',
};

const STEP_INDEX = new Map(DELIVERY_STATUS_STEPS.map((step, index) => [step.key, index]));

export function isDeliveryExceptionStatus(status: string): boolean {
  const key = String(status ?? '').trim();
  if (!key || STATUS_TO_STEP_KEY[key]) return false;
  return true;
}

export function isDeliveryTerminalStatus(status: string): boolean {
  return ['delivered', 'closed', 'cancelled_by_customer', 'cancelled_by_rider', 'refunded', 'failed', 'no_rider_found', 'rto_completed'].includes(
    String(status ?? '').trim(),
  );
}

/**
 * Builds the stepper states from the verified job status plus the recorded
 * timeline. Exception statuses (cancel/RTO/dispute/failed) never show a fake
 * active delivery step; they mark only stages actually present in the timeline.
 */
export function buildDeliveryStatusStepper(
  status: string,
  timeline: DeliveryTrackingTimelineEntry[] = [],
): DeliveryStatusStepperView {
  const normalized = String(status ?? '').trim();
  const timelineStepKeys = new Set<string>();
  for (const entry of Array.isArray(timeline) ? timeline : []) {
    const mapped = STATUS_TO_STEP_KEY[String(entry?.status ?? '').trim()];
    if (mapped) timelineStepKeys.add(mapped);
  }

  const statusKey = STATUS_TO_STEP_KEY[normalized];
  const exception = isDeliveryExceptionStatus(normalized);
  const completed = ['delivered', 'closed'].includes(normalized);

  let currentKey: string | null = null;
  let currentIndex = -1;
  if (!exception && statusKey && !completed) {
    currentKey = statusKey;
    currentIndex = STEP_INDEX.get(statusKey) ?? -1;
  }

  const steps = DELIVERY_STATUS_STEPS.map((definition, index): DeliveryStatusStepView => {
    let state: DeliveryProgressState = 'upcoming';
    if (completed) {
      state = 'done';
    } else if (exception) {
      state = timelineStepKeys.has(definition.key) ? 'done' : 'upcoming';
    } else if (currentIndex >= 0) {
      if (index < currentIndex) state = 'done';
      else if (index === currentIndex) state = 'current';
      else state = 'upcoming';
      // A timeline entry proves an earlier stage happened even if status moved on.
      if (state === 'upcoming' && timelineStepKeys.has(definition.key)) state = 'done';
    } else if (timelineStepKeys.has(definition.key)) {
      state = 'done';
    }
    return { ...definition, state };
  });

  return { steps, currentKey: completed ? null : currentKey, exception, completed };
}

/** Formats a server-supplied ETA in seconds; never invents a value when absent. */
export function formatDeliveryEta(etaSec: number | null | undefined): string | null {
  if (etaSec === undefined || etaSec === null) return null;
  const numeric = Number(etaSec);
  if (!Number.isFinite(numeric) || numeric < 0) return null;
  if (numeric < 60) return 'Under 1 min';
  const totalMinutes = Math.round(numeric / 60);
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `${hours} hr ${minutes} min` : `${hours} hr`;
}

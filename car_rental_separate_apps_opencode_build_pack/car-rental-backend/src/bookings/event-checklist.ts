import { BadRequestException } from '@nestjs/common';
import { normalizeRentalModel, normalizeTripType } from '../catalog/taxonomy';

export interface EventChecklistItem {
  id: string;
  label: string;
  done: boolean;
  doneAt?: string;
  doneBy?: string;
}

export interface EventChecklistProgress {
  total: number;
  done: number;
  percent: number;
}

export const EVENT_CHECKLIST_LIMIT = 40;

export const DEFAULT_EVENT_CHECKLIST_LABELS = [
  'Confirm event venue, date and timing',
  'Confirm guest count and seating plan',
  'Vehicle decoration and flower arrangement',
  'Driver briefing and contact shared with customer',
  'Parking, toll and route permissions confirmed',
  'Final payment and invoice settled',
];

/** Only wedding/event bookings get the events checklist workflow. */
export function isEventBooking(booking: any): boolean {
  if (!booking || typeof booking !== 'object') return false;
  if (normalizeRentalModel(booking.rentalModel) === 'wedding') return true;
  return normalizeTripType(booking.tripType) === 'event';
}

export function defaultEventChecklist(): EventChecklistItem[] {
  return DEFAULT_EVENT_CHECKLIST_LABELS.map((label, index) => ({
    id: `evt-${index + 1}`,
    label,
    done: false,
  }));
}

export function eventChecklistProgress(items: unknown): EventChecklistProgress {
  const list = Array.isArray(items) ? items : [];
  const total = list.length;
  const done = list.filter((item: any) => item?.done === true).length;
  return { total, done, percent: total > 0 ? Math.round((done / total) * 100) : 0 };
}

/**
 * Validate a full checklist replacement while preserving completion metadata
 * for items that stay done and recording who/when completed newly ticked items.
 */
export function sanitizeEventChecklist(
  input: unknown,
  existing: unknown = [],
  actorId?: string,
  now: Date = new Date(),
): EventChecklistItem[] {
  if (!Array.isArray(input)) throw new BadRequestException('Checklist items must be an array');
  if (input.length > EVENT_CHECKLIST_LIMIT) {
    throw new BadRequestException(`Checklist cannot exceed ${EVENT_CHECKLIST_LIMIT} items`);
  }
  const prior = new Map<string, EventChecklistItem>();
  for (const item of Array.isArray(existing) ? existing : []) {
    if (item && typeof item === 'object' && typeof (item as any).id === 'string') {
      prior.set((item as any).id, item as EventChecklistItem);
    }
  }
  const seen = new Set<string>();
  const out: EventChecklistItem[] = [];
  for (let index = 0; index < input.length; index += 1) {
    const raw = input[index];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new BadRequestException(`Checklist item ${index + 1} is invalid`);
    }
    const source = raw as Record<string, any>;
    const label = String(source.label ?? '').trim().slice(0, 120);
    if (!label) throw new BadRequestException(`Checklist item ${index + 1} needs a label`);
    const done = source.done === true;
    let id =
      typeof source.id === 'string' && source.id.trim()
        ? source.id.trim().slice(0, 80)
        : `evt-${now.getTime().toString(36)}-${index + 1}`;
    if (seen.has(id)) id = `${id}-${index + 1}`.slice(0, 80);
    seen.add(id);
    const prev = prior.get(id);
    const item: EventChecklistItem = { id, label, done };
    if (done) {
      item.doneAt = prev?.done && prev.doneAt ? prev.doneAt : now.toISOString();
      if (prev?.done && prev.doneBy) item.doneBy = prev.doneBy;
      else if (actorId) item.doneBy = actorId;
    }
    out.push(item);
  }
  return out;
}

/** Append any missing default items (used for legacy event bookings with no checklist yet). */
export function mergeDefaultEventChecklist(existing: unknown): EventChecklistItem[] {
  const current = Array.isArray(existing)
    ? existing
        .filter((item: any) => item && typeof item === 'object')
        .map((item: any, index: number) => ({
          id: String(item.id || `evt-existing-${index + 1}`).slice(0, 80),
          label: String(item.label || '').trim().slice(0, 120) || `Checklist item ${index + 1}`,
          done: item.done === true,
          ...(item.done === true && item.doneAt ? { doneAt: String(item.doneAt) } : {}),
          ...(item.done === true && item.doneBy ? { doneBy: String(item.doneBy) } : {}),
        }))
    : [];
  const labels = new Set(current.map((item) => item.label.toLowerCase()));
  const ids = new Set(current.map((item) => item.id));
  const merged = [...current];
  for (const fallback of defaultEventChecklist()) {
    if (labels.has(fallback.label.toLowerCase())) continue;
    let id = fallback.id;
    let suffix = 2;
    while (ids.has(id)) {
      id = `${fallback.id}-${suffix}`;
      suffix += 1;
    }
    ids.add(id);
    merged.push({ ...fallback, id });
    if (merged.length >= EVENT_CHECKLIST_LIMIT) break;
  }
  return merged;
}
